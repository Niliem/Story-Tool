/* A small ZIP writer for the tests: archives as the packer makes them, and broken or odd ones the reader must refuse
   or cope with. */
import zlib from 'node:zlib';
import { enc } from './helpers.mjs';

export const crc32 = zlib.crc32;

// CRC and deflated bytes per byte array, computed once: the large files go into several archives
const packedOf = new WeakMap();

/* {crc, deflated} of the bytes raw; deflated only when asked for. */
function packing(raw, deflate) {
  let p = packedOf.get(raw);
  if (!p) {
    p = { crc: crc32(raw), deflated: null };
    packedOf.set(raw, p);
  }
  if (deflate && !p.deflated) p.deflated = new Uint8Array(zlib.deflateRawSync(raw));
  return p;
}

/* A ZIP archive of files {name: string or bytes}. deflate: names to compress; localExtra: extra-field bytes in every
   local header (not in the directory); comment: the archive comment; claim {name: size}: a false unpacked size;
   count: a false number of files; host: 0 MS-DOS/Windows, 3 Unix. */
export function zip(files, { deflate = [], flags = 0, localExtra = 0, comment = '', claim = {}, count = null, host = 0 } = {}) {
  const parts = [];
  const central = [];
  let at = 0;
  for (const [name, v] of Object.entries(files)) {
    const raw = typeof v === 'string' ? enc.encode(v) : v;
    const p = packing(raw, deflate.includes(name));
    const packed = deflate.includes(name) ? p.deflated : raw;
    const n = enc.encode(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(flags | 0x800, 6);
    head.writeUInt16LE(deflate.includes(name) ? 8 : 0, 8);
    head.writeUInt32LE(p.crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(claim[name] ?? raw.length, 22);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE((host << 8) | 20, 4);
    dir.writeUInt16LE(20, 6);
    head.copy(dir, 8, 6, 30);
    dir.writeUInt32LE(at, 42);
    head.writeUInt16LE(localExtra, 28);
    central.push(dir, n);
    parts.push(head, n, Buffer.alloc(localExtra), packed);
    at += 30 + n.length + localExtra + packed.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count ?? central.length / 2, 8);
  end.writeUInt16LE(count ?? central.length / 2, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Blob([...parts, ...central, end, Buffer.from(comment, 'ascii')]);
}

/* The archive blob with its n-th directory entry changed by fix(DataView, entry offset). */
export async function patchEntry(blob, n, fix) {
  const b = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(b.buffer);
  let seen = -1;
  for (let i = 0; i + 4 <= b.length; i++) {
    if (v.getUint32(i, true) === 0x02014b50 && ++seen === n) {
      fix(v, i);
      return new Blob([b]);
    }
  }
  throw new Error('no such entry');
}

/* A small ZIP64 archive of stored files {name: text}, laid out as for one over 4 GB: the end record leads to the ZIP64
   end record through its locator, and a ZIP64 extra field holds every file's offset (and the first file's sizes). */
export function zip64(files) {
  const parts = [];
  const central = [];
  let at = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const raw = enc.encode(text);
    const n = enc.encode(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(45, 4);
    head.writeUInt16LE(0x800, 6);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(raw.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(n.length, 26);
    // extra field values in format order: size, packed size, offset
    const wide = i === 0 ? [raw.length, raw.length, at] : [at];
    const extra = Buffer.alloc(4 + 8 * wide.length);
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(8 * wide.length, 2);
    wide.forEach((v, k) => extra.writeBigUInt64LE(BigInt(v), 4 + 8 * k));
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(45, 4);
    dir.writeUInt16LE(45, 6);
    head.copy(dir, 8, 6, 30);
    if (i === 0) {
      dir.writeUInt32LE(0xffffffff, 20);
      dir.writeUInt32LE(0xffffffff, 24);
    }
    dir.writeUInt16LE(extra.length, 30);
    dir.writeUInt32LE(0xffffffff, 42);
    central.push(dir, n, extra);
    parts.push(head, n, raw);
    at += 30 + n.length + raw.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const count = Object.keys(files).length;
  const end64 = Buffer.alloc(56);
  end64.writeUInt32LE(0x06064b50, 0);
  end64.writeBigUInt64LE(44n, 4);
  end64.writeUInt16LE(45, 12);
  end64.writeUInt16LE(45, 14);
  end64.writeBigUInt64LE(BigInt(count), 24);
  end64.writeBigUInt64LE(BigInt(count), 32);
  end64.writeBigUInt64LE(BigInt(size), 40);
  end64.writeBigUInt64LE(BigInt(at), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(at + size), 8);
  locator.writeUInt32LE(1, 16);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0xffff, 8);
  end.writeUInt16LE(0xffff, 10);
  end.writeUInt32LE(0xffffffff, 12);
  end.writeUInt32LE(0xffffffff, 16);
  return new Blob([...parts, ...central, end64, locator, end]);
}
