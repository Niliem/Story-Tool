/* The module check, part one: values of the wrong shape, unknown keys, names missing from the catalogs. The build
   takes such a value as not set, without an error. Methods of the Checker of check.js (shapeChecks), with the
   helpers the other check files share. */
import { LINE_COPY, lineMark } from './build.js';
import { sceneLines, isRouteBlock, CORE_FILES } from './module-set.js';
import {
  dig, ruleFiles, RULE_KEYS, ruleProblems, visualEffect, momentEffect, isColor, isIcon, SCENE_KINDS, SIDES, shown, TRANSITION_SEC_MAX, THEME, UI_SOUNDS, ambientSynth, shotSynth, spaceSpec, weatherSpec, CATALOG_GROUPS,
} from './rules.js';
import { patternProblem } from './pattern.js';
import { has, get, isMap, or, list, isNames, isYaml, TAG, asMap, written, voiceTagProblems } from './values.js';

// the name of an effect, a sound, a space, a weather or a transition
export const CATALOG_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// transitions.own.<name>.in / out: type
export const TRANSITION_TYPES = ['crossfade', 'dip_to_black', 'none'];
export const MODULE_KINDS = ['core', 'ui', 'game', 'lang', 'voices'];

// the keys of module files; anything else is a typo
export const KEYS = {
  scene: ['kind', 'outcome', 'bgs', 'vfx', 'sfx', 'opening', 'lines'],
  line: ['id', 'bg', 'figure', 'cues', 'reveals', ...LINE_COPY],
  cast: ['color', 'sprite', 'icon', 'side', 'note'],
  lcast: ['name', 'plate', 'alias'],
  campaign: ['title', 'mission_code', 'quest_code', 'start_mission', 'scene_tags', 'tags', 'parts', 'routes', 'line_id'],
  lineId: ['pattern', 'narrator'],
  part: ['prefix', 'route', 'flat', 'extra', 'color', 'tag', 'card'],
  settings: ['party', 'hidden_names', 'fates'],
  condition: ['at', 'needs', 'any', 'none', 'gives'],
  fate: ['id', 'letters', 'text', 'fill'],
  lcampaign: ['title', 'subtitle', 'tags', 'parts', 'routes', 'kinds', 'quests'],
  lpart: ['name', 'group', 'chapter'],
  lsettings: ['routes', 'fates'],
  lroutes: ['title', 'hint', 'none'],
  lfates: ['names', 'token'],
  lscene: ['title', 'name', 'when', 'offscreen'],
  ltitled: ['title', 'when'],
  background: ['space', 'vfx', 'sfx'],
  module: ['id', 'kind', 'universe', 'title', 'game', 'lang', 'original', 'requires', 'about'],
  visual: ['layer', 'particles', 'overlay'],
  particles: ['count', 'fall', 'drift', 'size', 'opacity', 'color', 'streak', 'glow', 'veil'],
  party: ['heroes', 'companions', 'max'],
  style: ['colors', 'shape', 'headings', 'logo', 'title_logo', 'app_logo', 'app_icon', 'fonts'],
  shape: THEME.shapes,
  headings: ['letter_spacing', 'rule'],
  fonts: ['sample'],
};

/* The keys of a rules file against RULE_KEYS, as paths ("frame.fps"): {unknown, empty}. An empty key (key:) sets
   nothing: an earlier file's value or the default stays. A value that is not a set of keys is checked where it is
   used. */
function keyPaths(obj, schema, path = '', out = { unknown: [], empty: [] }) {
  if (!isMap(obj) || !isMap(schema)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const sub = has(schema, k) ? schema[k] : schema['*'];
    const p = path ? `${path}.${k}` : k;
    if (sub === undefined) out.unknown.push(p);
    else if (v === null) out.empty.push(p);
    else keyPaths(v, sub, p, out);
  }
  return out;
}

// data/README.md, Character ID
export const CHARACTER_ID = /^[a-z]+(?:-[a-z]+)*$/;
const isList = v => Array.isArray(v);
const isStrings = v => Array.isArray(v) && v.every(x => typeof x === 'string');
// as nameList, but keeps an item that is not a name, so it is reported
export const given = v => (typeof v === 'string' ? [v] : list(v));
/* What a pattern needs to be run by pattern.js, or '' when it can be. */
const patternNeed = s => {
  if (typeof s !== 'string') return 'a text';
  const fault = patternProblem(s);
  return fault ? `a pattern pattern.js can run; this one has ${fault}` : '';
};
// rules.js shown, with true and false as yes and no
export const show = v => (v === true ? 'yes' : v === false ? 'no' : shown(v));
export const typeName = v => (Array.isArray(v) ? 'a list' : typeof v === 'string' ? 'a text'
  : typeof v === 'boolean' ? 'yes or no' : typeof v === 'number' ? 'a number' : typeof v);

/* Methods of Checker (check.js): this is the checker of one game. */
export const shapeChecks = {
  /* A file of the game or its languages that is not a set of keys gives nothing: it is named once, here. */
  fileShapes() {
    const core = this.src.core;
    const paths = CORE_FILES.map(n => `${core}/${n}.yaml`);
    for (const mid of Object.values(this.src.langs)) {
      for (const n of ['campaign', 'settings', 'cast']) paths.push(`${mid}/${n}.yaml`);
    }
    for (const p of paths) {
      const doc = this.files.yaml(p, null);
      if (doc !== null && !isMap(doc)) this.typo.push(`${p} must be a set of keys, not ${show(doc)}; it is left out`);
    }
  },

  /* The sound catalogs, spaces and weathers. UI_SOUNDS are asked for only once effects.ui exists. */
  catalogShapes() {
    const ui = dig(this.d.rules, 'effects', 'ui');
    for (const name of isMap(ui) ? Object.values(UI_SOUNDS) : []) {
      if (!has(ui, name)) this.typo.push(`${this.ruleWhere('effects', 'ui')}: effects.ui has no sound "${name}": the player plays it by this name, that moment is silent`);
    }
    const effects = asMap(this.d.rules.effects);
    // a catalog written as something else (a text, a list) is left out as a whole
    for (const group of CATALOG_GROUPS) {
      if (written(effects[group])) this.need(`${this.ruleWhere('effects', group)}: effects.${group}`, isMap(effects[group]), 'a set of name: its keys');
    }
    const ownTransitions = dig(this.d.rules, 'transitions', 'own');
    if (written(ownTransitions)) this.need(`${this.ruleWhere('transitions', 'own')}: transitions.own`, isMap(ownTransitions), 'a set of name: its keys');
    // a name of a catalog is written like an image name: lowercase Latin letters, digits and hyphens
    for (const group of CATALOG_GROUPS) {
      for (const name of Object.keys(asMap(effects[group])).filter(x => !CATALOG_NAME.test(x))) {
        this.typo.push(`${this.ruleWhere('effects', group, name)}: effects.${group}.${name}: a name is lowercase Latin letters, digits and hyphens`);
      }
    }
    for (const name of Object.keys(asMap(dig(this.d.rules, 'transitions', 'own'))).filter(x => !CATALOG_NAME.test(x))) {
      this.typo.push(`${this.ruleWhere('transitions', 'own', name)}: transitions.own.${name}: a name is lowercase Latin letters, digits and hyphens`);
    }
    for (const [name, v] of Object.entries(asMap(effects.spaces))) {
      for (const x of spaceSpec(v)[1]) this.typo.push(`${this.ruleWhere('effects', 'spaces', name)}: effects.spaces.${name}: ${x}`);
    }
    for (const [name, v] of Object.entries(asMap(effects.weather))) {
      const where = `${this.ruleWhere('effects', 'weather', name)}: effects.weather.${name}`;
      const [w, problems] = weatherSpec(v);
      for (const x of problems) this.typo.push(`${where}: ${x}`);
      if (!w) continue;
      this.effectNames(where, 'sfx', w.sfx);
      this.effectNames(where, 'vfx', w.vfx);
    }
    const def = effects.default_weather;
    if (written(def)) {
      const where = `${this.ruleWhere('effects', 'default_weather')}: effects.default_weather`;
      this.weatherName(where, def);
    }
    // a background sound is a synth; a one-off sound is a synth or a folder
    for (const group of ['ambient', 'ui', 'story']) {
      for (const [name, v] of Object.entries(asMap(effects[group]))) {
        const where = `${this.ruleWhere('effects', group, name)}: effects.${group}.${name}`;
        if (isMap(v) && has(v, 'synth')) {
          for (const x of (group === 'ambient' ? ambientSynth(v) : shotSynth(v))[1]) this.typo.push(`${where}: ${x}`);
        } else if (group === 'ambient') {
          this.need(where, false, 'a set of keys with synth');
        } else {
          this.need(where, isMap(v) && typeof v.dir === 'string' && v.dir, 'a set of keys with dir (the folder of its files) or synth');
        }
      }
    }
  },

  /* The files of the language module mid (language lang), each by its own check. */
  langShapes(lang, mid) {
    this.langPhraseShapes(lang, mid);
    this.langSceneShapes(lang, mid);
    this.langCampaignShapes(lang, mid);
    this.langSettingsShapes(lang, mid);
  },

  /* A set of texts at where: {key: text}. */
  textSet(where, v) {
    if (v !== null) this.need(where, isMap(v), 'a set of keys');
    for (const [k, x] of Object.entries(asMap(v))) this.quoted(`${where}.${k}`, x);
  },

  /* phrases/ and the recordings of a language. */
  langPhraseShapes(lang, mid) {
    const src = this.src;
    for (const f of this.files.names(mid + '/phrases').filter(isYaml)) {
      const doc = this.files.yaml(`${mid}/phrases/${f}`, null);
      // an empty file, or one of comments only
      if (doc === null || (isMap(doc) && !Object.keys(doc).length)) {
        this.extra.push(`${mid}/phrases/${f}: no lines`);
        continue;
      }
      this.need(`${mid}/phrases/${f}`, isMap(doc), 'a set of characters, each with its lines');
      for (const [cid, items] of Object.entries(asMap(doc))) {
        this.need(`${mid}/phrases/${f}: ${cid}`, isMap(items), 'a set of line ID: text');
        for (const [i, x] of Object.entries(asMap(items))) {
          this.quoted(`${mid}/phrases/${f}: ${i}`, x);
          if (typeof x !== 'string') continue;
          for (const p of voiceTagProblems(x)) this.typo.push(`${mid}/phrases/${f}: ${i}: ${p}`);
        }
      }
    }
    // of a line under two characters the build keeps the first
    for (const [i, kept, again] of src.texts[lang].twice) {
      this.ids.push(`${mid}/phrases: line ${i} is in ${kept} and in ${again}: the one in ${kept} is used`);
    }
    for (const [i, kept, again] of src.texts[lang].voiceTwice) {
      this.extra.push(`${again}: line ${i} has another recording, ${kept}, and that one is used`);
    }
  },

  /* cast.yaml and scenes.yaml of a language. */
  langSceneShapes(lang, mid) {
    const src = this.src;
    const cast = this.files.yaml(mid + '/cast.yaml', {});
    for (const [cid, v] of Object.entries(asMap(cast))) {
      for (const k of ['name', 'plate', 'alias']) this.quoted(`${mid}/cast.yaml: ${cid}.${k}`, get(v, k));
    }
    const scenesDoc = this.files.yaml(mid + '/scenes.yaml', null);
    if (scenesDoc !== null && !isMap(scenesDoc)) this.typo.push(`${mid}/scenes.yaml must be a set of scenes (scene code: title, …), not ${show(scenesDoc)}`);
    for (const [code, v] of Object.entries(or(src.langScenes[lang], {}))) {
      this.quoted(`${mid}/scenes.yaml: ${code}.title`, get(v, 'title'));
      this.quoted(`${mid}/scenes.yaml: ${code}.name`, get(v, 'name'));
      this.quoted(`${mid}/scenes.yaml: ${code}.when`, get(v, 'when'));
      const off = get(v, 'offscreen');
      if (off !== null) this.need(`${mid}/scenes.yaml: ${code}.offscreen`, isMap(off), 'a set of line ID: caption');
      for (const [i, x] of Object.entries(asMap(off))) this.quoted(`${mid}/scenes.yaml: ${code}.offscreen.${i}`, x);
    }
  },

  /* campaign.yaml of a language: the names of what the game's campaign.yaml has. */
  langCampaignShapes(lang, mid) {
    const src = this.src;
    const lc = src.langCampaign[lang];
    const cw = `${mid}/campaign.yaml`;
    for (const k of ['title', 'subtitle']) this.quoted(`${cw}: ${k}`, get(lc, k));
    const ltags = get(lc, 'tags');
    this.textSet(`${cw}: tags`, ltags);
    for (const t of Object.keys(asMap(ltags))) {
      if (!has(this.d.game.tags, t)) this.ids.push(`${cw}: tags.${t}: no scene has this tag (scene_tags or the tag of a part in ${src.core}/campaign.yaml)`);
    }
    for (const [t, v] of Object.entries(this.d.game.tags)) {
      if (!(lang in v.name)) this.ids.push(`${cw}: tags: no name for the scene tag ${t}`);
    }
    const lparts = get(lc, 'parts');
    if (lparts !== null) this.need(`${cw}: parts`, isMap(lparts), 'a set of part ID: name, group and chapter');
    // a scene file of no part is a part by its name
    const partIds = new Set([...Object.keys(asMap(src.campaign.parts)), ...this.d.scenes.map(s => s.part)]);
    for (const [pid, v] of Object.entries(asMap(lparts))) {
      if (!partIds.has(pid)) this.ids.push(`${cw}: parts.${pid}: no part ${pid} in ${src.core}/campaign.yaml parts, and no scene file of this name`);
      this.keys(`${cw}: parts.${pid}`, v, 'lpart');
      for (const k of KEYS.lpart) this.quoted(`${cw}: parts.${pid}.${k}`, get(v, k));
      const ch = get(v, 'chapter');
      if (typeof ch === 'string') this.need(`${cw}: parts.${pid}.chapter`, ch.includes('{title}'), 'a text with {title} where the title of a chapter goes: "Act I — {title}"');
    }
    // a quest or a scene kind: a text (its when), or {title, when}
    const titled = (where, v) => {
      if (v !== null) this.need(where, isMap(v), 'a set of keys');
      for (const [k, x] of Object.entries(asMap(v))) {
        if (!isMap(x)) {
          this.quoted(`${where}.${k}`, x);
          continue;
        }
        this.keys(`${where}.${k}`, x, 'ltitled');
        for (const f of KEYS.ltitled) this.quoted(`${where}.${k}.${f}`, get(x, f));
      }
    };
    // the names of the branches, of those in the game's routes
    this.textSet(`${cw}: routes`, get(lc, 'routes'));
    for (const r of Object.keys(asMap(get(lc, 'routes'))).filter(x => !has(asMap(src.campaign.routes), x))) {
      this.ids.push(`${cw}: routes.${r}: no branch ${r} in ${src.core}/campaign.yaml routes`);
    }
    titled(`${cw}: kinds`, get(lc, 'kinds'));
    titled(`${cw}: quests`, get(lc, 'quests'));
    // texts for what the game does not have
    const sceneTags = new Set(Object.keys(asMap(src.campaign.scene_tags)));
    for (const k of Object.keys(asMap(get(lc, 'kinds'))).filter(x => !sceneTags.has(x))) {
      this.ids.push(`${cw}: kinds.${k}: no ending ${k} in scene_tags of ${src.core}/campaign.yaml`);
    }
    for (const q of Object.keys(asMap(get(lc, 'quests'))).filter(x => !this.quests().has(x))) {
      this.ids.push(`${cw}: quests.${q}: no scene of this quest (quest_code) and no branch of routes with it in ${src.core}/campaign.yaml`);
    }
  },

  /* settings.yaml of a language: the texts of the branch choice and of the fate tokens. */
  langSettingsShapes(lang, mid) {
    const src = this.src;
    const ls = src.langSettings[lang];
    const lw = `${mid}/settings.yaml`;
    const routes = get(ls, 'routes');
    this.keys(`${lw}: routes`, routes, 'lroutes');
    this.keys(`${lw}: fates`, get(ls, 'fates'), 'lfates');
    for (const k of KEYS.lroutes) this.quoted(`${lw}: routes.${k}`, get(routes, k));
    this.textSet(`${lw}: fates.names`, get(get(ls, 'fates'), 'names'));
    this.textSet(`${lw}: fates.token`, get(get(ls, 'fates'), 'token'));
    const groups = new Set(list(src.settings.fates).filter(isMap).map(g => g.id));
    for (const k of ['names', 'token']) {
      for (const id of Object.keys(asMap(get(get(ls, 'fates'), k))).filter(x => !groups.has(x))) {
        this.ids.push(`${lw}: fates.${k}.${id}: no token group ${id} in ${src.core}/settings.yaml fates`);
      }
    }
  },

  campaignShapes() {
    const src = this.src;
    const c = src.campaign;
    const where = `${src.core}/campaign.yaml`;
    this.quoted(`${where}: title`, c.title);
    if (written(c.parts)) {
      this.need(`${where}: parts`, isMap(c.parts), 'a set of part ID: its keys, in order');
      for (const [pid, p] of Object.entries(asMap(c.parts))) {
        if (p !== null) this.need(`${where}: part ${pid}`, isMap(p), 'a set of keys (prefix, route, …)');
      }
    }
    for (const k of ['mission_code', 'quest_code']) {
      if (written(c[k])) this.need(`${where}: ${k}`, !patternNeed(c[k]), patternNeed(c[k]));
    }
    if (written(c.start_mission)) {
      const known = typeof c.start_mission === 'string' && this.d.missions.some(m => m.id === c.start_mission);
      if (typeof c.start_mission !== 'string') this.need(`${where}: start_mission`, false, 'a mission code');
      else if (!known) this.ids.push(`${where}: start_mission: no mission ${c.start_mission} (the missions are what mission_code finds in the scene codes)`);
    }
    if (written(c.scene_tags)) {
      this.need(`${where}: scene_tags`, isMap(c.scene_tags), 'a set of keys');
      for (const [k, v] of Object.entries(asMap(c.scene_tags))) {
        this.need(`${where}: scene_tags.${k}`, typeof v === 'string' && TAG.test(v), 'a tag of a-z, 0-9, _ and -');
      }
    }
    // the keys of a part; an empty one counts as not written
    const routes = asMap(c.routes);
    for (const [pid, p] of Object.entries(asMap(c.parts)).filter(([, x]) => isMap(x))) {
      const pw = `${where}: part ${pid}`;
      const given = k => written(p[k]);
      if (given('tag')) this.need(`${pw}: tag`, typeof p.tag === 'string' && TAG.test(p.tag), 'a tag of a-z, 0-9, _ and -');
      if (given('prefix')) this.need(`${pw}: prefix`, typeof p.prefix === 'string' && p.prefix !== '', 'a text: the start of the codes of its scenes');
      if (given('color')) this.need(`${pw}: color`, isColor(p.color), 'a color (#rrggbb or rgb(…))');
      if (given('card')) this.need(`${pw}: card`, p.card === 'figure', 'figure');
      for (const k of ['flat', 'extra']) {
        if (given(k)) this.need(`${pw}: ${k}`, typeof p[k] === 'boolean', 'true or false');
      }
      if (given('route')) {
        if (typeof p.route !== 'string' || !p.route) this.need(`${pw}: route`, false, 'the name of a branch of routes');
        else if (!has(routes, p.route)) this.ids.push(`${pw}: route: no branch "${p.route}" in routes`);
      }
    }
    if (written(c.tags)) {
      this.need(`${where}: tags`, isMap(c.tags), 'a set of tag: color');
      const colors = this.d.game.style.colors;
      for (const [k, v] of Object.entries(asMap(c.tags))) {
        if (!has(this.d.game.tags, k)) this.ids.push(`${where}: tags.${k}: no scene has this tag (scene_tags or the tag of a part)`);
        const ok = isColor(v) || (typeof v === 'string' && has(colors, v));
        this.need(`${where}: tags.${k}`, ok, 'a color (#rrggbb or rgb(…)) or the name of a theme color (colors in style.yaml)');
      }
    }
    if (written(c.line_id)) {
      this.need(`${where}: line_id`, isMap(c.line_id) && typeof c.line_id.pattern === 'string', 'a set of keys with a pattern');
      this.keys(`${where}: line_id`, c.line_id, 'lineId');
      if (isMap(c.line_id) && written(c.line_id.narrator)) this.quoted(`${where}: line_id.narrator`, c.line_id.narrator);
    }
    if (written(c.routes)) this.need(`${where}: routes`, isMap(c.routes) && Object.values(c.routes).every(isStrings), 'branch → list of quests');
  },

  settingsShapes() {
    const s = this.src.settings;
    const sw = `${this.src.core}/settings.yaml`;
    if (written(s.party)) {
      this.need(`${sw}: party`, isMap(s.party), 'a set of keys (heroes, companions, max)');
      this.keys(`${sw}: party`, isMap(s.party) ? s.party : null, 'party');
      for (const k of ['heroes', 'companions']) {
        if (isMap(s.party) && written(s.party[k])) this.need(`${sw}: party.${k}`, isStrings(s.party[k]), 'a list of characters');
      }
      if (isMap(s.party) && written(s.party.max)) this.need(`${sw}: party.max`, Number.isInteger(s.party.max) && s.party.max > 0, 'a whole number above 0');
    }
    if (written(s.hidden_names)) this.need(`${sw}: hidden_names`, isStrings(s.hidden_names), 'a list of characters');
    if (written(s.fates)) {
      this.need(`${sw}: fates`, isList(s.fates), 'a list');
      const seen = new Set();
      (isList(s.fates) ? s.fates : []).forEach((g, k) => {
        // by its place in the list: a group that is wrong may have no id to name it by
        const gw = `${sw}: fates[${k + 1}]`;
        this.need(gw, isMap(g) && typeof g.id === 'string' && (!written(g.letters) || typeof g.letters === 'string'),
          'a token group with an id and letters');
        if (!isMap(g)) return;
        for (const c of ['fill', 'text']) {
          if (written(g[c])) this.need(`${gw}: ${c}`, isColor(g[c]), 'a color (#rrggbb or rgb(…))');
        }
        if (typeof g.id !== 'string') return;
        if (seen.has(g.id)) this.ids.push(`${gw}: id "${g.id}" is given to a group above too: their tokens cannot be told apart`);
        seen.add(g.id);
      });
    }
  },

  sceneShapes() {
    for (const f of this.src.sceneFiles()) {
      const doc = this.files.yaml(f, null);
      if (doc !== null && !isMap(doc)) this.typo.push(`${f} must be a set of scenes (scene code: its keys), not ${show(doc)}`);
    }
    const own = asMap(dig(this.d.rules, 'transitions', 'own'));
    for (const { file: f, code, scene: sc, first } of this.src.sceneEntries()) {
      if (!isMap(sc)) {
        this.typo.push(`${f}: ${code} must be a set of keys (lines, …)`);
        continue;
      }
      // as the build: a scene without lines it can play is left out, and of two with the same code the first is used
      if (!sceneLines(sc).length) {
        this.ids.push(`${f}: ${code}: the scene has no lines, it is left out`);
      } else if (first) {
        this.ids.push(`scene ${code} is in ${first} and in ${f}: the one in ${first} is used`);
      }
      if (written(sc.vfx)) {
        this.need(`${f}: ${code}: vfx`, isMap(sc.vfx) && Object.values(sc.vfx).every(isNames), 'a set of background: effect or list of effects');
      }
      if (written(sc.sfx)) this.need(`${f}: ${code}: sfx`, isNames(sc.sfx), 'a sound or a list of sounds (-name takes a sound of the place away)');
      if (written(sc.bgs)) this.need(`${f}: ${code}: bgs`, isNames(sc.bgs), 'a background or a list of backgrounds');
      if (written(sc.outcome)) this.need(`${f}: ${code}: outcome`, typeof sc.outcome === 'string', 'a background');
      if (written(sc.opening)) this.need(`${f}: ${code}: opening`, typeof sc.opening === 'string', 'a background');
      if (written(sc.kind)) this.need(`${f}: ${code}: kind`, SCENE_KINDS.includes(sc.kind), `one of: ${SCENE_KINDS.join(', ')}`);
      // a line, or a route block of lines by branch (module-set.js); a block inside a block is not read
      const items = [];
      for (const e of isList(sc.lines) ? sc.lines : []) {
        if (!isRouteBlock(e)) {
          items.push([`${f}: ${code}: lines`, e]);
          continue;
        }
        const where = `${f}: ${code}: route`;
        for (const k of Object.keys(e).filter(x => x !== 'route')) this.typo.push(`${where}: ${k}: a route block has only route (branch: its lines)`);
        this.need(where, isMap(e.route), 'a set of branch: its lines (other: the lines of the branches it does not name)');
        for (const [r, v] of Object.entries(asMap(e.route))) {
          // written empty, the branch is not named (module-set.js blockBranches)
          if (v !== null && v !== '') this.need(`${where}: ${r}`, isList(v), 'a list of lines');
          for (const x of isList(v) ? v : []) items.push([`${where}: ${r}`, x]);
        }
      }
      for (const [at, e] of items) {
        this.need(at, isMap(e) && typeof e.id === 'string', `sets of keys with an id: {id: ${typeof e === 'string' ? e : '<line ID>'}}`);
        // a line without an ID is named above; its marks have no line to be named by
        if (!isMap(e) || typeof e.id !== 'string') continue;
        if (written(e.cues)) this.need(`${f}: ${code}: ${e.id}: cues`, isNames(e.cues), 'a sound or flash, or a list of them');
        if (written(e.reveals)) this.need(`${f}: ${code}: ${e.id}: reveals`, isNames(e.reveals), 'a character or a list of characters');
        for (const k of ['bg', 'figure']) {
          // the build leaves out an empty name, and the one before stays; written empty (bg:) it is not written
          const ok = typeof e[k] === 'string' && e[k] !== '';
          if (written(e[k])) this.need(`${f}: ${code}: ${e.id}: ${k}`, ok, k === 'bg' ? 'a background' : 'a character art name, or none');
        }
        if (written(e.weather)) this.weatherName(`${f}: ${code}: ${e.id}: weather`, e.weather);
        if (written(e.transition)) {
          const where = `${f}: ${code}: ${e.id}: transition`;
          if (typeof e.transition !== 'string' || !e.transition) this.need(where, false, 'the name of a transition (transitions.own)');
          else if (!has(own, e.transition)) this.typo.push(`${where}: no transition "${e.transition}" (transitions.own describes only: ${Object.keys(own).join(', ') || 'none'})`);
        }
        // the other LINE_COPY marks (weather and transition are checked above)
        const marks = { offscreen: 'caption or name', note: 'true', alias: 'a character', known_on_route: 'a branch' };
        for (const [k, what] of Object.entries(marks)) {
          if (written(e[k]) && !(k === 'note' && e[k] === false)) this.need(`${f}: ${code}: ${e.id}: ${k}`, lineMark(k, e[k]) !== null, what);
        }
      }
    }
  },

  gameKeyShapes() {
    const src = this.src;
    const core = src.core;
    this.keys(core + '/campaign.yaml', src.campaign, 'campaign');
    for (const [pid, p] of Object.entries(asMap(src.campaign.parts))) this.keys(`${core}/campaign.yaml: part ${pid}`, p, 'part');
    this.keys(core + '/settings.yaml', src.settings, 'settings');
    for (const g of isList(src.settings.fates) ? src.settings.fates : []) this.keys(`${core}/settings.yaml: fates ${show(or(g, {}).id)}`, g, 'fate');
    for (const [c, v] of Object.entries(src.cast)) {
      if (!CHARACTER_ID.test(c)) this.typo.push(`${core}/cast.yaml: ${c}: a character ID is lowercase Latin letters and hyphens`);
      this.keys(`${core}/cast.yaml: ${c}`, v, 'cast');
      if (!isMap(v)) continue;
      if (written(v.icon)) this.need(`${core}/cast.yaml: ${c}: icon`, isIcon(v.icon), '{x, y, size}: the center of the head and the side of the square, fractions of the art, each above 0 and at most 1');
      if (written(v.side)) this.need(`${core}/cast.yaml: ${c}: side`, SIDES.includes(v.side), `one of: ${SIDES.join(', ')}`);
      if (written(v.color)) this.need(`${core}/cast.yaml: ${c}: color`, isColor(v.color), 'a color (#rrggbb or rgb(…))');
      if (written(v.note)) this.need(`${core}/cast.yaml: ${c}: note`, typeof v.note === 'boolean', 'true or false');
      if (written(v.sprite)) this.need(`${core}/cast.yaml: ${c}: sprite`, typeof v.sprite === 'string', 'a character art name');
    }
  },

  transitionShapes() {
    const own = asMap(dig(this.d.rules, 'transitions', 'own'));
    for (const [name, t] of Object.entries(own)) {
      for (const side of ['in', 'out']) {
        const x = or(or(t, {})[side], {});
        const place = `${this.ruleWhere('transitions', 'own', name)}: transitions.own.${name}.${side}`;
        if (!TRANSITION_TYPES.includes(x.type)) {
          this.typo.push(`${place}: type "${show(x.type)}", but the player knows only: ${TRANSITION_TYPES.join(', ')}`);
        }
        // without usable seconds the player takes the default of its kind (prepare.js transition)
        if (x.type !== 'none') {
          const sec = x.sec;
          this.need(`${place}: sec`, typeof sec === 'number' && sec >= 0 && sec <= TRANSITION_SEC_MAX, `a number of seconds from 0 to ${TRANSITION_SEC_MAX}`);
        }
        if (written(x.sound)) this.need(`${place}: sound`, typeof x.sound === 'string', 'the name of a sound of the catalog');
        if (typeof x.sound === 'string' && x.sound && !this.sounds.has(x.sound)) this.typo.push(`${place}: no sound "${x.sound}" in the catalog (effects.ui, effects.story)`);
      }
    }
  },

  /* Each rules file as it is: a value is named in the file it is written in, also when a later file sets it again. */
  ruleFileShapes() {
    for (const p of ruleFiles(this.src.base, this.src.core, d => this.files.names(d))) {
      const doc = this.files.yaml(p, {});
      if (!isMap(doc)) {
        this.typo.push(`${p} must be a set of keys (${typeName(doc)} is left out)`);
        continue;
      }
      const keys = keyPaths(doc, RULE_KEYS);
      // a key of a space or a weather entry is named by catalogShapes, with the keys it may have
      const own = k => /^effects\.(?:spaces|weather)\.[^.]+\.[^.]+$/.test(k);
      for (const k of keys.unknown.filter(x => !own(x))) this.typo.push(`${p}: unknown key "${k}": the app does not read it`);
      for (const k of keys.empty) this.typo.push(`${p}: ${k} is written empty: it sets nothing, the value of an earlier rules file stays, or the default; write a value or remove it`);
      for (const x of ruleProblems(doc)) this.typo.push(`${p}: ${x}`);
    }
  },

  effectShapes() {
    for (const [name, v] of Object.entries(asMap(dig(this.d.rules, 'effects', 'moment')))) {
      const place = `${this.ruleWhere('effects', 'moment', name)}: effects.moment.${name}`;
      for (const x of momentEffect(v)[1]) this.typo.push(`${place}: ${x}`);
      const sound = isMap(v) ? v.sound : null;
      if (typeof sound === 'string' && !this.sounds.has(sound)) this.typo.push(`${place}: no sound "${sound}" in the catalog (effects.ui, effects.story)`);
    }
    for (const [name, v] of Object.entries(asMap(dig(this.d.rules, 'effects', 'visual')))) {
      const place = `${this.ruleWhere('effects', 'visual', name)}: effects.visual.${name}`;
      this.keys(place, v, 'visual');
      if (isMap(v) && isMap(v.particles)) this.keys(`${place}.particles`, v.particles, 'particles');
      for (const x of visualEffect(v)[1]) this.typo.push(`${place}: ${x}`);
    }
  },

  backgroundShapes() {
    const core = this.src.core;
    for (const [b, v] of Object.entries(this.src.backgrounds)) {
      this.keys(`${core}/backgrounds.yaml: ${b}`, v, 'background');
      for (const k of ['vfx', 'sfx']) {
        const names = get(v, k);
        if (names !== null) this.need(`${core}/backgrounds.yaml: ${b}: ${k}`, isNames(names), 'an effect or a list of effects');
        this.effectNames(`${core}/backgrounds.yaml: ${b}`, k, isNames(names) ? names : []);
      }
      const space = or(v, {}).space;
      if (written(space)) {
        const where = `${core}/backgrounds.yaml: ${b}: space`;
        if (typeof space !== 'string' || !space) this.need(where, false, 'the name of a space (effects.spaces)');
        else if (!this.spaces.has(space)) this.typo.push(`${where}: no space "${space}" in the catalog (effects.spaces)`);
      }
    }
  },

  langKeyShapes() {
    const src = this.src;
    for (const [lang, mid] of Object.entries(src.langs)) {
      this.keys(mid + '/campaign.yaml', src.langCampaign[lang], 'lcampaign');
      this.keys(mid + '/settings.yaml', src.langSettings[lang], 'lsettings');
      const cast = this.files.yaml(mid + '/cast.yaml', {});
      // a file of another shape is named once (fileShapes)
      for (const [c, v] of Object.entries(asMap(cast))) {
        this.keys(`${mid}/cast.yaml: ${c}`, v, 'lcast');
        if (!has(src.cast, c)) this.ids.push(`${mid}/cast.yaml: character ${c} is not in ${src.core}/cast.yaml`);
      }
      // the lines of a character cast.yaml lacks show no name; the narrator needs no entry
      for (const f of this.files.names(mid + '/phrases').filter(isYaml)) {
        const doc = this.files.yaml(`${mid}/phrases/${f}`, {});
        for (const c of Object.keys(asMap(doc))) {
          if (c !== 'narrator' && !has(src.cast, c)) this.ids.push(`${mid}/phrases/${f}: character ${c} is not in ${src.core}/cast.yaml`);
        }
      }
      for (const [code, v] of Object.entries(src.langScenes[lang])) this.keys(`${mid}/scenes.yaml: ${code}`, v, 'lscene');
    }
  },

  effectNames(where, kind, names) {
    const [catalog, section] = kind === 'vfx' ? [this.visual, 'effects.visual'] : [this.ambient, 'effects.ambient'];
    for (const n of given(names)) {
      if (!catalog.has(n)) this.typo.push(`${where}: no effect "${n}" in the catalog (${section})`);
    }
  },

  weatherName(where, v) {
    if (typeof v !== 'string' || !v) this.need(where, false, 'the name of a weather (effects.weather)');
    else if (!this.weathers.has(v)) this.typo.push(`${where}: no weather "${v}" in the catalog (effects.weather)`);
  },
};
