/* Editor schemas of the module files, made from the check's own tables (check-shapes.js KEYS, rules.js RULES with kinds,
   ranges and defaults), so they say what the check says; a test compares them. Effect and sound names come from the
   catalogs of the core modules (kind: core) in data/, when it is there. Only "yaml.schemas" of .vscode/settings.json is written. */
import fs from 'node:fs';
import path from 'node:path';
import { APP, DATA, isMain, command, stop } from './cli.mjs';
import { coreRules, hasCore } from './fs-store.mjs';
import { KEYS, MODULE_KINDS, TRANSITION_TYPES, CATALOG_NAME, CHARACTER_ID } from '../js/data/check-shapes.js';
import {
  RULES, RULE_KEYS, SCENE_KINDS, SIDES, OVERLAYS, VFX_LAYERS, MAX_PARTICLES, COLOR, THEME, SYNTHS, SHOTS, SPACES,
  TRANSITION_SEC_MAX, FONT_NAME, WEIGHT, HEX, RANGES,
} from '../js/data/rules.js';
import { MODULE_ID, LANG, TAG, asMap } from '../js/data/values.js';

// in the app folder, for authors only: not part of the site or of a module
export const SCHEMAS = 'schemas';
const SETTINGS = path.join('.vscode', 'settings.json');

const text = description => ({ type: 'string', description });
const yes = description => ({ type: 'boolean', description });
const color = description => ({ type: 'string', pattern: COLOR.source, description: description + ' (#rrggbb or rgb(…))' });
// a color the player turns into numbers itself (a flash, particles): #rrggbb only
const hexColor = description => ({ type: 'string', pattern: HEX.source, description });
const name = description => ({ type: 'string', description });
// one name or a list of names: the shapes nameList takes
const names = description => ({ oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description });
const strings = description => ({ type: 'array', items: { type: 'string' }, description });
const mapOf = (value, description) => ({ type: 'object', additionalProperties: value, description });

/* An object of exactly the keys in list (a KEYS table): each key takes its schema from types; a key of the table with
   no schema here stops the build of the schemas, so a new key of the check is never left out. */
function keyed(list, types, description) {
  const properties = {};
  for (const k of list) {
    if (!types[k]) throw new Error(`schemas: no schema for the key "${k}" (${description})`);
    properties[k] = types[k];
  }
  const extra = Object.keys(types).filter(k => !list.includes(k));
  if (extra.length) throw new Error(`schemas: keys the check does not know: ${extra.join(', ')} (${description})`);
  return { type: 'object', additionalProperties: false, properties, description };
}

/* schema with the keys the check wants in it. */
function required(keys, schema) {
  return { ...schema, required: keys };
}

/* The sorted names of the catalogs of the core modules, or {} without them. sounds: ui and story; cues: what a line's `cues`
   may fire; transitions: transitions.own. Only the names of the core modules: an entry of a game's own effects/ is
   underlined in the editor, though the check takes it. */
function catalog() {
  const rules = coreRules(DATA);
  const effects = rules.effects;
  if (!effects) return {};
  const keys = k => Object.keys(asMap(effects[k])).sort();
  return {
    visual: keys('visual'),
    ambient: keys('ambient'),
    sounds: [...keys('ui'), ...keys('story')].sort(),
    cues: [...keys('ui'), ...keys('story'), ...keys('moment')].sort(),
    spaces: keys('spaces'),
    weathers: keys('weather'),
    transitions: Object.keys((rules.transitions || {}).own || {}).sort(),
  };
}

// a name from a catalog: the editor offers the names, and any other name is underlined (the check reports it too)
const fromCatalog = (list, description) => (list && list.length ? { type: 'string', enum: list, description } : name(description));
const namesFrom = (list, description) => ({
  oneOf: [fromCatalog(list, description), { type: 'array', items: fromCatalog(list, description) }], description,
});

// <group ID>-<letter>; the ID may hold "-" itself: the letter is after the last "-", as the check reads it
const tokenList = description => {
  const one = { type: 'string', pattern: '^.+-[^-]+$' };
  return { oneOf: [one, { type: 'array', items: one }], description: description + ': purple-A' };
};

// a quest or a scene kind in a language: a text (when to play), or its title and when to play
const titled = (title, when) => ({
  oneOf: [{ type: 'string', description: when }, keyed(KEYS.ltitled, { title: text(title), when: text(when) }, 'title and when to play')],
});

/* What a key of scene.yaml means, for the editor's hint; kinds, ranges and defaults come from RULES. */
const RULE_NOTES = {
  frame: 'the frame; sizes everywhere are px of the 1920×1080 frame, scaled to the screen',
  'frame.safe_margin': 'dialog box margin from the frame edges',
  'frame.camera': 'slow push-in on the background; lore scenes use lore_scenes.camera',
  textbox: 'the dialog box; text in the speaker\'s color, the narrator\'s in narrator_text_color; a page holds whole sentences only',
  'textbox.backdrop': 'the image under the box',
  'textbox.backdrop.blur': 'blur radius, px',
  'textbox.backdrop.contrast': '1: unchanged',
  'textbox.speaker_edge': 'a strip in the speaker\'s color along the top; none for the narrator',
  'textbox.long_sentence': 'a sentence longer than max_lines gets its own taller page',
  'textbox.pager.reserve_right': 'room on the last line for the next-page marker and the page counter',
  nameplate: 'the speaker\'s name above the dialog box; the narrator has none',
  'nameplate.overlap_textbox': 'half the plate height + half the strip: the side corners sit on the strip',
  text_reveal: 'typing; it follows the length of the line\'s recording, split between its pages by character count',
  'text_reveal.soft_edge_chars': 'the last N typed characters fade in (0: hard typing)',
  'text_reveal.lead_percent': 'typing ends N% before the recording (or the page) ends',
  'text_reveal.fallback_chars_per_sec': 'typing speed without a recording',
  'text_reveal.hold_after_line': 'seconds the finished line stays before the next one',
  'narrator.action_line_max_chars': 'a narrator line dims everyone on screen; one longer than this also clears the sprites',
  sprites: 'sizes measured from the opaque pixels of the art, not its canvas; all art faces right, sprites on the right are mirrored',
  'sprites.height_ratio': 'of the frame height, one or two on screen',
  'sprites.height_ratio_crowded': 'of the frame height, three or four on screen',
  'sprites.bottom_sink_ratio': 'how far the figure sinks below the top of the dialog box',
  'sprites.speaking': 'the character whose line it is',
  'sprites.listening': 'everyone else on screen',
  staging: 'heroes talking among themselves stand by their side in cast.yaml; with others, heroes are on the left; a side holds for the whole scene',
  'staging.slot_x': 'x of each place; left and right: a side with one figure',
  notes: 'a note (note: true): a parchment sheet over the line\'s background, without the dialog box or a sprite',
  'notes.style.max_height': 'taller text is split into sheets by sentence',
  lore_scenes: 'scenes of kind lore: pictures with voice-over and subtitles, no dialog box, no sprites',
  'lore_scenes.figure_layer.x_percent': '0: left edge, 100: right edge',
};

/* What each setting of a synthesized sound does, by kind (rules.js SYNTHS for background sounds, SHOTS for one-off
   ones); kind: the sound itself. Every kind has level, how loud it is. */
const LEVEL = 'how loud it is';
const SYNTH_NOTES = {
  wind: {
    kind: 'a body that opens with the gusts, a howl, blown snow, cloth flaps', level: LEVEL,
    tone: 'the cutoff of its body, Hz (low: a dull hum, high: a bright rush)', tone_range: 'how far the tone moves with the gusts',
    gust: 'how deep the gusts are (0: an even flow)', gust_sec: 'a gust about every so many seconds',
    howl: 'how loud the whistling is', howl_sharp: 'how narrow the whistling is, and so how ghostly',
    howl_pitch: 'the pitch of the whistling, Hz', howl_range: 'how far that pitch drifts', hiss: 'blown snow, a high hiss',
    flap: 'cloth flapping, snaps a second', flap_tone: 'how dull a snap is, Hz',
  },
  drone: {
    kind: 'a noise bed under slowly beating tones, through a slow pulse, with sparks', level: LEVEL,
    pitch: 'its lowest tone, Hz', color: '0: the tones are in tune, 1: they clash', tones: 'how loud the tones are',
    noise: 'how loud the bed of noise is', tone: 'the cutoff of the noise bed, Hz', wobble: 'how far the tones drift',
    pulse: 'how deep the whole sound swells', pulse_sec: 'one swell takes so many seconds', spark: 'bright crackles a second',
  },
  rumble: {
    kind: 'a swelling low roll over a sub-bass, with falling stones', level: LEVEL,
    tone: 'the cutoff of the roll, Hz', swell: 'how deep it rises and falls', swell_sec: 'a swell about every so many seconds',
    sub: 'the weight under it', rocks: 'falling stones a second', rocks_tone: 'how dull a stone is, Hz',
  },
  fire: {
    kind: 'a fluttering roar, a breathing hiss, crackles and pops', level: LEVEL,
    roar: 'how loud the body of the flame is', roar_tone: 'the cutoff of the body of the flame, Hz', flutter: 'how much it trembles',
    crackle: 'crackles a second', crackle_level: 'how loud the crackles are', hiss: 'a high hiss',
  },
  water: {
    kind: 'a babbling flow under slow waves, a hiss, drops and bubbles; the echo is the place\'s', level: LEVEL,
    flow: 'how loud the running water is', flow_tone: 'the pitch of the running water, Hz', babble: 'how much it gurgles',
    wave: 'how deep the waves are (0: none)', wave_sec: 'a wave about every so many seconds', drops: 'drops or bubbles a second',
    drop_pitch: 'the pitch of the drops, Hz (high: a drop, low: a bubble of mud)', drop_range: 'how far that pitch varies',
    drop_len: 'how long one drop lasts, seconds', hiss: 'a high hiss',
  },
  room: {
    kind: 'the quiet of a room breathing, creaks of wood', level: LEVEL,
    tone: 'the cutoff of the room\'s own quiet noise, Hz', draft: 'how much it breathes',
    draft_sec: 'a breath about every so many seconds', creaks: 'creaks of wood a minute', creak_pitch: 'the pitch of the creaks, Hz',
    creak_level: 'how loud the creaks are',
  },
};
const SHOT_NOTES = {
  hit: {
    kind: 'one blow of a big drum', level: LEVEL, pitch: 'where its tone starts, Hz', drop: 'how far the tone falls',
    ring: 'how long it rings, seconds', thump: 'how hard the skin is struck',
  },
  quake: {
    kind: 'the ground shakes for a moment', level: LEVEL, len: 'how long, seconds', tone: 'the cutoff of the roll, Hz',
    rocks: 'knocks of falling stone a second',
  },
  steps: {
    kind: 'slow footsteps in a hall', level: LEVEL, count: 'how many', gap: 'seconds between two',
    tone: 'how dull a step is, Hz', echo: 'the echo of the hall',
  },
};
const SPACE_NOTES = {
  reverb: 'how much of the sound comes back from the walls',
  reverb_sec: 'how long the echo takes to die away',
  damp: 'how much sooner the high tones of the echo die (0: a ringing stone shaft, 1: a room of cloth and wood)',
  walls: 'how loud the weather outside comes through (1: a tent, almost all of it; 0: deep rock, nothing)',
  walls_tone: 'the highest tone that comes through, Hz',
  hum: 'how loud the place\'s own quiet sound is (the hush of a room, the low hum of a cave)',
  hum_tone: 'the cutoff of that quiet sound, Hz',
};

/* A setting of SYNTHS, SHOTS or SPACES without a note here, or a note of no setting, stops the build of the schemas. */
function checkSoundNotes() {
  const wrong = [];
  for (const [table, notes, what] of [[SYNTHS, SYNTH_NOTES, 'SYNTHS'], [SHOTS, SHOT_NOTES, 'SHOTS']]) {
    for (const kind of new Set([...Object.keys(table), ...Object.keys(notes)])) {
      const settings = Object.keys(table[kind] || {});
      const noted = Object.keys(notes[kind] || {}).filter(k => k !== 'kind');
      wrong.push(...settings.filter(k => !noted.includes(k)).map(k => `${what}.${kind}.${k} has no note`));
      wrong.push(...noted.filter(k => !settings.includes(k)).map(k => `${what}.${kind}.${k} is noted but not a setting`));
      if (table[kind] && !(notes[kind] || {}).kind) wrong.push(`${what}.${kind} has no kind note`);
    }
  }
  for (const k of new Set([...Object.keys(SPACES), ...Object.keys(SPACE_NOTES)])) {
    if (!SPACES[k] || !SPACE_NOTES[k]) wrong.push(`SPACES.${k}: the setting and its note do not match`);
  }
  if (wrong.length) throw new Error(`schemas: ${wrong.join('; ')}`);
}

/* What the theme colors and corner radii of style.yaml are for. */
const COLOR_NOTES = {
  ink: 'background of the page',
  'ink-2': 'background of panels',
  'ink-3': 'background of cards and the selection',
  line: 'borders',
  'line-2': 'stronger borders',
  paper: 'main text',
  'paper-dim': 'secondary text',
  'paper-mute': 'muted text',
  accent: 'buttons, the "now" marker, the selected item',
  'accent-2': 'the second accent',
  highlight: 'thin lines, focus, hover',
  ok: 'done: voiced',
  select: 'the selected item marker (default: accent)',
  'on-accent': 'text on accent (default: white or ink, whichever reads better)',
  'on-ok': 'the mark on ok',
  'dialog-border': 'the dialog box border (default: from scene.yaml)',
};
const SHAPE_NOTES = {
  small: 'buttons, fields, menu items, the scene frame',
  medium: 'panels, hero cards',
  card: 'scene cards',
  pill: 'search, the game button',
};

// the notes rule() has given; a note of a key the rules do not have stops the build of the schemas
const notesUsed = new Set();

// the rules keys that hold a catalog
const CATALOGS = ['effects.visual', 'effects.ambient', 'effects.ui', 'effects.story', 'effects.moment', 'effects.spaces', 'effects.weather', 'transitions.own'];

/* The schema of the rules key at the path keys (a list of keys) whose RULE_KEYS entry is spec, with its note;
   cat: the names of catalog(). */
function rule(spec, keys, cat) {
  const s = ruleShape(spec, keys, cat);
  const note = RULE_NOTES[keys.join('.')];
  if (!note) return s;
  notesUsed.add(keys.join('.'));
  return { ...s, description: s.description ? `${note}; ${s.description}` : note };
}

/* rule() without the note. */
function ruleShape(spec, keys, cat) {
  const p = keys.join('.');
  if (spec !== 1) {
    const props = Object.keys(spec).filter(k => k !== '*');
    const out = { type: 'object', additionalProperties: false, properties: {} };
    for (const k of props) out.properties[k] = rule(spec[k], [...keys, k], cat);
    if (spec['*'] !== undefined) {
      out.additionalProperties = p === 'effects.visual' ? visualEffect() : rule(spec['*'], [...keys, '*'], cat);
    }
    // the names of a catalog are written as the check asks
    if (CATALOGS.includes(p)) out.propertyNames = { pattern: CATALOG_NAME.source };
    // a set that may also be written as one number for all its keys (corner_radius: top and bottom): the number is in
    // the range of every rule that takes it
    const whole = Object.values(RULES).filter(x => x.alt && x.alt.join('.') === p);
    if (whole.length) {
      const one = { type: 'number', minimum: Math.max(...whole.map(x => x.min)), maximum: Math.min(...whole.map(x => x.max)) };
      return { oneOf: [one, out] };
    }
    return out;
  }
  // a value of the rules table: its kind, range and default (rules.js RULES)
  const r = Object.values(RULES).find(x => x.keys.filter(k => typeof k === 'string').join('.') === p);
  if (r && r.keys.some(k => typeof k === 'number')) {
    // a list of values: padding [top-bottom, left-right]
    const items = Object.values(RULES).filter(x => x.keys.join('.').startsWith(p + '.')).sort((x, y) => x.keys[x.keys.length - 1] - y.keys[y.keys.length - 1]);
    return { type: 'array', minItems: items.length, maxItems: items.length, items: items.map(x => ({ type: 'number', minimum: x.min, maximum: x.max, default: x.def })), description: 'top-bottom, left-right, px' };
  }
  if (r && r.kind === 'color') return { ...color(p), default: r.def };
  if (r && r.kind === 'font') return { type: 'string', pattern: FONT_NAME.source, description: 'a font name: letters, digits, spaces, hyphens', default: r.def };
  if (r && r.kind === 'yes') return { type: 'boolean', default: r.def };
  if (r && r.kind === 'weight') return { oneOf: [{ type: 'integer', minimum: WEIGHT.min, maximum: WEIGHT.max }, { enum: WEIGHT.names }], default: r.def };
  if (r) return { type: r.whole ? 'integer' : 'number', minimum: r.min, maximum: r.max, default: r.def };
  if (p === 'effects.moment.*.color') return hexColor('the color of the flash, #rrggbb');
  if (/^transitions\.own\.\*\.(in|out)\.type$/.test(p)) return { enum: TRANSITION_TYPES };
  if (/^transitions\.own\.\*\.(in|out)\.sound$/.test(p)) return fromCatalog(cat.sounds, 'a sound that plays once (effects.ui or effects.story)');
  if (/^transitions\.own\.\*\.(in|out)\.sec$/.test(p)) return { type: 'number', minimum: 0, maximum: TRANSITION_SEC_MAX };
  if (/^effects\.(ui|story)\.\*\.dir$/.test(p)) return text('the sound folder, from the module name: <core module>/sfx/…');
  // a sound the player makes itself: background sounds from SYNTHS, one-off sounds from SHOTS
  const synthKey = /^effects\.(ambient|ui|story)\.\*\.([a-z_]+)$/.exec(p);
  const table = synthKey ? (synthKey[1] === 'ambient' ? SYNTHS : SHOTS) : {};
  if (synthKey && synthKey[2] === 'synth') {
    const notes = synthKey[1] === 'ambient' ? SYNTH_NOTES : SHOT_NOTES;
    const kinds = Object.keys(table).map(k => `${k}: ${notes[k].kind}`).join('; ');
    return { enum: Object.keys(table), description: `the player makes this sound itself instead of playing files; ${kinds}` };
  }
  // a setting several kinds have (tone, level) takes the widest range of them: the check knows the kind and its own range
  const ranges = synthKey ? Object.values(table).map(s => s[synthKey[2]]).filter(Boolean) : [];
  if (ranges.length) {
    const notes = synthKey[1] === 'ambient' ? SYNTH_NOTES : SHOT_NOTES;
    const kinds = Object.keys(table).filter(k => table[k][synthKey[2]]);
    const said = kinds.map(k => `${k}: ${notes[k][synthKey[2]]}`).join('; ');
    return { type: 'number', minimum: Math.min(...ranges.map(r => r[0])), maximum: Math.max(...ranges.map(r => r[1])), description: said };
  }
  const spaceKey = /^effects\.spaces\.\*\.([a-z_]+)$/.exec(p);
  if (spaceKey && SPACES[spaceKey[1]]) {
    const [min, max, def] = SPACES[spaceKey[1]];
    return { type: 'number', minimum: min, maximum: max, default: def, description: SPACE_NOTES[spaceKey[1]] };
  }
  if (p === 'effects.weather.*.sfx') return namesFrom(cat.ambient, 'the sounds of the weather (effects.ambient)');
  if (p === 'effects.weather.*.vfx') return namesFrom(cat.visual, 'the effects in the air of the weather (effects.visual)');
  if (p === 'effects.default_weather') return fromCatalog(cat.weathers, 'the weather a scene starts in when its first line has no weather mark (effects.weather)');
  if (p === 'effects.moment.*.sound') return fromCatalog(cat.sounds, 'a one-shot sound (effects.ui or effects.story)');
  if (p === 'effects.moment.*.sec') return { type: 'number', exclusiveMinimum: 0 };
  throw new Error(`schemas: no schema for the rule ${p}`);
}

/* One visual effect of the catalog (rules.js visualEffect). */
function visualEffect() {
  // two numbers [from, to] of the particles key k: each from its lowest value (rules.js RANGES) to high, when given
  const range = (k, high) => {
    const low = Number.isFinite(RANGES[k]) ? { minimum: RANGES[k] } : {};
    return { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number', ...low, ...(high === undefined ? {} : { maximum: high }) } };
  };
  return {
    type: 'object', additionalProperties: false,
    properties: {
      layer: { enum: VFX_LAYERS, description: 'in front of the characters (the scene\'s air) or behind them' },
      overlay: { enum: OVERLAYS, description: 'a look the app draws' },
      particles: keyed(KEYS.particles, {
        count: { type: 'integer', minimum: 1, maximum: MAX_PARTICLES },
        fall: { ...range('fall'), description: 'speed down, px of the 1920×1080 frame per second [from, to]; below zero rises' },
        drift: { ...range('drift'), description: 'speed sideways [from, to]' },
        size: { ...range('size'), description: 'diameter, px [from, to]' },
        opacity: { ...range('opacity', 1), description: '0 to 1 [from, to]' },
        color: hexColor('#rrggbb'),
        streak: yes('stretched along the motion'),
        glow: yes('glowing and flickering'),
        veil: color('a color over the whole frame'),
      }, 'particles'),
    },
  };
}

export function schemas() {
  checkSoundNotes();
  const cat = catalog();
  const part = keyed(KEYS.part, {
    prefix: text('scenes whose code starts with it belong to the part'),
    route: name('the branch the part belongs to'),
    flat: yes('not split into chapters; its scenes belong to no mission'),
    extra: yes('triggered by events; its scenes belong to no mission'),
    color: color('the part color'),
    tag: { type: 'string', pattern: TAG.source, description: 'the scene tag of scenes whose code has no ending of scene_tags' },
    card: { enum: ['figure'], description: 'the scene card shows a figure from its lines' },
  }, 'a part of the campaign');
  const line = keyed(KEYS.line, {
    id: name('the line ID'),
    bg: name('the background from this line on (images/bg)'),
    figure: name('character art at the side from this line on (images/characters); none removes it'),
    // name@fraction: not a catalog name as it is, so the names are listed in the description
    cues: names(`one-off sounds and flashes: name@fraction of the line${cat.cues && cat.cues.length ? `; names: ${cat.cues.join(', ')}` : ''}`),
    reveals: names('the name of this character is spoken here'),
    offscreen: { enum: ['caption', 'name'], description: 'an off-screen voice: caption — its caption from scenes.yaml, name — the speaker\'s name' },
    note: yes('the line is a note'),
    alias: name('the hidden name of this character on the nameplate'),
    known_on_route: name('on this branch the name is already known'),
    transition: fromCatalog(cat.transitions, 'the transition to the background of this line and back (transitions.own): insert — a close-up, a map, a note; it shows no place'),
    weather: fromCatalog(cat.weathers, 'the weather from this line on, until a line sets another, as bg (effects.weather); the first line of a scene sets it, else the scene starts in effects.default_weather'),
  }, 'a line: {id: <line ID>, <marks>}');
  line.required = ['id'];
  // lines by branch within a scene's lines (module-set.js isRouteBlock)
  const block = {
    type: 'object',
    properties: {
      route: mapOf({ type: 'array', items: line }, 'branch (campaign.yaml routes) → its lines here; other: the lines of the branches it does not name; a branch it does not name, with no other: nothing here'),
    },
    required: ['route'],
    additionalProperties: false,
    description: 'lines by branch: {route: {<branch>: [lines], other: [lines]}}',
  };
  const scene = keyed(KEYS.scene, {
    kind: { enum: SCENE_KINDS, description: 'lore: pictures with voice-over and subtitles' },
    outcome: name('the outcome frame after the last line (a background)'),
    bgs: names('the order of the images, if it differs from the lines'),
    vfx: mapOf(namesFrom(cat.visual, 'effects of the scene on this background'), 'background → effects instead of the usual ones'),
    // a sound of the catalog, or one with - before it: the editor offers both
    sfx: namesFrom(cat.ambient && [...cat.ambient, ...cat.ambient.map(n => '-' + n)], 'sounds of the situation for the whole scene (effects.ambient); -name takes a sound of the place (backgrounds.yaml) away, not one of the weather'),
    opening: name('the opening image before the first line'),
    lines: { type: 'array', items: { oneOf: [line, block] }, description: 'the lines in order, each {id: …}, or lines by branch {route: …}' },
  }, 'a scene');
  const out = {
    module: keyed(KEYS.module, {
      id: { type: 'string', pattern: MODULE_ID.source, description: 'the module ID, the same as its folder' },
      kind: { enum: MODULE_KINDS, description: 'what the module is' },
      universe: { type: 'string', pattern: MODULE_ID.source, description: 'the universe a core module is, or a game module belongs to' },
      title: text('the name of the universe in the game list (a core module)'),
      game: { type: 'string', pattern: MODULE_ID.source, description: 'the game a game, language or voices module belongs to' },
      lang: { type: 'string', pattern: LANG.source, description: 'the language code of a language, interface or voices module' },
      original: { type: 'string', pattern: LANG.source, description: 'the language the game is written in: the language code of its original texts' },
      requires: { oneOf: [{ type: 'string', pattern: MODULE_ID.source }, { type: 'array', items: { type: 'string', pattern: MODULE_ID.source } }], description: 'modules this one needs' },
      about: text('what the module holds, for the module manager'),
    }, 'module.yaml'),
    rules: rule(RULE_KEYS, [], cat),
    style: keyed(KEYS.style, {
      colors: {
        ...mapOf(color('an interface color'), 'interface colors, CSS variables --<name>'),
        properties: Object.fromEntries(Object.entries(COLOR_NOTES).map(([k, d]) => [k, color(d)])),
        // a color name, but none the page uses for something that is not a color
        propertyNames: { pattern: `^(?!${THEME.taken.source.slice(1)})${THEME.colorName.source.slice(1)}` },
      },
      shape: keyed(KEYS.shape, Object.fromEntries(THEME.shapes.map(k => [k, { type: 'number', minimum: 0, maximum: THEME.radiusMax, description: SHAPE_NOTES[k] }])), 'corner radii, px'),
      headings: keyed(KEYS.headings, {
        letter_spacing: { type: 'number', minimum: 0, maximum: THEME.spacingMax, description: 'em' },
        rule: { enum: THEME.headingRules, description: 'under a heading: a line or a fade' },
      }, 'headings'),
      logo: text('the game logo on the game list, from data/'),
      title_logo: text('the game\'s title image at the top of the left column, from data/'),
      app_logo: text('the logo of the universe, above the title of its games, from data/ (a core module only): a one-color transparent picture (WebP without loss), drawn in the text color'),
      app_icon: text('the page icon in the browser tab while a game of the universe is open, from data/ (a core module only): a square PNG, 512×512 is enough'),
      fonts: keyed(KEYS.fonts, { sample: text('letters of the language\'s script, loaded before lines are wrapped') }, 'fonts of a language'),
    }, 'the theme (style.yaml); in a language interface module, fonts.sample'),
    campaign: keyed(KEYS.campaign, {
      title: text('the game name in a language whose module has no title of its own'),
      mission_code: text('a pattern: the mission from a scene code'),
      quest_code: text('a pattern: the quest from a scene code'),
      start_mission: text('the mission a new party starts at, when not the first one (a prologue comes before it)'),
      scene_tags: mapOf({ type: 'string', pattern: TAG.source }, 'the scene tag by the ending of its code'),
      tags: mapOf({ type: 'string' }, 'scene tag → its color on the card: #rrggbb or a theme color (colors in style.yaml)'),
      parts: mapOf({ oneOf: [part, { type: 'null' }] }, 'the parts in order: part ID → its keys; scenes/<part ID>.yaml holds its scenes, and those whose code starts with its prefix'),
      routes: mapOf(strings('quests of the branch'), 'the branches the party picks from, in this order: branch → its quests'),
      line_id: keyed(KEYS.lineId, {
        pattern: text('{scene} — the scene code in lowercase, {who} — the character, {nn} — the number'),
        narrator: text('how the narrator is named in IDs'),
      }, 'the scheme of line IDs'),
    }, 'campaign.yaml of the game'),
    settings: keyed(KEYS.settings, {
      party: keyed(KEYS.party, {
        heroes: strings('heroes'),
        companions: strings('companions'),
        max: { type: 'integer', minimum: 1, description: 'heroes in the party by the rules' },
      }, 'who can be in the party'),
      hidden_names: strings('characters whose names are hidden until a line says them (cast.yaml alias), in order'),
      fates: {
        type: 'array', description: 'fate tokens',
        items: keyed(KEYS.fate, {
          id: name('the group ID: purple in conditions.yaml purple-A'), letters: text('the letters'), text: color('the letter color'), fill: color('the marked token color'),
        }, 'a token group'),
      },
    }, 'settings.yaml of the game'),
    // a character ID is written as the check asks
    cast: { ...mapOf(keyed(KEYS.cast, {
      color: color('the stripe, diamonds and text of the character'),
      sprite: name('full-length art without background (images/characters)'),
      icon: {
        type: 'object', additionalProperties: false, required: ['x', 'y', 'size'],
        properties: Object.fromEntries(['x', 'y', 'size'].map(k => [k, { type: 'number', exclusiveMinimum: 0, maximum: 1 }])),
        description: 'the head for party buttons: center x, center y, size of the square — fractions of the art',
      },
      side: { enum: SIDES, description: 'the hero\'s side when the party talks among themselves' },
      note: yes('everything the character says is a note'),
    }, 'a character'), 'character → how it looks'), propertyNames: { pattern: CHARACTER_ID.source } },
    backgrounds: mapOf(keyed(KEYS.background, {
      space: fromCatalog(cat.spaces, 'the place it is (effects.spaces); without it, the open air'),
      vfx: namesFrom(cat.visual, 'effects in the air of the place itself (the weather adds its own in the open air)'),
      sfx: namesFrom(cat.ambient, 'the sounds that are in the place itself: fire, water, the Rift'),
    }, 'a background'), 'background → its space, effects and sounds'),
    scenes: mapOf(scene, 'scene code → the scene'),
    conditions: mapOf(keyed(KEYS.condition, {
      at: names('the mission the scene is played in, for a scene of no mission (a log, an event): it is shown with that mission'),
      needs: tokenList('the fate tokens the party must have, all of them'),
      any: tokenList('the fate tokens of which the party must have at least one'),
      none: tokenList('the fate tokens the party must not have'),
      gives: tokenList('the fate tokens the party gets in this scene'),
    }, 'what a scene needs and gives'), 'scene code → what it needs to be played and what it gives'),
    'lang-campaign': keyed(KEYS.lcampaign, {
      title: text('the game title'), subtitle: text('under the title'),
      tags: mapOf(text('the name on the scene card'), 'the names of the scene tags'),
      parts: mapOf(keyed(KEYS.lpart, {
        name: text('the part name'), group: text('the group heading'),
        chapter: text('how the part names its chapters outside itself, {title} — the title of the chapter: "Act I — {title}"'),
      }, 'a part in the language'), 'part ID → its name'),
      routes: mapOf(text('the name of the branch'), 'branch → its name'),
      kinds: mapOf(titled('the title of a scene of this kind', 'when to play it'), 'scene kind (the ending of the code) → its title and when to play; {n} — the number'),
      quests: mapOf(titled('the title of the quest: the chapter of its scenes', 'when to play it'), 'quest → its title and when to play'),
    }, 'campaign.yaml of a language'),
    'lang-settings': keyed(KEYS.lsettings, {
      routes: keyed(KEYS.lroutes, { title: text('the heading'), hint: text('the hint'), none: text('no branch yet') }, 'the texts of the branch choice'),
      fates: keyed(KEYS.lfates, {
        names: mapOf({ type: 'string' }, 'group ID → the name of the group'),
        token: mapOf({ type: 'string' }, 'group ID → the name of one token of it'),
      }, 'the names of the fate tokens'),
    }, 'settings.yaml of a language'),
    'lang-scenes': mapOf(keyed(KEYS.lscene, {
      title: text('the whole title, chapter › scene: for a scene whose title is not made of its quest and kind'),
      name: text('the scene\'s own name after the title of its quest, instead of the title of its kind'), when: text('when to play'), offscreen: mapOf({ type: 'string' }, 'line ID → the caption of an off-screen voice'),
    }, 'a scene in the language'), 'scene code → its title and when to play'),
    'lang-cast': mapOf(keyed(KEYS.lcast, {
      name: text('the name'), plate: text('on the nameplate, if different'), alias: text('the hidden name until the name is spoken'),
    }, 'a character in the language'), 'character → its names'),
    phrases: mapOf(mapOf({ type: 'string', description: 'the line text, in quotes; {whispers}: a voice tag, never shown' }, 'line ID → text'), 'character → its lines'),
  };
  const unused = Object.keys(RULE_NOTES).filter(p => !notesUsed.has(p));
  if (unused.length) throw new Error(`schemas: notes for keys the rules do not have: ${unused.join(', ')}`);
  for (const [k, s] of Object.entries(out)) {
    s.$schema = 'http://json-schema.org/draft-07/schema#';
    s.title = `Story Tool module file: ${k}`;
  }
  return out;
}

/* Which schema is for which module files, as the YAML extension of VS Code takes it (paths from the app folder). */
export function fileMap() {
  // <game>_<lang>, also with a subtag written with _ (pt-br: <game>_pt_br), as module IDs have no -. A subtag is two
  // or three characters here (br, 419): four would also take a <game>_core whose game ID ends in a short word
  // (tale_of_core), and a glob cannot say "but not core"
  const langs = ['??', '???'];
  const lang = [...langs, ...langs.flatMap(l => langs.map(sub => `${l}_${sub}`))].map(l => `data/*_${l}/`);
  return {
    [`${SCHEMAS}/module.json`]: ['data/*/module.yaml'],
    [`${SCHEMAS}/rules.json`]: ['data/*/scene.yaml', 'data/*/effects/*.yaml', 'data/*/effects/*.yml'],
    [`${SCHEMAS}/style.json`]: ['data/*/style.yaml'],
    [`${SCHEMAS}/campaign.json`]: ['data/*_core/campaign.yaml'],
    [`${SCHEMAS}/settings.json`]: ['data/*_core/settings.yaml'],
    [`${SCHEMAS}/cast.json`]: ['data/*_core/cast.yaml'],
    [`${SCHEMAS}/backgrounds.json`]: ['data/*_core/backgrounds.yaml'],
    [`${SCHEMAS}/conditions.json`]: ['data/*_core/conditions.yaml'],
    [`${SCHEMAS}/scenes.json`]: ['data/*_core/scenes/*.yaml', 'data/*_core/scenes/*.yml'],
    [`${SCHEMAS}/lang-campaign.json`]: lang.map(d => d + 'campaign.yaml'),
    [`${SCHEMAS}/lang-settings.json`]: lang.map(d => d + 'settings.yaml'),
    [`${SCHEMAS}/lang-scenes.json`]: lang.map(d => d + 'scenes.yaml'),
    [`${SCHEMAS}/lang-cast.json`]: lang.map(d => d + 'cast.yaml'),
    [`${SCHEMAS}/phrases.json`]: ['data/*/phrases/*.yaml', 'data/*/phrases/*.yml'],
  };
}

/* The settings file at full with only yaml.schemas made anew; throws when it is not plain JSON (comments). */
export function settingsText(full) {
  let kept = {};
  if (fs.existsSync(full)) {
    try {
      kept = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
      throw new Error(`${full} is not plain JSON (comments?): add "yaml.schemas" by hand or remove the comments`);
    }
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
  }
  return JSON.stringify({ ...kept, 'yaml.schemas': fileMap() }, null, 2) + '\n';
}

/* {path from the app folder: text} of every file this tool writes; app is the app folder. */
export function outputs(app = APP) {
  const files = {};
  for (const [k, s] of Object.entries(schemas())) files[`${SCHEMAS}/${k}.json`] = JSON.stringify(s, null, 2) + '\n';
  files[SETTINGS.split(path.sep).join('/')] = settingsText(path.join(app, SETTINGS));
  return files;
}

/* The schema files in schemas/ that this tool does not make, paths from the app folder app; files: outputs(app). */
export function staleSchemas(app = APP, files = outputs(app)) {
  const dir = path.join(app, SCHEMAS);
  if (!fs.existsSync(dir)) return [];
  const made = new Set(Object.keys(files));
  // only schema files: anything else kept in the folder is not this tool's to remove
  const names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith('.json')).map(e => e.name);
  return names.map(n => `${SCHEMAS}/${n}`).filter(p => !made.has(p));
}

if (isMain(import.meta.url)) {
  const given = command('node tools/schemas.mjs [--check]', { flags: ['--check'] });
  // the names the editor offers come from the catalogs of the core modules: without one the schemas would lose them
  if (!hasCore(DATA)) {
    const why = 'no core module (kind: core) in data/: the schemas list the names of its catalogs';
    if (!given.flags.has('--check')) stop(`the schemas are not written: ${why}`);
    console.log(`the schemas are not checked: ${why}`);
    process.exit(0);
  }
  let files;
  try {
    files = outputs();
  } catch (e) {
    stop(e.message);
  }
  const extra = staleSchemas(APP, files);
  if (given.flags.has('--check')) {
    const stale = Object.entries(files).filter(([p, t]) => !fs.existsSync(path.join(APP, p)) || fs.readFileSync(path.join(APP, p), 'utf8') !== t);
    for (const [p] of stale) console.log(`not as the code makes it: ${p}`);
    for (const p of extra) console.log(`not made by the code: ${p}`);
    const bad = stale.length + extra.length;
    console.log(bad ? 'run node tools/schemas.mjs' : 'the schemas are up to date');
    process.exit(bad ? 1 : 0);
  }
  for (const [p, t] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(APP, p)), { recursive: true });
    fs.writeFileSync(path.join(APP, p), t);
  }
  for (const p of extra) fs.rmSync(path.join(APP, p), { force: true });
  console.log(`${Object.keys(files).length} files written: ${SCHEMAS}/ and ${SETTINGS}${extra.length ? `; removed: ${extra.join(', ')}` : ''}`);
}
