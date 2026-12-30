/* The ZIP reader of module files (js/data/zip.js): what it reads, what it refuses, its limits (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, readEntry, ZipError, MARK, MAX_UNPACKED, MAX_UNPACKED_TOTAL, verify, crcStart, crcUpdate, crcEnd } from '../js/data/zip.js';
import { openArchive } from '../js/data/archive.js';
import { zip, zip64, patchEntry, crc32 } from './zip-fixture.mjs';
import { enc } from './helpers.mjs';

test('stored and deflated entries, whole and in parts', async () => {
  const text = 'line one\nline two\n'.repeat(50);
  const blob = zip({ 'a/x.txt': text, 'a/y.txt': text, 'a/': '' }, { deflate: ['a/y.txt'] });
  const z = await readZip(blob);
  assert.deepEqual([...z.keys()], ['a/x.txt', 'a/y.txt']);
  const dec = b => new TextDecoder().decode(b);
  assert.equal(dec(await readEntry(blob, z.get('a/x.txt'))), text);
  assert.equal(dec(await readEntry(blob, z.get('a/y.txt'))), text);
  assert.equal(dec(await readEntry(blob, z.get('a/x.txt'), 5, 8)), 'one');
  assert.equal(dec(await readEntry(blob, z.get('a/y.txt'), 5, 8)), 'one');
});

test('a part asked for outside an entry is cut to the entry: never a byte before it or after it', async () => {
  const blob = zip({ 'pre.txt': 'BEFORE', 'a.txt': 'hello', 'b.txt': 'hello' }, { deflate: ['b.txt'] });
  const z = await readZip(blob);
  const dec = b => new TextDecoder().decode(b);
  for (const name of ['a.txt', 'b.txt']) {
    const e = z.get(name);
    assert.equal(dec(await readEntry(blob, e, -2, 3)), 'hel', name);
    assert.equal(dec(await readEntry(blob, e, 2, 999)), 'llo', name);
    assert.equal(dec(await readEntry(blob, e, 9, 12)), '', name);
    assert.equal(dec(await readEntry(blob, e, 3, 1)), '', name);
  }
});

test('the signature of the end record inside the archive comment does not pass for the record', async () => {
  const blob = zip({ 'a.txt': 'hello' }, { comment: 'made with PK\x05\x06 in the note, and more after it' });
  const z = await readZip(blob);
  assert.deepEqual([...z.keys()], ['a.txt']);
  assert.equal(new TextDecoder().decode(await readEntry(blob, z.get('a.txt'))), 'hello');
});

test('backslash folder separators are read as paths in an archive made on Windows, refused from Unix', async () => {
  const files = { 'mod\\module.yaml': 'id: mod', 'mod\\ui\\en.json': '{}' };
  const z = await readZip(zip(files, { host: 0 }));
  assert.deepEqual([...z.keys()], ['mod/module.yaml', 'mod/ui/en.json']);
  await assert.rejects(readZip(zip(files, { host: 3 })), /unsafe file name/);
  // steps up stay refused with either separator
  await assert.rejects(readZip(zip({ 'mod\\..\\..\\evil.txt': 'x' }, { host: 0 })), /unsafe file name/);
  await assert.rejects(readZip(zip({ '\\evil.txt': 'x' }, { host: 0 })), /unsafe file name/);
  await assert.rejects(readZip(zip({ 'c:\\evil.txt': 'x' }, { host: 0 })), /unsafe file name/);
});

test('a name that appears twice in an archive, or a path with an empty folder name, is refused', async () => {
  // in a Windows archive mod\module.yaml and mod/module.yaml are one name
  await assert.rejects(readZip(zip({ 'mod\\module.yaml': 'id: mod', 'mod/module.yaml': 'id: other' }, { host: 0 })), /mod\/module.yaml appears twice/);
  await assert.rejects(readZip(zip({ 'mod//x.yaml': 'a: 1' }, { host: 3 })), /unsafe file name/);
  await assert.rejects(readZip(zip({ 'mod\\\\x.yaml': 'a: 1' }, { host: 0 })), /unsafe file name/);
});

test('what is not a usable archive is refused with the reason', async () => {
  await assert.rejects(readZip(new Blob([enc.encode('just text')])), e => e instanceof ZipError && e.message === 'not a ZIP archive');
  await assert.rejects(readZip(zip({ '../evil.txt': 'x' })), /unsafe file name/);
  await assert.rejects(readZip(zip({ 'a.txt': 'x' }, { flags: 1 })), /encrypted/);
  const cut = await zip({ 'a.txt': 'x'.repeat(100) }).arrayBuffer();
  await assert.rejects(readZip(new Blob([new Uint8Array(cut).subarray(0, 60)])), e => e instanceof ZipError && e.message === 'not a ZIP archive');
});

/* blob as readZip sees it, with the 30-byte local headers it reads counted in headers. */
function counted(blob) {
  const spy = { size: blob.size, headers: 0 };
  spy.slice = (start, end) => {
    if (end - start === 30) spy.headers++;
    return blob.slice(start, end);
  };
  return spy;
}

test('the packer mark skips local headers: only the first and the last are read; a false mark does not mislead the reader', async () => {
  const files = { 'a/v.txt': 'zero', 'a/w.txt': 'one', 'a/x.txt': 'first file', 'a/y.txt': 'second', 'a/z.txt': 'last' };
  const want = Object.values(files);
  // [options, local headers read]: unmarked, marked, marked but with local extra fields (the first fails the check,
  // then all five are read)
  for (const [opts, headers] of [[{}, 5], [{ comment: MARK }, 2], [{ comment: MARK, localExtra: 4 }, 6], [{ localExtra: 4 }, 5]]) {
    const blob = zip(files, opts);
    const spy = counted(blob);
    const z = await readZip(spy);
    assert.equal(spy.headers, headers, JSON.stringify(opts));
    const text = await Promise.all([...z.values()].map(async e => new TextDecoder().decode(await readEntry(blob, e))));
    assert.deepEqual(text, want, JSON.stringify(opts));
  }
});

test('archives made to exhaust memory are refused before they do', async t => {
  const yaml = 'id: bomb_en\nkind: lang\ngame: bomb\nlang: en\n';
  // 17 MB of one letter, a few KB compressed: over the 16 MB text file limit (MAX_TEXT in js/data/archive.js, not
  // exported); compressed once and reused below
  const big = new Uint8Array(17 * 1024 * 1024).fill(0x61);
  await t.test('honest about its size, but a text file that big is not a module', async () => {
    await assert.rejects(openArchive(zip({ 'module.yaml': yaml, 'cast.yaml': big }, { deflate: ['cast.yaml'] })), /cast\.yaml: a text file over 16 MB/);
  });
  await t.test('lies about its size: opening stops at the stated size', async () => {
    const liar = zip({ 'module.yaml': big }, { deflate: ['module.yaml'], claim: { 'module.yaml': 100 } });
    await assert.rejects(openArchive(liar), /unpacks to more than the archive states/);
  });
  await t.test('lies about its size: reading stops at the stated size', async () => {
    const lying = zip({ 'a.txt': big }, { deflate: ['a.txt'], claim: { 'a.txt': 1000 } });
    await assert.rejects(readEntry(lying, (await readZip(lying)).get('a.txt')), /unpacks to more than the archive states/);
  });
  await t.test('claims more files than are there', async () => {
    await assert.rejects(readZip(zip({ 'a.txt': 'x' }, { count: 0xfffe })), /broken archive directory/);
  });
  await t.test('a compressed file stated as larger than what may be unpacked at all', async () => {
    const huge = zip({ 'a.bin': 'x' }, { deflate: ['a.bin'], claim: { 'a.bin': MAX_UNPACKED + 1 } });
    await assert.rejects(readEntry(huge, (await readZip(huge)).get('a.bin')), /too large to unpack/);
  });
  await t.test('entries that share their bytes (one packed block read many times over): refused', async () => {
    const two = zip({ 'a.txt': 'hello', 'b.txt': 'world' }, { deflate: ['a.txt', 'b.txt'] });
    // the second entry points at the first one's header and data
    const shared = await patchEntry(two, 1, (v, at) => v.setUint32(at + 42, 0, true));
    await assert.rejects(readZip(shared), e => e instanceof ZipError && /bytes are shared/.test(e.message));
    // the packer mark does not skip the check
    const marked = await patchEntry(zip({ 'a.txt': 'hello', 'b.txt': 'world' }, { comment: MARK }), 1, (v, at) => v.setUint32(at + 42, 0, true));
    await assert.rejects(readZip(marked), /bytes are shared/);
  });
  await t.test('compressed files stated to unpack to more than MAX_UNPACKED_TOTAL together: refused before any is read', async () => {
    const files = Object.fromEntries([1, 2, 3, 4, 5].map(i => [`p${i}.bin`, 'x']));
    const claim = Object.fromEntries(Object.keys(files).map(n => [n, MAX_UNPACKED_TOTAL / 4]));
    await assert.rejects(readZip(zip(files, { deflate: Object.keys(files), claim })), /unpack to more than 256 MB together/);
  });
  await t.test('lengths and offsets that point past the directory or the file: a ZipError, never a RangeError', async () => {
    const one = zip({ 'a.txt': 'x', 'b.txt': 'y' });
    // the extra field of the first entry runs past the directory
    const extra = await patchEntry(one, 0, (v, at) => v.setUint16(at + 30, 0xfff0, true));
    await assert.rejects(readZip(extra), e => e instanceof ZipError && /broken archive directory/.test(e.message));
    // the comment of the last entry runs past the directory
    const comment = await patchEntry(one, 1, (v, at) => v.setUint16(at + 32, 200, true));
    await assert.rejects(readZip(comment), e => e instanceof ZipError);
    // a ZIP64 field too short for its value: the extra field is the 4 bytes after the name "a.txt"
    const short = await patchEntry(one, 0, (v, at) => {
      v.setUint32(at + 24, 0xffffffff, true);
      v.setUint16(at + 30, 4, true);
      v.setUint16(at + 46 + 5, 1, true);
      v.setUint16(at + 46 + 5 + 2, 0, true);
    });
    await assert.rejects(readZip(short), e => e instanceof ZipError);
    // a ZIP64 locator pointing past the end of the file, before an end record that refers to it
    const b = new Uint8Array(await one.arrayBuffer());
    const end = b.length - 22;
    const loc = new Uint8Array(20);
    const lv = new DataView(loc.buffer);
    lv.setUint32(0, 0x07064b50, true);
    lv.setUint32(8, 0x7fffffff, true);
    const z64 = new Uint8Array(b.length + 20);
    z64.set(b.subarray(0, end));
    z64.set(loc, end);
    z64.set(b.subarray(end), end + 20);
    // the file count that sends the reader to the ZIP64 record
    new DataView(z64.buffer).setUint16(end + 20 + 10, 0xffff, true);
    await assert.rejects(readZip(new Blob([z64])), e => e instanceof ZipError && /ZIP64/.test(e.message));
  });
  await t.test('many text files, each under the limit, over 64 MB together: refused before any of them is read', async () => {
    const parts = Object.fromEntries([1, 2, 3, 4, 5].map(i => [`p${i}.yaml`, 'x']));
    const claim = Object.fromEntries(Object.keys(parts).map(n => [n, 15 * 1024 * 1024]));
    const many = zip({ 'module.yaml': yaml, ...parts }, { deflate: Object.keys(parts), claim });
    await assert.rejects(openArchive(many), /text files of the module are over 64 MB together/);
  });
});

test('a ZIP64 archive is read: the number of files, the directory and the offsets come from its 64-bit records', async () => {
  const files = { 'module.yaml': 'id: big_en\nkind: lang\ngame: big\nlang: en\n', 'cast.yaml': 'a: {name: A}\n', 'phrases/a.yaml': 'a: {x: "Y"}\n' };
  const blob = zip64(files);
  const z = await readZip(blob);
  assert.deepEqual([...z.keys()], Object.keys(files));
  for (const [name, text] of Object.entries(files)) {
    assert.equal(z.get(name).size, enc.encode(text).length, name);
    assert.equal(new TextDecoder().decode(await readEntry(blob, z.get(name))), text, name);
  }
  // every file is intact and the archive opens as a module
  await verify(blob, z);
  const a = await openArchive(blob);
  assert.equal(a.id, 'big_en');
  assert.equal(new TextDecoder().decode(await a.store.read('big_en/phrases/a.yaml')), files['phrases/a.yaml']);
  a.close();
});

test('the CRC-32 of zip.js is the one of zlib, also carried over parts', () => {
  for (const n of [0, 1, 7, 8, 9, 63, 64, 1000, 65537]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);
    assert.equal(crcEnd(crcUpdate(crcStart, b)), crc32(b), `${n} bytes`);
    const half = crcUpdate(crcUpdate(crcStart, b.subarray(0, n >> 1)), b.subarray(n >> 1));
    assert.equal(crcEnd(half), crc32(b), `${n} bytes in two parts`);
  }
});
