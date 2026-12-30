/* Every rule value the app reads, with its place, kind, range and default (RULES). The player reads them only through
   rules(), where a value of another kind or out of range takes the default, so a module cannot break a scene with
   "1680px"; the check (ruleProblems, RULE_KEYS) and the editor schemas come from the same table. A new rule value is
   added here first.
   Also the readers of the effects catalogs, a line's length and the checks of colors and font names, shared by the
   build, the check and the player. */
import { has, get, isMap, isYaml } from './values.js';

// #rgb, #rgba, #rrggbb, #rrggbbaa, or rgb()/rgba() of numbers such as 12, 0.5 or .5
const HEX_COLOR = '#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})';
const NUMBER = '\\s*(?:\\d+(?:\\.\\d+)?|\\.\\d+)\\s*';
export const COLOR = new RegExp(`^(?:${HEX_COLOR}|rgba?\\(${NUMBER},${NUMBER},${NUMBER}(?:,${NUMBER})?\\))$`);
// a color goes into the page style: anything that is not a color is not taken
export const isColor = v => typeof v === 'string' && COLOR.test(v);
export const color = (v, def = null) => (isColor(v) ? v : def);
// a font name goes inside quotes in the style
export const FONT_NAME = /^[A-Za-z0-9 _-]{1,60}$/;
const isFontName = v => typeof v === 'string' && FONT_NAME.test(v);
// a font weight: one of the names, or a whole number in the range
export const WEIGHT = { names: ['bold', 'normal'], min: 100, max: 900 };
/* A character's icon: {x, y, size} — the head's center and the square's side, fractions of the art, each in (0, 1]. */
export const isIcon = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 3
  && ['x', 'y', 'size'].every(k => typeof v[k] === 'number' && v[k] > 0 && v[k] <= 1);
// scene kinds the player shows differently; without one, a dialog
export const SCENE_KINDS = ['lore'];
export const SIDES = ['left', 'right'];
// effects.<group>.<name>: the catalogs of named effects and sounds
export const CATALOG_GROUPS = ['visual', 'ambient', 'ui', 'story', 'moment', 'spaces', 'weather'];
// transitions.own.<name>.in / out: sec
export const TRANSITION_SEC_MAX = 30;
// when a module gives none
export const DEFAULT_COLORS = { speaker: '#c9d1e3', part: '#8fa3c8', text: '#f2f0ea' };
// style.yaml: a color name becomes the style variable --<name>; radii in px, heading letter spacing in em
export const THEME = {
  colorName: /^[a-z0-9-]+$/,
  // names the page uses for what is not a color (fonts, sizes, radii: app.css :root): a theme color cannot take them
  taken: /^(?:serif|sans|mono|rail|u|r|r-[a-z]+|head-ls)$/,
  shapes: ['small', 'medium', 'card', 'pill'],
  radiusMax: 40,
  spacingMax: 0.3,
  headingRules: ['line', 'fade'],
};
const upTo = (v, hi) => typeof v === 'number' && v >= 0 && v <= hi;
/* Whether a theme value of style.yaml is one the app uses: a color, a shape radius, a heading setting, by key k. */
export const themeOk = {
  color: (k, v) => THEME.colorName.test(String(k)) && !THEME.taken.test(String(k)) && isColor(v),
  shape: (k, v) => THEME.shapes.includes(k) && upTo(v, THEME.radiusMax),
  heading: (k, v) => (k === 'letter_spacing' && upTo(v, THEME.spacingMax)) || (k === 'rule' && THEME.headingRules.includes(v)),
};
// after a module's font name, in the style and in the text layout
export const FONT_FALLBACK = 'Georgia, serif';

/* d[k1][k2]…, or null when a key on the way is missing. */
export function dig(d, ...keys) {
  for (const k of keys) d = get(isMap(d) || Array.isArray(d) ? d : {}, k);
  return d;
}

/* Background sounds the player makes itself (effects.ambient.<name> with synth: <kind>): the settings of each kind as
   [lowest, highest, default]. What each setting does: tools/schemas.mjs SYNTH_NOTES, shown by the editor. */
export const SYNTHS = {
  wind: {
    level: [0, 1, 0.4],
    tone: [120, 1800, 400],
    tone_range: [0, 1, 0.4],
    gust: [0, 1, 0.4],
    gust_sec: [0.3, 6, 2.5],
    howl: [0, 1, 0.1],
    howl_sharp: [2, 40, 8],
    howl_pitch: [200, 1600, 600],
    howl_range: [0, 1, 0.4],
    hiss: [0, 0.6, 0.03],
    flap: [0, 6, 0],
    flap_tone: [80, 2000, 400],
  },
  drone: {
    level: [0, 1, 0.4],
    pitch: [30, 400, 70],
    color: [0, 1, 0.3],
    tones: [0, 1, 0.6],
    noise: [0, 1, 0.3],
    tone: [80, 2000, 300],
    wobble: [0, 1, 0.3],
    pulse: [0, 1, 0],
    pulse_sec: [0.2, 10, 2],
    spark: [0, 20, 0],
  },
  rumble: {
    level: [0, 1, 0.5],
    tone: [40, 300, 100],
    swell: [0, 1, 0.4],
    swell_sec: [0.5, 8, 3],
    sub: [0, 1, 0.5],
    rocks: [0, 10, 0],
    rocks_tone: [150, 1500, 500],
  },
  fire: {
    level: [0, 1, 0.5],
    roar: [0, 1, 0.4],
    roar_tone: [150, 1200, 350],
    flutter: [0, 1, 0.4],
    crackle: [0, 40, 8],
    crackle_level: [0, 1, 0.5],
    hiss: [0, 0.5, 0.08],
  },
  water: {
    level: [0, 1, 0.4],
    flow: [0, 1, 0.4],
    flow_tone: [100, 3000, 800],
    babble: [0, 1, 0.3],
    wave: [0, 1, 0],
    wave_sec: [2, 15, 7],
    drops: [0, 20, 0],
    drop_pitch: [60, 3000, 900],
    drop_range: [0, 1, 0.5],
    drop_len: [0.02, 0.5, 0.08],
    hiss: [0, 0.5, 0],
  },
  room: {
    level: [0, 1, 0.3],
    tone: [80, 600, 200],
    draft: [0, 1, 0.3],
    draft_sec: [1, 12, 5],
    creaks: [0, 40, 0],
    creak_pitch: [200, 1500, 550],
    creak_level: [0, 1, 0.3],
  },
};
// every setting any synth has: the keys the check knows
const SYNTH_KEYS = [...new Set(Object.values(SYNTHS).flatMap(s => Object.keys(s)))];

/* effects.ambient.<name> as {synth: kind, ...its settings}, a setting that is not usable taking its default.
   Returns [synth, problems]; synth is null for a sound without synth or of a kind the player cannot make (the check
   reports both). */
export function ambientSynth(v) {
  return synthSpec(v, SYNTHS, SYNTH_KEYS);
}

/* One-off sounds the player makes itself (effects.ui.<name> or effects.story.<name> with synth: <kind>), as SYNTHS;
   what each setting does: tools/schemas.mjs SHOT_NOTES. */
export const SHOTS = {
  hit: {
    level: [0, 1, 0.7],
    pitch: [30, 200, 70],
    drop: [0, 1, 0.6],
    ring: [0.2, 6, 2],
    thump: [0, 1, 0.5],
  },
  quake: {
    level: [0, 1, 0.7],
    len: [0.5, 10, 4],
    tone: [40, 300, 120],
    rocks: [0, 10, 3],
  },
  steps: {
    level: [0, 1, 0.5],
    count: [1, 12, 5],
    gap: [0.2, 2, 0.8],
    tone: [80, 1200, 300],
    echo: [0, 1, 0.5],
  },
};
const SHOT_KEYS = [...new Set(Object.values(SHOTS).flatMap(s => Object.keys(s)))];

/* effects.ui or effects.story, as ambientSynth. */
export function shotSynth(v) {
  return synthSpec(v, SHOTS, SHOT_KEYS);
}

function synthSpec(v, table, keys) {
  if (!isMap(v) || !has(v, 'synth')) return [null, []];
  if (typeof v.synth !== 'string' || !has(table, v.synth)) return [null, [`synth must be one of: ${Object.keys(table).join(', ')}`]];
  const problems = [];
  const out = { synth: v.synth };
  for (const [k, [min, max, def]] of Object.entries(table[v.synth])) {
    const x = v[k];
    const ok = typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
    if (has(v, k) && x !== null && !ok) problems.push(`${k} must be a number from ${min} to ${max}, not ${shown(x)}; ${def} is used`);
    out[k] = ok ? x : def;
  }
  for (const k of keys) {
    if (has(v, k) && !has(table[v.synth], k)) problems.push(`${k} is not a setting of the synth ${v.synth}`);
  }
  if (table === SHOTS && has(v, 'dir')) problems.push('has both synth and dir: the synth is played, the files are not');
  return [out, problems];
}

/* How a place sounds (effects.spaces.<name>): settings as [lowest, highest, default]; what each does:
   tools/schemas.mjs SPACE_NOTES. */
export const SPACES = {
  reverb: [0, 1, 0.3],
  reverb_sec: [0.1, 8, 1.2],
  damp: [0, 1, 0.5],
  walls: [0, 1, 0.3],
  walls_tone: [80, 8000, 600],
  hum: [0, 1, 0],
  hum_tone: [40, 1000, 150],
};

/* effects.spaces.<name>, a setting that is not usable taking its default. Returns [space, problems] as ambientSynth. */
export function spaceSpec(v) {
  if (!isMap(v)) return [null, ['must be a set of keys (reverb, reverb_sec, damp, walls, walls_tone, hum, hum_tone)']];
  const problems = [];
  const out = {};
  for (const [k, [min, max, def]] of Object.entries(SPACES)) {
    const x = v[k];
    const ok = typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
    if (has(v, k) && x !== null && !ok) problems.push(`${k} must be a number from ${min} to ${max}, not ${shown(x)}; ${def} is used`);
    out[k] = ok ? x : def;
  }
  for (const k of Object.keys(v)) {
    if (!has(SPACES, k)) problems.push(`${k} is not a setting of a space`);
  }
  return [out, problems];
}

const WEATHER_KEYS = ['sfx', 'vfx'];

/* effects.weather.<name> as {sfx, vfx}, each a list of names; whether the catalogs have them is the check's.
   Returns [weather, problems] as ambientSynth. */
export function weatherSpec(v) {
  if (!isMap(v)) return [null, ['must be a set of keys (sfx, vfx; {} for a still weather)']];
  const problems = [];
  const out = {};
  for (const k of WEATHER_KEYS) {
    const x = has(v, k) ? v[k] : null;
    const ok = x === null || typeof x === 'string' || (Array.isArray(x) && x.every(n => typeof n === 'string'));
    if (!ok) problems.push(`${k} must be a name or a list of names`);
    out[k] = ok && x !== null ? (Array.isArray(x) ? x : [x]).filter(Boolean) : [];
  }
  for (const k of Object.keys(v)) {
    if (!WEATHER_KEYS.includes(k)) problems.push(`${k} is not a key of a weather (only: ${WEATHER_KEYS.join(', ')})`);
  }
  return [out, problems];
}

/* name: {keys, kind, def, min, max}. kind: number (whole: a whole number), color, font, yes (true or false), weight
   (bold, normal or 100–900). alt: another place the value may be written (corner_radius: one number for both). */
const n = (keys, def, min, max, extra = {}) => ({ keys, kind: 'number', def, min, max, ...extra });
const whole = (keys, def, min, max) => n(keys, def, min, max, { whole: true });
const c = (keys, def) => ({ keys, kind: 'color', def });
const p = s => s.split('.').map(k => (/^\d+$/.test(k) ? Number(k) : k));

export const RULES = {
  // the frame
  safeMargin: n(p('frame.safe_margin'), 64, 0, 300),
  cameraFrom: n(p('frame.camera.scale_from'), 1, 0.5, 3),
  cameraTo: n(p('frame.camera.scale_to'), 1.04, 0.5, 3),
  cameraSec: n(p('frame.camera.sec'), 45, 1, 600),
  // the dialog box
  boxHeight: n(p('textbox.height'), 240, 60, 1000),
  textWidth: n(p('textbox.width'), 1680, 200, 1920),
  padY: n(p('textbox.padding.0'), 44, 0, 300),
  padX: n(p('textbox.padding.1'), 48, 0, 300),
  boxColor: c(p('textbox.background.color'), '#0b1220'),
  boxOpacity: n(p('textbox.background.opacity'), 0.8, 0, 1),
  radiusTop: n(p('textbox.background.corner_radius.top'), 0, 0, 200, { alt: p('textbox.background.corner_radius') }),
  radiusBottom: n(p('textbox.background.corner_radius.bottom'), 18, 0, 200, { alt: p('textbox.background.corner_radius') }),
  boxBorder: c(p('textbox.background.border'), '#5b6b86'),
  boxBorderWidth: n(p('textbox.background.border_width'), 2, 0, 40),
  backdropBlur: n(p('textbox.backdrop.blur'), 5, 0, 100),
  backdropContrast: n(p('textbox.backdrop.contrast'), 0.6, 0, 3),
  edgeHeight: n(p('textbox.speaker_edge.height'), 7, 0, 60),
  fontFamily: { keys: p('textbox.font.family'), kind: 'font', def: 'PT Serif' },
  fontSize: n(p('textbox.font.size'), 40, 8, 160),
  lineHeight: n(p('textbox.font.line_height'), 1.35, 0.8, 3),
  narratorColor: c(p('textbox.narrator_text_color'), '#f2f0ea'),
  outlineColor: c(p('textbox.text_outline.color'), '#05080f'),
  outlineWidth: n(p('textbox.text_outline.width'), 2, 0, 20),
  maxLines: whole(p('textbox.max_lines'), 3, 1, 8),
  longLines: whole(p('textbox.long_sentence.max_lines'), 4, 1, 10),
  reserveRight: n(p('textbox.pager.reserve_right'), 140, 0, 600),
  counterColor: c(p('textbox.pager.counter.color'), '#9aa6bd'),
  counterSize: n(p('textbox.pager.counter.font_size'), 24, 6, 120),
  // the nameplate
  plateOffset: n(p('nameplate.offset_from_edge'), 36, 0, 600),
  plateOverlap: n(p('nameplate.overlap_textbox'), 34, 0, 200),
  plateHeight: n(p('nameplate.shape.height'), 60, 10, 300),
  plateBevel: n(p('nameplate.shape.bevel'), 22, 0, 200),
  platePadX: n(p('nameplate.shape.padding_x'), 48, 0, 300),
  ornamentSize: n(p('nameplate.ornaments.size'), 8, 0, 60),
  plateFamily: { keys: p('nameplate.font.family'), kind: 'font', def: 'PT Serif' },
  plateFontSize: n(p('nameplate.font.size'), 38, 6, 160),
  plateWeight: { keys: p('nameplate.font.weight'), kind: 'weight', def: 700 },
  plateTextColor: c(p('nameplate.text_color'), '#f2f0ea'),
  plateColor: c(p('nameplate.background.color'), '#101a2e'),
  plateOpacity: n(p('nameplate.background.opacity'), 0.97, 0, 1),
  plateBorderWidth: n(p('nameplate.background.border_width'), 2, 0, 40),
  // typing; the speeds are for a line without a recording, also in the scene length on the cards
  softEdge: whole(p('text_reveal.soft_edge_chars'), 6, 0, 40),
  risePx: n(p('text_reveal.rise_px'), 5, 0, 100),
  leadPercent: n(p('text_reveal.lead_percent'), 15, 0, 100),
  narratorSpeed: n(p('text_reveal.fallback_chars_per_sec.narrator'), 12.2, 0.1, 1000),
  characterSpeed: n(p('text_reveal.fallback_chars_per_sec.character'), 13.5, 0.1, 1000),
  holdAfterLine: n(p('text_reveal.hold_after_line'), 0.7, 0, 60),
  actionLineChars: whole(p('narrator.action_line_max_chars'), 90, 0, 10000),
  // sprites and places
  heightRatio: n(p('sprites.height_ratio'), 0.735, 0.1, 1),
  heightRatioCrowded: n(p('sprites.height_ratio_crowded'), 0.65, 0.1, 1),
  sinkRatio: n(p('sprites.bottom_sink_ratio'), 0.2, 0, 1),
  enterSec: n(p('sprites.enter.sec'), 0.35, 0, 10),
  exitSec: n(p('sprites.exit.sec'), 0.25, 0, 10),
  focusSec: n(p('sprites.focus_change.sec'), 0.2, 0, 10),
  speakScale: n(p('sprites.speaking.scale'), 1, 0.1, 3),
  speakBright: n(p('sprites.speaking.brightness'), 1, 0, 3),
  glowWidth: n(p('sprites.speaking.outline_glow.width'), 6, 0, 60),
  glowBlur: n(p('sprites.speaking.outline_glow.blur'), 18, 0, 200),
  glowOpacity: n(p('sprites.speaking.outline_glow.opacity'), 0.9, 0, 1),
  listenScale: n(p('sprites.listening.scale'), 0.8, 0.1, 3),
  listenBright: n(p('sprites.listening.brightness'), 0.43, 0, 3),
  listenSat: n(p('sprites.listening.saturation'), 0.55, 0, 3),
  slotLeftOuter: n(p('staging.slot_x.left_outer'), 190, 0, 1920),
  slotLeftInner: n(p('staging.slot_x.left_inner'), 560, 0, 1920),
  slotRightInner: n(p('staging.slot_x.right_inner'), 1360, 0, 1920),
  slotRightOuter: n(p('staging.slot_x.right_outer'), 1730, 0, 1920),
  slotLeft: n(p('staging.slot_x.left'), 400, 0, 1920),
  slotRight: n(p('staging.slot_x.right'), 1520, 0, 1920),
  // notes
  noteWidth: n(p('notes.style.width'), 1100, 300, 1800),
  noteMaxHeight: n(p('notes.style.max_height'), 860, 300, 1040),
  noteFontSize: n(p('notes.style.font_size'), 38, 8, 120),
  notePad: n(p('notes.style.padding'), 80, 0, 300),
  noteBright: n(p('notes.backdrop.brightness'), 0.5, 0, 2),
  noteBlur: n(p('notes.backdrop.blur'), 6, 0, 100),
  // lore scenes
  figureHeight: n(p('lore_scenes.figure_layer.height_percent'), 92, 1, 100),
  figureX: n(p('lore_scenes.figure_layer.x_percent'), 96, 0, 100),
  figureDelay: n(p('lore_scenes.figure_layer.delay_sec'), 1, 0, 60),
  figureFade: n(p('lore_scenes.figure_layer.fade_sec'), 1, 0, 60),
  figureShadow: { keys: p('lore_scenes.figure_layer.shadow'), kind: 'yes', def: true },
  loreCameraFrom: n(p('lore_scenes.camera.scale_from'), 1, 0.5, 3),
  loreCameraTo: n(p('lore_scenes.camera.scale_to'), 1.08, 0.5, 3),
  loreCameraSec: n(p('lore_scenes.camera.sec'), 30, 1, 600),
  lorePictureSec: n(p('lore_scenes.transition_between_pictures.sec'), 1.5, 0, 30),
  subFontSize: n(p('lore_scenes.subtitles.font_size'), 34, 8, 160),
  subMaxLines: whole(p('lore_scenes.subtitles.max_lines'), 2, 1, 6),
  subWidth: n(p('lore_scenes.subtitles.width'), 1500, 300, 1920),
  // the outcome frame and the transitions
  outcomeHold: n(p('outcome.hold_sec'), 4, 0, 120),
  sceneStart: n(p('transitions.scene_start.sec'), 2, 0, 30),
  sceneEnd: n(p('transitions.scene_end.sec'), 2, 0, 30),
  samePlaceSec: n(p('transitions.same_place.sec'), 0.8, 0, 30),
  samePlaceWords: whole(p('transitions.same_place.words'), 2, 1, 10),
  newPlaceSec: n(p('transitions.new_place.sec'), 1, 0, 30),
  // background sound
  lead: n(p('effects.audio_fade.lead_sec'), 3, 0, 60),
  tail: n(p('effects.audio_fade.tail_sec'), 3, 0, 60),
  layerGainDb: n(p('effects.audio_fade.layers.gain_per_extra_layer_db'), -2, -60, 0),
};

function ruleOk(r, v) {
  if (r.kind === 'color') return isColor(v);
  if (r.kind === 'font') return isFontName(v);
  if (r.kind === 'yes') return typeof v === 'boolean';
  if (r.kind === 'weight') return WEIGHT.names.includes(v) || (Number.isInteger(v) && v >= WEIGHT.min && v <= WEIGHT.max);
  return typeof v === 'number' && Number.isFinite(v) && v >= r.min && v <= r.max && (!r.whole || Number.isInteger(v));
}

/* The value of rule r in R, or at r.alt when that is a number; null when written nowhere. */
function written(R, r) {
  const v = dig(R, ...r.keys);
  if (v !== null) return v;
  return r.alt && typeof dig(R, ...r.alt) === 'number' ? dig(R, ...r.alt) : null;
}

// the player reads the rules many times a second
const cache = new WeakMap();

/* {safeMargin, cameraFrom, …} of R: a value that is missing, of another kind or out of range is the default. */
export function rules(R) {
  if (isMap(R) && cache.has(R)) return cache.get(R);
  const out = {};
  for (const [name, r] of Object.entries(RULES)) {
    const v = written(R, r);
    out[name] = v !== null && ruleOk(r, v) ? v : r.def;
  }
  // a weight in the style is a number
  out.plateWeight = out.plateWeight === 'bold' ? 700 : out.plateWeight === 'normal' ? 400 : out.plateWeight;
  // a long sentence's page has at least the lines of a usual page
  out.longLines = Math.max(out.longLines, out.maxLines);
  if (isMap(R)) cache.set(R, out);
  return out;
}

function wanted(r) {
  if (r.kind === 'color') return 'a color (#rrggbb or rgb(…))';
  if (r.kind === 'font') return 'a font name (letters, digits, spaces, hyphens)';
  if (r.kind === 'yes') return 'true or false';
  if (r.kind === 'weight') return 'bold, normal or a number from 100 to 900';
  return `${r.whole ? 'a whole number' : 'a number'} from ${r.min} to ${r.max}`;
}

// a value in a message for module authors
export const shown = v => (v === null || v === undefined ? 'nothing' : Array.isArray(v) ? 'a list' : isMap(v) ? 'a set of keys' : String(v));

/* The rule values of one rules file R, before merging, that the player cannot use: a value of another kind or out of
   range, and a key on the way of another shape (padding: 40 instead of [44, 48]). Each says what is used instead. */
export function ruleProblems(R) {
  const out = [];
  const shapes = new Set();
  const alts = new Set();
  const place = keys => keys.map(String).join('.').replace(/\.(\d+)(?=\.|$)/g, '[$1]');
  for (const r of Object.values(RULES)) {
    for (let k = 1; k < r.keys.length; k++) {
      const parent = dig(R, ...r.keys.slice(0, k));
      const list = typeof r.keys[k] === 'number';
      const where = place(r.keys.slice(0, k));
      // corner_radius: one number for both corners is fine
      const alt = r.alt && typeof parent === 'number' && r.keys.slice(0, k).join('.') === r.alt.join('.');
      if (parent === null || alt || (list ? Array.isArray(parent) : isMap(parent)) || shapes.has(where)) continue;
      shapes.add(where);
      out.push(`${where} must be ${list ? 'a list' : 'a set of keys'}, not ${shown(parent)}; the defaults are used`);
    }
    // an empty key (size:) is named by check-shapes.js keyPaths; a list replaces the earlier one whole, so an empty item and
    // a missing one (padding: [40]) take the default
    const v = written(R, r);
    const parent = dig(R, ...r.keys.slice(0, -1));
    const index = r.keys[r.keys.length - 1];
    if (Array.isArray(parent) && typeof index === 'number' && index >= parent.length) {
      out.push(`${place(r.keys)} is missing: the list has ${parent.length} item${parent.length === 1 ? '' : 's'}; ${r.def} is used`);
      continue;
    }
    const there = v !== null || (Array.isArray(parent) && has(parent, index));
    if (!there || ruleOk(r, v)) continue;
    // one number for several rules (corner_radius) is one problem, named where it is written
    const byAlt = dig(R, ...r.keys) === null && r.alt;
    if (!byAlt) {
      out.push(`${place(r.keys)} must be ${wanted(r)}, not ${shown(v)}; ${r.def} is used`);
    } else if (!alts.has(place(r.alt))) {
      alts.add(place(r.alt));
      out.push(`${place(r.alt)} must be ${wanted(r)}, not ${shown(v)}; the defaults are used`);
    }
  }
  return out;
}

/* The keys the app reads, as a tree ({frame: {safe_margin: 1, …}}): 1 is a value, '*' any name of a catalog. */
export const RULE_KEYS = (() => {
  const tree = {};
  for (const r of Object.values(RULES)) {
    // a list (padding) is one value of the tree
    const keys = r.keys.filter(k => typeof k === 'string');
    let at = tree;
    for (const k of keys.slice(0, -1)) at = at[k] ??= {};
    at[keys[keys.length - 1]] ??= 1;
  }
  tree.transitions.own = { '*': { in: { type: 1, sec: 1, sound: 1 }, out: { type: 1, sec: 1, sound: 1 } } };
  Object.assign(tree.effects, {
    visual: { '*': 1 }, ambient: { '*': { synth: 1, ...Object.fromEntries(SYNTH_KEYS.map(k => [k, 1])) } },
    ui: { '*': { dir: 1, synth: 1, ...Object.fromEntries(SHOT_KEYS.map(k => [k, 1])) } },
    story: { '*': { dir: 1, synth: 1, ...Object.fromEntries(SHOT_KEYS.map(k => [k, 1])) } },
    moment: { '*': { color: 1, sec: 1, sound: 1 } },
    spaces: { '*': Object.fromEntries(Object.keys(SPACES).map(k => [k, 1])) },
    weather: { '*': Object.fromEntries(WEATHER_KEYS.map(k => [k, 1])) },
    default_weather: 1,
  });
  return tree;
})();

/* A game's rules files in merge order: the core module base (kind core; null without one), then the game's own on top;
   in each module scene.yaml, then effects/ by name. names(folder): the file names of a folder (files.js names). */
export function ruleFiles(base, core, names) {
  const out = [];
  for (const m of new Set([base, core].filter(Boolean))) {
    out.push(m + '/scene.yaml');
    for (const n of names(m + '/effects')) {
      if (isYaml(n)) out.push(`${m}/effects/${n}`);
    }
  }
  return out;
}

// kept equal to app.css .note-text
export const NOTE_LINE_HEIGHT = 1.63;
// frame px under a note's lines: padding, signature and page counter (app.css .note-sheet, .note-foot)
export const NOTE_FOOT = 160;

/* Volumes of the effects, as fractions of the effects volume setting; the sounds page (tools/sounds.mjs) plays at the
   same ones. layer: a single background sound; story: a one-off sound of a line. */
export const VOLUME = { layer: 0.5, story: 0.8 };

/* Interface sounds the player plays on its own, by these names in effects.ui; a missing one leaves its moment silent. */
export const UI_SOUNDS = {
  sceneStart: 'scene-start',
  bgChange: 'bg-change',
  locationChange: 'location-change',
  spriteEnter: 'sprite-enter',
  noteOpen: 'note-open',
  pageTurn: 'page-turn',
};

/* The transition of a picture that is no place (a close-up, a map, a note): the place and the weather before it go
   on (data/README.md, Scenes). Any other transition, named or not, shows a place. */
export const INSERT = 'insert';

// a line without a recording lasts at least this long
const MIN_LINE_SEC = 1.2;
// number of characters, not UTF-16 units
const length = s => [...s].length;

/* How long a line plays, without the pause after it; the build (card length) and the player both count with it.
   rr is rules(). */
export function lineSeconds(text, narrator, voiceSec, rr) {
  if (voiceSec > 0) return voiceSec;
  const speed = narrator ? rr.narratorSpeed : rr.characterSpeed;
  return Math.max(MIN_LINE_SEC, length(String(text).trim()) / speed);
}

// app.css .fx.<look>
export const OVERLAYS = ['fog', 'smoke', 'haze', 'toxic', 'rift', 'glow', 'water'];
export const VFX_LAYERS = ['over_characters', 'over_background'];
// the [from, to] ranges of particles and the lowest value each allows
export const RANGES = { fall: -Infinity, drift: -Infinity, size: 0, opacity: 0 };
// more would slow the frame down
export const MAX_PARTICLES = 2000;
export const HEX = /^#[0-9a-fA-F]{6}$/;

/* effects.visual.<name> as the player draws it: {layer, overlay} or {layer, particles: {count, fall, drift, size,
   opacity, rgb: "r,g,b", streak, glow, veil}}. Returns [effect, problems]; effect is null when it cannot be drawn. */
export function visualEffect(v) {
  if (!isMap(v)) return [null, ['must be a set of keys (layer, and particles or overlay)']];
  const problems = [];
  const layer = has(v, 'layer') ? v.layer : 'over_characters';
  if (!VFX_LAYERS.includes(layer)) problems.push(`layer must be one of: ${VFX_LAYERS.join(', ')}`);
  if (has(v, 'overlay') === has(v, 'particles')) return [null, [...problems, 'needs either particles or overlay']];
  if (has(v, 'overlay')) {
    if (!OVERLAYS.includes(v.overlay)) problems.push(`overlay must be one of: ${OVERLAYS.join(', ')}`);
    return [problems.length ? null : { layer, overlay: v.overlay }, problems];
  }
  const pt = v.particles;
  if (!isMap(pt)) return [null, [...problems, 'particles must be a set of keys']];
  const out = { count: pt.count };
  if (!Number.isInteger(pt.count) || pt.count < 1 || pt.count > MAX_PARTICLES) {
    problems.push(`particles.count must be a whole number from 1 to ${MAX_PARTICLES}`);
  }
  for (const [k, low] of Object.entries(RANGES)) {
    const r = pt[k];
    const ok = Array.isArray(r) && r.length === 2 && r.every(x => typeof x === 'number' && Number.isFinite(x) && x >= low);
    if (!ok) problems.push(`particles.${k} must be two numbers [from, to]${low === 0 ? ', 0 or more' : ''}`);
    out[k] = r;
  }
  if (Array.isArray(pt.opacity) && pt.opacity.some(x => typeof x === 'number' && x > 1)) problems.push('particles.opacity must be at most 1');
  if (typeof pt.color === 'string' && HEX.test(pt.color)) {
    const hex = parseInt(pt.color.slice(1), 16);
    out.rgb = `${hex >> 16},${hex >> 8 & 255},${hex & 255}`;
  } else {
    problems.push('particles.color must be a color #rrggbb');
  }
  for (const k of ['streak', 'glow']) {
    if (has(pt, k) && typeof pt[k] !== 'boolean') problems.push(`particles.${k} must be true or false`);
    out[k] = pt[k] === true;
  }
  if (has(pt, 'veil')) {
    out.veil = color(pt.veil);
    if (!out.veil) problems.push('particles.veil must be a color');
  }
  return [problems.length ? null : { layer, particles: out }, problems];
}

/* effects.moment.<name>, a flash of the whole frame: {color, sec, sound}. Returns [moment, problems] as visualEffect. */
export function momentEffect(v) {
  if (!isMap(v)) return [null, ['must be a set of keys (color, sec, sound)']];
  const problems = [];
  if (typeof v.color !== 'string' || !HEX.test(v.color)) problems.push('color must be a color #rrggbb');
  const sec = typeof v.sec === 'number' && Number.isFinite(v.sec) && v.sec > 0 ? v.sec : null;
  if (sec === null) problems.push('sec must be a number above 0');
  if (has(v, 'sound') && typeof v.sound !== 'string') problems.push('sound must be the name of a one-shot sound');
  const sound = typeof v.sound === 'string' ? v.sound : null;
  return [problems.length ? null : { color: v.color, sec, sound }, problems];
}

/* A line's cue "name@fraction" as {name, at, ok}; a bad fraction gives ok false and at 0. */
export function parseCue(o) {
  const k = o.indexOf('@');
  const name = k < 0 ? o : o.slice(0, k);
  const f = k < 0 ? 0 : Number(o.slice(k + 1));
  const ok = k < 0 || (o.slice(k + 1).trim() !== '' && Number.isFinite(f) && f >= 0 && f <= 1);
  return { name, at: ok ? f : 0, ok };
}
