/* Reading module files: how many at a time, YAML and its rules, broken files, odd names, the length of a recording
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, DataError, plainValues, inTurns } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { Modules } from '../js/data/module-set.js';
import { rules } from '../js/data/rules.js';
import { check } from '../js/data/check.js';
import { status } from '../js/data/status.js';
import { audioSeconds } from '../js/data/audio.js';
import { memStore, CORE_MODULE, TALE, enc, problems } from './helpers.mjs';

test('loading reads at most 32 files at a time, and every file is read', async () => {
  const files = {};
  for (let i = 0; i < 500; i++) files[`m/t${i}.yaml`] = `a: ${i}\n`;
  const store = memStore(files);
  let open = 0;
  let most = 0;
  const read = store.read;
  store.read = async (...a) => {
    open++;
    most = Math.max(most, open);
    await new Promise(r => setTimeout(r, 1));
    open--;
    return read(...a);
  };
  const f = await load(store);
  assert.ok(most <= 32 && most > 1, String(most));
  assert.equal(f.yaml('m/t499.yaml').a, 499);
});

test('after the first error no more items are started; at least one runs at a time', async () => {
  const started = [];
  const items = Array.from({ length: 100 }, (_, i) => i);
  await assert.rejects(inTurns(items, 4, async i => {
    started.push(i);
    await new Promise(r => setTimeout(r, 1));
    if (i === 5) throw new Error('broken');
  }), /broken/);
  assert.ok(started.length < 20, String(started.length));
  const seen = [];
  await inTurns([1, 2, 3], 0, async i => {
    seen.push(i);
  });
  assert.deepEqual(seen, [1, 2, 3]);
});

test('a broken file is reported with its name and the place of the error', async () => {
  const f = await load(memStore({
    'm/bad.yaml': 'A:\n  lines: [\n',
    'm/ui/bad.json': '{\n "a": 1,\n}\n',
    // saved in a Windows code page instead of UTF-8
    'm/cp.yaml': new Uint8Array([...enc.encode('title: '), 0xd1, 0xe5, 0xe2, 0xe5, 0xf0, 10]),
    'm/empty.yaml': '# only a comment\n',
  }));
  assert.throws(() => f.yaml('m/bad.yaml'), e => e instanceof DataError && e.path === 'm/bad.yaml' && /^m\/bad\.yaml, line \d+, column \d+: /.test(e.message));
  assert.throws(() => f.json('m/ui/bad.json'), e => e instanceof DataError && e.path === 'm/ui/bad.json' && /^m\/ui\/bad\.json, line \d+, column \d+: /.test(e.message));
  assert.throws(() => f.yaml('m/cp.yaml'), e => e instanceof DataError && e.message.startsWith('m/cp.yaml: the file is not in UTF-8'));
  assert.deepEqual(f.yaml('m/empty.yaml', {}), {});
  assert.equal(f.yaml('m/missing.yaml', 'default'), 'default');
});

test('module values like "constructor" or "__proto__" stay plain names', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'a_core/module.yaml': 'id: a_core\nkind: game\nuniverse: story\ngame: constructor\n',
    'b_en/module.yaml': 'id: b_en\nkind: lang\ngame: __proto__\nlang: toString\n',
  }));
  const mods = new Modules(f);
  const games = mods.games();
  // "constructor" is a plain game ID; "__proto__" is not a game ID and "toString" not a language code
  assert.deepEqual(Object.keys(games), ['constructor']);
  assert.equal(mods.modules().b_en.game, null);
  assert.equal(mods.modules().b_en.lang, null);
  assert.equal(games.toString, undefined);
  // and nothing of it was written into what every object inherits
  assert.equal({}.core, undefined);
  assert.equal({}.langs, undefined);
  // the status takes such modules too: it names the game by its odd ID
  assert.ok(JSON.stringify(status(mods.modules())).includes('constructor'));
});

test('YAML 1.2 rules: yes, no, on, off and times stay texts, a date is a text, only true and false are yes/no', async () => {
  const f = await load(memStore({
    'm/a.yaml': 'a: no\nb: yes\nc: off\nd: 10:30\ne: 2024-01-01\nf: true\ng: 12\nh: Norway\n',
    'no_en/module.yaml': 'id: no_en\nkind: lang\ngame: no\nlang: no\n',
  }));
  assert.deepEqual(f.yaml('m/a.yaml'), { a: 'no', b: 'yes', c: 'off', d: '10:30', e: '2024-01-01', f: true, g: 12, h: 'Norway' });
  // "no" is a plain game ID and language code
  const m = new Modules(f).modules().no_en;
  assert.deepEqual([m.game, m.lang], ['no', 'no']);
});

test('module YAML: no anchors or aliases, and the texts of a language module are written in quotes', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/phrases/narrator.yaml': 'narrator:\n  a_01: "Quoted"\n  a_02: He said # the rest is lost\n  a_03: 0x10\n',
  }));
  const aliased = await load(memStore({ 'story_core/scene.yaml': 'frame: &f {safe_margin: 64}\ntextbox: *f\n' }));
  assert.throws(() => aliased.yaml('story_core/scene.yaml'), /story_core\/scene\.yaml, line \d+, column \d+: aliases \(\*name\) are not used in module files/);
  const notes = check(f, 'g').typos.join('\n');
  assert.ok(notes.includes('g_en/phrases/narrator.yaml, line 3: write the text in quotes: "He said"'), notes);
  assert.ok(notes.includes('g_en/phrases/narrator.yaml, line 4: write the text in quotes: "0x10"'), notes);
  assert.ok(!notes.includes('"Quoted"'), notes);
});

test('the values written without quotes: map values and list items, not keys, not empty values', () => {
  const found = plainValues('a: "One"\nb: two # c\nc: {d: 1e3, e: "x"}\nf: [g, "h"]\ng:\nh: [{i: j}]\n');
  assert.deepEqual(found.map(v => [v.line, v.text]), [[2, 'two'], [3, '1e3'], [4, 'g'], [6, 'j']]);
});

test('a broken YAML file the build does not read stops the check with its place, as a DataError', async () => {
  assert.deepEqual(await problems(TALE), []);
  const files = await load(memStore({ ...TALE, 'tale_en/notes/old.yaml': 'a: "one"\nb: [1, 2\n' }));
  // the build itself ignores the file
  build(files, 'tale');
  assert.throws(() => check(files, 'tale'), e => e instanceof DataError && /^tale_en\/notes\/old\.yaml, line \d+, column \d+: /.test(e.message));
});

test('an mp3 frame with a CRC: the Xing tag lies two bytes further', async () => {
  // MPEG 1 layer III, protection bit 0, 128 kbit/s, 44100 Hz, stereo; a CRC, the side info, then Xing with a frame count
  const b = new Uint8Array(2000);
  b.set([0xff, 0xfa, 0x90, 0x00]);
  b.set([...enc.encode('Xing'), 0, 0, 0, 1, 0, 0, 0, 100], 4 + 2 + 32);
  const read = async (start, end) => b.subarray(start, end);
  assert.equal(await audioSeconds('a.mp3', b.length, read), 100 * 1152 / 44100);
});
