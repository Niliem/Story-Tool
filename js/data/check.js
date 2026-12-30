/* The module check. checkAll(files) is the whole of it, for the module manager and the tools: what the games share
   (ModulesChecker) once, then every game built and checked (Checker), with the build warnings no check names.
   check(files, game) is one game with what the games share, for a look at a single game. The checks of a game are in
   check-shapes.js (values of the wrong shape, which the build leaves out
   without an error) and check-links.js (references between files). */
import { plainValues, DataError } from './files.js';
import { Builder } from './build.js';
import { Modules, Source, readsText, universesOf, gamesOf, BG_DIR, ART_DIR } from './module-set.js';
import { dig, ruleFiles, isColor, THEME, themeOk } from './rules.js';
import {
  isMap, isNames, sorted, strings, MODULE_ID, MODULE_ID_RULE, isModuleYaml, isYaml, LANG, asMap, written, IMAGE_EXT, SOUND_EXT,
  endsWithAny, DATA_FILE, ALLOWED_TAG, MARKUP,
} from './values.js';
import { KEYS, MODULE_KINDS, show, typeName, shapeChecks } from './check-shapes.js';
import { linkChecks } from './check-links.js';


/* What the games share: every module.yaml, the interface modules, the themes of the core modules (the universes) and
   of the interface languages. Also the base of a game's check. */
class ModulesChecker {
  constructor(files) {
    this.files = files;
    this.mods = new Modules(files);
    this.out = { typos: [], 'missing files': [], unused: [], 'IDs and links': [] };
    this.typo = this.out.typos;
    this.nofile = this.out['missing files'];
    this.extra = this.out.unused;
    this.ids = this.out['IDs and links'];
  }

  uiModules() {
    const mods = this.mods.modules();
    return Object.keys(mods).filter(id => mods[id].kind === 'ui');
  }

  coreModules() {
    const mods = this.mods.modules();
    return Object.keys(mods).filter(id => mods[id].kind === 'core');
  }

  run() {
    this.quoteShapes(this.uiModules());
    this.moduleShapes();
    this.requireLinks();
    this.styleShapes([...this.coreModules(), ...this.uiModules()]);
    this.uiFileLinks();
    return this.out;
  }

  keys(where, obj, kind) {
    if (isMap(obj)) {
      for (const k of Object.keys(obj)) {
        if (!KEYS[kind].includes(k)) this.typo.push(`${where}: unknown key "${k}"`);
      }
    } else if (obj !== null && obj !== undefined) {
      this.typo.push(`${where}: expected a set of keys, not ${typeName(obj)}`);
    }
  }

  need(where, ok, what) {
    if (!ok) this.typo.push(`${where} must be ${what}`);
  }

  /* A number is taken as a text, but quotes keep it exact; true, false and lists are not texts. */
  quoted(where, v) {
    if (written(v) && typeof v !== 'string') this.typo.push(`${where}: write the text in quotes (it is read as ${show(v)})`);
  }

  /* The keys and values of every module.yaml, and two modules that give the same part of a game. */
  moduleShapes() {
    // a folder beside the modules that is not one: nothing in it is read, and no other check looks inside
    const tops = new Set([...this.files.sizes.keys()].filter(p => p.includes('/')).map(p => p.split('/')[0]));
    for (const top of sorted([...tops].filter(x => !this.files.has(`${x}/module.yaml`)))) {
      this.typo.push(`${top}: no module.yaml in this folder: it is not a module, the app reads nothing from it`);
    }
    for (const [mid, m] of Object.entries(this.mods.modules())) this.keys(mid + '/module.yaml', m, 'module');
    for (const p of sorted([...this.files.sizes.keys()].filter(isModuleYaml))) {
      const mid = p.split('/')[0];
      const m = this.files.yaml(p, {});
      if (!isMap(m)) {
        this.typo.push(`${p} must be a set of keys (id, kind, …)`);
        continue;
      }
      if (!MODULE_ID.test(mid)) this.typo.push(`${mid}: ${MODULE_ID_RULE}`);
      // the packer refuses a module whose id is not its folder name
      if (m.id !== mid) this.typo.push(`${p}: id is "${show(m.id)}", but the folder is ${mid}`);
      this.need(`${p}: kind`, MODULE_KINDS.includes(m.kind), `one of ${MODULE_KINDS.join(', ')}`);
      // a single module ID is taken as a list of one
      if (written(m.requires)) this.need(`${p}: requires`, isNames(m.requires), 'a list of module IDs');
      if (written(m.game)) this.need(`${p}: game`, typeof m.game === 'string' && MODULE_ID.test(m.game), 'a game ID (a-z, 0-9, _)');
      if (written(m.lang)) this.need(`${p}: lang`, typeof m.lang === 'string' && LANG.test(m.lang), 'a language code (en, ru, …)');
      if (written(m.about)) this.need(`${p}: about`, typeof m.about === 'string', 'a text');
      if (written(m.original)) this.need(`${p}: original`, typeof m.original === 'string' && LANG.test(m.original), 'a language code (en, ru, …)');
      if (written(m.universe)) this.need(`${p}: universe`, typeof m.universe === 'string' && MODULE_ID.test(m.universe), 'a universe ID (a-z, 0-9, _)');
      if (written(m.title)) this.need(`${p}: title`, typeof m.title === 'string', 'a text: the name of the universe');
      if (written(m.universe) && !['core', 'game'].includes(m.kind)) {
        this.typo.push(`${p}: universe is read only from a module of kind core or game: a game's other modules are in the universe of its game module`);
      }
      if (written(m.title) && m.kind !== 'core') this.typo.push(`${p}: title is read only from a module of kind core: a game's title is in its campaign.yaml`);
      if (m.kind === 'core' && !written(m.universe)) {
        this.typo.push(`${p} has no universe: it is the universe of no game, the app leaves it out`);
      }
      if (m.kind === 'game' && !written(m.universe)) {
        this.typo.push(`${p} has no universe: the game is in the universe only while there is one`);
      }
      if (['game', 'lang', 'voices'].includes(m.kind) && !written(m.game)) {
        this.typo.push(`${p} has no game: it belongs to no game, the app leaves it out`);
      }
      if (['lang', 'voices'].includes(m.kind) && !written(m.lang)) {
        this.typo.push(`${p} has no lang: it has no language, the app leaves it out`);
      }
    }
    // of two modules for the same part, gamesOf keeps one; of two interface modules of a language, Modules.ui does
    const owners = new Map();
    for (const [mid, m] of Object.entries(this.mods.modules())) {
      let key = null;
      if (m.kind === 'ui' && m.lang) key = `the interface in ${m.lang}`;
      else if (m.kind === 'core' && m.universe) key = `universe ${m.universe}`;
      else if (m.kind === 'game' && m.game) key = `game ${m.game}`;
      else if (['lang', 'voices'].includes(m.kind) && m.game && m.lang) key = `${m.kind === 'lang' ? 'language' : 'voices'} ${m.lang} of game ${m.game}`;
      if (key) owners.set(key, [...(owners.get(key) || []), mid]);
    }
    for (const [key, ids] of owners) {
      if (ids.length > 1) this.ids.push(`${key} is given by ${ids.length} modules (${ids.join(', ')}): only one is used`);
    }
  }

  /* style.yaml of the modules mids: unknown keys and the values Modules.style leaves out. The logo files are checked
     with the images. */
  styleShapes(mids) {
    for (const mid of sorted(new Set(mids))) {
      const p = `${mid}/style.yaml`;
      const s = this.files.yaml(p, null);
      if (s === null) continue;
      if (!isMap(s)) {
        this.typo.push(`${p} must be a set of keys, not ${show(s)}; it is left out`);
        continue;
      }
      this.keys(p, s, 'style');
      // an interface module gives only the letters of its language; the theme comes from the core module of the universe and the game
      const ui = this.uiModules().includes(mid);
      for (const k of Object.keys(s).filter(x => KEYS.style.includes(x) && s[x] !== null)) {
        if (ui && !['fonts', 'app_logo', 'app_icon'].includes(k)) this.typo.push(`${p}: ${k} is not read from an interface module: the theme is the style.yaml of the core module of the universe and <game>_core/style.yaml`);
        if (!ui && k === 'fonts') this.typo.push(`${p}: fonts is read only from the style.yaml of an interface module (kind: ui)`);
      }
      if (written(s.colors)) this.need(`${p}: colors`, isMap(s.colors), 'a set of name: color');
      for (const [k, v] of Object.entries(asMap(s.colors))) {
        this.need(`${p}: colors.${k}`, THEME.colorName.test(k), 'named with a-z, 0-9 and -');
        if (THEME.taken.test(k)) this.typo.push(`${p}: colors.${k}: the page uses this name for something that is not a color; give the color another name`);
        this.need(`${p}: colors.${k}`, isColor(v), 'a color (#rrggbb or rgb(…))');
      }
      this.keys(`${p}: shape`, s.shape, 'shape');
      for (const [k, v] of Object.entries(asMap(s.shape))) {
        if (THEME.shapes.includes(k)) this.need(`${p}: shape.${k}`, themeOk.shape(k, v), `a number of px from 0 to ${THEME.radiusMax}`);
      }
      this.keys(`${p}: headings`, s.headings, 'headings');
      const hd = asMap(s.headings);
      if (written(hd.letter_spacing)) {
        this.need(`${p}: headings.letter_spacing`, themeOk.heading('letter_spacing', hd.letter_spacing), `a number from 0 to ${THEME.spacingMax}`);
      }
      if (written(hd.rule)) this.need(`${p}: headings.rule`, themeOk.heading('rule', hd.rule), `one of: ${THEME.headingRules.join(', ')}`);
      for (const k of ['logo', 'title_logo', 'app_logo', 'app_icon']) {
        if (written(s[k])) this.need(`${p}: ${k}`, typeof s[k] === 'string' && s[k] !== '', 'the path of the logo file');
      }
      for (const k of ['app_logo', 'app_icon']) {
        if (written(s[k]) && !this.coreModules().includes(mid)) this.typo.push(`${p}: ${k} is read only from the style.yaml of a core module (kind: core)`);
      }
      this.keys(`${p}: fonts`, s.fonts, 'fonts');
      if (isMap(s.fonts) && written(s.fonts.sample)) this.need(`${p}: fonts.sample`, typeof s.fonts.sample === 'string', 'a text: letters of the language');
    }
  }

  /* The texts of the language and interface modules ids are in quotes: without them a text may be read as something else
     (files.js plainValues). */
  quoteShapes(ids) {
    for (const id of sorted(new Set(ids))) {
      for (const p of this.files.walk(id)) {
        if (!isYaml(p) || p === `${id}/module.yaml`) continue;
        const text = this.files.text(p);
        if (text === null) continue;
        // throws a DataError with the place for a broken file, also one the build does not read
        this.files.yaml(p);
        for (const v of plainValues(text)) {
          this.typo.push(`${p}, line ${v.line}: write the text in quotes: "${v.text.slice(0, 40)}" (without them it may be read as a number, or end at a #)`);
        }
      }
    }
  }

  requireLinks() {
    for (const [m, r] of this.mods.missingRequires()) this.ids.push(`module ${m} requires module ${r}, which is not added`);
    const us = this.mods.universes();
    for (const [mid, m] of Object.entries(this.mods.modules())) {
      if (m.kind === 'game' && m.universe && !(m.universe in us)) {
        this.ids.push(`module ${mid} is in universe ${m.universe}, whose core module is not added: the game does not open`);
      }
    }
    // a game in no universe while there are several (with none, the shared check says no game opens): not checked
    // as a game, so said here
    const n = Object.keys(us).length;
    if (n < 2) return;
    for (const [g, v] of Object.entries(gamesOf(this.mods.modules()))) {
      if (v.universe) continue;
      const why = v.core ? `${v.core}/module.yaml names no universe` : `it has no game module to name its universe`;
      this.ids.push(`game ${g}: ${why}, and there are ${n} universes: the game does not open`);
    }
  }

  /* Interface strings are read only from ui/<lang>.json of a module of kind ui. */
  uiFileLinks() {
    for (const [mid, m] of Object.entries(this.mods.modules())) {
      const own = m.kind === 'ui' && m.lang ? `${mid}/ui/${m.lang}.json` : null;
      if (m.kind === 'ui' && !m.lang) this.typo.push(`${mid}/module.yaml has no lang: the interface module gives no language`);
      if (own && !this.files.has(own)) this.nofile.push(`${own}: the interface strings of ${mid}`);
      if (own && this.files.has(own)) {
        const strings = this.files.json(own);
        this.need(own, isMap(strings), 'a set of key: text');
        for (const [k, v] of Object.entries(asMap(strings))) {
          this.need(`${own}: ${k}`, typeof v === 'string' || (isMap(v) && Object.values(v).every(x => typeof x === 'string')), 'a text, or the forms of a counted word (one, other, …), each a text');
          // markup the page does not keep is shown as look-alike signs, not as markup
          const texts = typeof v === 'string' ? [v] : Object.values(asMap(v)).filter(x => typeof x === 'string');
          const dropped = new Set(texts.flatMap(t => t.match(MARKUP) || []).filter(m => m !== '"' && !ALLOWED_TAG.test(m)));
          if (dropped.size) this.typo.push(`${own}: ${k}: ${[...dropped].join(' ')} is shown as text: only <b>, <i>, <br> and <code> are kept`);
        }
      }
      for (const p of this.files.walk(mid + '/ui')) {
        if (p !== own) this.extra.push(`${p}: not read (interface strings are ui/<lang>.json of a module of kind ui)`);
      }
    }
  }
}

class Checker extends ModulesChecker {
  constructor(files, game) {
    super(files);
    this.src = new Source(this.mods, game);
    this.builder = new Builder(this.src);
    this.d = this.builder.build();
    const e = asMap(this.d.rules.effects);
    this.visual = new Set(Object.keys(asMap(e.visual)));
    this.ambient = new Set(Object.keys(asMap(e.ambient)));
    this.spaces = new Set(Object.keys(asMap(e.spaces)));
    this.weathers = new Set(Object.keys(asMap(e.weather)));
    // a line's cue may also be a flash (effects.moment)
    this.sounds = new Set([...Object.keys(asMap(e.ui)), ...Object.keys(asMap(e.story))]);
    this.cueNames = new Set([...this.sounds, ...Object.keys(asMap(e.moment))]);
    // usedFiles: image files named by path (logos)
    this.usedBg = new Set();
    this.usedFig = new Set();
    this.usedFiles = new Set();
    // the pictures, sounds and recordings this check answers for, by path: the ones the game uses, and the recordings
    // of its languages (one of no line is named by textLinks). What no game answers for is told once (unusedFiles)
    this.usedMedia = new Set();
    // build warnings a check message names in its own words
    this.toldWarnings = new Set();
  }

  /* The sounds and recordings of the game go to usedMedia, and recordings in a wrong place are named: also for a game
     without its game module, whose check stops early. The pictures are added by imageFileLinks. */
  ownMedia() {
    for (const f of Object.values(this.d.sounds).flat()) this.usedMedia.add(f);
    // the recordings of a language the game has: those of a language without its language module are read by no one
    const voiced = Object.entries(this.src.voiceModules).filter(([lang]) => lang in this.src.langs).map(([, mid]) => mid);
    for (const mid of [...Object.values(this.src.langs), ...voiced]) {
      for (const p of this.files.walk(`${mid}/voices`)) {
        if (endsWithAny(p, SOUND_EXT)) this.usedMedia.add(p);
      }
    }
    // recordings are read only from the voices module of a language: those in a language module are named here, for
    // a game without its game module too
    for (const mid of Object.values(this.src.langs)) {
      const stray = this.files.walk(`${mid}/voices`).filter(p => endsWithAny(p, SOUND_EXT));
      if (stray.length) this.extra.push(`${mid}/voices: ${counted(stray.length, 'recording')} not read: recordings go into the module ${mid}_voices`);
    }
  }

  /* The quests the game has: those of its scenes (quest_code) and those a branch of routes names. */
  quests() {
    if (!this.questSet) {
      const ofScenes = this.src.sceneEntries().map(e => this.builder.questOf(e.code)).filter(q => q !== null);
      this.questSet = new Set([...ofScenes, ...Object.values(asMap(this.src.campaign.routes)).flatMap(q => strings(q))]);
    }
    return this.questSet;
  }

  /* For the messages: the last rules file that gives the value at keys (effects, visual, fog). */
  ruleWhere(...keys) {
    const files = ruleFiles(this.src.base, this.src.core, d => this.files.names(d));
    for (const p of [...files].reverse()) {
      if (dig(this.files.yaml(p, {}), ...keys) !== null) return p;
    }
    // written nowhere: where such a value usually is
    const base = this.src.base || 'the core module';
    return keys[0] === 'effects' ? base + '/effects' : base + '/scene.yaml';
  }

  run() {
    this.ownMedia();
    this.quoteShapes(Object.values(this.src.langs));
    // without the game module there are no scenes to check the texts against
    if (!this.src.info.core) {
      this.ids.push(`module ${this.src.game}_core is not added: the game has no scenes, its texts are not checked`);
      return this.out;
    }
    this.fileShapes();
    this.catalogShapes();
    for (const [lang, mid] of Object.entries(this.src.langs)) this.langShapes(lang, mid);
    this.campaignShapes();
    this.settingsShapes();
    this.sceneShapes();
    this.conditionLinks();
    this.gameKeyShapes();
    this.transitionShapes();
    this.ruleFileShapes();
    this.effectShapes();
    this.backgroundShapes();
    this.langKeyShapes();
    this.soundLinks();
    this.styleShapes([this.src.core]);
    this.sceneFileLinks();
    this.sceneLinks();
    this.imageLinks();
    this.textLinks();
    this.castLinks();
    // a line written for several branches is checked on each: the same message is said once
    for (const items of Object.values(this.out)) {
      const kept = [...new Set(items)];
      items.length = 0;
      items.push(...kept);
    }
    return this.out;
  }
}

Object.assign(Checker.prototype, shapeChecks, linkChecks);

/* The problems of what the games share: {typos: [...], 'missing files': [...], unused: [...], 'IDs and links': [...]}. */
export function checkModules(files) {
  return new ModulesChecker(files).run();
}

/* The problems of one game without what the games share, by the same categories. */
export function checkGame(files, game) {
  return new Checker(files, game).run();
}

/* One game with what the games share: the shared problems first in each category. */
export function check(files, game) {
  const shared = checkModules(files);
  const own = checkGame(files, game);
  return Object.fromEntries(Object.keys(shared).map(kind => [kind, [...shared[kind], ...own[kind]]]));
}

const counted = (n, what) => (n === 1 ? `1 ${what}` : `${n} ${what}s`);

/* The files of the modules mods (Modules.modules()) that no game uses. Every file of a module is one of four things:
     read      a text file under a name the app knows for that kind of module; a picture, a sound or a recording a
               game answers for (used: Checker.usedMedia of every game)
     unused    a text file under another name (a typo); a sound file in a folder no catalog entry names; a recording
               no game reads
     reserve   a picture kept for later: the shared art of a core module, a game's pictures outside bg and characters
     unread    a file of a kind the app cannot read at all (.svg, .psd); notes for authors (.md) are not listed
   The backgrounds and art of a game module that a game is built from (cores) are told by that game's own check.
   media false: the games were not all checked, so nothing is said of pictures, sounds and files of other kinds: only
   the names of the text files, which depend on no game. */
function unusedFiles(files, mods, used, cores, media) {
  const out = { unused: [], reserve: [], unread: [] };
  const bases = new Set(Object.values(universesOf(mods)));
  // recordings of a voices module no game reads, counted by module: a module has thousands
  const silent = new Map();
  for (const p of sorted([...files.sizes.keys()])) {
    const cut = p.indexOf('/');
    const m = cut > 0 ? mods[p.slice(0, cut)] : null;
    // not in a module the app takes: moduleShapes names the folder
    if (!m) continue;
    const rest = p.slice(cut + 1);
    // the check reads the folder, the page is given only what the server lists
    const ours = isYaml(p) || endsWithAny(p, IMAGE_EXT) || endsWithAny(p, SOUND_EXT);
    if (ours && !DATA_FILE.test(p)) {
      out.unused.push(`${p}: ? or # in a file name: from a module folder the app is not given the file (from a module file it is): rename it`);
      continue;
    }
    if (readsText(m, rest, bases) || rest.toLowerCase().endsWith('.md')) continue;
    const top = rest.split('/')[0];
    // told by the check of the interface files
    if (top === 'ui') continue;
    if (isYaml(p) || p.toLowerCase().endsWith('.json')) {
      const why = m.kind === 'core' && !bases.has(m.id)
        ? 'the app reads no file of a core module that is the universe of no game (no universe, or one another core module gives)'
        : `the app reads no file of this name in a module of kind ${m.kind}`;
      out.unused.push(`${p}: ${why}`);
      continue;
    }
    if (!media || used.has(p)) continue;
    // the backgrounds and art of a game module that a game is built from: its own check names the unused ones
    const own = cores.has(m.id) && [BG_DIR, ART_DIR].some(d => rest.startsWith(`images/${d}/`));
    if (endsWithAny(p, IMAGE_EXT)) {
      if (top !== 'images') out.unused.push(`${p}: a picture outside images/ is shown by nothing`);
      else if (!own) out.reserve.push(p);
    } else if (endsWithAny(p, SOUND_EXT) && m.kind === 'voices' && top === 'voices') {
      silent.set(m.id, (silent.get(m.id) || 0) + 1);
    } else if (endsWithAny(p, SOUND_EXT) && ['voices', 'lang'].includes(m.kind)) {
      out.unused.push(`${p}: recordings are read only from voices/ of a voices module`);
    } else if (endsWithAny(p, SOUND_EXT)) {
      out.unused.push(`${p}: no sound of the catalog has its folder (effects.ui, effects.story)`);
    } else if (!own) {
      out.unread.push(p);
    }
  }
  for (const [mid, n] of silent) {
    out.unused.push(`${mid}/voices: ${counted(n, 'recording')} no game reads: its game or its language is not added, or another module gives the same voices`);
  }
  // by path, as the files were gone through
  out.unused.sort();
  return out;
}

/* Whether x, a problem as a game's check words it, is of a file of a core module of cores: found by the check of
   every game of that universe. */
const ofBase = (x, cores) => [...cores].some(base => ['', 'image ', 'sound file '].some(w => x.startsWith(w + base + '/')));

/* The whole check of the modules in files; only: the games to check (all of them by default). Returns
   {modules, games, broken, reserve, unread}:
     modules  the problems of what the games share by category, or null when that cannot be read. With them: the
              problems of the core modules' own files that the check of a game finds (told once, whichever games were
              checked), and in unused the files no game reads (unusedFiles): the text files always, the rest when
              every game was checked
     games    {game: {built, out (its problems by category), warnings (build warnings no check names)}}, or {error}
              for a game with a file that cannot be read
     broken   the DataErrors of what could not be read: of the shared part and of each such game
     reserve  pictures no game shows, kept for later; unread: files of a kind the app cannot read (unusedFiles)
   A file that cannot be read never stops the rest. */
export function checkAll(files, only = null) {
  const result = { modules: null, games: {}, broken: [], reserve: [], unread: [] };
  const unreadable = e => {
    if (!(e instanceof DataError)) throw e;
    if (!result.broken.some(x => x.message === e.message)) result.broken.push(e);
    return e;
  };
  try {
    result.modules = checkModules(files);
  } catch (e) {
    unreadable(e);
  }
  let games = [];
  let mods = null;
  let cores = new Set();
  let bases = new Set();
  try {
    const all = new Modules(files);
    mods = all.modules();
    bases = new Set(Object.values(all.universes()));
    games = Object.keys(all.games());
    cores = new Set(Object.values(all.games()).map(g => g.core).filter(Boolean));
  } catch (e) {
    // a module.yaml that cannot be read: no game can be told from the modules
    unreadable(e);
  }
  const shared = Object.values(result.modules || {}).flat();
  const used = new Set();
  const asked = games.filter(x => !only || only.includes(x));
  // a problem of a file of a core module (a catalog entry, a shared picture) is found by the check of every game of
  // its universe: it goes with what the games share, once. One that only some games find (an entry of a core module naming what a
  // game's own catalog gives) is told there too: the file is the shared one
  const told = new Set(shared);
  const once = kinds => Object.fromEntries(Object.entries(kinds).map(([kind, items]) => [kind, items.filter(x => {
    if (!ofBase(x, bases)) return true;
    if (!told.has(x)) {
      told.add(x);
      if (result.modules) result.modules[kind].push(x);
      else return true;
    }
    return false;
  })]));
  for (const g of asked) {
    try {
      const checker = new Checker(files, g);
      const out = once(checker.run());
      const named = new Set([...Object.values(out).flat(), ...shared, ...checker.toldWarnings]);
      result.games[g] = { built: checker.d, out, warnings: checker.d.warnings.filter(w => !named.has(w)) };
      for (const p of checker.usedMedia) used.add(p);
    } catch (e) {
      result.games[g] = { error: unreadable(e) };
    }
  }
  // what no game uses is known only when there are games, every one was checked, and each could be read
  const every = games.length > 0 && asked.length === games.length && asked.every(g => !result.games[g].error);
  if (mods && result.modules) {
    const left = unusedFiles(files, mods, used, cores, every);
    result.modules.unused.push(...left.unused);
    result.reserve = left.reserve;
    result.unread = left.unread;
  }
  return result;
}
