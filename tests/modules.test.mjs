/* Module files (.storymod): opening and trying a module, folders and module files together, the module list and the
   browser storage (node --test). The ZIP reader itself: zip.test.mjs; the packer: tools.test.mjs. Real recordings are
   tested by the studio. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, readWithout } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { Modules } from '../js/data/module-set.js';
import { readZip, readEntry, ZipError, verify } from '../js/data/zip.js';
import { openArchive } from '../js/data/archive.js';
import { combine, examine, RefusedError } from '../js/data/sources.js';
import { status } from '../js/data/status.js';
import { actions, connect } from '../js/actions.js';
import { hush, memFolders, memStore, CORE_MODULE, TALE, enc } from './helpers.mjs';
import { zip } from './zip-fixture.mjs';

/* examine() of sources.js on the module file blob. */
async function tryFile(blob, current, options) {
  return examine(await openArchive(blob), current, options);
}

/* What the report of add() from modules.js says when it refuses the file blob. */
async function refusal(blob, current) {
  const { add } = await import('../js/modules.js');
  const out = await add([new File([blob], 'picked.storymod')], current, () => {});
  return out[0].refused;
}

const MODULE = 'id: test_en\nkind: lang\ngame: test\nlang: en\n';

test('a compressed file whose bytes cannot be unpacked is a damaged archive: refused with the name of the file', async () => {
  const text = 'a: {name: Anwen}\n'.repeat(200);
  const good = zip({ 'module.yaml': MODULE, 'cast.yaml': text }, { deflate: ['cast.yaml'] });
  // overwrite the first packed bytes of cast.yaml, right after its local header and name
  const bytes = new Uint8Array(await good.arrayBuffer());
  const at = new TextDecoder('latin1').decode(bytes).indexOf('cast.yaml') + 'cast.yaml'.length;
  bytes.fill(0xff, at, at + 4);
  const bad = new Blob([bytes]);
  const z = await readZip(bad);
  await assert.rejects(readEntry(bad, z.get('cast.yaml')), e => e instanceof ZipError && /damaged/.test(e.message));
  await assert.rejects(verify(bad, z), e => e instanceof ZipError && /^cast\.yaml: the file is damaged/.test(e.message));
  await assert.rejects(tryFile(bad, combine(null, [])), e => e instanceof RefusedError && /^cast\.yaml: the file is damaged/.test(e.message));
});

test('a module file: ID from module.yaml, files under <id>/, also when packed with its folder', async () => {
  for (const prefix of ['', 'some_folder/']) {
    const a = await openArchive(zip({ [prefix + 'module.yaml']: MODULE, [prefix + 'images/x.png']: new Uint8Array([1, 2, 3]) }));
    assert.equal(a.id, 'test_en');
    assert.deepEqual((await a.store.list()).map(f => f.path).sort(), ['test_en/images/x.png', 'test_en/module.yaml']);
    assert.deepEqual([...await a.store.read('test_en/images/x.png')], [1, 2, 3]);
    assert.match(a.url('test_en/images/x.png'), /^blob:/);
    a.close();
  }
});

test('a module file without module.yaml, ID, or with compressed pictures is refused', async () => {
  await assert.rejects(openArchive(zip({ 'a/x.yaml': 'a: 1', 'b/y.yaml': 'b: 1' })), /no module\.yaml/);
  await assert.rejects(openArchive(zip({ 'module.yaml': 'kind: lang' })), /has no usable id: a module ID starts with a-z/);
  await assert.rejects(openArchive(zip({ 'module.yaml': 'id: Bad-Id' })), /has no usable id: a module ID starts with a-z/);
  await assert.rejects(openArchive(zip({ 'module.yaml': 'id: [' })), /module\.yaml, line \d+/);
  const png = zip({ 'module.yaml': MODULE, 'images/x.png': new Uint8Array(100) }, { deflate: ['images/x.png'] });
  await assert.rejects(openArchive(png), /no compression.*node tools\/pack\.mjs/);
});

test('an archive made by the macOS Finder opens: __MACOSX/, .DS_Store and ._ files are left out, as are hidden and system files', async () => {
  const files = {
    'mod/module.yaml': MODULE,
    'mod/cast.yaml': 'a: 1\n',
    'mod/.DS_Store': 'x',
    'mod/.git/config': 'x',
    'mod/images/.notes.txt': 'x',
    'mod/images/Thumbs.db': 'x',
    'mod/desktop.ini': 'x',
    '__MACOSX/mod/._module.yaml': 'x',
    '__MACOSX/mod/._cast.yaml': 'x',
    '.DS_Store': 'x',
  };
  const a = await openArchive(zip(files));
  const paths = (await a.store.list()).map(x => x.path).sort();
  assert.deepEqual(paths, ['test_en/cast.yaml', 'test_en/module.yaml']);
  a.close();
  // without Finder's files there must still be one top folder
  await assert.rejects(openArchive(zip({ 'mod/module.yaml': MODULE, 'other/x.yaml': 'a: 1' })), /no module\.yaml/);
});

/* The small game of the helpers (TALE) without the modules named, as module folders. */
const taleFolders = (...without) => memFolders(Object.fromEntries(Object.entries(TALE).filter(([p]) => !without.includes(p.split('/')[0]))));

/* A module of that game as the files of a module file: {path in the module: text}. */
const taleModule = id => Object.fromEntries(Object.entries(TALE).filter(([p]) => p.startsWith(id + '/')).map(([p, v]) => [p.slice(id.length + 1), v]));

test('a game from a module file is the same as from its folder', async () => {
  const archive = await openArchive(zip(taleModule('tale_en')));
  const both = combine(await taleFolders('tale_en'), [archive]);
  const fromArchive = build(await load(both.store), 'tale');
  const fromFolders = build(await load(memStore(TALE)), 'tale');
  assert.ok(fromFolders.scenes[0].lines[0].text.en);
  // only the build time differs
  assert.deepEqual({ ...fromArchive, built: '' }, { ...fromFolders, built: '' });
  // a text comes from the module file, a picture from its folder
  assert.match(both.url('tale_en/cast.yaml'), /^blob:/);
  assert.equal(both.url('tale_core/images/bg/hall.png'), 'data/tale_core/images/bg/hall.png');
  archive.close();
});

test('a module folder wins over a module file with the same ID', async () => {
  const archive = await openArchive(zip(taleModule('tale_en')));
  const both = combine(await taleFolders(), [archive]);
  assert.deepEqual(both.shadowed, ['tale_en']);
  assert.deepEqual(both.archives, []);
  archive.close();
});

const current = async () => combine(await taleFolders(), []);
const legend = (extra = {}) => zip({
  'module.yaml': 'id: legend_en\nkind: lang\ngame: legend\nlang: en\nrequires:\n- legend_core\n',
  'campaign.yaml': 'title: Legend\n',
  ...extra,
});

test('a good module is added; problems it brings are warnings', async () => {
  const r = await tryFile(legend(), await current());
  assert.equal(r.archive.id, 'legend_en');
  assert.equal(r.replaces, null);
  assert.deepEqual(r.warnings, [
    'modules: IDs and links: module legend_en requires module legend_core, which is not added',
    'legend: typos: legend_en/campaign.yaml, line 1: write the text in quotes: "Legend" (without them it may be read as a number, or end at a #)',
    'legend: IDs and links: module legend_core is not added: the game has no scenes, its texts are not checked',
  ]);
  r.archive.close();
  const needs = await tryFile(zip({ 'module.yaml': 'id: lonely_en\nkind: lang\ngame: lonely\nlang: en\nrequires:\n- lonely_core\n' }),
    await current());
  // the needed module goes to the user; the check's notes go to the author details, each once: the game's, and the
  // shared check's (run once, not once per game)
  assert.deepEqual(needs.needs, ['lonely_core']);
  assert.deepEqual(needs.warnings.filter(x => /lonely_core/.test(x)), [
    'modules: IDs and links: module lonely_en requires module lonely_core, which is not added',
    'lonely: IDs and links: module lonely_core is not added: the game has no scenes, its texts are not checked',
  ]);
  needs.archive.close();
});

/* module.yaml files like the real ones: two games, one without texts. */
const SET = {
  ...CORE_MODULE,
  'story_ru/module.yaml': 'id: story_ru\nkind: ui\nlang: ru\n',
  'legend_core/module.yaml': 'id: legend_core\nkind: game\nuniverse: story\ngame: legend\n',
  'saga_core/module.yaml': 'id: saga_core\nkind: game\nuniverse: story\ngame: saga\n',
  'saga_en/module.yaml': 'id: saga_en\nkind: lang\ngame: saga\nlang: en\n',
  'saga_ru/module.yaml': 'id: saga_ru\nkind: lang\ngame: saga\nlang: ru\n',
  'saga_ru_voices/module.yaml': 'id: saga_ru_voices\nkind: voices\ngame: saga\nlang: ru\n',
};

test('the status says what works and what is missing', async () => {
  const at = async (...without) => {
    const files = Object.fromEntries(Object.entries(SET).filter(([p]) => !without.includes(p.split('/')[0])));
    return status(new Modules(await load(memStore(files))).modules());
  };
  const keys = list => list.map(s => [s.level, s.key, s.game, JSON.stringify(s.args)].filter(Boolean).join(' '));
  // all there: both The Saga languages, Russian voiced, English not; Legend has no texts
  assert.deepEqual(keys(await at()), [
    'need mod.s.nolang legend ["legend_<lang>"]',
    'ok mod.s.ready saga [["en","ru"]]',
    'ok mod.s.voiced saga [["ru"]]',
    'less mod.s.silent saga [["en"],"saga_en_voices"]',
  ]);
  // no voices, no game module
  assert.deepEqual(keys(await at('saga_ru_voices', 'saga_core', 'legend_core')), [
    'need mod.s.nocore saga ["saga_core"]',
  ]);
  // no story_core: no game is ready
  const noCore = keys(await at('story_core'));
  assert.equal(noCore[0], 'need mod.s.core ["kind: core"]');
  assert.deepEqual(noCore.filter(x => x.startsWith('ok')), []);
  assert.deepEqual(status({}), []);
});

test('a module with a broken file, a module folder ID or no kind is refused', async () => {
  await assert.rejects(tryFile(legend({ 'campaign.yaml': 'title: [\n' }), await current()),
    e => e instanceof RefusedError && /^legend_en\/campaign\.yaml, line \d+/.test(e.message));
  await assert.rejects(tryFile(zip(taleModule('tale_en')), await current()),
    e => e instanceof RefusedError && /already a folder/.test(e.message));
  await assert.rejects(tryFile(zip({ 'module.yaml': 'id: odd_en\n' }), await current()), /has no kind/);
});

test('a file that is not a ZIP is refused with the reason, by the reader and by the module manager', async () => {
  const text = new Blob([enc.encode('not a zip')]);
  await assert.rejects(openArchive(text), e => e instanceof ZipError && /not a ZIP archive$/.test(e.message));
  const current = { ...combine(await memFolders(CORE_MODULE), []), broken: [] };
  assert.match(await refusal(text, current), /not a ZIP archive$/);
});

test('a module file with the ID of an added one replaces it', async () => {
  const first = await tryFile(legend(), await current());
  const now = combine(await taleFolders(), [first.archive]);
  const second = await tryFile(legend(), now);
  assert.equal(second.replaces, 'legend_en');
  first.archive.close();
  second.archive.close();
});

test('a report is shown once by the rebuilds its changes started, and any other drawing ends it', async () => {
  const { report } = await import('../js/modules.js');
  report.clear();
  // nothing changed: nothing shown
  assert.equal(report.take(), null);
  // two changes one after another: both rebuilds show both, the last one empties the report
  report.add([{ id: 'a', removed: true }]);
  report.add([{ id: 'b', removed: true }]);
  assert.ok(report.waiting);
  assert.deepEqual(report.take().map(r => r.id), ['a', 'b']);
  assert.deepEqual(report.take().map(r => r.id), ['a', 'b']);
  assert.ok(!report.waiting);
  // a later change is reported alone, not with the ones already shown
  report.add([{ id: 'c', removed: true }]);
  assert.deepEqual(report.take().map(r => r.id), ['c']);
  // a drawing no change started ends a report and the focus it waited to set
  report.focus = 'mod:add';
  assert.equal(report.take(), null);
  assert.equal(report.focus, '');
});

test('a screen reader is told the lines of a report, and of the folded notes only how many there are', async () => {
  const { spoken } = await import('../js/modules.js');
  const node = text => ({ textContent: text });
  // report parts: shown lines, a need, the folded notes' summary
  const rep = { querySelectorAll: () => [node('Added a.storymod.'), node(' Needs module b '), node('3 notes for the author'), node('')] };
  assert.equal(spoken(rep), 'Added a.storymod. Needs module b. 3 notes for the author.');
});

test('the module list is grouped and sorted, also with module files that cannot be opened', async () => {
  const { groups } = await import('../js/modules.js');
  const row = (id, game, kind, lang = '') => ({ id, game, kind, lang });
  const broken = id => ({ id, game: null, kind: '', lang: '' });
  const list = [
    broken('zz_bad'), row('saga_ru_voices', 'saga', 'voices', 'ru'), row('saga_ru', 'saga', 'lang', 'ru'),
    broken('aa_bad'), row('saga_core', 'saga', 'game'), row('story_core', '', 'core'),
    row('saga_en', 'saga', 'lang', 'en'), row('story_ru', '', 'ui', 'ru'),
  ];
  const g = groups({ titles: { saga: { en: 'The Saga' } } }, list);
  assert.deepEqual(g.map(x => [x.name, x.items.map(m => m.id)]), [
    ['For all games', ['story_core', 'story_ru']],
    ['The Saga', ['saga_core', 'saga_en', 'saga_ru', 'saga_ru_voices']],
    ['Cannot be opened', ['aa_bad', 'zz_bad']],
  ]);
});

test('a module with a file that no game reads yet is still refused when that file is broken', async () => {
  // no game: nothing is built, but the interface file is still read
  const noGame = combine(await memFolders(CORE_MODULE), []);
  const ui = zip({ 'module.yaml': 'id: story_de\nkind: ui\nlang: de\n', 'ui/de.json': '{"a": 1,}' });
  await assert.rejects(tryFile(ui, noGame), e => e instanceof RefusedError && /^story_de\/ui\/de\.json, line \d+/.test(e.message));
  // story_core itself with a broken file
  const core = zip({ 'module.yaml': 'id: story_core\nkind: core\nuniverse: story\n', 'scene.yaml': 'a: [\n' });
  await assert.rejects(tryFile(core, combine(null, [])), e => e instanceof RefusedError && /^story_core\/scene\.yaml, line \d+/.test(e.message));
});

test('a file that was broken before the module came is not put down to the module', async () => {
  const now = combine(await memFolders({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/campaign.yaml': 'parts: [\n',
  }), []);
  const r = await tryFile(zip({ 'module.yaml': 'id: story_de\nkind: ui\nlang: de\n', 'ui/de.json': '{"a": "b"}' }), now);
  assert.deepEqual(r.warnings.filter(x => x.includes('odd_core/campaign.yaml')), []);
  r.archive.close();
});

// per test: Node's own descriptors of the globals it changed
const globalsBefore = new WeakMap();

/* Sets actions.rebuild to fn until t ends. */
function rebuilds(t, fn = () => {}) {
  const before = actions.rebuild;
  connect({ rebuild: fn });
  t.after(() => connect({ rebuild: before }));
}

/* Sets browser globals (navigator, FileSystemFileHandle) until t ends, then restores Node's, however often they were
   set. */
function browserGlobals(t, values) {
  if (!globalsBefore.has(t)) {
    const before = new Map();
    globalsBefore.set(t, before);
    t.after(() => {
      for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d);
        else delete globalThis[name];
      }
    });
  }
  const before = globalsBefore.get(t);
  for (const [name, value] of Object.entries(values)) {
    if (!before.has(name)) before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
}

/* Browser storage (OPFS) in memory, enough for library.js. fail: name prefixes whose writing fails; failExact: exact
   names whose writing fails; noMoveOver: a move onto an existing file fails (as in some browsers); brokenMove: every
   move fails; noMove: name prefixes that cannot be moved; times: {name: last change}; ghosts: listed but gone when
   read; unreadable: names that cannot be read. */
function fakeStorage(t, fail = [], { noMoveOver = false, brokenMove = false, times = {}, ghosts = [], unreadable = [], failExact = [], noMove = [] } = {}) {
  const kept = new Map();
  class Handle {
    constructor(name) {
      this.name = name;
      this.kind = 'file';
    }

    async getFile() {
      if (!kept.has(this.name)) throw Object.assign(new Error('no file'), { name: 'NotFoundError' });
      if (unreadable.includes(this.name)) throw Object.assign(new Error('the file cannot be read'), { name: 'NotReadableError' });
      return new File([kept.get(this.name)], this.name, { lastModified: times[this.name] ?? Date.now() });
    }

    async createWritable() {
      const parts = [];
      const name = this.name;
      return {
        async write(b) {
          if (fail.some(f => name.startsWith(f)) || failExact.includes(name)) throw new Error('the disk is full');
          parts.push(b);
        },
        async close() {
          kept.set(name, new Blob(parts));
        },
        async abort() {},
      };
    }

    async move(dir, to) {
      if (brokenMove || noMove.some(n => this.name.startsWith(n)) || (noMoveOver && kept.has(to))) throw new Error('cannot move');
      kept.set(to, kept.get(this.name));
      kept.delete(this.name);
      this.name = to;
    }
  }
  const dir = {
    async getFileHandle(name, opts = {}) {
      if (!kept.has(name)) {
        if (!opts.create) throw Object.assign(new Error('no file'), { name: 'NotFoundError' });
        kept.set(name, new Blob([]));
      }
      return new Handle(name);
    },
    async removeEntry(name) {
      if (!kept.delete(name)) throw Object.assign(new Error('no file'), { name: 'NotFoundError' });
    },
    async *entries() {
      // ghosts: gone before they are read (another tab removed them)
      for (const name of [...kept.keys(), ...ghosts]) yield [name, new Handle(name)];
    },
  };
  const root = { getDirectoryHandle: async () => dir };
  browserGlobals(t, { navigator: { storage: { getDirectory: async () => root } }, FileSystemFileHandle: Handle });
  return kept;
}

test('module files are kept whole: a failed or unfinished write leaves nothing that looks like a module', async t => {
  const { keep, keptFiles } = await import('../js/data/library.js');
  const kept = fakeStorage(t, ['bad_en']);
  await keep('good_en', new Blob(['abc']));
  await assert.rejects(keep('bad_en', new Blob(['abc'])), /disk is full/);
  assert.deepEqual([...kept.keys()], ['good_en.storymod']);
  // what a page closed mid-write leaves behind
  kept.set('half_en.storymod', new Blob([]));
  kept.set('half_ru.storymod.part', new Blob(['ab']));
  assert.deepEqual((await keptFiles()).map(k => k.id), ['good_en']);
  // adding the same module again replaces it
  await keep('good_en', new Blob(['abcd']));
  assert.equal(kept.get('good_en.storymod').size, 4);
});

test('a module of the pick that is refused or not saved does not count as there for the others', async t => {
  const { add } = await import('../js/modules.js');
  rebuilds(t);
  const current = { ...combine(await memFolders(CORE_MODULE), []), broken: [] };
  const game = extra => new File([zip({ 'module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n', ...extra })], 'g_core.storymod');
  const lang = () => new File([zip({ 'module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\nrequires: g_core\n' })], 'g_en.storymod');
  // the game module is broken: refused
  fakeStorage(t);
  let out = await add([lang(), game({ 'campaign.yaml': 'a: [\n' })], current, () => {});
  assert.ok(out[0].refused && out[0].file === 'g_core.storymod');
  assert.deepEqual(out[1].needs, ['g_core']);
  // the game module cannot be saved
  fakeStorage(t, ['g_core']);
  // add() logs a failure that is not a refusal
  hush(t, 'error');
  out = await add([lang(), game()], current, () => {});
  assert.match(out[0].refused, /disk is full/);
  assert.deepEqual(out[1].needs, ['g_core']);
  // both are fine: the language needs nothing
  fakeStorage(t);
  out = await add([lang(), game()], current, () => {});
  assert.deepEqual(out.map(r => [r.id, r.needs]), [['g_core', []], ['g_en', []]]);
});

test('a module with very many problems: the first 200 notes are kept and the rest counted; the same module twice in a pick is added once', async t => {
  const { add } = await import('../js/modules.js');
  rebuilds(t);
  const current = { ...combine(await memFolders(CORE_MODULE), []), broken: [] };
  // 250 keys the app does not read
  const odd = Array.from({ length: 250 }, (_, i) => `odd${i}: 1\n`).join('');
  const game = name => new File([zip({ 'module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n', 'campaign.yaml': odd })], name);
  fakeStorage(t);
  const out = await add([game('old.storymod'), game('new.storymod')], current, () => {});
  // the last file of a module is the one added
  assert.deepEqual(out.map(r => [r.file, r.id]), [['old.storymod', undefined], ['new.storymod', 'g_core']]);
  assert.equal(out[0].refused, 'the same module g_core is picked twice; new.storymod is added');
  assert.equal(out[1].warnings.length, 200);
  assert.equal(out[1].more, 50);
});

test('the saving step is read out without its percentage, also for a file whose name holds one', async t => {
  const { add } = await import('../js/modules.js');
  rebuilds(t);
  const current = { ...combine(await memFolders(CORE_MODULE), []), broken: [] };
  const file = new File([zip({ 'module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n' })], 'voices 10%.storymod');
  fakeStorage(t);
  const spoken = [];
  await add([file], current, (text, part, said = text) => spoken.push(said));
  const saving = spoken.filter(x => x.includes('voices 10%.storymod') && !x.includes('heck'));
  assert.ok(saving.length > 0);
  assert.ok(saving.every(x => x === saving[0]), saving.join(' | '));
});

test('a module lost while it was replaced builds the game again, so that the list shows what is kept', async t => {
  const { add } = await import('../js/modules.js');
  let reloaded = 0;
  rebuilds(t, () => reloaded++);
  const current = { ...combine(await memFolders(CORE_MODULE), []), broken: [] };
  const kept = fakeStorage(t, [], { brokenMove: true, failExact: ['g_core.storymod'] });
  kept.set('g_core.storymod', new Blob(['old']));
  hush(t, 'error');
  const out = await add([new File([zip({ 'module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n' })], 'g_core.storymod')], current, () => {});
  assert.match(out[0].refused, /old version was removed/);
  assert.equal(reloaded, 1);
});

test('the files of a pick after a module lost while it was replaced do not count on that module', async t => {
  const { add } = await import('../js/modules.js');
  rebuilds(t);
  const game = () => zip({ 'module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n' });
  // the kept g_core before the pick
  const old = await openArchive(new Blob([game()]));
  const current = { ...combine(await memFolders(CORE_MODULE), [old]), broken: [] };
  // the new g_core can be neither moved nor copied into place, so the old one is gone; g_en saves normally
  const kept = fakeStorage(t, [], { noMove: ['g_core'], failExact: ['g_core.storymod'] });
  kept.set('g_core.storymod', new Blob([game()]));
  const lang = new File([zip({ 'module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\nrequires: g_core\n' })], 'g_en.storymod');
  hush(t, 'error');
  let out;
  try {
    out = await add([lang, new File([game()], 'g_core.storymod')], current, () => {});
  } finally {
    old.close();
  }
  assert.match(out[0].refused, /old version was removed/);
  assert.equal(out[1].id, 'g_en');
  assert.deepEqual(out[1].needs, ['g_core']);
});

test('forgetting a module also takes away what is left of its writing', async t => {
  const { forget } = await import('../js/data/library.js');
  const kept = fakeStorage(t);
  kept.set('a_en.storymod', new Blob(['abc']));
  kept.set('a_en.storymod.part', new Blob(['ab']));
  kept.set('b_en.storymod.part', new Blob(['ab']));
  await forget('a_en');
  await forget('b_en');
  // forgetting a module with no files is fine
  await forget('c_en');
  assert.deepEqual([...kept.keys()], []);
});

test('a module file that cannot be moved in place after the old one was taken away is copied there', async t => {
  const { keep, keptFiles, NotInPlaceError } = await import('../js/data/library.js');
  await t.test('a browser that does not move over a file: the old one is taken away first, then the move works', async t => {
    const kept = fakeStorage(t, [], { noMoveOver: true });
    kept.set('a_en.storymod', new Blob(['old']));
    await keep('a_en', new Blob(['newer']));
    assert.deepEqual([...kept.keys()], ['a_en.storymod']);
    assert.equal(kept.get('a_en.storymod').size, 5);
  });
  await t.test('the second move fails too: the written bytes are copied into the module file', async t => {
    const kept = fakeStorage(t, [], { brokenMove: true });
    kept.set('a_en.storymod', new Blob(['old']));
    await keep('a_en', new Blob(['newer']));
    assert.deepEqual([...kept.keys()], ['a_en.storymod']);
    assert.equal(await kept.get('a_en.storymod').text(), 'newer');
    assert.deepEqual((await keptFiles()).map(k => k.id), ['a_en']);
  });
  await t.test('the copy fails too: nothing is left, and the error says the old version was removed', async t => {
    // writing the .part file succeeds, writing the module file fails
    const kept = fakeStorage(t, [], { brokenMove: true, failExact: ['a_en.storymod'] });
    kept.set('a_en.storymod', new Blob(['old']));
    const fails = keep('a_en', new Blob(['newer']));
    await assert.rejects(fails, NotInPlaceError);
    await assert.rejects(fails, /its old version was removed/);
    assert.deepEqual([...kept.keys()], []);
  });
  await t.test('a move that fails before an old file is taken away: the .part file goes', async t => {
    const kept = fakeStorage(t, [], { brokenMove: true });
    await assert.rejects(keep('b_en', new Blob(['abc'])), /cannot move/);
    assert.deepEqual([...kept.keys()], []);
  });
});

test('a .part file or an empty module file unchanged for over an hour is taken away; a newer one may be another tab writing', async t => {
  const { keptFiles } = await import('../js/data/library.js');
  const old = Date.now() - 2 * 60 * 60 * 1000;
  const kept = fakeStorage(t, [], { times: { 'old_en.storymod.part': old, 'gone_en.storymod': old } });
  kept.set('old_en.storymod.part', new Blob(['ab']));
  kept.set('new_en.storymod.part', new Blob(['ab']));
  kept.set('half_en.storymod', new Blob([]));
  kept.set('gone_en.storymod', new Blob([]));
  kept.set('good_en.storymod', new Blob(['abc']));
  assert.deepEqual((await keptFiles()).map(k => k.id), ['good_en']);
  assert.deepEqual([...kept.keys()].sort(), ['good_en.storymod', 'half_en.storymod', 'new_en.storymod.part']);
});

test('a kept file gone while the folder is listed is left out; one that cannot be read is broken, the others stay', async t => {
  const { keptFiles } = await import('../js/data/library.js');
  const kept = fakeStorage(t, [], { ghosts: ['gone_en.storymod'], unreadable: ['locked_en.storymod'] });
  kept.set('good_en.storymod', new Blob([zip({ 'module.yaml': 'id: good_en\nkind: ui\nlang: en\n' })]));
  kept.set('locked_en.storymod', new Blob(['abc']));
  const out = await keptFiles();
  assert.deepEqual(out.map(k => [k.id, !!k.file, k.message || '']), [['good_en', true, ''], ['locked_en', false, 'the file cannot be read']]);
  // the readable module files are there and the storage is not treated as refused
  const { openModules } = await import('../js/data/sources.js');
  const m = await openModules(null);
  assert.equal(m.stored, true);
  assert.deepEqual(m.archives.map(a => a.id), ['good_en']);
  assert.deepEqual(m.broken, [{ id: 'locked_en', message: 'the file cannot be read' }]);
  for (const a of m.archives) a.close();
});

// waiting for the answer would never end: the test fails at its timeout instead of hanging the run
test('saving a module file does not wait for the browser to answer whether the storage may be kept', { timeout: 5000 }, async t => {
  const { keep } = await import('../js/data/library.js');
  const kept = fakeStorage(t);
  // the browser asks the user, who never answers
  let asked = 0;
  navigator.storage.persist = () => {
    asked++;
    return new Promise(() => {});
  };
  await keep('a_en', new Blob(['abc']));
  assert.equal(asked, 1);
  assert.deepEqual([...kept.keys()], ['a_en.storymod']);
});

test('module folders that the local server cannot list are said in the console; the module files are still used', async t => {
  const { openModules } = await import('../js/data/sources.js');
  const kept = fakeStorage(t);
  kept.set('good_en.storymod', new Blob([zip({ 'module.yaml': 'id: good_en\nkind: ui\nlang: en\n' })]));
  const warned = [];
  t.mock.method(console, 'warn', (...words) => warned.push(words.join(' ')));
  const m = await openModules({
    list: async () => {
      throw new Error('500');
    },
  });
  assert.equal(m.folder, null);
  assert.deepEqual(m.archives.map(a => a.id), ['good_en']);
  assert.deepEqual(warned, ['the module folders cannot be read from the local server: 500']);
  for (const a of m.archives) a.close();
});

test('a file next to the module folders belongs to no module: it is not taken for a folder', async () => {
  const folder = await memFolders({ ...CORE_MODULE, 'README.md': '# notes\n' });
  assert.deepEqual([...combine(folder, []).folders], ['story_core']);
});

test('the browser globals set by the tests above are gone again', () => {
  // Node's own navigator has no storage, and Node has no FileSystemFileHandle
  assert.equal(globalThis.navigator?.storage?.getDirectory, undefined);
  assert.equal('FileSystemFileHandle' in globalThis, false);
});

test('a damaged module file is refused when it is added', async () => {
  const good = zip({ 'module.yaml': MODULE, 'images/bg/a.png': 'PICTUREDATA', 'cast.yaml': 'a: {}\n' }, { deflate: ['cast.yaml'] });
  const fractions = [];
  await verify(good, await readZip(good), x => fractions.push(x));
  assert.equal(fractions[fractions.length - 1], 1);
  // one byte of the picture corrupted
  const bytes = new Uint8Array(await good.arrayBuffer());
  const at = new TextDecoder('latin1').decode(bytes).indexOf('PICTUREDATA');
  assert.ok(at > 0);
  bytes[at] ^= 1;
  const bad = new Blob([bytes]);
  await assert.rejects(verify(bad, await readZip(bad)), e => e instanceof ZipError && /images\/bg\/a\.png: the file is damaged/.test(e.message));
  await assert.rejects(tryFile(bad, combine(null, [])), e => e instanceof RefusedError && /damaged/.test(e.message));
});

test('the files already read for one module file are not read again for the next', async () => {
  const folder = await memFolders({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'frame: {safe_margin: 64}\n',
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\n',
    'story_en/ui/en.json': '{"a": "b"}',
  });
  const reads = [];
  const read = folder.store.read;
  folder.store.read = (p, ...rest) => {
    reads.push(p);
    return read(p, ...rest);
  };
  const current = { ...combine(folder, []), broken: [] };
  const lang = id => zip({ 'module.yaml': `id: ${id}\nkind: ui\nlang: ${id.slice(-2)}\n`, [`ui/${id.slice(-2)}.json`]: '{"a": "c"}' });
  const first = await tryFile(lang('story_de'), current);
  assert.ok(reads.length >= 3, reads.join(', '));
  reads.length = 0;
  const second = await tryFile(lang('story_fr'), current, { earlier: first.files });
  assert.deepEqual(reads, []);
  // the module itself is read anew even when an earlier read holds another version of its file
  const again = await tryFile(zip({ 'module.yaml': 'id: story_de\nkind: ui\nlang: de\n', 'ui/de.json': '{"a": "new"}' }), current, { earlier: first.files });
  assert.equal(again.files.json('story_de/ui/de.json').a, 'new');
  for (const r of [first, second, again]) r.archive.close();
});

test('a pick where every file is refused builds nothing again', async t => {
  const { add } = await import('../js/modules.js');
  let reloaded = 0;
  rebuilds(t, () => reloaded++);
  fakeStorage(t);
  const current = { ...combine(await memFolders({ ...CORE_MODULE }), []), broken: [] };
  const out = await add([new File([zip({ 'module.yaml': 'id: x_en\n' })], 'x_en.storymod')], current, () => {});
  assert.ok(out[0].refused);
  assert.equal(reloaded, 0);
});

test('a stored file whose stated size is not the size of its bytes is refused at once', async () => {
  // a stored picture claiming far more than its bytes: reading or checking it would never end
  const liar = zip({ 'module.yaml': MODULE, 'images/bg/a.png': 'tiny' }, { claim: { 'images/bg/a.png': 2 ** 31 } });
  await assert.rejects(readZip(liar), e => e instanceof ZipError && /images\/bg\/a\.png: broken entry/.test(e.message));
  assert.match(await refusal(liar, combine(null, [])), /images\/bg\/a\.png: broken entry/);
});

test('what was read of a module is let go: the next read takes its files anew', async () => {
  const kept = memStore({ ...CORE_MODULE, 'g_en/cast.yaml': 'a: {name: Kept}\n' });
  // an earlier read held another g_en/cast.yaml (from a module file of the pick that was refused)
  const stale = await load(memStore({ ...CORE_MODULE, 'g_en/cast.yaml': 'a: {name: Refuse}\n' }));
  assert.equal((await load(kept, () => true, null, stale)).yaml('g_en/cast.yaml').a.name, 'Refuse');
  const fresh = await load(kept, () => true, null, readWithout(stale, 'g_en'));
  assert.equal(fresh.yaml('g_en/cast.yaml').a.name, 'Kept');
  // the files of the other modules are still not read again
  assert.equal(readWithout(stale, 'g_en').bytes.has('story_core/module.yaml'), true);
});

test('a recording whose length could not be read is read again at the next load, a read one is not', async () => {
  // a wav of one second (8000 bytes of sound at 8000 bytes a second), and bytes that are no recording
  const wav = new Uint8Array(44 + 8000);
  const view = new DataView(wav.buffer);
  const put4 = (at, text) => [...text].forEach((ch, k) => view.setUint8(at + k, ch.charCodeAt(0)));
  put4(0, 'RIFF');
  put4(8, 'WAVE');
  put4(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint32(28, 8000, true);
  put4(36, 'data');
  view.setUint32(40, 8000, true);
  const base = memStore({ 'g_en_voices/voices/good.wav': wav, 'g_en_voices/voices/bad.wav': 'not a recording' });
  const reads = [];
  const store = {
    list: base.list,
    read: (p, a, b) => {
      if (a === 0 || a === undefined) reads.push(p);
      return base.read(p, a, b);
    },
  };
  const first = await load(store);
  assert.equal(first.duration('g_en_voices/voices/good.wav'), 1);
  assert.equal(first.duration('g_en_voices/voices/bad.wav'), 0);
  reads.length = 0;
  await load(store, () => true, null, first);
  assert.deepEqual(reads, ['g_en_voices/voices/bad.wav']);
});

test('a module.yaml of another module that cannot be read does not keep a good module from being added', async () => {
  const now = combine(await memFolders({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: [odd_core\n',
  }), []);
  const file = { 'module.yaml': 'id: story_de\nkind: ui\nlang: de\nrequires: [story_core, story_fonts]\n', 'ui/de.json': '{"a": "b"}' };
  const r = await tryFile(zip(file), now);
  assert.equal(r.archive.id, 'story_de');
  // the module it needs and lacks is still told; the broken file was there before, so it is not put down to it
  assert.deepEqual(r.needs, ['story_fonts']);
  assert.deepEqual(r.warnings, []);
  r.archive.close();
});
