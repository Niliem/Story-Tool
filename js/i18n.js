/* Interface strings: ui/<lang>.json of the interface modules (kind: ui), loaded via I18N.load() from
   data.ui. The strings needed before any module is added (the first screen, the module manager) are built in below.
   T('key', ...values): {0}, {1} are substituted, escaped, for a string put into the page as HTML; T.text('key',
   ...values) puts them in as they are, for a string set as text. For plural forms ({one, few, many, other}) the first
   value picks the form. A key missing in the selected language falls back to English, then to the key itself.
   In index.html: data-i18n="key" sets the element text, data-i18n-attr="title:key;aria-label:key" sets attributes. */
import { ALLOWED_TAG, MARKUP } from './data/values.js';
import { esc } from './util.js';

// the same in every language; index.html holds it until the code runs
export const APP_NAME = 'Story Tool';
// the app's own page icon, an open book: on the first screen and in a universe without one
export const APP_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
  + '<rect width="64" height="64" rx="14" fill="#141922"/><path d="M12 18c8-3 14-2 20 3v27c-6-5-12-6-20-3zM52 18c-8-3-14-2-20 3v27'
  + 'c6-5 12-6 20-3z" fill="none" stroke="#d6a24a" stroke-width="3.5" stroke-linejoin="round"/></svg>');
// said in place of the app when it is opened inside another page; no module is read by then, so English only
export const FRAMED = `${APP_NAME} does not run inside another page. Open it in its own tab.`;

// keyed by language codes: no inherited keys
const D = Object.assign(Object.create(null), {
  en: {
    'err.game': 'The game did not open: {0}',
    'err.console': 'the browser console says why',
    'err.nodata': 'The app could not start: the browser console says why. Reload the page to try again.',
    'err.storage': 'This browser is not saving your progress: it will be lost when the page is reloaded or closed. '
      + 'A private window or full storage may be the reason.',
    'start.h': 'Story scenes: pictures, lines, voices and sound. The app comes with no content of its own: '
      + 'everything comes in modules. To begin, add module files (.storymod) from your computer: <b>tool_en</b> '
      + '(the interface), the module of a universe <b>&lt;universe&gt;_core</b> (how scenes look) and the modules of a game: <b>&lt;game&gt;_core</b> and '
      + '<b>&lt;game&gt;_en</b>. Voices are a module of their own, and a game plays without them.',
    'start.why': 'A game cannot be opened yet:',
    'mod.title': 'Modules',
    'mod.h': 'Everything the app shows comes in modules: the interface, games, languages, voices. Module files (.storymod) '
      + 'are kept in this browser; a module with the same ID replaces the old one.',
    'mod.add': 'Add module files…',
    'mod.none': 'No modules yet.',
    'mod.folder': 'module folder in data/: change it on disk',
    'mod.folder.t': 'Module folder',
    'mod.file': 'module file, {0}',
    'mod.file.t': 'Module file',
    'mod.shadowed': 'not used: there is a module folder {0} in data/',
    'mod.broken': 'cannot be opened: {0}',
    'mod.remove.aria': 'Remove module {0}',
    'mod.remove.confirm': 'Remove module {0} from this browser? The file on your computer stays.',
    'mod.remove.needed': 'These modules need it: {0}.',
    'mod.remove.fail': 'Module {0} could not be removed: {1}',
    'mod.removed': 'Removed: {0}',
    'mod.g.shared': 'For all games',
    'mod.g.broken': 'Cannot be opened',
    'mod.checking': 'Checking {0}…',
    'mod.saving': 'Saving {0}…',
    'mod.of': '{0} of {1}',
    'mod.added': 'Added: {0} ({1})',
    'mod.replaced': 'Replaced: {0} ({1})',
    'mod.refused': 'Not added: {0}. {1}',
    'mod.details': 'Details for module authors ({0})',
    'mod.more': '{0} more',
    'mod.needs': 'Needs the module {0}, which is not added yet.',
    'mod.s.title': 'What works now',
    'mod.s.core': 'A universe module ({0}) is needed: the look of the scenes.',
    'mod.s.noui': 'The interface has no language yet: add a module {0}, for example {1}.',
    'mod.s.nocore': '{0}: no scenes yet. Add the module {1}.',
    'mod.s.world': '{0}: its universe {1} is not added yet. Add the core module of {1}.',
    'mod.s.nouniverse': '{0}: the game module names no universe, and there are several. Add universe: to its module.yaml.',
    'mod.s.nolang': '{0}: no texts yet. Add a language module {1}.',
    'mod.s.ready': '{0}: ready. Languages: {1}.',
    'mod.s.voiced': '{0}: lines are voiced in {1}.',
    'mod.s.silent': '{0}: lines in {1} have no voices. Add {2} to hear them.',
    'mod.s.needs': '{0}: part of the game is missing. Add the module {1}.',
    'mod.nostore': 'This browser cannot keep module files. Use a recent Chrome, Edge or Firefox.',
    'mod.nosecure': 'Module files are kept only on a secure page: open the app at an https:// address.',
    // notice.js, also on the first screen
    'notice.close': 'Close the message',
  },
});
// before any module adds its own; the tests check the translations against them
export const BUILT_IN = { ...D.en };

/* A dictionary of a language: keyed by strings from modules, so no inherited keys (toString) and no __proto__ setter. */
const dict = strings => Object.assign(Object.create(null), strings);

D.en = dict(BUILT_IN);

const has = (d, key) => !!d && Object.hasOwn(d, key);
let lang = 'en';

function form(v, n) {
  if (!v || typeof v !== 'object') return v;
  let f = 'other';
  try {
    f = new Intl.PluralRules(lang).select(+n);
  } catch (e) {
    // an unknown language code: the 'other' form
  }
  return v[f] ?? v.other ?? v.many ?? Object.values(v)[0];
}

// the key has a string in the selected language or in English
const known = key => has(D[lang], key) || has(D.en, key);

function fill(key, args, put) {
  let v = has(D[lang], key) ? D[lang][key] : has(D.en, key) ? D.en[key] : key;
  v = form(v, args[0]);
  return String(v).replace(/\{(\d+)\}/g, (m, i) => (args[+i] == null ? m : put(args[+i])));
}

// the string goes into the page as HTML: a value put into it (a name or a message from a module) is escaped
const t = (key, ...args) => fill(key, args, esc);

// the string is set as text (textContent, an attribute, confirm(), notify()): values go in as they are
t.text = (key, ...args) => fill(key, args, String);

// the page's own English texts as index.html has them, by element: {text, attributes}
const pageOwn = new WeakMap();

/* The texts of index.html. Without a string for a key (no interface module, or the only one was removed) the page
   shows its own English text again. */
function applyStatic() {
  const own = e => {
    if (!pageOwn.has(e)) pageOwn.set(e, { text: e.textContent, attrs: {} });
    return pageOwn.get(e);
  };
  document.querySelectorAll('[data-i18n]').forEach(e => {
    const was = own(e);
    e.textContent = known(e.dataset.i18n) ? t(e.dataset.i18n) : was.text;
  });
  document.querySelectorAll('[data-i18n-attr]').forEach(e => {
    const was = own(e);
    for (const pair of e.dataset.i18nAttr.split(';')) {
      const [attr, key] = pair.split(':').map(x => x.trim());
      if (!attr || !key) continue;
      // null is remembered too: the page had no such attribute
      if (!(attr in was.attrs)) was.attrs[attr] = e.getAttribute(attr);
      const text = known(key) ? t(key) : was.attrs[attr];
      if (text !== null) e.setAttribute(attr, text);
      else e.removeAttribute(attr);
    }
  });
}

/* Module strings go into the page as HTML and modules come from anyone: only <b>, <i>, <code> and <br> stay, any
   other <, > or " becomes a look-alike sign. */
const LOOKALIKE = { '<': '‹', '>': '›', '"': '”' };

const cleanText = s => s.replace(MARKUP, m => (ALLOWED_TAG.test(m) ? m : m.replace(/[<>"]/g, c => LOOKALIKE[c])));

export function clean(s) {
  if (typeof s === 'string') return cleanText(s);
  // plural forms {one, few, many, other}, each a text: nothing deeper is read, so no nesting of a module file can
  // exhaust the stack
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    const forms = Object.entries(s).filter(([, v]) => typeof v === 'string');
    if (forms.length) return Object.fromEntries(forms.map(([k, v]) => [k, cleanText(v)]));
  }
  // anything else (a list, a number, forms none of which is a text) is no string of the page: the page shows nothing
  return '';
}

/* Add module strings; replace drops those of earlier modules first (a module was removed). */
function load(dicts, replace = false) {
  if (replace) {
    for (const l of Object.keys(D)) delete D[l];
    D.en = dict(BUILT_IN);
  }
  for (const [l, d] of Object.entries(dicts || {})) {
    const own = Object.fromEntries(Object.entries(d || {}).map(([k, v]) => [k, clean(v)]));
    D[l] = Object.assign(D[l] || dict(), own);
  }
}

function set(l) {
  lang = l || 'en';
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    applyStatic();
  }
}

/* A language named in itself (lang.name in ui/<lang>.json), or its code if no module brings it. */
export function langName(l) {
  return (D[l] && D[l]['lang.name']) || l.toUpperCase();
}

export const I18N = { set, load, get lang() { return lang; }, has: l => !!D[l] };
export const T = t;
