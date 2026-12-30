/* Recording length from the file header, without decoding: wav from its chunks, mp3 from the first frame and its
   Xing/Info tag (exact for variable bitrate too). Only a few KB are read per file: every voice is measured on load. */

const HEAD = 4 * 1024;
// for a wav whose data chunk starts past HEAD (long metadata before it)
const WAV_HEAD = 64 * 1024;

function u32le(b, i) {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}

function u32be(b, i) {
  return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

function ascii(b, i, n) {
  return String.fromCharCode(...b.subarray(i, i + n));
}

function wavSeconds(b, size) {
  if (ascii(b, 0, 4) !== 'RIFF') return 0;
  let i = 12;
  let byteRate = 0;
  while (i + 8 <= b.length) {
    const id = ascii(b, i, 4);
    const n = u32le(b, i + 4);
    if (id === 'fmt ') byteRate = u32le(b, i + 16);
    // only the data chunk plays (tags or a cover may follow it); a size of 0 (a recording never closed) runs to the end
    if (id === 'data' && byteRate) return (n > 0 ? Math.min(n, size - i - 8) : size - i - 8) / byteRate;
    i += 8 + n + (n & 1);
  }
  return 0;
}

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/* Whether a frame header starts at off: sync bits plus a valid version, layer, bitrate and sample rate, so bytes that
   only look like sync (in a tag or a picture) are skipped. */
function frameAt(b, off) {
  if (b[off] !== 0xff || (b[off + 1] & 0xe0) !== 0xe0) return false;
  const ver = (b[off + 1] >> 3) & 3;
  const layer = (b[off + 1] >> 1) & 3;
  return ver !== 1 && layer !== 0 && b[off + 2] >> 4 !== 15 && ((b[off + 2] >> 2) & 3) !== 3;
}

/* The length from the first frame in b (bytes from start, the end of the ID3 tag). Unless whole (b reaches the end of
   the file or is all there is), null asks for more bytes: the frame or its Xing header may lie past b. */
function frameSeconds(b, size, start, whole) {
  let off = 0;
  while (off + 4 <= b.length && !frameAt(b, off)) off++;
  if (off + 4 > b.length) return whole ? 0 : null;
  const ver = (b[off + 1] >> 3) & 3;
  const brI = b[off + 2] >> 4;
  const srI = (b[off + 2] >> 2) & 3;
  const ch = b[off + 3] >> 6;
  const bitrate = (ver === 3 ? BR1 : BR2)[brI] * 1000;
  const rate = RATES[ver][srI];
  const perFrame = ver === 3 ? 1152 : 576;
  const side = ver === 3 ? (ch !== 3 ? 32 : 17) : (ch !== 3 ? 17 : 9);
  // protection bit 0: a 2-byte CRC follows the header
  const crc = b[off + 1] & 1 ? 0 : 2;
  const x = off + 4 + crc + side;
  // the Xing header may lie past b, and the estimate below would then be wrong
  if (x + 12 > b.length && !whole) return null;
  // frame count: exact even for variable bitrate
  if (x + 12 <= b.length && ['Xing', 'Info'].includes(ascii(b, x, 4)) && (b[x + 7] & 1)) {
    return u32be(b, x + 8) * perFrame / rate;
  }
  return bitrate ? (size - start - off) * 8 / bitrate : 0;
}

async function mp3Seconds(head, size, more) {
  // no tag: the head is all that is read
  if (ascii(head, 0, 3) !== 'ID3') return frameSeconds(head, size, 0, true);
  // ID3 size: 4 bytes of 7 bits
  const start = 10 + (((head[6] & 127) << 21) | ((head[7] & 127) << 14) | ((head[8] & 127) << 7) | (head[9] & 127));
  if (start >= size) return 0;
  // the head may already hold the frame after the tag (a cover picture often makes the tag longer)
  if (head.length > start) {
    const s = frameSeconds(head.subarray(start), size, start, head.length >= size);
    if (s !== null) return s;
  }
  const b = await more(start);
  return frameSeconds(b, size, start, true);
}

/* The file could not be read (server stopped, file locked): unknown length, unlike a file that has none. */
class Unread extends Error {}

/* Length of one recording; read(start, end) gives its bytes. 0 when no length can be read from it, null when the file
   could not be read, so nothing is remembered (files.js load). */
export async function audioSeconds(path, size, read) {
  const bytes = async (start, end) => {
    try {
      return await read(start, end);
    } catch (e) {
      throw new Unread(e.message);
    }
  };
  const name = path.toLowerCase();
  // another format (ogg): the player asks the browser
  if (!name.endsWith('.wav') && !name.endsWith('.mp3')) return 0;
  try {
    const head = await bytes(0, Math.min(size, HEAD));
    if (name.endsWith('.wav')) {
      const s = wavSeconds(head, size);
      return s || size <= HEAD ? s : wavSeconds(await bytes(0, Math.min(size, WAV_HEAD)), size);
    }
    const s = await mp3Seconds(head, size, at => bytes(at, Math.min(size, at + HEAD)));
    // a broken header can give NaN or a negative
    return Number.isFinite(s) && s > 0 ? s : 0;
  } catch (e) {
    return e instanceof Unread ? null : 0;
  }
}
