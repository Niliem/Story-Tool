/* The open game's state without a browser: settings, progress, routes and parts, the progress file, localized() and
   the browser storage (a stand-in). The game data is built by hand, so no modules are needed (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';

import { I18N, T } from '../js/i18n.js';
import {
  app, openGame, pick, tidy, save, resetGame, forgetSeen, importProgress, readKey, APP_KEY, locked, unmet, partOf, played as playedScene, DEF_APP,
  localized, whenRefused, isProgressKey, takeStored, progressFile as writtenFile,
} from '../js/state.js';

// progress file messages with their values, so the tests can tell them apart
const STRINGS = { en: { 'file.bad': 'bad file', 'file.wrong': 'wrong game {0}, open {1}', 'file.missing': 'missing game {0}' } };
I18N.load(STRINGS);

/* The browser storage in memory. broken: writing fails (storage full or turned off); off: reading fails too. */
const storage = {
  items: new Map(),
  broken: false,
  off: false,
  getItem(key) {
    if (this.off) throw new Error('the storage is turned off');
    return this.items.has(key) ? this.items.get(key) : null;
  },
  setItem(key, text) {
    if (this.broken || this.off) throw new Error('the storage is full');
    this.items.set(key, String(text));
  },
};
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });

const storedGame = id => JSON.parse(storage.getItem('story-tool-game:' + id));

// progress is stored per game ID: a new ID for each test keeps the tests apart
let opened = 0;

/* A small game: two parts (one on a route), two routes, three missions, a hero and a companion, one fate group,
   three scenes. */
function smallData(id) {
  return {
    game: {
      id,
      title: { en: 'Tiny' },
      start_mission: 'm1',
      langs: ['en'],
      parts: [{ id: 'main', name: { en: 'Main' } }, { id: 'side', name: { en: 'Side' }, route: 'east' }],
      routes: { list: [{ id: 'east', name: { en: 'East' } }, { id: 'west', name: { en: 'West' } }] },
      fates: { groups: [{ id: 'red', name: { en: 'Red' }, letters: 'AB' }] },
    },
    games: [{ id, title: { en: 'Tiny' } }, { id: 'other', title: { en: 'Other game' } }],
    scenes: [
      { id: 'S1', part: 'main', lines: [] },
      { id: 'S2', part: 'side', lines: [] },
      { id: 'S3', part: 'main', routes: ['west'], lines: [] },
    ],
    missions: [{ id: 'm0', name: 'Prologue' }, { id: 'm1', name: 'First' }, { id: 'm2', name: 'Second' }],
    party: { heroes: ['anwen'], companions: ['bel'] },
    speakers: {},
    hidden_names: [],
  };
}

function smallGame() {
  opened += 1;
  const id = 'tiny' + opened;
  openGame(smallData(id));
  return id;
}

/* The same game opened incomplete (its language module alone): no scenes, missions, routes, party or fates. */
function bareData(id) {
  return {
    ...smallData(id),
    game: { id, title: { en: 'Tiny' }, langs: ['en'] },
    scenes: [],
    missions: [],
    party: { heroes: [], companions: [] },
  };
}

/* Progress in every part of the small game, stored as the page does after a change. */
function play() {
  app.S.seen.S1 = true;
  app.S.seen.S3 = true;
  app.S.mission = 'm2';
  app.S.route = 'west';
  app.S.fates['red:A'] = true;
  app.S.party.bel = true;
  app.S.known_names.anwen = true;
  save();
}

/* The progress as the view has it. */
function played() {
  return [{ ...app.S.seen }, app.S.mission, app.S.route, { ...app.S.fates }, { ...app.S.party }, { ...app.S.known_names }];
}

// what play() leaves, and a game nobody played
const PLAYED = [{ S1: true, S3: true }, 'm2', 'west', { 'red:A': true }, { anwen: true, bel: true }, { anwen: true }];
const FRESH = [{}, 'm1', '', {}, { anwen: true, bel: false }, {}];

function progressFile(game, progress = {}, settings = {}) {
  return { app: 'story-tool', game, settings, progress };
}

test('pick keeps only known keys with values of the right type', () => {
  const def = { lang: 'en', autoplay: true, volVoice: 100, seen: {} };
  const src = { lang: 'ru', autoplay: 'yes', volVoice: 50, seen: { S1: true }, extra: 1 };
  assert.deepEqual(pick(src, def), { lang: 'ru', volVoice: 50, seen: { S1: true } });
});

test('pick takes only plain objects where the default is an object, and copies them', () => {
  const def = { seen: {}, known_names: {}, fates: {} };
  const seen = { S1: true };
  const out = pick({ seen, known_names: ['a'], fates: null }, def);
  assert.deepEqual(out, { seen: { S1: true } });
  assert.notEqual(out.seen, seen);
});

test('pick of nothing gives an empty object', () => {
  assert.deepEqual(pick(null, DEF_APP), {});
  assert.deepEqual(pick(undefined, DEF_APP), {});
});

test('tidy drops unknown scenes and marks that are not true', () => {
  smallGame();
  app.S.seen = { S1: true, gone: true, S2: false, S3: 'yes' };
  tidy();
  assert.deepEqual({ ...app.S.seen }, { S1: true });
});

test('tidy resets an unknown route and mission, and drops unknown heroes and fates', () => {
  smallGame();
  app.S.route = 'north';
  app.S.mission = 'm9';
  app.S.party = { anwen: false, stranger: true, bel: 'yes' };
  app.S.fates = { 'red:A': true, 'red:C': true, 'blue:A': true, 'red:B': false };
  app.S.known_names = { anwen: true, bel: 'no' };
  tidy();
  assert.equal(app.S.route, '');
  // the mission the game starts at (start_mission), not the first one
  assert.equal(app.S.mission, 'm1');
  assert.deepEqual({ ...app.S.party }, { anwen: false, bel: false });
  assert.deepEqual({ ...app.S.fates }, { 'red:A': true });
  assert.deepEqual({ ...app.S.known_names }, { anwen: true });
});

test('tidy keeps a known route and mission', () => {
  smallGame();
  app.S.route = 'west';
  app.S.mission = 'm2';
  tidy();
  assert.equal(app.S.route, 'west');
  assert.equal(app.S.mission, 'm2');
});

test('a scene belongs to its part, and otherwise to the first part', () => {
  smallGame();
  assert.equal(partOf({ part: 'side' }).id, 'side');
  assert.equal(partOf({ part: 'unknown' }).id, 'main');
  // an Object.prototype name is not a part either
  assert.equal(partOf({ part: 'constructor' }).id, 'main');
});

test('without a chosen route no scene is locked', () => {
  smallGame();
  app.S.route = '';
  for (const s of app.data.scenes) assert.equal(locked(s), false, s.id);
});

test('the fate tokens of the party allow a scene or not: all of needs, one of any, none of none', () => {
  smallGame();
  const scene = (needs = [], any = [], none = []) => ({ tokens: { needs, any, none, gives: ['red:Z'] } });
  app.S.fates = {};
  // no conditions, or only gives: always allowed
  assert.equal(unmet({}), false);
  assert.equal(unmet(scene()), false);
  assert.equal(unmet(scene(['red:A'])), true);
  assert.equal(unmet(scene([], ['red:A', 'red:B'])), true);
  assert.equal(unmet(scene([], [], ['red:A'])), false);
  app.S.fates = { 'red:A': true };
  assert.equal(unmet(scene(['red:A'])), false);
  assert.equal(unmet(scene(['red:A', 'red:B'])), true);
  assert.equal(unmet(scene([], ['red:A', 'red:B'])), false);
  assert.equal(unmet(scene([], [], ['red:A'])), true);
  assert.equal(unmet(scene(['red:A'], [], ['red:B'])), false);
  app.S.fates = {};
});

test('a scene from another route is locked: by its own routes first, then by its part', () => {
  smallGame();
  const [s1, s2, s3] = app.data.scenes;
  app.S.route = 'east';
  assert.equal(locked(s1), false);
  assert.equal(locked(s2), false);
  assert.equal(locked(s3), true);
  app.S.route = 'west';
  assert.equal(locked(s1), false);
  assert.equal(locked(s2), true);
  assert.equal(locked(s3), false);
  // an empty list of routes means every route
  assert.equal(locked({ part: 'side', routes: [] }), false);
});

test('a scene is played as the branch of the party plays it; a branch with no lines of its own in it is locked', () => {
  smallGame();
  const lines = ids => ids.map(id => ({ id, voice: id.endsWith('v') ? 'x.mp3' : undefined }));
  const s = { ...app.data.scenes[0], routes: null, lines: [], dur: '0:10', route_lines: { west: lines(['a', 'bv']) }, route_dur: { west: '0:20' } };
  app.S.route = '';
  assert.deepEqual([playedScene(s).lines, playedScene(s).dur], [[], '0:10']);
  assert.equal(locked(s), true);
  app.S.route = 'west';
  const p = playedScene(s);
  assert.deepEqual([p.lines.map(l => l.id), p.dur, p.voiced], [['a', 'bv'], '0:20', 1]);
  assert.equal(locked(s), false);
  app.S.route = 'east';
  assert.deepEqual([playedScene(s).lines, playedScene(s).dur], [[], '0:10']);
  // the pictures and their count are those of the branch's lines, with the outcome frame
  const pics = { ...s, bgs: ['hall', 'cave', 'end'], outcome: 'end', route_lines: { west: [{ id: 'a', bg: 'hall' }] } };
  app.S.route = 'west';
  const p2 = playedScene(pics);
  assert.deepEqual(p2.bgs, ['hall', 'end']);
  assert.equal(p2.drawn, p2.bgs.filter(b => Object.hasOwn(app.data.bg || {}, b)).length);
  app.S.route = '';
});

test('a file that is not a progress file is refused and nothing changes', () => {
  const id = smallGame();
  app.S.seen = { S1: true };
  const bad = [
    null,
    [],
    'text',
    { app: 'something else', game: id, settings: {}, progress: {} },
    { app: 'story-tool', game: id, progress: {} },
    { app: 'story-tool', game: 5, settings: {}, progress: {} },
    { app: 'story-tool', game: id, settings: {}, progress: [] },
  ];
  for (const file of bad) {
    assert.throws(() => importProgress(file), { message: T('file.bad') });
  }
  assert.deepEqual({ ...app.S.seen }, { S1: true });
});

test('a file of another game is refused: it names that game, or says the game is not in the app', () => {
  smallGame();
  app.S.seen = { S1: true };
  assert.throws(() => importProgress(progressFile('other')), { message: 'wrong game Other game, open Tiny' });
  assert.throws(() => importProgress(progressFile('nowhere')), { message: 'missing game nowhere' });
  assert.deepEqual({ ...app.S.seen }, { S1: true });
});

test('a good file replaces the progress, and unknown scenes, missions and heroes are dropped', () => {
  const id = smallGame();
  app.S.seen = { S2: true };
  const progress = {
    mission: 'm2',
    route: 'west',
    party: { anwen: false, bel: true, stranger: true },
    seen: { S1: true, S3: true, gone: true },
    fates: { 'red:B': true },
  };
  importProgress(progressFile(id, progress, { autoplay: false, volFx: 10, unknown: 1 }));
  assert.equal(app.S.mission, 'm2');
  assert.equal(app.S.route, 'west');
  assert.deepEqual({ ...app.S.party }, { anwen: false, bel: true });
  assert.deepEqual({ ...app.S.seen }, { S1: true, S3: true });
  assert.deepEqual({ ...app.S.fates }, { 'red:B': true });
  assert.equal(app.S.autoplay, false);
  assert.equal(app.S.volFx, 10);
  assert.equal('unknown' in app.S, false);
});

test('a file in a language the game is not in keeps the language being read, though the interface has it', t => {
  const id = smallGame();
  I18N.load({ zz: { 'file.bad': 'zz' } });
  t.after(() => I18N.load(STRINGS, true));
  assert.ok(I18N.has('zz') && !app.langs.includes('zz'));
  const lang = app.S.lang;
  importProgress(progressFile(id, {}, { lang: 'zz', volFx: 10 }));
  assert.equal(app.S.lang, lang);
  assert.equal(app.S.volFx, 10);
  // a file that names no language, or something that is not one, is not a file in English
  app.langs.push('ru');
  app.S.lang = 'ru';
  const reading = app.S.lang;
  for (const settings of [{}, { lang: 5 }]) {
    importProgress(progressFile(id, {}, settings));
    assert.equal(app.S.lang, reading, JSON.stringify(settings));
  }
});

test('a good file with an unknown mission starts from the default mission', () => {
  const id = smallGame();
  importProgress(progressFile(id, { mission: 'm9' }));
  assert.equal(app.S.mission, 'm1');
  assert.deepEqual({ ...app.S.seen }, {});
});

test('a setting from a progress file must be a usable number: 1e999 is not taken', () => {
  assert.deepEqual(pick({ volFx: 1e999, volVoice: 50, autoplay: true }, DEF_APP), { volVoice: 50, autoplay: true });
  assert.deepEqual(pick({ volFx: NaN }, DEF_APP), {});
});

test('the party from a progress file takes only the party members, never inherited names', () => {
  smallGame();
  app.S.party = JSON.parse('{"toString": true, "__proto__": true, "constructor": false, "anwen": true}');
  tidy();
  assert.deepEqual(Object.keys(app.S.party).sort(), Object.keys(app.defGame.party).sort());
  assert.equal(app.S.party.anwen, true);
});

test('the game in a language is a copy: the built game keeps its {lang: text} maps for other languages', () => {
  const built = {
    scenes: [{
      id: 'S1', title: { en: 'The Gate', ru: '\u0412\u043e\u0440\u043e\u0442\u0430' }, chapter: { en: 'Act I' }, heading: { en: 'Act I' }, scene: { en: 'The Gate' },
      cond: { en: 'Always.' }, dur: { en: '0:05', ru: '0:07' },
      lines: [
        { id: 's1_narr_01', who: 'narrator', text: { en: 'Open it.', ru: '\u041e\u0442\u043a\u0440\u043e\u0439.' }, voice: { ru: 'g_ru_voices/voices/s1_narr_01.mp3' }, voice_sec: { ru: 2.5 } },
        { id: 's1_hero_01', who: 'hero', text: { en: 'No.' }, voice: {}, voice_sec: {}, offscreen: 'caption', caption: { en: 'A voice' } },
      ],
    }],
    missions: [{ id: 'M1', name: { en: 'Act I' }, heading: { en: 'One' }, part: 'main' }],
    speakers: { hero: { name: { en: 'Hero' }, plate: { en: 'The Hero' }, color: '#fff' } },
    hidden_names: [{ speaker: 'hero', alias: { ru: '\u041d\u0435\u0437\u043d\u0430\u043a\u043e\u043c\u0435\u0446' }, revealed_by: [] }],
  };
  const before = structuredClone(built);
  I18N.set('ru');
  const ru = localized(built);
  I18N.set('en');
  const en = localized(built);
  assert.deepEqual(built, before);
  const s = ru.scenes[0];
  assert.deepEqual([s.title, s.chapter, s.cond, s.dur, s.voiced, s.fb], ['\u0412\u043e\u0440\u043e\u0442\u0430', '', '', '0:07', 1, 1]);
  assert.deepEqual([s.lines[0].text, s.lines[0].voice_sec, s.lines[0].fb], ['\u041e\u0442\u043a\u0440\u043e\u0439.', 2.5, false]);
  // no text: the line ID; no recording: no voice field
  assert.deepEqual([s.lines[1].text, s.lines[1].fb, 'voice' in s.lines[1], s.lines[1].caption], ['s1_hero_01', true, false, '']);
  assert.deepEqual([ru.speakers.hero.name, ru.hidden_names[0].alias, ru.missions[0].name], ['hero', '\u041d\u0435\u0437\u043d\u0430\u043a\u043e\u043c\u0435\u0446', 'M1']);
  // the other language from the same built game
  const e = en.scenes[0];
  assert.deepEqual([e.title, e.cond, e.voiced, e.fb, e.lines[1].caption], ['The Gate', 'Always.', 0, 0, 'A voice']);
  assert.deepEqual([en.speakers.hero.plate, en.hidden_names[0].alias], ['The Hero', 'hero']);
  // what the search and the gaps read
  assert.deepEqual([e._all.title, e.lines[0]._all.text, en.speakers.hero._all.name], [built.scenes[0].title, built.scenes[0].lines[0].text, { en: 'Hero' }]);
});

test('a game is remembered as the last opened one only when the page stores it, not when it is opened', () => {
  const first = smallGame();
  save();
  assert.equal(readKey(APP_KEY).game, first);
  // opened but not drawn yet: the previous game stays the last opened one and nothing is stored for the new one
  const second = smallGame();
  assert.equal(readKey(APP_KEY).game, first);
  assert.equal(storage.getItem('story-tool-game:' + second), null);
  save();
  assert.equal(readKey(APP_KEY).game, second);
});

test('progress survives a game opened incomplete: it stays stored and comes back with the game', () => {
  const id = smallGame();
  play();
  const before = storedGame(id);
  // the game without scenes: the view is empty (known names do not depend on the game data)
  openGame(bareData(id));
  assert.deepEqual(played(), [{}, '', '', {}, {}, { anwen: true }]);
  // what the page stores meanwhile does not touch the progress
  app.S.volFx = 5;
  save();
  assert.deepEqual(storedGame(id), before);
  // the whole game again
  openGame(smallData(id));
  assert.deepEqual(played(), PLAYED);
  assert.equal(app.S.volFx, 5);
});

test('a game opened with a part missing: what the player changes is stored, what the game does not know is kept', () => {
  const id = smallGame();
  play();
  // one scene and one mission gone, no routes, no fates, no companion
  const part = () => {
    const data = smallData(id);
    data.scenes = data.scenes.slice(0, 2);
    data.missions = data.missions.slice(0, 2);
    data.game.routes = { list: [] };
    data.game.fates = { groups: [] };
    data.party = { heroes: ['anwen'], companions: [] };
    return data;
  };
  openGame(part());
  assert.deepEqual(played(), [{ S1: true }, 'm1', '', {}, { anwen: true }, { anwen: true }]);
  app.S.seen.S2 = true;
  app.S.party.anwen = false;
  save();
  openGame(smallData(id));
  assert.deepEqual(played(), [{ S1: true, S2: true, S3: true }, 'm2', 'west', { 'red:A': true }, { anwen: false, bel: true }, { anwen: true }]);
  // a mission picked in the incomplete game replaces the stored one; the route nobody could pick stays
  openGame(part());
  app.S.mission = 'm0';
  save();
  openGame(smallData(id));
  assert.equal(app.S.mission, 'm0');
  assert.equal(app.S.route, 'west');
});

test('a reset clears the progress for good, also what is kept for the parts of the game that are missing', () => {
  const id = smallGame();
  play();
  openGame(bareData(id));
  resetGame();
  openGame(smallData(id));
  assert.deepEqual(played(), FRESH);
  // the watched marks alone: the rest stays
  play();
  openGame(bareData(id));
  forgetSeen();
  openGame(smallData(id));
  assert.deepEqual(played(), [{}, ...PLAYED.slice(1)]);
});

test('a progress file replaces everything stored, also what is kept for the parts of the game that are missing', () => {
  const id = smallGame();
  play();
  openGame(bareData(id));
  importProgress(progressFile(id, { seen: { S2: true, S9: 'yes' }, mission: 'm0' }));
  save();
  assert.deepEqual(storedGame(id).seen, { S2: true });
  openGame(smallData(id));
  assert.deepEqual(played(), [{ S2: true }, 'm0', ...FRESH.slice(2)]);
});

test('stored data that is broken or of another shape gives the defaults and never stops the game from opening', () => {
  const id = smallGame();
  const broken = ['{"seen": {"S1": tr', 'not JSON at all', '', '[1, 2]', '"text"', '5', 'null'];
  for (const text of broken) {
    storage.items.set('story-tool-game:' + id, text);
    storage.items.set(APP_KEY, text);
    assert.equal(readKey(APP_KEY), null, text);
    openGame(smallData(id));
    assert.deepEqual(played(), FRESH, text);
    assert.equal(app.S.volVoice, DEF_APP.volVoice, text);
  }
  // values of the wrong kind (as another app version might store them) are dropped one by one
  const old = { seen: ['S1'], mission: 2, route: 'west', party: 'anwen', fates: { 'red:A': 1, 'red:B': true }, known_names: null, level: 3 };
  storage.items.set('story-tool-game:' + id, JSON.stringify(old));
  storage.items.set(APP_KEY, JSON.stringify({ lang: 5, volFx: '10', volVoice: 30, autoplay: 0, game: {} }));
  openGame(smallData(id));
  assert.deepEqual(played(), [{}, 'm1', 'west', { 'red:B': true }, { anwen: true, bel: false }, {}]);
  assert.deepEqual([app.S.lang, app.S.volFx, app.S.volVoice, app.S.autoplay], ['en', DEF_APP.volFx, 30, DEF_APP.autoplay]);
  // the page stores a clean shape over it
  save();
  assert.equal(readKey(APP_KEY).game, id);
  assert.deepEqual(Object.keys(storedGame(id)).sort(), ['fates', 'known_names', 'mission', 'party', 'route', 'seen']);
  assert.deepEqual(storedGame(id).fates, { 'red:B': true });
});

test('a storage that cannot be written or read: the progress holds for the page session', t => {
  t.after(() => {
    storage.broken = false;
    storage.off = false;
  });
  const id = smallGame();
  save();
  const stored = storage.getItem('story-tool-game:' + id);
  storage.broken = true;
  play();
  // nothing was written
  assert.equal(storage.getItem('story-tool-game:' + id), stored);
  // reopened (a language change): the progress holds and it is still the last opened game
  openGame(smallData(id));
  assert.deepEqual(played(), PLAYED);
  assert.equal(readKey(APP_KEY).game, id);
  // the storage works again: the next change is written and read back
  storage.broken = false;
  app.S.seen.S2 = true;
  save();
  assert.deepEqual(storedGame(id).seen, { S1: true, S2: true, S3: true });
  openGame(smallData(id));
  assert.equal(app.S.seen.S2, true);
  // reading fails too (storage turned off): defaults, no error, and a change still holds
  storage.off = true;
  opened += 1;
  const other = 'tiny' + opened;
  assert.equal(readKey('story-tool-game:' + other), null);
  openGame(smallData(other));
  assert.deepEqual(played(), FRESH);
  play();
  openGame(smallData(other));
  assert.deepEqual(played(), PLAYED);
});

test('a storage that refuses a write says so once', t => {
  t.after(() => {
    storage.broken = false;
    whenRefused(null);
  });
  let told = 0;
  whenRefused(() => {
    told += 1;
  });
  smallGame();
  save();
  assert.equal(told, 0);
  storage.broken = true;
  save();
  app.S.seen.S2 = true;
  save();
  assert.equal(told, 1);
});

test('progress stored by another tab is taken, so this tab does not write its older copy over it', () => {
  const id = smallGame();
  app.S.volFx = 15;
  save();
  assert.ok(isProgressKey('story-tool-game:' + id) && isProgressKey(null));
  assert.ok(!isProgressKey('story-tool-game:other') && !isProgressKey(APP_KEY));
  // the other tab: a scene watched, a mark of this tab's removed, another mission
  storage.setItem('story-tool-game:' + id, JSON.stringify({ ...storedGame(id), seen: { S2: true }, mission: 'm2' }));
  takeStored();
  assert.deepEqual({ ...app.S.seen }, { S2: true });
  assert.equal(app.S.mission, 'm2');
  // the app's own settings stay this tab's
  assert.equal(app.S.volFx, 15);
  // a change here keeps the other tab's
  app.S.seen.S1 = true;
  save();
  assert.deepEqual(storedGame(id).seen, { S1: true, S2: true });
  assert.equal(storedGame(id).mission, 'm2');
});

test('the open game knows the scene of every line, for names revealed by a line', () => {
  opened += 1;
  const data = smallData('lines' + opened);
  data.scenes[0].lines = [{ id: 's1_narr_01' }, { id: 's1_kai_01' }];
  data.scenes[1].lines = [{ id: 's2_narr_01' }];
  openGame(data);
  assert.deepEqual({ ...app.lineScene }, { s1_narr_01: 'S1', s1_kai_01: 'S1', s2_narr_01: 'S2' });
});

test('the progress file written by the app is read back by it: the same progress and settings after a reset', () => {
  const id = smallGame();
  play();
  app.S.volFx = 25;
  save();
  const file = JSON.parse(JSON.stringify(writtenFile()));
  assert.equal(file.game, id);
  resetGame();
  app.S.volFx = 60;
  assert.deepEqual(played(), FRESH);
  importProgress(file);
  assert.deepEqual(played(), PLAYED);
  assert.equal(app.S.volFx, 25);
});

test('a new party starts at the mission the game names, or at the first one', () => {
  smallGame();
  assert.equal(app.S.mission, 'm1');
  opened += 1;
  const data = smallData('tiny' + opened);
  delete data.game.start_mission;
  openGame(data);
  assert.equal(app.S.mission, 'm0');
  // a start the game does not have (its mission is in a module that is missing)
  opened += 1;
  const lost = smallData('tiny' + opened);
  lost.game.start_mission = 'm9';
  openGame(lost);
  assert.equal(app.S.mission, 'm0');
});
