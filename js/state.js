/* The open game and its state. localStorage keys: story-tool-app (app-wide settings and the last game) and
   story-tool-game:<game> (that game's progress); data/http-store.js keeps story-tool.durations (recording lengths). */
import { I18N, T } from './i18n.js';
import { download } from './util.js';
import { dict, has, isMap, everyLine, truthy } from './data/values.js';
import { DEFAULT_COLORS } from './data/rules.js';

export const APP_KEY = 'story-tool-app';
// the app field of a progress file
const PROGRESS_APP = 'story-tool';
const GAME_KEY = id => 'story-tool-game:' + id;

/* Writes localStorage refused (disabled or full), kept until reload; they win over the older stored value. */
const memory = new Map();
// told once, at the first refused write (main.js tells the user)
let onRefused = null;
let refused = false;

/* fn is called once if the browser refuses to store the progress. */
export function whenRefused(fn) {
  onRefused = fn;
  refused = false;
}

export function readKey(key) {
  try {
    const text = memory.has(key) ? memory.get(key) : localStorage.getItem(key);
    const v = JSON.parse(text || 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch (e) {
    return null;
  }
}

function writeKey(key, value) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    memory.delete(key);
  } catch (e) {
    memory.set(key, text);
    if (refused) return;
    refused = true;
    if (onRefused) onRefused();
  }
}

/* A {lang: text} map or a plain text in the selected language; '' if missing. */
export const L = v => (v && typeof v === 'object' ? (v[I18N.lang] ?? '') : (v ?? ''));

export const DEF_APP = {
  lang: 'en', showStats: false, hideLocked: false, autoplay: true, volVoice: 100, volFx: 60,
};

/* The open game. openGame() fills it; other modules read and change its fields. */
export const app = {
  // data/build.js output: texts are {lang: text} maps
  built: null,
  // built in the selected language (localized)
  data: null,
  // data.game
  game: null,
  langs: [],
  parts: [], part: {}, routes: [], routeIds: [''], routeName: {},
  missions: [], missionName: {},
  // line ID → scene code, for names revealed by a line (reveals)
  lineScene: {},
  party: [], fates: [], fateKeys: new Set(),
  // S: settings (DEF_APP) and this game's progress (defGame)
  defGame: {}, S: {},
  filter: { q: '' },
  progressMsg: '',
  // data/sources.js openModules, set by main.js; kept when no game opens (first screen)
  sources: null,
};

/* Only the keys of def, with values of the same type. */
export function pick(src, def) {
  const out = {};
  for (const k of Object.keys(def)) {
    if (!src || !(k in src)) continue;
    if (typeof def[k] === 'object') {
      if (isMap(src[k])) out[k] = structuredClone(src[k]);
    } else if (typeof src[k] === typeof def[k] && (typeof def[k] !== 'number' || Number.isFinite(src[k]))) {
      // JSON 1e999 parses as Infinity
      out[k] = src[k];
    }
  }
  return out;
}

/* A copy of the built game with every {lang: text} map resolved to the selected language (missing → the ID); built is
   not changed. Added: line fb (no text), scene voiced and fb (line counts), and _all (the original maps for
   search and the gap statistics). */
export function localized(built) {
  const lg = I18N.lang;
  const tx = (v, miss) => (v && typeof v === 'object' ? (v[lg] ?? miss) : (v ?? miss));
  const there = v => !!v && typeof v === 'object' && lg in v;
  const line = l => {
    const out = { ...l, text: tx(l.text, l.id), fb: !there(l.text), _all: { text: l.text } };
    // no recording in this language: no voice keys at all
    for (const k of ['voice', 'voice_sec']) {
      const v = tx(l[k], undefined);
      if (v) out[k] = v;
      else delete out[k];
    }
    if (l.offscreen === 'caption') out.caption = tx(l.caption, '');
    return out;
  };
  const scenes = built.scenes.map(s => {
    const lines = s.lines.map(line);
    const own = Object.entries(s.route_lines || {});
    return {
      ...s,
      title: tx(s.title, s.id),
      chapter: tx(s.chapter, ''),
      heading: tx(s.heading, ''),
      scene: tx(s.scene, s.id),
      cond: tx(s.cond, ''),
      dur: tx(s.dur, ''),
      lines,
      route_lines: dict(own.map(([r, ls]) => [r, ls.map(line)])),
      route_dur: dict(own.map(([r]) => [r, tx(s.route_dur[r], '')])),
      voiced: lines.filter(l => l.voice).length,
      fb: lines.filter(l => l.fb).length,
      _all: { title: s.title },
    };
  });
  const missions = built.missions.map(m => ({ ...m, name: tx(m.name, m.id), heading: tx(m.heading, '') }));
  const speakers = dict(Object.entries(built.speakers).map(([id, p]) => [id, {
    ...p, name: tx(p.name, id), plate: tx(p.plate, id), _all: { name: p.name },
  }]));
  const hidden = built.hidden_names.map(k => ({ ...k, alias: tx(k.alias, k.speaker) }));
  return { ...built, scenes, missions, speakers, hidden_names: hidden };
}

export function openGame(data) {
  const game = data.game;
  Object.assign(app, { data, game, langs: game.langs || [], filter: { q: '' } });
  app.parts = (game.parts || []).map(p => ({
    id: p.id, name: L(p.name) || p.id, group: L(p.group), c: p.color || DEFAULT_COLORS.part,
    route: p.route || '', sub: !!p.route, extra: !!p.extra, flat: !!p.flat,
  }));
  if (!app.parts.length) {
    app.parts.push({
      id: 'main', name: L(game.title) || game.id, group: '', c: DEFAULT_COLORS.part, route: '', sub: false, extra: false,
      flat: false,
    });
  }
  app.part = dict(app.parts.map(p => [p.id, p]));
  app.routes = ((game.routes || {}).list || []).map(r => ({ id: r.id, name: L(r.name) || r.id }));
  app.routeIds = ['', ...app.routes.map(r => r.id)];
  app.routeName = dict(app.routes.map(r => [r.id, r.name]));
  app.lineScene = dict(data.scenes.flatMap(s => everyLine(s).map(l => [l.id, s.id])));
  app.missions = data.missions.map(m => m.id);
  app.missionName = dict(data.missions.map(m => [m.id, m.name]));
  app.party = data.party.heroes.concat(data.party.companions);
  app.fates = ((game.fates || {}).groups || []).map(g => ({
    id: g.id, name: L(g.name) || g.id, token: L(g.token || {}) || L(g.name) || g.id,
    letters: String(g.letters || ''), text: g.text, fill: g.fill,
  }));
  app.fateKeys = new Set(app.fates.flatMap(g => [...g.letters].map(l => g.id + ':' + l)));
  app.defGame = {
    // a game may start past its first mission (a prologue read before the table sits down)
    mission: game.start_mission && app.missions.includes(game.start_mission) ? game.start_mission : app.missions[0] || '',
    route: '',
    party: Object.fromEntries(app.party.map(c => [c, data.party.heroes.includes(c)])),
    known_names: {}, fates: {}, seen: {},
  };
  const own = pick(readKey(APP_KEY), DEF_APP);
  const perGame = pick(readKey(GAME_KEY(game.id)), app.defGame);
  app.S = { ...structuredClone(defaults()), ...own, ...perGame };
  tidy();
  hold(perGame);
  // nothing is saved here: main.js saves once the game is shown
}

const defaults = () => ({ ...DEF_APP, ...app.defGame });

/* key is where the open game's progress is stored; null stands for every key (the storage was cleared). */
export const isProgressKey = key => !!app.game && (key === null || key === GAME_KEY(app.game.id));

/* Take the open game's progress as another tab of the app has just stored it, so the two tabs hold the same and neither
   writes its older copy over the other's. The app's own settings (language, volumes) stay this tab's. */
export function takeStored() {
  const perGame = pick(readKey(GAME_KEY(app.game.id)), app.defGame);
  app.S = { ...app.S, ...structuredClone(app.defGame), ...perGame };
  tidy();
  hold(perGame);
}

/* Stored progress for scenes, tokens, party members, mission and route the game lacks right now (a module is missing).
   The page works on the tidy app.S; save() writes it merged with this, so nothing is lost until the module returns. */
let held = { seen: [], fates: [], party: [], mission: null, route: null };

// unknown keys of a stored map whose values have the right kind
const strays = (map, known, right) => Object.entries(map || {}).filter(([k, v]) => !known(k) && right(v));

/* Hold what tidy() dropped from raw (stored or imported progress). Call after tidy(). */
function hold(raw) {
  const ids = new Set(app.data.scenes.map(s => s.id));
  const yes = v => v === true;
  held = {
    seen: strays(raw.seen, k => ids.has(k), yes),
    fates: strays(raw.fates, k => app.fateKeys.has(k), yes),
    party: strays(raw.party, k => has(app.defGame.party, k), v => typeof v === 'boolean'),
    // kept until the user picks another
    mission: typeof raw.mission === 'string' && raw.mission !== app.S.mission ? raw.mission : null,
    route: typeof raw.route === 'string' && raw.route !== app.S.route ? raw.route : null,
  };
}

/* app.S merged with what is held. */
function storedProgress() {
  const view = pick(app.S, app.defGame);
  // a choice the player made replaces the held one
  if (app.S.mission !== app.defGame.mission) held.mission = null;
  if (app.S.route !== '') held.route = null;
  return {
    ...view,
    mission: held.mission ?? view.mission,
    route: held.route ?? view.route,
    seen: { ...Object.fromEntries(held.seen), ...view.seen },
    fates: { ...Object.fromEntries(held.fates), ...view.fates },
    party: { ...Object.fromEntries(held.party), ...view.party },
  };
}

/* Drop unknown keys and values from app.S. */
export function tidy() {
  const S = app.S;
  if (typeof S.lang !== 'string' || !(app.langs.includes(S.lang) || I18N.has(S.lang))) S.lang = I18N.lang;
  if (!app.routeIds.includes(S.route)) S.route = '';
  if (!app.missions.includes(S.mission)) S.mission = app.defGame.mission;
  // dict(): no prototype, so "constructor" is not a known name or a watched scene
  S.known_names = dict(Object.entries(S.known_names || {}).filter(([, v]) => typeof v === 'boolean'));
  const party = Object.entries(S.party || {}).filter(([k, v]) => has(app.defGame.party, k) && typeof v === 'boolean');
  S.party = Object.assign(Object.create(null), app.defGame.party, Object.fromEntries(party));
  S.fates = dict(Object.entries(S.fates || {}).filter(([k, v]) => app.fateKeys.has(k) && v === true));
  const ids = new Set(app.data.scenes.map(s => s.id));
  S.seen = dict(Object.entries(S.seen || {}).filter(([k, v]) => ids.has(k) && v === true));
}

export function save() {
  writeKey(APP_KEY, { ...pick(app.S, DEF_APP), game: app.game.id });
  writeKey(GAME_KEY(app.game.id), storedProgress());
}

/* Clear the open game's progress, held parts included. */
export function resetGame() {
  app.S = { ...app.S, ...structuredClone(app.defGame) };
  tidy();
  hold({});
  save();
}

/* Clear watched marks, held ones included. */
export function forgetSeen() {
  app.S.seen = Object.create(null);
  held.seen = [];
  save();
}

// falls back to the first part, so an unknown code does not break the gallery
export const partOf = s => app.part[s.part] || app.parts[0];

/* The scene as the party's branch plays it: its lines, length and recordings on that branch (route blocks of the
   scene file, build.js route_lines); the scene as it is when the branch has no lines of its own. */
export function played(s) {
  // a scene without route blocks is the same on every branch
  if (!truthy(s.route_lines)) return s;
  const r = app.S.route;
  const named = r && has(s.route_lines, r);
  const lines = named ? s.route_lines[r] : s.lines;
  // the pictures these lines show, in the scene's order, and the outcome frame
  const bgs = (s.bgs || []).filter(b => lines.some(l => l.bg === b) || b === s.outcome);
  const shown = (app.data && app.data.bg) || {};
  const own = {
    lines,
    bgs,
    drawn: bgs.filter(b => has(shown, b)).length,
    voiced: lines.filter(l => l.voice).length,
    fb: lines.filter(l => l.fb).length,
  };
  if (!named) return { ...s, ...own };
  return {
    ...s,
    ...own,
    dur: s.route_dur[r],
    thumb: (s.route_thumb || {})[r] || s.thumb,
    outcome_air: (s.route_outcome_air || {})[r] ?? s.outcome_air,
  };
}

/* A scene of another route is dimmed, and one with no lines on the party's branch. s.routes is null for a scene of no
   known quest, which goes by its part. */
export function locked(s) {
  const route = app.S.route;
  // only route blocks can leave a branch without lines
  if (truthy(s.route_lines) && !played(s).lines.length) return true;
  if (!route) return false;
  if (Array.isArray(s.routes)) return s.routes.length > 0 && !s.routes.includes(route);
  const p = partOf(s);
  return !!(p.route && p.route !== route);
}

/* The party's fate tokens do not allow the scene (conditions.yaml). Such a scene is only dimmed, never hidden. */
export function unmet(s) {
  const t = s.tokens;
  if (!t) return false;
  const has = k => !!app.S.fates[k];
  return !t.needs.every(has) || (t.any.length > 0 && !t.any.some(has)) || t.none.some(has);
}

export const who = id => app.data.speakers[id] || { name: id, plate: id, color: DEFAULT_COLORS.speaker, sprite: null };
// the name on the nameplate (cast.yaml plate), often shorter than the full name
export const shortName = id => who(id).plate;

/* The progress file of the open game, as importProgress takes it: { app: 'story-tool', game, settings,
   progress }; it loads only into the same game, otherwise nothing changes. */
export function progressFile() {
  return {
    app: PROGRESS_APP, saved: new Date().toISOString(),
    game: app.game.id, settings: pick(app.S, DEF_APP), progress: storedProgress(),
  };
}

export function exportProgress() {
  const data = progressFile();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  download(blob, 'story-tool-' + app.game.id + '-progress-' + new Date().toISOString().slice(0, 10) + '.json');
}

export function importProgress(data) {
  if (!isMap(data) || data.app !== PROGRESS_APP || !isMap(data.settings)) throw new Error(T('file.bad'));
  const game = data.game, progress = data.progress;
  if (typeof game !== 'string' || !isMap(progress)) throw new Error(T('file.bad'));
  if (game !== app.game.id) {
    const g = app.data.games.find(x => x.id === game);
    throw new Error(g ? T.text('file.wrong', L(g.title) || game, L(app.game.title)) : T.text('file.missing', game));
  }
  const fromFile = pick(progress, app.defGame);
  const own = pick(data.settings, DEF_APP);
  // a file that names no language, or one this game is not in, leaves the one being read
  if (!app.langs.includes(own.lang)) own.lang = app.S.lang;
  app.S = { ...structuredClone(defaults()), ...own, ...fromFile };
  tidy();
  // the file replaces everything, held parts included
  hold(fromFile);
}
