/* Modules, games and universes: module.yaml, the status, which files are read, the whole check of all games
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { Modules, wantedFor, gamesOf, defaultGame, readsText } from '../js/data/module-set.js';
import { LANG, isModuleYaml } from '../js/data/values.js';
import { rules } from '../js/data/rules.js';
import { check, checkAll, checkGame } from '../js/data/check.js';
import { status } from '../js/data/status.js';
import { memStore, CORE_MODULE, TALE, problems, gameFiles } from './helpers.mjs';

test('module.yaml mistakes that leave a module out of the app are named by the check', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\nrequires: story_core\n',
    'no_core/module.yaml': 'id: no_core\nkind: game\nuniverse: story\ngame: false\n',
    'null_core/module.yaml': 'id: null_core\nkind: game\nuniverse: story\ngame:\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\nlang: en\n',
    'odd_ru/module.yaml': 'id: odd_ru\nkind: lang\ngame: odd\n',
    'odd_ru_voices/module.yaml': 'id: odd_ru_voices\nkind: voices\ngame: odd\n',
    'odd_de/module.yaml': 'id: odd_fr\nkind: lang\ngame: odd\nlang: de\n',
    'odd_x/module.yaml': 'id: odd_x\nkind: texts\ngame: odd\n',
  }));
  const mods = new Modules(f);
  // the build leaves them out silently: no game "false" or "null", no language without a code
  assert.deepEqual(Object.keys(mods.games()), ['odd']);
  assert.deepEqual(Object.keys(mods.games().odd.langs), ['de']);
  const notes = Object.values(check(f, 'odd')).flat().join('\n');
  for (const s of [
    'no_core/module.yaml: game must be a game ID',
    'null_core/module.yaml has no game',
    'odd_en/module.yaml has no game: it belongs to no game, the app leaves it out',
    'odd_ru/module.yaml has no lang',
    'odd_ru_voices/module.yaml has no lang',
    'odd_de/module.yaml: id is "odd_fr", but the folder is odd_de',
    'odd_x/module.yaml: kind must be one of core, ui, game, lang, voices',
  ]) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  // a single module ID in requires is a list of one, a game module has no lang, a core module no game
  assert.ok(!/odd_core|story_core/.test(notes), notes);
});

test('a voices module holds only recordings: a voices.yaml there is a file the app does not read', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'v_core/module.yaml': 'id: v_core\nkind: game\nuniverse: story\ngame: v\n',
    'v_core/campaign.yaml': 'parts: {main: {}}\n',
    'v_core/cast.yaml': 'hero: {}\n',
    'v_core/scenes/main.yaml': 'A1:\n  lines: [{id: a1_hero_01}]\n',
    'v_ru/module.yaml': 'id: v_ru\nkind: lang\ngame: v\nlang: ru\n',
    'v_ru/phrases/all.yaml': 'hero: {a1_hero_01: "Да."}\n',
    'v_ru_voices/module.yaml': 'id: v_ru_voices\nkind: voices\ngame: v\nlang: ru\n',
    'v_ru_voices/voices.yaml': 'hero: {voice_id: H1}\n',
  }));
  assert.equal(readsText({ kind: 'voices' }, 'voices.yaml'), false);
  assert.ok(checkAll(f).modules.unused.includes('v_ru_voices/voices.yaml: the app reads no file of this name in a module of kind voices'));
});

test('two language modules for one language give the language once in the status', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_b_en/module.yaml': 'id: odd_b_en\nkind: lang\ngame: odd\nlang: en\n',
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\n',
  }));
  const lines = status(new Modules(f).modules());
  assert.deepEqual(lines.map(s => [s.key, JSON.stringify(s.args)]), [
    ['mod.s.ready', '[["en"]]'],
    ['mod.s.silent', '[["en"],"odd_en_voices"]'],
  ]);
});

test('the status names the voices module of a language with a subtag as its ID is written, with _', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_pt_br/module.yaml': 'id: odd_pt_br\nkind: lang\ngame: odd\nlang: pt-br\n',
  }));
  const silent = status(new Modules(f).modules()).find(s => s.key === 'mod.s.silent');
  assert.deepEqual(silent.args, [['pt-br'], 'odd_pt_br_voices']);
});

test('the status and the build group the modules into games the same way, the status also without story_core', async () => {
  const f = await load(memStore({
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_en_voices/module.yaml': 'id: odd_en_voices\nkind: voices\ngame: odd\nlang: en\n',
    // a voices module alone does not make a game
    'lone_ru_voices/module.yaml': 'id: lone_ru_voices\nkind: voices\ngame: lone\nlang: ru\n',
  }));
  const m = new Modules(f);
  assert.deepEqual(JSON.parse(JSON.stringify(gamesOf(m.modules()))), {
    odd: { core: 'odd_core', universe: 'story', langs: { en: 'odd_en' }, voices: { en: 'odd_en_voices' } },
  });
  // without story_core no game opens, and the status says what is missing
  assert.deepEqual(Object.keys(m.games()), []);
  assert.deepEqual(status(m.modules()).map(s => s.key), ['mod.s.core', 'mod.s.noui']);
});

test('an unknown module.yaml key (name) and a title outside a core module are named; interface strings come only from ui/<lang>.json of ui modules', async () => {
  const f = await load(memStore({
    'story_core/module.yaml': 'id: story_core\nkind: core\nuniverse: story\ntitle: The Tale\nname: Tale\n',
    'story_core/ui/en.json': '{"lang.name": "Core"}',
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\n',
    'story_en/ui/en.json': '{"lang.name": "English"}',
    'story_pt/module.yaml': 'id: story_pt\nkind: ui\nlang: pt-br\n',
    'story_pt/ui/pt-br.json': '{"lang.name": "Português"}',
    'story_pt/ui/de.json': '{"lang.name": "Deutsch"}',
    'story_xx/module.yaml': 'id: story_xx\nkind: ui\n',
    'story_fr/module.yaml': 'id: story_fr\nkind: ui\nlang: fr\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  const out = check(f, 'odd');
  assert.ok(out.typos.includes('story_core/module.yaml: unknown key "name"'), out.typos.join('\n'));
  const ui = new Modules(f).ui();
  assert.deepEqual(Object.keys(ui).sort(), ['en', 'fr', 'pt-br']);
  assert.deepEqual([ui.en['lang.name'], ui.fr], ['English', {}]);
  const notes = Object.values(out).flat().join('\n');
  for (const s of ['story_core/ui/en.json: not read', 'story_pt/ui/de.json: not read', 'story_xx/module.yaml has no lang', 'story_fr/ui/fr.json: the interface strings']) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  assert.ok(LANG.test('pt-br') && !LANG.test('constructor') && !LANG.test('EN'));
});

test('the status names a module a ready game still needs, once', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\nrequires: [story_core, g_extra]\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\nrequires: [g_core, g_extra]\n',
  }));
  const lines = status(new Modules(f).modules()).map(s => [s.level, s.key, JSON.stringify(s.args)].join(' '));
  assert.deepEqual(lines.filter(x => x.includes('mod.s.needs')), ['less mod.s.needs ["g_extra"]']);
});

test('a game whose game module is not recognized opens without its parts, the same on the page and in the tools', async () => {
  // game: G is not a game ID, so g_core belongs to no game; g_en alone makes the game
  const store = memStore({
    ...CORE_MODULE,
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\n',
    'story_en/ui/en.json': '{}',
    'story_core/images/bg/shared.jpg': 'x',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: G\n',
    'g_core/campaign.yaml': 'title: Core title\nparts:\n  main: {}\n',
    'g_core/settings.yaml': 'party: {heroes: [anwen]}\n',
    'g_core/cast.yaml': 'anwen: {color: "#fff"}\n',
    'g_core/style.yaml': 'colors: {accent: "#123456"}\n',
    'g_core/scene.yaml': 'frame: {safe_margin: 10}\n',
    'g_core/effects/own.yaml': 'effects:\n  ambient:\n    rain: {synth: water}\n',
    'g_core/images/bg/own.jpg': 'x',
    'g_core/scenes/main.yaml': 'S-1: {lines: [{id: s-1_narr_01}]}\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/phrases/narrator.yaml': 'narrator: {s-1_narr_01: "Hi."}\n',
  });
  const list = await store.list();
  const full = await load(store, () => true, list);
  // as the page reads: every module.yaml first, then only what the game needs
  const heads = new Modules(await load(store, isModuleYaml, list));
  assert.equal(heads.games().g.core, null);
  const part = await load(store, wantedFor(heads.modules(), 'g'), list);
  const onPage = build(part, 'g');
  assert.deepEqual({ ...onPage, built: '' }, { ...build(full, 'g'), built: '' });
  assert.deepEqual(onPage.scenes, []);
  assert.deepEqual(onPage.game.parts, []);
  assert.deepEqual(onPage.party.heroes, []);
  assert.deepEqual(onPage.game.title, { en: 'g' });
  assert.deepEqual(onPage.game.style.colors, {});
  assert.deepEqual(Object.keys(onPage.bg), ['shared']);
  assert.deepEqual(Object.keys(onPage.synths), []);
  assert.equal(rules(onPage.rules).safeMargin, 64);
});

test('a module that a voices module requires and that is not added is a build warning, as in the status', async () => {
  const f = await gameFiles({
    'g_en_voices/module.yaml': 'id: g_en_voices\nkind: voices\ngame: g\nlang: en\nrequires: [g_en, g_sounds]\n',
  });
  assert.ok(build(f, 'g').warnings.includes('module g_en_voices requires module g_sounds, which is not added'));
  const lines = status(new Modules(f).modules()).filter(s => s.key === 'mod.s.needs').map(s => s.args);
  assert.deepEqual(lines, [['g_sounds']]);
});

test('the game opened first: one with its game module and a language, else the first by ID, none without games', () => {
  const whole = { core: 'b_core', langs: { en: 'b_en' } };
  assert.equal(defaultGame({ a: { core: null, langs: { en: 'a_en' } }, b: whole, c: whole }), 'b');
  assert.equal(defaultGame({ z: { core: 'z_core', langs: {} }, a: { core: null, langs: { en: 'a_en' } } }), 'a');
  assert.equal(defaultGame({}), null);
});

test('the whole check: what the games share once, each game with the build warnings no check names, a broken game apart', async () => {
  const files = await load(memStore({
    ...CORE_MODULE,
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\nhat: 1\n',
    'story_en/ui/en.json': '{}',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01}\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\nrequires: [g_extra]\n',
    'bad_core/module.yaml': 'id: bad_core\nkind: game\nuniverse: story\ngame: bad\n',
    'bad_core/campaign.yaml': 'parts: [\n',
  }));
  const r = checkAll(files);
  assert.deepEqual(r.modules.typos, ['story_en/module.yaml: unknown key "hat"']);
  assert.deepEqual(Object.keys(r.games), ['bad', 'g']);
  // the build warns of the line without a text and of the missing module; the shared check names the module already
  assert.ok(r.games.g.warnings.includes('line a-1_narr_01 is not in any phrases file'));
  assert.ok(!r.games.g.warnings.some(w => w.includes('g_extra')));
  assert.equal(r.games.g.built.scenes.length, 1);
  assert.ok(!Object.values(r.games.g.out).flat().some(x => x.includes('hat')));
  // the game with a file that cannot be read is named, and the other is checked all the same
  assert.match(r.games.bad.error.message, /bad_core\/campaign\.yaml/);
  assert.deepEqual(r.broken.map(e => e.path), ['bad_core/campaign.yaml']);
  // only the games asked for
  assert.deepEqual(Object.keys(checkAll(files, ['g']).games), ['g']);
});

test('every file of a module is read, reported once as unused, or listed as kept: nothing is passed over in silence', async () => {
  const files = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  story:\n    door: {dir: story_core/sfx/story/door}\n',
    'story_core/sfx/story/door/a.mp3': 'x',
    'story_core/sfx/story/gate/a.mp3': 'x',
    'story_core/sfx/README.md': 'where the sounds come from',
    'story_core/images/magic/fire.png': 'x',
    'story_core/images/factions/crest.svg': '<svg/>',
    'story_core/effects/deep/more.yaml': 'effects: {}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/cast.yml': 'anwen: {color: "#fff"}\n',
    'g_core/casts.yaml': 'anwen: {color: "#fff"}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: yard}\n',
    'g_core/images/bg/yard.png': 'x',
    'g_core/images/bg/spare.png': 'x',
    'g_core/images/brand/old-logo.png': 'x',
    'g_core/notes.psd': 'x',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/phrases/narrator.yaml': 'narrator: {a-1_narr_01: "Snow."}\n',
    'g_en/glossary.yaml': 'snow: "Snow"\n',
  }));
  const r = checkAll(files);
  assert.deepEqual(r.modules.unused, [
    'g_core/cast.yml: the app reads no file of this name in a module of kind game',
    'g_core/casts.yaml: the app reads no file of this name in a module of kind game',
    'g_en/glossary.yaml: the app reads no file of this name in a module of kind lang',
    'story_core/effects/deep/more.yaml: the app reads no file of this name in a module of kind core',
    'story_core/sfx/story/gate/a.mp3: no sound of the catalog has its folder (effects.ui, effects.story)',
  ]);
  // the game's own background nothing shows is told by the game's check, with its reason, and only there
  assert.deepEqual(r.games.g.out.unused, ['image g_core/images/bg/spare.png: nothing refers to it']);
  assert.deepEqual(r.reserve, ['g_core/images/brand/old-logo.png', 'story_core/images/magic/fire.png']);
  assert.deepEqual(r.unread, ['g_core/notes.psd', 'story_core/images/factions/crest.svg']);
  // not every game checked: what the others use is not known, so nothing is said of pictures and sounds; a text
  // file under a wrong name depends on no game and is named all the same
  const part = checkAll(files, []);
  assert.deepEqual([part.modules.unused.length, part.reserve, part.unread], [4, [], []]);
  assert.ok(part.modules.unused.every(m => m.includes('the app reads no file of this name')));
});

test('no game, a game without its game module, recordings of no language, notes beside the pictures: no false alarm, nothing missed', async () => {
  const core = {
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  story:\n    door: {dir: story_core/sfx/story/door}\n',
    'story_core/sfx/story/door/a.mp3': 'x',
    'story_core/images/README.md': 'where the art comes from',
  };
  // story_core alone: its sounds are of the catalog, though no game was checked
  assert.deepEqual(checkAll(await load(memStore(core))).modules.unused, []);
  // a game known only by its language module is checked without scenes: the shared sounds are still not "unused"
  const lonely = checkAll(await load(memStore({ ...core, 'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n' })));
  assert.deepEqual(lonely.modules.unused, []);
  const files = await load(memStore({
    ...core,
    'twin_core/module.yaml': 'id: twin_core\nkind: core\nuniverse: story\n',
    'twin_core/scene.yaml': 'textbox: {}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01}\n',
    'g_core/images/bg/README.md': 'notes',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/phrases/narrator.yaml': 'narrator: {a-1_narr_01: "Snow."}\n',
    'g_en/sound.mp3': 'x',
    'g_en_voices/module.yaml': 'id: g_en_voices\nkind: voices\ngame: g\nlang: en\n',
    'g_en_voices/voices/a-1_narr_01.mp3': 'x',
    'g_en_voices/voices/notes.txt': 'x',
    'g_de_voices/module.yaml': 'id: g_de_voices\nkind: voices\ngame: g\nlang: de\n',
    'g_de_voices/voices/a-1_narr_01.mp3': 'x',
  }));
  const r = checkAll(files);
  assert.deepEqual(r.modules.unused, [
    'g_de_voices/voices: 1 recording no game reads: its game or its language is not added, or another module gives the same voices',
    'g_en/sound.mp3: recordings are read only from voices/ of a voices module',
    'twin_core/scene.yaml: the app reads no file of a core module that is the universe of no game (no universe, or one another core module gives)',
  ]);
  assert.deepEqual(r.unread, ['g_en_voices/voices/notes.txt']);
  // the notes beside the pictures are not pictures with a wrong name
  assert.ok(!Object.values(r.games.g.out).flat().some(x => x.includes('README')), JSON.stringify(r.games.g.out));
});

test('a problem of story_core that the check of every game finds is told once', async () => {
  const files = await load(memStore({
    ...CORE_MODULE,
    'story_core/images/magic/Fire_Sign.png': 'x',
    'a_core/module.yaml': 'id: a_core\nkind: game\nuniverse: story\ngame: a\n',
    'a_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01}\n',
    'b_core/module.yaml': 'id: b_core\nkind: game\nuniverse: story\ngame: b\n',
    'b_core/scenes/main.yaml': 'B-1:\n  lines:\n    - {id: b-1_narr_01}\n',
  }));
  const sign = 'image story_core/images/magic/Fire_Sign.png: name must be lowercase Latin letters, digits and hyphens';
  const r = checkAll(files);
  // with what the games share, once, and under no game
  assert.deepEqual(r.modules.typos, [sign]);
  assert.deepEqual(Object.values(r.games).flatMap(g => Object.values(g.out).flat()).filter(x => x.includes('Fire_Sign')), []);
  // the same whichever games are checked: the module manager compares the problems before and after a module is added
  for (const only of [['a'], ['b']]) assert.deepEqual(checkAll(files, only).modules.typos, [sign], only[0]);
});

test('the same fault in the catalogs of two games is two problems, each named in its own file', async () => {
  const game = id => ({
    [`${id}_core/module.yaml`]: `id: ${id}_core\nkind: game\nuniverse: story\ngame: ${id}\n`,
    [`${id}_core/effects/own.yaml`]: 'effects:\n  story:\n    bang: {dir: story_core/sfx/bang}\n',
    [`${id}_core/scenes/main.yaml`]: 'A-1:\n  lines:\n    - {id: a-1_narr_01}\n',
  });
  const r = checkAll(await load(memStore({ ...CORE_MODULE, ...game('saga'), ...game('tale') })));
  for (const g of ['saga', 'tale']) {
    assert.deepEqual(r.games[g].out['missing files'], [`${g}_core/effects/own.yaml: sound "bang": folder story_core/sfx/bang is empty or missing`]);
  }
});

test('pictures outside images/, the pictures of a module no game is built from, a folder that is no module, recordings in a language module', async () => {
  const files = await load(memStore({
    ...CORE_MODULE,
    'story_core/images/bg/notes.txt': 'x',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01}\n',
    'g_core/photo.png': 'x',
    'g_core/extra/pic.JPG': 'x',
    'g2_core/module.yaml': 'id: g2_core\nkind: game\nuniverse: story\ngame: g\n',
    'g2_core/images/bg/lost.png': 'x',
    'loose/cast.yaml': 'a: {}\n',
    'solo_en/module.yaml': 'id: solo_en\nkind: lang\ngame: solo\nlang: en\n',
    'solo_en/voices/s1.mp3': 'x',
  }));
  const r = checkAll(files);
  assert.deepEqual(r.modules.unused, [
    'g_core/extra/pic.JPG: a picture outside images/ is shown by nothing',
    'g_core/photo.png: a picture outside images/ is shown by nothing',
  ]);
  // the second module of the same game is not the one the game is built from: its pictures are listed, not passed over
  assert.deepEqual(r.reserve, ['g2_core/images/bg/lost.png']);
  assert.ok(r.modules.typos.includes('loose: no module.yaml in this folder: it is not a module, the app reads nothing from it'), r.modules.typos.join('\n'));
  // a game known only by its language module: its check stops early, the recordings in the wrong place are still named
  assert.deepEqual(r.games.solo.out.unused, ['solo_en/voices: 1 recording not read: recordings go into the module solo_en_voices']);
});

test('what the page would not get or show is told: a logo that is no picture, a file name with #, a folder that cannot be a module, odd interface strings', async () => {
  const r = checkAll(await load(memStore({
    ...CORE_MODULE,
    'story_core/style.yaml': 'app_logo: story_core/images/brand/app.psd\napp_icon: story_core/images/brand/icon.ico\n',
    'story_core/images/brand/app.psd': 'x',
    'story_core/images/brand/icon.ico': 'x',
    'story_core/effects/a.yaml': 'effects:\n  ui:\n    knock: {dir: story_core/sfx/knock}\n',
    'story_core/effects/b.yaml': 'effects:\n  story:\n    knock: {dir: story_core/sfx/nothing}\n',
    'story_core/sfx/knock/k.mp3': 'x',
    'story_core/scene.yaml': 'transitions:\n  own:\n    wipe: {in: {type: crossfade, sec: 1, sound: [knock]}, out: {type: none}}\n',
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\nabout: [1, 2]\n',
    'story_en/ui/en.json': '{"a": "A", "n": {"one": "1", "other": "2"}, "bad": 5, "worse": {"one": 1}}',
    'story_zz/module.yaml': 'id: story_zz\nkind: ui\nlang: zz\n',
    'story_zz/ui/zz.json': '[]',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\noriginal: en\n',
    'g_core/style.yaml': 'logo: g_core/images/brand/logo.svg\ntitle_logo: g_core/module.yaml\n',
    'g_core/images/brand/logo.svg': 'x',
    'g_core/scenes/one#a.yaml': 'A-2:\n  lines:\n    - {id: a2}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a1}\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/settings.yaml': 'routes: {titel: "Pick"}\nfates: {name: {}}\n',
    'G-RU/module.yaml': 'id: G-RU\nkind: lang\ngame: g\nlang: ru\n',
    'G-RU/phrases/all.yaml': 'narrator: {a1: "x"}\n',
  })));
  const shared = Object.values(r.modules).flat();
  for (const said of [
    'G-RU: a module ID starts with a-z and is made of a-z, 0-9 and _',
    'story_en/module.yaml: about must be a text',
    'story_en/ui/en.json: bad must be a text, or the forms of a counted word (one, other, …), each a text',
    'story_en/ui/en.json: worse must be a text, or the forms of a counted word (one, other, …), each a text',
    'story_zz/ui/zz.json must be a set of key: text',
    'story_core/scene.yaml: transitions.own.wipe.in: sound must be the name of a sound of the catalog',
    // the same name in both groups: the story one is played, and its file is the one named
    'story_core/effects/b.yaml: sound "knock" is in effects.ui too: one name is one sound, the story one is played',
    'story_core/effects/b.yaml: sound "knock": folder story_core/sfx/nothing is empty or missing',
    'story_core/style.yaml: the app logo story_core/images/brand/app.psd is not a picture the app shows (.png, .jpg, .jpeg, .webp)',
    'story_core/style.yaml: the app icon story_core/images/brand/icon.ico is not a picture the app shows (.png, .jpg, .jpeg, .webp)',
    'g_core/scenes/one#a.yaml: ? or # in a file name: from a module folder the app is not given the file (from a module file it is): rename it',
  ]) assert.ok(shared.includes(said), said + '\n' + shared.join('\n'));
  // the counted forms that are texts are not named
  assert.ok(!shared.some(x => x.includes('en.json: n ')), shared.join('\n'));
  // a folder that cannot be a module gives the game nothing: no Russian
  assert.deepEqual(r.games.g.built.game.langs, ['en']);
  assert.deepEqual(r.games.g.out.typos, ['g_en/settings.yaml: routes: unknown key "titel"', 'g_en/settings.yaml: fates: unknown key "name"']);
  assert.deepEqual(r.games.g.out['missing files'], [
    'g_core/style.yaml: the title logo g_core/module.yaml is not a picture the app shows (.png, .jpg, .jpeg, .webp)',
    'g_core/style.yaml: the logo g_core/images/brand/logo.svg is not a picture the app shows (.png, .jpg, .jpeg, .webp)',
  ]);
  assert.equal(r.games.g.built.game.style.logo, undefined);
});

/* The small game of the helpers (TALE) without the modules named. */
const taleWithout = (...ids) => load(memStore(Object.fromEntries(Object.entries(TALE).filter(([p]) => !ids.includes(p.split('/')[0])))));

test('a game without its language modules gets no notes about line names (who speaks is not known yet)', async () => {
  assert.deepEqual(check(await taleWithout('tale_en'), 'tale')['IDs and links'], []);
});

test('a language without its game module gets one note, not one per line', async () => {
  assert.deepEqual(checkGame(await taleWithout('tale_core'), 'tale'), {
    typos: [], 'missing files': [], unused: [],
    'IDs and links': ['module tale_core is not added: the game has no scenes, its texts are not checked'],
  });
});

test('without a voices module a game opens, with nothing to report; with one, its recordings are the voices of the lines', async () => {
  const voices = {
    'tale_en_voices/module.yaml': 'id: tale_en_voices\nkind: voices\ngame: tale\nlang: en\n',
    'tale_en_voices/voices/a1.mp3': 'x',
  };
  const silent = await load(memStore(TALE));
  const lines = f => build(f, 'tale').scenes.flatMap(s => s.lines);
  assert.ok(lines(silent).length > 0 && lines(silent).every(x => !x.voice.en));
  assert.deepEqual(check(silent, 'tale'), { typos: [], 'missing files': [], unused: [], 'IDs and links': [] });
  const voiced = await load(memStore({ ...TALE, ...voices }));
  assert.equal(lines(voiced).find(x => x.id === 'a1').voice.en, 'tale_en_voices/voices/a1.mp3');
});

test('universes: a game opens in the universe its game module names, with that universe\'s look; the list goes by universe', async () => {
  const scene = 'A-1:\n  lines: [{id: a-1_narr_01}]\n';
  const files = await load(memStore({
    'alpha_core/module.yaml': 'id: alpha_core\nkind: core\nuniverse: alpha\ntitle: Alpha World\n',
    'alpha_core/style.yaml': 'colors:\n  accent: "#111111"\napp_logo: alpha_core/images/brand/logo.png\napp_icon: alpha_core/images/brand/icon.png\n',
    'alpha_core/images/brand/logo.png': 'x',
    'alpha_core/images/brand/icon.png': 'x',
    'beta_core/module.yaml': 'id: beta_core\nkind: core\nuniverse: beta\ntitle: Beta World\n',
    'beta_core/style.yaml': 'colors:\n  accent: "#222222"\n',
    'loose_core/module.yaml': 'id: loose_core\nkind: core\n',
    'zed_core/module.yaml': 'id: zed_core\nkind: game\nuniverse: alpha\ngame: zed\n',
    'zed_core/scenes/main.yaml': scene,
    'bee_core/module.yaml': 'id: bee_core\nkind: game\nuniverse: beta\ngame: bee\n',
    'bee_core/scenes/main.yaml': scene,
    'lost_core/module.yaml': 'id: lost_core\nkind: game\nuniverse: gamma\ngame: lost\n',
    'none_core/module.yaml': 'id: none_core\nkind: game\ngame: none\n',
  }));
  const mods = new Modules(files);
  // a core module without a universe is none
  assert.deepEqual({ ...mods.universes() }, { alpha: 'alpha_core', beta: 'beta_core' });
  // lost: its universe is not added; none: it names none, and there are two
  assert.deepEqual(Object.keys(mods.games()).sort(), ['bee', 'zed']);
  const zed = build(files, 'zed');
  const bee = build(files, 'bee');
  assert.deepEqual(zed.games.map(g => [g.id, g.universe.title]), [['zed', 'Alpha World'], ['bee', 'Beta World']]);
  assert.equal(zed.game.style.colors.accent, '#111111');
  assert.equal(bee.game.style.colors.accent, '#222222');
  assert.equal(zed.app_logo, 'alpha_core/images/brand/logo.png');
  assert.equal(bee.app_logo, null);
  assert.equal(mods.appIcon('alpha'), 'alpha_core/images/brand/icon.png');
  assert.equal(mods.appIcon('beta'), null);
  // the page reads the core module of the game's universe whole, of another universe only what the list shows
  const wants = wantedFor(mods.modules(), 'zed');
  assert.ok(wants('alpha_core/scene.yaml') && !wants('beta_core/scene.yaml') && wants('beta_core/style.yaml'));
  const said = status(mods.modules()).filter(s => s.level === 'need').map(s => [s.key, s.game, ...s.args]);
  assert.deepEqual(said, [['mod.s.nolang', 'bee', 'bee_<lang>'], ['mod.s.nolang', 'lost', 'lost_<lang>'], ['mod.s.world', 'lost', 'gamma'],
    ['mod.s.nolang', 'none', 'none_<lang>'], ['mod.s.nouniverse', 'none'], ['mod.s.nolang', 'zed', 'zed_<lang>']]);
  const r = checkAll(files);
  assert.ok(r.modules.typos.includes('loose_core/module.yaml has no universe: it is the universe of no game, the app leaves it out'), r.modules.typos.join('\n'));
  assert.ok(r.modules.typos.includes('none_core/module.yaml has no universe: the game is in the universe only while there is one'));
  assert.ok(r.modules['IDs and links'].includes('module lost_core is in universe gamma, whose core module is not added: the game does not open'));
  assert.ok(r.modules['IDs and links'].includes('game none: none_core/module.yaml names no universe, and there are 2 universes: the game does not open'));
  // a game left out says why it does not open
  assert.throws(() => build(files, 'lost'), /^Error: game "lost": its universe gamma has no core module$/);
  assert.throws(() => build(files, 'none'), /^Error: game "none": no game module names its universe/);
  assert.throws(() => build(files, 'nobody'), /^Error: no game "nobody": there is no nobody_\* module$/);
  // the logo and icon of a universe are found by the check of its games
  assert.deepEqual(Object.values(r.modules).flat().filter(x => /app (logo|icon)/.test(x)), []);
});

test('universes: a game module that names none is in the only universe there is; two core modules of one universe are named', async () => {
  const files = await load(memStore({
    'one_core/module.yaml': 'id: one_core\nkind: core\nuniverse: one\n',
    'two_core/module.yaml': 'id: two_core\nkind: core\nuniverse: one\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\ngame: g\nuniverse: one\n',
    'h_core/module.yaml': 'id: h_core\nkind: game\ngame: h\n',
  }));
  const mods = new Modules(files);
  assert.deepEqual({ ...mods.universes() }, { one: 'one_core' });
  assert.deepEqual(Object.keys(mods.games()).sort(), ['g', 'h']);
  assert.equal(mods.games().h.universe, 'one');
  const r = checkAll(files);
  assert.ok(r.modules['IDs and links'].includes('universe one is given by 2 modules (one_core, two_core): only one is used'));
  // the universe of a game without a title of its own is named by its ID
  assert.deepEqual(build(files, 'g').games.map(g => g.universe), [{ id: 'one', title: 'one' }, { id: 'one', title: 'one' }]);
});
