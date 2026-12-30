/* Packs module folders into module files (.storymod): a ZIP without compression, module.yaml at the top. Its comment
   "storymod" promises local headers without extra fields, so the app finds every file from the central directory alone.
   Files are written one by one, each read whole (up to 2 GiB a file), never the whole archive in memory; past 4 GB of
   archive it is ZIP64. The whole folder is packed, but for files named as hidden or system ones (junkName: a name
   starting with ".", Thumbs.db, desktop.ini). A module whose YAML or interface JSON cannot be read is not packed. The check runs
   first: how many problems it finds is said (node tools/check.mjs lists them), and packing goes on. Exits with 1 if a
   module was not packed. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fsStore, junkName, readPart } from './fs-store.mjs';
import { DATA, PACKED_DIR, isMain, command, stop, outRefusal } from './cli.mjs';
import { load, DataError, readTexts } from '../js/data/files.js';
import { checkAll } from '../js/data/check.js';
import { Modules } from '../js/data/module-set.js';
import {
  MARK, EOCD, EOCD64, LOCATOR64, CENTRAL, LOCAL, MAX32, MAX16, readZip,
} from '../js/data/zip.js';
import { MODULE_ID, MODULE_ID_RULE, isYaml } from '../js/data/values.js';

// ZIP version needed to read an entry: 2.0 for plain entries, 4.5 for ZIP64
const PLAIN = 20;
const ZIP64 = 45;
// flag bit 11: the name is UTF-8
const UTF8 = 0x800;

// zlib.crc32: Node 22.2
const crc32 = b => zlib.crc32(b);

/* The date and time of every entry in the ZIP (DOS) format: 1 January 1980, 00:00. The same files always make the same
   module file, whatever the time zone or the time a file was last saved; nothing reads the times of the entries. */
const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1;

/* The local header of an entry e {name (bytes), crc, size, time, date} and its name: what comes before its data. */
function localHeader(e) {
  const head = Buffer.alloc(30);
  head.writeUInt32LE(LOCAL, 0);
  head.writeUInt16LE(PLAIN, 4);
  head.writeUInt16LE(UTF8, 6);
  // stored: no compression
  head.writeUInt16LE(0, 8);
  head.writeUInt16LE(e.time, 10);
  head.writeUInt16LE(e.date, 12);
  head.writeUInt32LE(e.crc, 14);
  head.writeUInt32LE(e.size, 18);
  head.writeUInt32LE(e.size, 22);
  head.writeUInt16LE(e.name.length, 26);
  return Buffer.concat([head, e.name]);
}

/* The central directory entry of e (as for localHeader, with local: where its local header is), its name and extra
   field. */
function centralEntry(e) {
  // the offset of an entry past 4 GB goes into a ZIP64 extra field
  const far = e.local >= MAX32;
  const extra = Buffer.alloc(far ? 12 : 0);
  if (far) {
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(8, 2);
    extra.writeBigUInt64LE(BigInt(e.local), 4);
  }
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(CENTRAL, 0);
  dir.writeUInt16LE(far ? ZIP64 : PLAIN, 4);
  dir.writeUInt16LE(far ? ZIP64 : PLAIN, 6);
  dir.writeUInt16LE(UTF8, 8);
  dir.writeUInt16LE(0, 10);
  dir.writeUInt16LE(e.time, 12);
  dir.writeUInt16LE(e.date, 14);
  dir.writeUInt32LE(e.crc, 16);
  dir.writeUInt32LE(e.size, 20);
  dir.writeUInt32LE(e.size, 24);
  dir.writeUInt16LE(e.name.length, 28);
  dir.writeUInt16LE(extra.length, 30);
  dir.writeUInt32LE(far ? MAX32 : e.local, 42);
  return Buffer.concat([dir, e.name, extra]);
}

/* The ZIP64 end record and its locator, for an archive of count entries whose directory of size bytes starts at
   start; at is where the end record goes. */
function zip64End(count, size, start, at) {
  const end64 = Buffer.alloc(56);
  end64.writeUInt32LE(EOCD64, 0);
  end64.writeBigUInt64LE(44n, 4);
  end64.writeUInt16LE(ZIP64, 12);
  end64.writeUInt16LE(ZIP64, 14);
  end64.writeBigUInt64LE(BigInt(count), 24);
  end64.writeBigUInt64LE(BigInt(count), 32);
  end64.writeBigUInt64LE(BigInt(size), 40);
  end64.writeBigUInt64LE(BigInt(start), 48);
  const loc = Buffer.alloc(20);
  loc.writeUInt32LE(LOCATOR64, 0);
  loc.writeBigUInt64LE(BigInt(at), 8);
  loc.writeUInt32LE(1, 16);
  return Buffer.concat([end64, loc]);
}

/* The end records of the archive (as for zip64End): the ZIP64 ones when a value does not fit, then the end of the
   central directory with the mark as its comment. */
function endRecords(count, size, start, at) {
  const big = start >= MAX32 || size >= MAX32 || count >= MAX16;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(Math.min(count, MAX16), 8);
  end.writeUInt16LE(Math.min(count, MAX16), 10);
  end.writeUInt32LE(Math.min(size, MAX32), 12);
  end.writeUInt32LE(Math.min(start, MAX32), 16);
  // the mark tells the reader that the local headers have no extra fields: it need not read them
  const comment = Buffer.from(MARK, 'ascii');
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...(big ? [zip64End(count, size, start, at)] : []), end, comment]);
}

/* Write a ZIP archive of files [{name, full}] (stored, UTF-8 names) into out; returns its size. */
function writeZip(out, files) {
  const fd = fs.openSync(out, 'w');
  const central = [];
  let at = 0;
  // writeSync may write less than it is given: the rest is written until none is left
  const put = b => {
    for (let done = 0; done < b.length;) done += fs.writeSync(fd, b, done);
    at += b.length;
  };
  try {
    for (const f of files) {
      // read whole: node reads a file of up to 2 GiB so, a larger one stops the packing of its module
      const data = fs.readFileSync(f.full);
      const e = { name: Buffer.from(f.name, 'utf8'), crc: crc32(data), size: data.length, local: at, time: DOS_TIME, date: DOS_DATE };
      central.push(e);
      put(localHeader(e));
      put(data);
    }
    const start = at;
    for (const e of central) put(centralEntry(e));
    put(endRecords(central.length, at - start, start, at));
  } finally {
    fs.closeSync(fd);
  }
  return at;
}

/* The files of module folder id, [{name, full, size}] with module.yaml first: the whole folder, also what the app
   does not read (an author's notes, a picture in another format); files named as hidden or system ones are left out, and links and
   junctions, each named in a line. The same list is checked and packed. */
function moduleFiles(data, id) {
  const dir = path.join(data, id);
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (junkName(e.name)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (e.isFile()) out.push({ name: r, full: path.join(d, e.name), size: fs.statSync(path.join(d, e.name)).size });
      else if (e.isSymbolicLink()) console.log(`not packed, a link or junction: ${id}/${r}`);
    }
  };
  walk(dir, '');
  return out.sort((a, b) => (a.name === 'module.yaml' ? -1 : b.name === 'module.yaml' ? 1 : a.name < b.name ? -1 : 1));
}

/* A file as readZip reads it (size, slice → arrayBuffer), through the open file fd of that size. A Blob of the file
   (fs.openAsBlob) would keep it open on Windows after the reading, and the module file could not be replaced. */
function fileView(fd, size) {
  const part = (start, end) => ({
    async arrayBuffer() {
      const b = readPart(fd, start, end);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
    },
  });
  return { size, slice: (start = 0, end = size) => part(Math.max(0, start), Math.min(size, end)) };
}

/* Whether the module file out already holds exactly the files: the same names and sizes, none changed after it was
   written, and the same bytes (the CRC-32 the archive holds for each: a file put back from a backup keeps an old time
   and may keep its size). A module file that cannot be read is not up to date. */
async function upToDate(out, files) {
  try {
    return await sameFiles(out, files);
  } catch (e) {
    // a file gone, locked or unreadable since it was listed: packed again, where its error is said for this module only
    return false;
  }
}

async function sameFiles(out, files) {
  if (!fs.existsSync(out)) return false;
  const made = fs.statSync(out).mtimeMs;
  const stats = files.map(f => fs.statSync(f.full));
  if (stats.some(st => st.mtimeMs > made)) return false;
  let zip;
  const fd = fs.openSync(out, 'r');
  try {
    zip = await readZip(fileView(fd, fs.fstatSync(fd).size));
  } finally {
    fs.closeSync(fd);
  }
  if (zip.size !== files.length) return false;
  if (!files.every((f, i) => zip.has(f.name) && zip.get(f.name).size === stats[i].size)) return false;
  // the bytes last: each file is read whole, one at a time
  return files.every(f => crc32(fs.readFileSync(f.full)) === zip.get(f.name).crc);
}

/* How many problems the check finds in the modules of data (node tools/check.mjs lists them). */
export async function problemCount(data) {
  const files = await load(fsStore(data));
  const r = checkAll(files);
  const count = kinds => Object.values(kinds).flat().length;
  // a part that cannot be read counts as one problem
  let n = r.broken.length + count(r.modules || {});
  for (const v of Object.values(r.games)) n += v.error ? 0 : count(v.out) + v.warnings.length;
  // nothing can be shown without a universe or without a game: the check counts each as a problem too
  // (a module.yaml that cannot be read is already counted, and may be why there is no game)
  if (!r.broken.length && (!Object.keys(new Modules(files).universes()).length || !Object.keys(r.games).length)) n += 1;
  return n;
}

/* Why the module folder id cannot be packed, or null; packed: the files that go into its module file (moduleFiles). */
async function problem(id, data, packed) {
  if (!MODULE_ID.test(id)) return `${id}: ${MODULE_ID_RULE}`;
  // the files that are packed, with paths as in the app (<id>/...), so the interface JSON is read and checked too; only
  // the texts are read: the length of a recording says nothing about them
  const own = packed.map(f => ({ path: `${id}/${f.name}`, size: f.size }));
  const files = await load(fsStore(data), p => isYaml(p) || p.toLowerCase().endsWith('.json'), own);
  let info;
  try {
    info = files.yaml(`${id}/module.yaml`);
    readTexts(files, files.sizes.keys());
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    return e.message;
  }
  if (info === null || info === undefined) return `${id}/module.yaml is empty`;
  if (typeof info !== 'object' || Array.isArray(info)) return `${id}/module.yaml must be a set of keys (id, kind, …)`;
  if (info.id !== id) return `${id}/module.yaml: id is "${info.id}", but the folder is ${id}`;
  if (typeof info.kind !== 'string' || !info.kind) return `${id}/module.yaml: no kind`;
  return null;
}

/* Pack the modules ids from the folder data (by default data/ in the app) into outDir; a module whose module file is up
   to date is left as it is, unless force. Returns the ids that were not packed. */
export async function pack(ids, outDir, data = DATA, { force = false } = {}) {
  // the folders made for the module files, the topmost first: none of them is left behind empty
  const made = [];
  for (let d = outDir; !fs.existsSync(d) && path.dirname(d) !== d; d = path.dirname(d)) made.unshift(d);
  fs.mkdirSync(outDir, { recursive: true });
  const failed = [];
  for (const id of ids) {
    let why;
    let files = [];
    try {
      // a folder is listed only under a name a module may have
      if (MODULE_ID.test(id)) files = moduleFiles(data, id);
      why = await problem(id, data, files);
    } catch (e) {
      // a file that cannot be read at all (too large, locked): this module is not packed, the others are
      why = `${id}: ${e.message}`;
    }
    if (why) {
      console.log(`not packed: ${why}`);
      failed.push(id);
      continue;
    }
    const out = path.join(outDir, id + '.storymod');
    if (!force && await upToDate(out, files)) {
      console.log(`${id}.storymod: up to date, ${files.length} files`);
      continue;
    }
    // a half-written file never takes the place of a good one
    const part = out + '.part';
    const t = Date.now();
    let size;
    try {
      size = writeZip(part, files);
      fs.renameSync(part, out);
    } catch (e) {
      // a file that cannot be read (over 2 GB, locked, gone): this module is not packed, the next ones are
      fs.rmSync(part, { force: true });
      console.log(`not packed: ${id}: ${e.message}`);
      failed.push(id);
      continue;
    }
    console.log(`${id}.storymod: ${files.length} files, ${(size / 1e6).toFixed(1)} MB, ${Date.now() - t} ms`);
  }
  // nothing was packed: the folders made for it are not left empty
  for (const d of made.reverse()) {
    if (!fs.readdirSync(d).length) fs.rmdirSync(d);
  }
  return failed;
}

if (isMain(import.meta.url)) {
  const given = command('node tools/pack.mjs [module ...] [--out <folder>] [--force]', { out: true, flags: ['--force'], words: true });
  const data = DATA;
  const outDir = given.out ? path.resolve(given.out) : PACKED_DIR;
  const refused = outRefusal(outDir, 'the module files');
  if (refused) stop(refused);
  const named = given.rest;
  const all = fs.readdirSync(data, { withFileTypes: true })
    .filter(e => e.isDirectory() && fs.existsSync(path.join(data, e.name, 'module.yaml')))
    .map(e => e.name)
    .sort();
  const unknown = named.filter(x => !all.includes(x));
  if (unknown.length) stop(`no module folder in ${data}: ${unknown.join(', ')}`);
  if (!named.length && !all.length) stop(`no module folders (with module.yaml) in ${data}: nothing to pack`);
  const problems = await problemCount(data);
  if (problems) console.log(`the check finds ${problems} problems in the modules (node tools/check.mjs lists them); packing all the same`);
  if (fs.existsSync(outDir) && !fs.statSync(outDir).isDirectory()) stop(`--out ${outDir} is a file: name a folder for the module files`);
  const asked = named.length ? named : all;
  const failed = await pack(asked, outDir, data, { force: given.flags.has('--force') });
  if (failed.length < asked.length) console.log(`module files are in ${outDir}`);
  process.exit(failed.length ? 1 : 0);
}
