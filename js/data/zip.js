/* A ZIP archive (module file) read entry by entry from any Blob, never unpacked whole. Entries are stored (as the
   packer writes them) or deflated; a deflated entry is unpacked whole on each read, so media must be stored.
   ZIP64 is read for archives over 4 GB. */

export class ZipError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ZipError';
  }
}

// record signatures, shared with the packer (tools/pack.mjs)
// end of the central directory
export const EOCD = 0x06054b50;
// ZIP64 end of the central directory and its locator
export const EOCD64 = 0x06064b50;
export const LOCATOR64 = 0x07064b50;
// central directory entry
export const CENTRAL = 0x02014b50;
// local header before an entry's data
export const LOCAL = 0x04034b50;
// a field holding one of these has its real value in a ZIP64 record
export const MAX32 = 0xffffffff;
export const MAX16 = 0xffff;
// local headers read in parallel
const READS = 32;
// limits against an archive made to exhaust memory (a "zip bomb"), far above any real module
// entries in one archive
const MAX_ENTRIES = 100000;
// the central directory, read whole
const MAX_DIRECTORY = 64 * 1024 * 1024;
// one compressed entry, unpacked whole
export const MAX_UNPACKED = 64 * 1024 * 1024;
// all compressed entries together, as verify unpacks them
export const MAX_UNPACKED_TOTAL = 256 * 1024 * 1024;
// the packer's archive comment: its local headers have no extra fields
export const MARK = 'storymod';

// CRC-32, in steps, for a file checked part by part (verify). "Slicing by 8": T[k] carries a byte k places further,
// so eight bytes are taken per step, several times faster than byte by byte on a large module.
const T = [new Uint32Array(256)];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  T[0][n] = c >>> 0;
}
for (let k = 1; k < 8; k++) {
  T.push(new Uint32Array(256));
  for (let n = 0; n < 256; n++) T[k][n] = T[0][T[k - 1][n] & 0xff] ^ (T[k - 1][n] >>> 8);
}
const [T0, T1, T2, T3, T4, T5, T6, T7] = T;

/* CRC-32 c (from crcStart) carried over the bytes b; crcEnd gives the final value. */
export const crcStart = 0xffffffff;
export function crcUpdate(c, b) {
  let i = 0;
  const end8 = b.length - (b.length % 8);
  for (; i < end8; i += 8) {
    const lo = c ^ (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24));
    c = T7[lo & 0xff] ^ T6[(lo >>> 8) & 0xff] ^ T5[(lo >>> 16) & 0xff] ^ T4[lo >>> 24]
      ^ T3[b[i + 4]] ^ T2[b[i + 5]] ^ T1[b[i + 6]] ^ T0[b[i + 7]];
  }
  for (; i < b.length; i++) c = T0[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return c >>> 0;
}
export const crcEnd = c => (c ^ 0xffffffff) >>> 0;

// a stored entry is checked in parts of this size, never held whole
const CHUNK = 8 * 1024 * 1024;

async function bytes(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);

// 64-bit little-endian; archives stay far below 2^53
const u64 = (v, at) => v.getUint32(at, true) + v.getUint32(at + 4, true) * 2 ** 32;

/* The end of the central directory: {count, size, offset, comment}. */
async function directoryEnd(blob) {
  // the end record is 22 bytes plus a comment of up to 65535 bytes
  const tail = Math.min(blob.size, 22 + MAX16);
  const b = await bytes(blob, blob.size - tail, blob.size);
  const v = view(b);
  // the last signature whose comment ends the file: the same four bytes inside a comment are not the record
  let at = -1;
  for (let i = b.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) === EOCD && i + 22 + v.getUint16(i + 20, true) === b.length) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError('not a ZIP archive');
  let count = v.getUint16(at + 10, true);
  let size = v.getUint32(at + 12, true);
  let offset = v.getUint32(at + 16, true);
  if (count === MAX16 || size === MAX32 || offset === MAX32) {
    // ZIP64: the locator right before the end record points to the 64-bit end record
    const loc = at - 20;
    if (loc < 0 || v.getUint32(loc, true) !== LOCATOR64) throw new ZipError('broken ZIP64 archive');
    const at64 = u64(v, loc + 8);
    if (at64 + 56 > blob.size) throw new ZipError('broken ZIP64 archive');
    const v64 = view(await bytes(blob, at64, at64 + 56));
    if (v64.byteLength < 56 || v64.getUint32(0, true) !== EOCD64) throw new ZipError('broken ZIP64 archive');
    count = u64(v64, 32);
    size = u64(v64, 40);
    offset = u64(v64, 48);
  }
  if (offset + size > blob.size) throw new ZipError('the archive is cut short');
  if (count > MAX_ENTRIES) throw new ZipError(`too many files in the archive: ${count} (at most ${MAX_ENTRIES})`);
  if (size > MAX_DIRECTORY) throw new ZipError('the archive directory is too large');
  const comment = String.fromCharCode(...b.subarray(at + 22, at + 22 + v.getUint16(at + 20, true)));
  return { count, size, offset, comment };
}

/* An entry name must be a relative path inside the module: no drive or leading /, no . or .., no \ (a Windows
   archive's are already turned into /), no empty segment (a//b). */
function safeName(name) {
  if (name.startsWith('/') || name.includes('\\') || /^[a-z]:/i.test(name)) return false;
  return !name.split('/').some(x => x === '..' || x === '.' || x === '');
}

/* Every file: Map name → {start, size, packed, method, crc} in archive order, start being where its data begins.
   A broken archive raises ZipError, also when an offset in it points past the bytes read (RangeError). */
export async function readZip(blob) {
  try {
    return await readDirectory(blob);
  } catch (e) {
    if (e instanceof RangeError) throw new ZipError('broken archive directory');
    throw e;
  }
}

async function readDirectory(blob) {
  const end = await directoryEnd(blob);
  const dir = await bytes(blob, end.offset, end.offset + end.size);
  const v = view(dir);
  const utf8 = new TextDecoder();
  const found = [];
  // a name twice (mod\x and mod/x of a Windows archive are one) would leave it to the reader which one counts
  const names = new Set();
  let at = 0;
  for (let n = 0; n < end.count; n++) {
    if (at + 46 > dir.length || v.getUint32(at, true) !== CENTRAL) throw new ZipError('broken archive directory');
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    let packed = v.getUint32(at + 20, true);
    let size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    let local = v.getUint32(at + 42, true);
    if (at + 46 + nameLen + extraLen + commentLen > dir.length) throw new ZipError('broken archive directory');
    const written = utf8.decode(dir.subarray(at + 46, at + 46 + nameLen));
    // host 0 (MS-DOS: Windows PowerShell 5.1 Compress-Archive, .NET Framework) separates folders with \; from any other
    // host a \ is part of the name, and safeName refuses it
    const host = v.getUint8(at + 5);
    const name = host === 0 ? written.replaceAll('\\', '/') : written;
    // ZIP64 extra field: size, packed, offset in this order, only for the fields that are MAX32
    let x = at + 46 + nameLen;
    const extraEnd = x + extraLen;
    while (x + 4 <= extraEnd) {
      const id = v.getUint16(x, true);
      const len = v.getUint16(x + 2, true);
      const fieldEnd = x + 4 + len;
      if (fieldEnd > extraEnd) throw new ZipError('broken archive directory');
      if (id === 1) {
        let y = x + 4;
        const take = () => {
          if (y + 8 > fieldEnd) throw new ZipError('broken ZIP64 archive');
          const n = u64(v, y);
          y += 8;
          return n;
        };
        if (size === MAX32) size = take();
        if (packed === MAX32) packed = take();
        if (local === MAX32) local = take();
      }
      x = fieldEnd;
    }
    at = extraEnd + commentLen;
    if (name.endsWith('/')) continue;
    if (!safeName(name)) throw new ZipError(`unsafe file name in the archive: ${name}`);
    if (names.has(name)) throw new ZipError(`${name} appears twice in the archive`);
    names.add(name);
    if (flags & 1) throw new ZipError(`${name}: the archive is encrypted`);
    if (method !== 0 && method !== 8) throw new ZipError(`${name}: unknown packing (${method}); node tools/pack.mjs packs a module as the app reads it`);
    // a stored size beyond its packed bytes would be read (and checked) past the entry
    if (method === 0 && size !== packed) throw new ZipError(`${name}: broken entry (its size is not the size of its bytes)`);
    found.push({ name, method, packed, size, local, nameLen, crc });
  }
  // readEntry never unpacks past the stated size, so the stated sizes bound the total
  let unpacked = 0;
  for (const e of found) {
    if (e.method !== 0) unpacked += e.size;
  }
  if (unpacked > MAX_UNPACKED_TOTAL) {
    throw new ZipError(`the compressed files of the archive unpack to more than ${MAX_UNPACKED_TOTAL / 1048576} MB together`);
  }
  const done = e => {
    if (e.start + e.packed > blob.size) throw new ZipError(`${e.name}: the archive is cut short`);
    return { start: e.start, size: e.size, packed: e.packed, method: e.method, crc: e.crc };
  };
  // data starts after the local header, whose name and extra lengths may differ from the directory's. The packer's
  // archives (MARK) have no local extra fields, so the start is computed; the first and last headers confirm it
  if (end.comment === MARK && found.length) {
    const fits = async e => {
      const h = view(await bytes(blob, e.local, e.local + 30));
      return h.byteLength === 30 && h.getUint32(0, true) === LOCAL && h.getUint16(26, true) === e.nameLen && h.getUint16(28, true) === 0;
    };
    if (await fits(found[0]) && await fits(found[found.length - 1])) {
      for (const e of found) e.start = e.local + 30 + e.nameLen;
      apart(found);
      return new Map(found.map(e => [e.name, done(e)]));
    }
  }
  // a few reads at a time: tens of thousands at once overwhelm the browser and Node
  let next = 0;
  const reader = async () => {
    while (next < found.length) {
      const e = found[next++];
      const h = view(await bytes(blob, e.local, e.local + 30));
      if (h.byteLength < 30 || h.getUint32(0, true) !== LOCAL) throw new ZipError(`${e.name}: broken entry`);
      e.start = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READS, found.length) }, reader));
  apart(found);
  return new Map(found.map(e => [e.name, done(e)]));
}

/* Entries whose header or data overlap another's are a "zip bomb": the same bytes unpacked many times over. */
function apart(found) {
  const byPlace = [...found].sort((a, b) => a.local - b.local);
  for (let i = 1; i < byPlace.length; i++) {
    const before = byPlace[i - 1];
    if (byPlace[i].local < before.start + before.packed) {
      throw new ZipError(`${byPlace[i].name}: its bytes are shared with ${before.name}; the archive is broken`);
    }
  }
}

/* Check every entry (from readZip) against its CRC-32; a damaged one raises ZipError naming it.
   progress(fraction) follows the bytes read. */
export async function verify(blob, entries, progress = () => {}) {
  let total = 0;
  for (const e of entries.values()) total += e.packed;
  let read = 0;
  for (const [name, e] of entries) {
    let c = crcStart;
    if (e.method === 0) {
      for (let at = 0; at < e.size; at += CHUNK) {
        const b = await bytes(blob, e.start + at, e.start + Math.min(e.size, at + CHUNK));
        c = crcUpdate(c, b);
        read += b.length;
        progress(total ? read / total : 1);
      }
    } else {
      let unpacked;
      try {
        unpacked = await readEntry(blob, e);
      } catch (err) {
        if (!(err instanceof ZipError)) throw err;
        // readEntry does not know the name
        throw new ZipError(`${name}: ${err.message}`);
      }
      c = crcUpdate(c, unpacked);
      read += e.packed;
      progress(total ? read / total : 1);
    }
    if (crcEnd(c) !== e.crc) throw new ZipError(`${name}: the file is damaged (its checksum does not match)`);
  }
}

/* Bytes of an entry, or of its part [start, end). */
export async function readEntry(blob, e, start = 0, end = e.size) {
  // never outside the entry, whatever part is asked for
  const from = Math.min(Math.max(0, start), e.size);
  const to = Math.min(Math.max(from, end), e.size);
  if (e.method === 0) return bytes(blob, e.start + from, e.start + to);
  // never beyond MAX_UNPACKED, and (below) never beyond the stated size
  if (e.size > MAX_UNPACKED) throw new ZipError(`a compressed file is too large to unpack: ${e.size} bytes`);
  const reader = blob.slice(e.start, e.start + e.packed).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    let step;
    try {
      step = await reader.read();
    } catch {
      // the stream's own error (in Node a TypeError without a message)
      throw new ZipError('the file is damaged (its compressed bytes cannot be unpacked)');
    }
    const { done, value } = step;
    if (done) break;
    n += value.length;
    if (n > e.size) {
      await reader.cancel().catch(() => {});
      throw new ZipError('a compressed file unpacks to more than the archive states');
    }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all.subarray(from, to);
}

