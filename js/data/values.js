/* Helpers for values from module files: one rule for each, shared by the build, the check, the server and the packer,
   so they never disagree on what a value means. */
/* false, 0 and an empty string, list or map count as not set, the same as a missing value. */
export function truthy(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

// pictures and sound are shown straight from a module file, so they are packed without compression
export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp'];
export const SOUND_EXT = ['.mp3', '.wav', '.ogg'];
export const MEDIA_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};
// a file the page reads, by its path from the data folder: YAML, pictures and sound anywhere in a module, JSON only as
// ui/<lang>.json; the server lists and serves only these (the packer takes the whole folder)
const exts = [...IMAGE_EXT, ...SOUND_EXT, '.yaml', '.yml'].map(e => e.slice(1)).join('|');
export const DATA_FILE = new RegExp(`^[a-z0-9_]+/(?:[^?#]+\\.(?:${exts})|ui/[^/?#]+\\.json)$`, 'i');

// own keys only: inherited ones ("constructor", "__proto__") do not count
export const has = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
export const get = (o, k, d = null) => (has(o, k) ? o[k] : d);
export const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const or = (v, d) => (truthy(v) ? v : d);
export const endsWithAny = (s, ends) => ends.some(e => s.toLowerCase().endsWith(e));
// a key that is there with a value: one written empty counts as missing
export const written = v => v !== undefined && v !== null;

// a value of another shape counts as not set (the check reports it)
export const list = v => (Array.isArray(v) ? v : []);
export const asMap = v => (isMap(v) ? v : {});
export const strings = v => list(v).filter(x => typeof x === 'string');
export const str = v => (typeof v === 'string' ? v : null);
// a number written without quotes is still a text; true, false and lists are not (the check asks for quotes)
export const words = v => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);

/* A map keyed by names from modules, without a prototype: "constructor" or "toString" finds only what the module gave. */
export const dict = entries => Object.assign(Object.create(null), Object.fromEntries(entries));

/* The line lists of a built scene: the one played without a branch of its own, then each branch's (route_lines). */
export const linePaths = s => [s.lines, ...Object.values(s.route_lines || {})];

/* Every line of a built scene once, by ID, in the order of linePaths: a line of several branches is the first one. */
export function everyLine(s) {
  const seen = new Set();
  return linePaths(s).flat().filter(x => !seen.has(x.id) && seen.add(x.id));
}

// the stress mark (U+0301), for voice-over only; written as its code: the character alone cannot be seen in an editor
const STRESS = '\u0301';
// voice tags in a row with the spaces around them (no-break spaces too): {whispers}, {low, steady voice}
const TAG_RUN = /[ \t\u00a0]*(?:\{[^{}]*\}[ \t\u00a0]*)+/g;
// a tag is English: Latin letters, spaces, commas, hyphens and apostrophes
const TAG_WORDS = /^[A-Za-z][A-Za-z ,'-]*$/;
const OPENS = /[\n«„“(]/;
const CLOSES = /[\n,.!?;:…»”)]/;
const SENTENCE_END = /[.!?…]/;

/* A line as shown: without stress marks and voice tags. A tag between words leaves one space, also one written
   right after the end of a sentence; next to a bracket, a quote, punctuation, a line break or an end of the line it
   leaves none. */
export function shownLine(t) {
  const out = t.split(STRESS).join('').replace(TAG_RUN, (run, at, s) => {
    const before = s[at - 1];
    const after = s[at + run.length];
    if (before === undefined || after === undefined) return '';
    if (!/\s/.test(run)) return SENTENCE_END.test(before) && /\p{L}/u.test(after) ? ' ' : '';
    return OPENS.test(before) || CLOSES.test(after) ? '' : ' ';
  });
  return out.trim();
}

/* A line as sent to the voice service: {tag} becomes [tag], without spaces inside the brackets; a square bracket of
   the text itself would be read as a tag, so it becomes a round one. */
export const spokenLine = t => t.trim().replace(/\[/g, '(').replace(/\]/g, ')')
  .replace(/\{\s*([^{}]*?)\s*\}/g, '[$1]');

/* What is wrong with the voice tags of a line, one text per problem. */
export function voiceTagProblems(t) {
  const out = [];
  let depth = 0;
  for (const c of t) {
    if (c === '{') depth++;
    if (c === '}') depth--;
    if (depth < 0 || depth > 1) break;
  }
  if (depth !== 0) return ['a brace without its pair, or a voice tag inside another: write {whispers}'];
  for (const [, tag] of t.matchAll(/\{([^{}]*)\}/g)) {
    if (!tag.trim()) out.push('an empty voice tag {}');
    else if (!TAG_WORDS.test(tag.trim())) out.push(`voice tag {${tag}}: English words only (Latin letters, spaces, commas, hyphens, apostrophes)`);
  }
  // a tag tells how words are said: a line of tags alone, or with punctuation alone, says nothing
  if (/\{/.test(t) && !/[\p{L}\p{N}]/u.test(shownLine(t))) out.push('voice tags with no words to show or say');
  return out;
}

// a single name is a list of one; anything else that is not a list of names counts as none
export const nameList = v => (typeof v === 'string' ? [v] : strings(v));
// the shapes nameList takes whole
export const isNames = v => typeof v === 'string' || (Array.isArray(v) && v.every(x => typeof x === 'string'));

export const isYaml = f => /\.ya?ml$/i.test(f);
// a scene tag goes into a class name and an interface key
export const TAG = /^[a-z0-9_-]+$/;
// the only markup an interface string of a module keeps (i18n.js clean); any other becomes look-alike signs
export const ALLOWED_TAG = /^<(?:\/?(?:b|i|code)|br\s*\/?)>$/i;
// a piece of a text that is or looks like markup
export const MARKUP = /<[^<>]*>|[<>"]/g;

export const sorted = items => [...items].sort();
export const stem = f => f.replace(/\.[^.]*$/, '');
export const basename = p => p.slice(p.lastIndexOf('/') + 1);

// en, ru, pt-br
export const LANG = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/;
// starts with a letter: no "__proto__" and the like
export const MODULE_ID = /^[a-z][a-z0-9_]*$/;
export const MODULE_ID_RULE = 'a module ID starts with a-z and is made of a-z, 0-9 and _';
// only at the top of a module folder
export const isModuleYaml = p => /^[^/]+\/module\.yaml$/.test(p);
