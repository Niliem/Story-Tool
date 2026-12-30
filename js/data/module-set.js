/* The modules there are and one game's files in them (Modules, Source), read once per build; the games and which
   files the page reads to open one. build.js builds a game from a Source. */
import {
  has, get, isMap, or, list, str, words, nameList, sorted, stem, basename, MODULE_ID, isModuleYaml, dict, truthy, IMAGE_EXT, SOUND_EXT, isYaml, LANG, asMap, endsWithAny,
  shownLine,
} from './values.js';
import {
  dig, visualEffect, momentEffect, ruleFiles, themeOk, ambientSynth, shotSynth, spaceSpec, CATALOG_GROUPS,
} from './rules.js';

// the images/ folders of backgrounds and of character art
export const BG_DIR = 'bg';
export const ART_DIR = 'characters';
// the files of a game module beside scenes/, each a set of keys
export const CORE_FILES = ['campaign', 'settings', 'cast', 'backgrounds', 'conditions'];

// the lines of a route block for the branches it does not name
export const OTHER_ROUTE = 'other';

const isLine = e => isMap(e) && typeof e.id === 'string';

/* An item of a scene's lines that is a route block: {route: {<branch>: [lines], other: [lines]}}. */
export const isRouteBlock = e => isMap(e) && !has(e, 'id') && has(e, 'route');

/* The lines of a route block for a branch, in order: [[branch, lines]], other among them. A branch written empty is
   not named. */
function blockBranches(e) {
  return Object.entries(asMap(e.route)).filter(([, v]) => v !== null && v !== '').map(([r, v]) => [r, list(v).filter(isLine)]);
}

/* Every line a scene writes, of every branch, in order (a line of two branches twice): a scene without any is left
   out, by the build and the check alike. */
export function sceneLines(s) {
  return list(get(s, 'lines')).flatMap(e => (isLine(e) ? [e] : isRouteBlock(e) ? blockBranches(e).flatMap(([, v]) => v) : []));
}

/* The branches the route blocks of a scene name, other left out. */
export function sceneRoutes(s) {
  const names = list(get(s, 'lines')).filter(isRouteBlock).flatMap(e => blockBranches(e).map(([r]) => r));
  return [...new Set(names.filter(r => r !== OTHER_ROUTE))];
}

/* The lines a scene plays on a branch (null: none chosen): a route block gives that branch's lines, or other's when it
   does not name it, or none. */
export function scenePath(s, route) {
  const out = [];
  for (const e of list(get(s, 'lines'))) {
    if (isLine(e)) {
      out.push(e);
      continue;
    }
    if (!isRouteBlock(e)) continue;
    const by = Object.fromEntries(blockBranches(e));
    const key = route !== null && route !== OTHER_ROUTE && has(by, route) ? route : OTHER_ROUTE;
    if (has(by, key)) out.push(...by[key]);
  }
  return out;
}

/* The rules of a game merged from its rules files (rules.js ruleFiles): names(folder) lists a folder, read(path) gives
   a file's value. A file that is not a set of keys changes nothing (the check names it). */
export function mergedRules(base, core, names, read) {
  let out = {};
  for (const p of ruleFiles(base, core, names)) {
    const doc = read(p);
    if (isMap(doc)) out = merge(out, doc, isCatalogEntry);
  }
  return out;
}

/* Whether keys at path name one catalog entry (effects.<group>.<name>, transitions.own.<name>): a later file gives the
   entry whole, as keys of both would make an entry neither file wrote. */
export function isCatalogEntry(path) {
  if (path.length !== 3) return false;
  if (path[0] === 'effects') return CATALOG_GROUPS.includes(path[1]);
  return path[0] === 'transitions' && path[1] === 'own';
}

/* top over base, nested sets merged at every depth, except a set at a path whole(path) takes as it is. A key written
   empty (key:) keeps the base, or is left out without one; __proto__ is left out (it would change the merged set's
   prototype, not add a key). */
export function merge(base, top, whole = () => false, at = []) {
  if (top === null || top === undefined) return base;
  if (!isMap(top)) return top;
  // a set over a value that is not one: the set's own empty keys and __proto__ go the same way
  const from = whole(at) ? {} : asMap(base);
  const out = {};
  for (const k of new Set([...Object.keys(from), ...Object.keys(top)])) {
    if (k === '__proto__') continue;
    // only own keys: a key such as constructor written empty must not take what every set inherits
    const v = has(top, k) ? merge(has(from, k) ? from[k] : undefined, top[k], whole, [...at, k]) : from[k];
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

/* found: Modules.modules(). Returns {game: {core: module ID or null, universe: universe ID or null, langs: {lang:
   module ID}, voices: {lang: module ID}}}; of two modules for the same part, one is kept (the check reports it). The
   universe is the one the game module names; a game whose game module names none (or that has none) is in the only
   universe there is, and in none while there are several. */
export function gamesOf(found) {
  // keyed by IDs from modules: no inherited keys
  const out = Object.create(null);
  const game = g => (out[g] ??= { core: null, universe: null, langs: Object.create(null), voices: Object.create(null) });
  for (const [mid, m] of Object.entries(found)) {
    if (m.kind === 'game' && m.game) {
      game(m.game).core = mid;
      game(m.game).universe = m.universe;
    } else if (m.kind === 'lang' && m.game && m.lang) {
      game(m.game).langs[m.lang] = mid;
    }
  }
  for (const [mid, m] of Object.entries(found)) {
    if (m.kind === 'voices' && m.game && m.lang && has(out, m.game)) out[m.game].voices[m.lang] = mid;
  }
  const only = Object.keys(universesOf(found));
  for (const g of Object.values(out)) {
    if (!g.universe && only.length === 1) g.universe = only[0];
  }
  return out;
}

/* found: Modules.modules(). {universe: the ID of its core module}: a core module is a universe of games, the shared
   look, effects, sounds, theme and art of its games. Of two core modules of one universe the first by ID is taken
   (the check names the other); a core module that names no universe is none. */
export function universesOf(found) {
  const out = Object.create(null);
  for (const mid of sorted(Object.keys(found))) {
    const m = found[mid];
    if (m.kind === 'core' && m.universe && !has(out, m.universe)) out[m.universe] = mid;
  }
  return out;
}

/* [[module, a module it requires that is missing]] of found ({id: module.yaml}), of all modules or of mids. */
export function missingRequires(found, mids = null) {
  const out = [];
  for (const [mid, m] of Object.entries(found)) {
    if (mids && !mids.includes(mid)) continue;
    for (const r of or(m.requires, [])) {
      if (!has(found, r)) out.push([mid, r]);
    }
  }
  return out;
}

/* Why the game cannot be opened, for a game Modules.games() leaves out: no module of it, or no universe to open it
   in. found: Modules.modules(). */
export function notOpened(found, game) {
  const all = gamesOf(found);
  if (!has(all, game)) return `no game "${game}": there is no ${game}_* module`;
  const u = all[game].universe;
  if (u) return `game "${game}": its universe ${u} has no core module`;
  return `game "${game}": no game module names its universe, and there is not exactly one universe`;
}

/* One per build, so module files are read once. */
export class Modules {
  constructor(files) {
    this.files = files;
    this.cache = {};
  }

  /* {id: module.yaml} for every module. */
  modules() {
    if (!this.cache.modules) {
      // keyed by IDs from modules: no inherited keys
      const out = Object.create(null);
      const ids = sorted([...this.files.sizes.keys()]
        .filter(isModuleYaml)
        .map(p => p.split('/')[0]));
      for (const mid of ids) {
        // a folder under a name no module may have is not listed by the server and not packed: it is no module
        if (!MODULE_ID.test(mid)) continue;
        const m = this.files.yaml(mid + '/module.yaml', {});
        if (!isMap(m) || typeof m.kind !== 'string' || !m.kind) continue;
        out[mid] = {
          ...m, id: mid, requires: nameList(m.requires),
          game: MODULE_ID.test(str(m.game) || '') ? m.game : null,
          universe: MODULE_ID.test(str(m.universe) || '') ? m.universe : null,
          lang: LANG.test(str(m.lang) || '') ? m.lang : null,
        };
      }
      this.cache.modules = out;
    }
    return this.cache.modules;
  }

  /* universesOf: {universe: its core module}. */
  universes() {
    return universesOf(this.modules());
  }

  /* gamesOf, only the games whose universe is there: no game opens without its core module. */
  games() {
    const us = this.universes();
    const out = Object.create(null);
    for (const [g, v] of Object.entries(gamesOf(this.modules()))) {
      if (v.universe && has(us, v.universe)) out[g] = v;
    }
    return out;
  }

  /* The style.yaml of the core module of the universe, or {}. */
  baseStyle(universe) {
    const base = universe ? get(this.universes(), universe) : null;
    return base ? or(this.files.yaml(base + '/style.yaml', {}), {}) : {};
  }

  missingRequires(mids = null) {
    return missingRequires(this.modules(), mids);
  }

  /* Interface strings: {lang: {key: string}}. */
  ui() {
    if (!this.cache.ui) {
      const out = Object.create(null);
      for (const [mid, m] of Object.entries(this.modules())) {
        if (m.kind !== 'ui' || !m.lang) continue;
        const path = `${mid}/ui/${m.lang}.json`;
        // a missing file is reported by the check: the language has no strings of its own
        out[m.lang] = this.files.has(path) ? asMap(this.files.json(path)) : {};
      }
      this.cache.ui = out;
    }
    return this.cache.ui;
  }

  /* {lang: style.yaml of the interface module of the language}. */
  langStyles() {
    const out = Object.create(null);
    for (const [mid, m] of Object.entries(this.modules())) {
      if (m.kind === 'ui' && truthy(m.lang)) {
        const s = this.files.yaml(mid + '/style.yaml', {});
        if (truthy(s)) out[m.lang] = s;
      }
    }
    return out;
  }

  /* Whether p is a picture file of the modules: what a logo must be to be shown. */
  picture(p) {
    return typeof p === 'string' && endsWithAny(p, IMAGE_EXT) && this.files.has(p);
  }

  /* app_logo of the universe's core module (style.yaml) if its file is there, else null. */
  appLogo(universe) {
    const p = get(this.baseStyle(universe), 'app_logo');
    return this.picture(p) ? p : null;
  }

  /* app_icon (the page icon while a game of the universe is open) of its core module if its file is there, else null. */
  appIcon(universe) {
    const p = get(this.baseStyle(universe), 'app_icon');
    return this.picture(p) ? p : null;
  }

  /* The style.yaml of the universe's core module with the game's on top, valid values only (rules.js THEME); a logo
     must be a file there. core is null for a game without its game module. */
  style(core, universe) {
    const base = this.baseStyle(universe);
    const s = merge(base, core ? this.files.yaml(core + '/style.yaml', {}) : {});
    const pick = (o, ok) => Object.fromEntries(Object.entries(or(o, {})).filter(([k, v]) => ok(k, v)));
    const out = { colors: pick(s.colors, themeOk.color), shape: pick(s.shape, themeOk.shape), headings: pick(s.headings, themeOk.heading) };
    if (this.picture(s.logo)) out.logo = s.logo;
    if (this.picture(s.title_logo)) out.title_logo = s.title_logo;
    return out;
  }

  /* {lang: title} for the game and interface languages; without a title of its own, that of the game module, or the
     game ID. */
  gameTitles(game, info) {
    const out = {};
    for (const [lang, mid] of Object.entries(info.langs)) {
      const title = words(get(this.files.yaml(mid + '/campaign.yaml', {}), 'title'));
      if (truthy(title)) out[lang] = title;
    }
    const coreTitle = info.core ? words(get(this.files.yaml(info.core + '/campaign.yaml', {}), 'title')) : null;
    const name = or(coreTitle, game);
    for (const lang of new Set([...Object.keys(this.ui()), ...Object.keys(info.langs)])) {
      if (!has(out, lang)) out[lang] = name;
    }
    return out;
  }

  /* Texts of one language module: text {ID: text}, who {ID: character}, names {character: {name, plate, alias}},
     voices {ID: path} from its voices module voiceMid (voiceTwice: [[ID, the recording used, another one of
     the same line]]); twice [[ID, where it is kept, where it is again]] for a
     line under two characters ("file: character"). */
  langTexts(mid, voiceMid = null) {
    // a line called __proto__ or constructor is a line like any other
    const text = dict([]);
    const who = dict([]);
    const names = dict([]);
    const voices = dict([]);
    const twice = [];
    const place = dict([]);
    for (const f of this.files.names(mid + '/phrases')) {
      if (!isYaml(f)) continue;
      const doc = this.files.yaml(`${mid}/phrases/${f}`, {});
      for (const [cid, items] of Object.entries(asMap(doc))) {
        for (const [i, x] of Object.entries(asMap(items))) {
          // a line under two characters keeps the first (the check names it)
          if (has(who, i)) {
            twice.push([i, place[i], `${f}: ${cid}`]);
            continue;
          }
          who[i] = cid;
          place[i] = `${f}: ${cid}`;
          const t = shownLine(words(x) || '');
          if (t) text[i] = t;
        }
      }
    }
    const cast = this.files.yaml(mid + '/cast.yaml', {});
    for (const [cid, v0] of Object.entries(asMap(cast))) {
      const v = or(v0, {});
      const name = words(get(v, 'name'));
      names[cid] = { name, plate: or(words(get(v, 'plate')), name), alias: words(get(v, 'alias')) };
    }
    const spare = dict([]);
    for (const p of voiceMid ? this.files.walk(voiceMid + '/voices') : []) {
      if (!endsWithAny(p, SOUND_EXT)) continue;
      const i = stem(basename(p));
      // of two recordings of a line the last one found is used
      if (has(voices, i)) (spare[i] ??= []).push(voices[i]);
      voices[i] = p;
    }
    const voiceTwice = Object.entries(spare).flatMap(([i, others]) => others.map(p => [i, voices[i], p]));
    return { text, who, names, voices, twice, voiceTwice };
  }
}

export class Source {
  constructor(mods, game) {
    const found = mods.games();
    if (!has(found, game)) throw new Error(notOpened(mods.modules(), game));
    const f = mods.files;
    this.mods = mods;
    this.files = f;
    this.game = game;
    this.info = found[game];
    // without the game module its name is kept for the messages; nothing is read from a folder of that name
    this.core = this.info.core || game + '_core';
    this.hasCore = Boolean(this.info.core);
    this.langs = this.info.langs;
    this.voiceModules = this.info.voices;
    this.original = str(get(get(mods.modules(), this.core, {}), 'original'));
    // a file that is not a set of keys (a list, a text) gives nothing (the check names it)
    const [campaign, settings, cast, backgrounds, conditions] = CORE_FILES
      .map(name => (this.hasCore ? asMap(f.yaml(`${this.core}/${name}.yaml`, {})) : {}));
    this.campaign = campaign;
    this.settings = settings;
    this.cast = cast;
    this.backgrounds = backgrounds;
    this.conditions = conditions;
    this.langCampaign = this.perLang('campaign.yaml');
    this.langSettings = this.perLang('settings.yaml');
    this.langScenes = this.perLang('scenes.yaml');
    this.texts = Object.fromEntries(Object.entries(this.langs)
      .map(([lang, mid]) => [lang, mods.langTexts(mid, get(this.voiceModules, lang))]));
    // the core module of the game's universe, under the game's own
    this.universe = this.info.universe;
    this.base = get(mods.universes(), this.universe);
    this.rules = mergedRules(this.base, this.hasCore ? this.core : null, d => f.names(d), p => f.yaml(p, {}));
  }

  /* {lang: contents} of the same file in every language module; a file that is not a set of keys gives nothing. */
  perLang(name) {
    return Object.fromEntries(Object.entries(this.langs).map(([lang, mid]) => [lang, asMap(this.files.yaml(`${mid}/${name}`, {}))]));
  }

  /* who {line ID: character} and lang {line ID: the language it is taken from}: the original language first. */
  speakers() {
    const who = dict([]);
    const lang = dict([]);
    for (const l of [this.original, ...Object.keys(this.texts)]) {
      if (!has(this.texts, l)) continue;
      for (const [i, c] of Object.entries(this.texts[l].who)) {
        if (has(who, i)) continue;
        who[i] = c;
        lang[i] = l;
      }
    }
    return { who, lang };
  }

  /* {name: path} of the images/<sub> folder: the game's own first, then the core module's. */
  images(sub) {
    const out = Object.create(null);
    for (const mid of [this.hasCore ? this.core : null, this.base].filter(Boolean)) {
      const d = `${mid}/images/${sub}`;
      for (const f of this.files.names(d)) {
        if (endsWithAny(f, IMAGE_EXT) && !has(out, stem(f))) out[stem(f)] = `${d}/${f}`;
      }
    }
    return out;
  }

  /* {sound name: folder} of the sounds played from files; the folder starts with its module. */
  soundDirs() {
    const out = Object.create(null);
    for (const [name, v] of Object.entries(this.soundEntries())) {
      if (shotSynth(v)[0]) continue;
      const dir = str(get(v, 'dir'));
      if (dir) out[name] = dir.replace(/\/+$/, '');
    }
    return out;
  }

  /* {name: entry} of effects.ui and effects.story: a name in both is the story one. */
  soundEntries() {
    return dict(['ui', 'story'].flatMap(group => Object.entries(asMap(dig(this.rules, 'effects', group)))));
  }

  /* {name: value} of catalog entries ({name: entry}), read by a rules.js reader ([value or null, problems]); an entry
     without a value is left out. */
  catalog(entries, read) {
    const out = Object.create(null);
    for (const [name, v] of Object.entries(asMap(entries))) {
      const [made] = read(v);
      if (made) out[name] = made;
    }
    return out;
  }

  synths() {
    return this.catalog(dig(this.rules, 'effects', 'ambient'), ambientSynth);
  }

  spaces() {
    return this.catalog(dig(this.rules, 'effects', 'spaces'), spaceSpec);
  }

  shots() {
    return this.catalog(this.soundEntries(), shotSynth);
  }

  visual() {
    return this.catalog(dig(this.rules, 'effects', 'visual'), visualEffect);
  }

  moments() {
    return this.catalog(dig(this.rules, 'effects', 'moment'), momentEffect);
  }

  /* {sound name: [files]}; a sound whose folder is not there has none. */
  sounds() {
    return dict(Object.entries(this.soundDirs())
      .map(([name, rel]) => [name, this.files.names(rel).filter(f => endsWithAny(f, SOUND_EXT)).map(f => rel + '/' + f)]));
  }

  /* Every scene of the scene files, in order: {file, code, scene, used, first}. used: the build plays it (a set of keys
     with lines it can play, the first of its code); first: for another playable one of that code, the file of the one
     used. The build, the check of shapes and that of links read the scene files through this. */
  sceneEntries() {
    const out = [];
    const fileOf = Object.create(null);
    for (const file of this.sceneFiles()) {
      const doc = this.files.yaml(file, {});
      for (const [code, scene] of Object.entries(asMap(doc))) {
        const playable = isMap(scene) && sceneLines(scene).length > 0;
        const used = playable && !fileOf[code];
        if (used) fileOf[code] = file;
        out.push({ file, code, scene, used, first: playable && !used ? fileOf[code] : null });
      }
    }
    return out;
  }

  /* scenes/<part>.yaml in the order of the parts. */
  sceneFiles() {
    if (!this.hasCore) return [];
    const order = Object.keys(asMap(this.campaign.parts));
    const part = p => stem(basename(p));
    // a file of no part comes after all the parts
    const rank = p => (order.includes(part(p)) ? order.indexOf(part(p)) : order.length);
    return this.files.names(this.core + '/scenes')
      .filter(isYaml)
      .map(f => `${this.core}/scenes/${f}`)
      .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  }
}

/* Whether the app reads the text file rest (its path inside the module) of the module m: a module of each kind has its
   own file names, and a file of any other name is never looked at. */
export function readsText(m, rest, cores) {
  const named = names => names.some(n => rest === n + '.yaml');
  const inFolder = dir => rest.startsWith(dir + '/') && !rest.slice(dir.length + 1).includes('/') && isYaml(rest);
  if (rest === 'module.yaml') return true;
  // of the modules of kind core only those of universesOf are read (cores: a Set of their IDs)
  if (m.kind === 'core') return cores.has(m.id) && (named(['scene', 'style']) || inFolder('effects'));
  if (m.kind === 'ui') return rest === `ui/${m.lang}.json` || rest === 'style.yaml';
  if (m.kind === 'game') return named([...CORE_FILES, 'style', 'scene']) || inFolder('scenes') || inFolder('effects');
  if (m.kind === 'lang') return named(['campaign', 'settings', 'scenes', 'cast']) || inFolder('phrases');
  // a voices module holds only recordings: no text file is read
  return false;
}

/* The files the page reads to open a game: the modules of the game, the core module of its universe and those of
   kind ui whole; of the other games and universes only what the game list shows (module.yaml, campaign.yaml,
   style.yaml). */
export function wantedFor(modules, game) {
  const info = get(gamesOf(modules), game);
  const base = info && info.universe ? get(universesOf(modules), info.universe) : null;
  const whole = new Set(Object.values(modules)
    .filter(m => m.kind === 'ui' || m.id === base || m.game === game)
    .map(m => m.id));
  return path => whole.has(path.slice(0, path.indexOf('/'))) || /^[^/]+\/(?:module|campaign|style)\.yaml$/.test(path);
}

/* The first game by ID that has both its game module and a language. */
export function defaultGame(games) {
  const ids = sorted(Object.keys(games));
  return ids.find(g => games[g].core && truthy(games[g].langs)) || ids[0] || null;
}
