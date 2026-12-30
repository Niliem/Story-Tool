/* A page in memory for tests of what the user sees: elements parsed from HTML, CSS selectors, events that bubble,
   the keyboard focus, attributes, data-* and style. Enough of the DOM for the app's own code, nothing more: no layout,
   no CSS cascade. Import it before the app: it sets the globals a browser has. page(html) loads a page body. */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1));
  return ENTITIES[e.toLowerCase()] ?? m;
});
const escText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const camel = s => s.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

/* ---- events ---- */

export class Event {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: false, cancelable: true }, init);
    this.type = type;
    this.defaultPrevented = false;
    this.stopped = false;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.stopped = true;
  }

  stopImmediatePropagation() {
    this.stopped = true;
  }
}

class Target {
  constructor() {
    this.listeners = [];
  }

  addEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture);
    this.listeners.push({ type, fn, capture });
  }

  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!(opts && opts.capture);
    this.listeners = this.listeners.filter(l => !(l.type === type && l.fn === fn && l.capture === capture));
  }

  /* The path up to the window: the target first. */
  path() {
    const out = [];
    for (let n = this; n; n = n.parentNode) out.push(n);
    if (out[out.length - 1] === document) out.push(win);
    return out;
  }

  dispatchEvent(e) {
    if (!e.target) e.target = this;
    const path = this.path();
    const call = (node, capture) => {
      e.currentTarget = node;
      for (const l of [...node.listeners]) {
        if (l.type === e.type && (node === this || l.capture === capture)) l.fn.call(node, e);
      }
      const on = node['on' + e.type];
      if (!capture && typeof on === 'function') on.call(node, e);
    };
    for (const node of [...path].reverse().slice(0, -1)) {
      call(node, true);
      if (e.stopped) return !e.defaultPrevented;
    }
    call(this, false);
    if (e.bubbles) {
      for (const node of path.slice(1)) {
        if (e.stopped) break;
        call(node, false);
      }
    }
    return !e.defaultPrevented;
  }
}

/* ---- nodes ---- */

class Node extends Target {
  constructor() {
    super();
    this.parentNode = null;
    this.childNodes = [];
  }

  get parentElement() {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }

  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === document;
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get textContent() {
    return this.childNodes.map(c => c.textContent).join('');
  }

  set textContent(v) {
    this.replaceChildren();
    if (v !== '' && v != null) this.append(String(v));
  }

  remove() {
    if (!this.parentNode) return;
    const list = this.parentNode.childNodes;
    list.splice(list.indexOf(this), 1);
    this.parentNode = null;
    // the keyboard does not stay on what left the page
    if (document.activeElement && !document.activeElement.isConnected) document.activeElement = document.body;
  }

  contains(x) {
    for (let n = x; n; n = n.parentNode) if (n === this) return true;
    return false;
  }

  insertBefore(node, ref) {
    const nodes = node instanceof Fragment ? [...node.childNodes] : [node];
    for (const n of nodes) {
      n.remove();
      const at = ref ? this.childNodes.indexOf(ref) : -1;
      if (at < 0) this.childNodes.push(n);
      else this.childNodes.splice(at, 0, n);
      n.parentNode = this;
    }
    return node;
  }

  appendChild(node) {
    return this.insertBefore(node, null);
  }

  append(...xs) {
    for (const x of xs) this.insertBefore(typeof x === 'object' ? x : new Text(String(x)), null);
  }

  prepend(...xs) {
    const first = this.firstChild;
    for (const x of xs) this.insertBefore(typeof x === 'object' ? x : new Text(String(x)), first);
  }

  replaceChildren(...xs) {
    for (const c of [...this.childNodes]) c.remove();
    this.append(...xs);
  }

  get children() {
    return this.childNodes.filter(c => c instanceof Element);
  }

  querySelectorAll(sel) {
    const groups = parseSelector(sel);
    const out = [];
    const walk = n => {
      for (const c of n.children) {
        if (groups.some(g => matchComplex(c, g, this))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

class Text extends Node {
  constructor(text) {
    super();
    this.data = text;
  }

  get textContent() {
    return this.data;
  }

  set textContent(v) {
    this.data = String(v);
  }
}

class Fragment extends Node {}

/* style: properties set by name or by setProperty; iterating gives the names of the custom properties set. */
function makeStyle() {
  const custom = new Map();
  const base = {
    setProperty(k, v) {
      if (k.startsWith('--')) custom.set(k, String(v));
      else base[camel(k)] = String(v);
    },
    getPropertyValue(k) {
      return k.startsWith('--') ? custom.get(k) ?? '' : base[camel(k)] ?? '';
    },
    removeProperty(k) {
      custom.delete(k);
      delete base[camel(k)];
    },
    [Symbol.iterator]: () => custom.keys(),
  };
  return new Proxy(base, {
    get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? '' : undefined),
    set: (t, k, v) => {
      t[k] = v == null ? '' : String(v);
      return true;
    },
  });
}

// properties that are their attribute
const REFLECT = ['id', 'title', 'type', 'src', 'alt', 'href', 'role', 'name', 'placeholder', 'accept', 'download', 'min', 'max', 'label'];
const FLAGS = ['hidden', 'disabled', 'inert', 'multiple'];

class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    this.attrs = new Map();
    this.style = makeStyle();
    const el = this;
    this.dataset = new Proxy({}, {
      get: (t, k) => (typeof k === 'string' ? el.getAttribute('data-' + kebab(k)) ?? undefined : undefined),
      set: (t, k, v) => {
        el.setAttribute('data-' + kebab(k), v);
        return true;
      },
      deleteProperty: (t, k) => {
        el.removeAttribute('data-' + kebab(k));
        return true;
      },
      has: (t, k) => el.hasAttribute('data-' + kebab(k)),
      ownKeys: () => [...el.attrs.keys()].filter(a => a.startsWith('data-')).map(a => camel(a.slice(5))),
      getOwnPropertyDescriptor: (t, k) => (el.hasAttribute('data-' + kebab(k))
        ? { value: el.getAttribute('data-' + kebab(k)), enumerable: true, configurable: true }
        : undefined),
    });
    const list = () => (this.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    const write = xs => this.setAttribute('class', xs.join(' '));
    this.classList = {
      add: (...xs) => write([...new Set([...list(), ...xs])]),
      remove: (...xs) => write(list().filter(x => !xs.includes(x))),
      contains: x => list().includes(x),
      toggle: (x, on) => {
        const want = on === undefined ? !list().includes(x) : !!on;
        if (want) this.classList.add(x);
        else this.classList.remove(x);
        return want;
      },
      [Symbol.iterator]: () => list()[Symbol.iterator](),
    };
    if (this.localName === 'input' || this.localName === 'textarea') this.ownValue = null;
    if (this.localName === 'option') this.picked = null;
    this.checked = false;
    this.files = [];
    this.scrolled = 0;
  }

  get className() {
    return this.getAttribute('class') || '';
  }

  set className(v) {
    this.setAttribute('class', v);
  }

  getAttribute(k) {
    return this.attrs.has(k.toLowerCase()) ? this.attrs.get(k.toLowerCase()) : null;
  }

  setAttribute(k, v) {
    this.attrs.set(k.toLowerCase(), String(v));
  }

  removeAttribute(k) {
    this.attrs.delete(k.toLowerCase());
  }

  hasAttribute(k) {
    return this.attrs.has(k.toLowerCase());
  }

  get tabIndex() {
    const t = this.getAttribute('tabindex');
    return t === null ? -1 : +t;
  }

  set tabIndex(v) {
    this.setAttribute('tabindex', v);
  }

  /* value: of an input its own, of a select its selected option's, of an option its attribute or text. */
  get value() {
    if (this.localName === 'select') {
      const o = this.selectedOption();
      return o ? o.value : '';
    }
    if (this.localName === 'option') return this.getAttribute('value') ?? this.textContent;
    return this.ownValue ?? this.getAttribute('value') ?? '';
  }

  set value(v) {
    if (this.localName === 'select') {
      for (const o of this.querySelectorAll('option')) o.selected = o.value === String(v);
    } else if (this.localName === 'option') {
      this.setAttribute('value', v);
    } else {
      this.ownValue = String(v);
    }
  }

  get selected() {
    return this.picked ?? this.hasAttribute('selected');
  }

  set selected(v) {
    if (v && this.closest('select')) {
      for (const o of this.closest('select').querySelectorAll('option')) o.picked = false;
    }
    this.picked = !!v;
  }

  selectedOption() {
    const options = this.querySelectorAll('option');
    return options.filter(o => o.selected).pop() || options[0] || null;
  }

  get options() {
    return this.querySelectorAll('option');
  }

  get innerHTML() {
    return this.childNodes.map(serialize).join('');
  }

  set innerHTML(v) {
    this.replaceChildren();
    for (const n of parseHTML(String(v))) this.appendChild(n);
  }

  get outerHTML() {
    return serialize(this);
  }

  closest(sel) {
    for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(sel)) return n;
    return null;
  }

  matches(sel) {
    return parseSelector(sel).some(g => matchComplex(this, g, null));
  }

  focus() {
    if (this.disabled || !this.isConnected) return;
    const before = document.activeElement;
    if (before === this) return;
    document.activeElement = this;
    if (before && before !== document.body) {
      before.dispatchEvent(new Event('blur', { relatedTarget: this }));
      before.dispatchEvent(new Event('focusout', { bubbles: true, relatedTarget: this }));
    }
    this.dispatchEvent(new Event('focus', { relatedTarget: before }));
    this.dispatchEvent(new Event('focusin', { bubbles: true, relatedTarget: before }));
  }

  blur() {
    if (document.activeElement === this) document.activeElement = document.body;
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent(new Event('click', { bubbles: true }));
  }

  scrollIntoView() {
    this.scrolled++;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 };
  }

  get offsetWidth() {
    return 100;
  }

  get clientWidth() {
    return 1920;
  }

  get clientHeight() {
    return 1080;
  }

  // a canvas that draws nothing and whose pixels cannot be read
  getContext() {
    return new Proxy({}, {
      get: (t, k) => (k === 'measureText' ? s => ({ width: String(s).length * 20 }) : k === 'getImageData' ? () => {
        throw new Error('no pixels in a test');
      } : () => {}),
      set: () => true,
    });
  }
}

for (const k of REFLECT) {
  Object.defineProperty(Element.prototype, k, {
    get() {
      return this.getAttribute(k) ?? '';
    },
    set(v) {
      this.setAttribute(k, v);
    },
  });
}
for (const k of FLAGS) {
  Object.defineProperty(Element.prototype, k, {
    get() {
      return this.hasAttribute(k);
    },
    set(v) {
      if (v) this.setAttribute(k, '');
      else this.removeAttribute(k);
    },
  });
}

/* ---- HTML ---- */

function serialize(n) {
  if (n instanceof Text) return escText(n.data);
  const attrs = [...n.attrs].map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('');
  if (VOID.has(n.localName)) return `<${n.localName}${attrs}>`;
  return `<${n.localName}${attrs}>${n.childNodes.map(serialize).join('')}</${n.localName}>`;
}

/* The nodes of an HTML fragment. Comments and the doctype are left out. */
function parseHTML(src) {
  const root = new Fragment();
  let cur = root;
  let i = 0;
  const text = t => {
    if (t) cur.appendChild(new Text(decode(t)));
  };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      text(src.slice(i));
      break;
    }
    text(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt);
      i = end < 0 ? src.length : end + 3;
      continue;
    }
    if (src[lt + 1] === '!') {
      i = src.indexOf('>', lt) + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      const name = src.slice(lt + 2, end).trim().toLowerCase();
      // close up to the element of that name
      for (let n = cur; n && n !== root; n = n.parentNode) {
        if (n.localName === name) {
          cur = n.parentNode;
          break;
        }
      }
      i = end + 1;
      continue;
    }
    const m = /^<([a-zA-Z][\w-]*)/.exec(src.slice(lt));
    if (!m) {
      text('<');
      i = lt + 1;
      continue;
    }
    const e = new Element(m[1]);
    let j = lt + m[0].length;
    const attr = /\s*([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?|\s*\/?\s*>/y;
    for (;;) {
      attr.lastIndex = j;
      const a = attr.exec(src);
      if (!a) throw new Error('cannot parse HTML at ' + src.slice(j, j + 40));
      j = attr.lastIndex;
      if (a[0].trim().endsWith('>') && !a[1]) break;
      e.setAttribute(a[1], decode(a[2] ?? a[3] ?? a[4] ?? ''));
    }
    cur.appendChild(e);
    i = j;
    if (VOID.has(e.localName)) continue;
    if (RAW.has(e.localName)) {
      const end = src.toLowerCase().indexOf(`</${e.localName}`, i);
      const stop = end < 0 ? src.length : end;
      if (stop > i) e.appendChild(new Text(e.localName === 'textarea' || e.localName === 'title' ? decode(src.slice(i, stop)) : src.slice(i, stop)));
      i = end < 0 ? src.length : src.indexOf('>', end) + 1;
      continue;
    }
    cur = e;
  }
  return [...root.childNodes];
}

/* ---- selectors: tag, #id, .class, [attr], [attr=value], :not(), :disabled, :checked; descendant and > ---- */

const cache = new Map();

function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(' || c === '[') {
      depth++;
    } else if (c === ')' || c === ']') {
      depth--;
    } else if (depth === 0 && sep.test(c)) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

function parseCompound(s) {
  const parts = [];
  const re = /([a-zA-Z*][\w-]*)|#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]|:not\(((?:[^()]|\([^()]*\))*)\)|:([\w-]+)/y;
  let i = 0;
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) throw new Error(`selector not supported: ${s}`);
    i = re.lastIndex;
    if (m[1]) parts.push(m[1] === '*' ? () => true : e => e.localName === m[1].toLowerCase());
    else if (m[2]) parts.push(e => e.getAttribute('id') === m[2]);
    else if (m[3]) parts.push(e => e.classList.contains(m[3]));
    else if (m[4]) {
      const v = m[5] ?? m[6] ?? m[7];
      parts.push(e => e.hasAttribute(m[4]) && (v === undefined || e.getAttribute(m[4]) === v));
    } else if (m[8] !== undefined) {
      const inner = parseSelector(m[8]);
      parts.push(e => !inner.some(g => matchComplex(e, g, null)));
    } else if (m[9] === 'disabled') parts.push(e => e.disabled);
    else if (m[9] === 'checked') parts.push(e => !!e.checked);
    else if (m[9] === 'hover' || m[9] === 'focus-visible') parts.push(() => false);
    else if (m[9] === 'focus') parts.push(e => document.activeElement === e);
    else throw new Error(`selector not supported: ${s}`);
  }
  return e => parts.every(p => p(e));
}

/* [[compound, combinator before it], ...] for each comma group. */
function parseSelector(sel) {
  if (cache.has(sel)) return cache.get(sel);
  const groups = splitTop(sel, /,/).map(g => {
    const tokens = splitTop(g.trim().replace(/\s*>\s*/g, ' > '), /\s/).filter(Boolean);
    const steps = [];
    let comb = ' ';
    for (const t of tokens) {
      if (t === '>') {
        comb = '>';
        continue;
      }
      steps.push({ test: parseCompound(t), comb });
      comb = ' ';
    }
    return steps;
  });
  cache.set(sel, groups);
  return groups;
}

function matchComplex(e, steps, scope, k = steps.length - 1) {
  if (!steps[k].test(e)) return false;
  if (k === 0) return true;
  const up = n => (n && n.parentNode instanceof Element ? n.parentNode : null);
  if (steps[k].comb === '>') {
    const p = up(e);
    return !!p && matchComplex(p, steps, scope, k - 1);
  }
  for (let p = up(e); p; p = up(p)) if (matchComplex(p, steps, scope, k - 1)) return true;
  return false;
}

/* ---- the document and the window ---- */

class Doc extends Node {
  constructor() {
    super();
    this.documentElement = new Element('html');
    this.appendChild(this.documentElement);
    this.head = new Element('head');
    this.body = new Element('body');
    this.documentElement.append(this.head, this.body);
    this.activeElement = this.body;
    this.title = '';
    this.hidden = false;
    this.fullscreenElement = null;
    this.fonts = { load: () => Promise.resolve() };
  }

  createElement(tag) {
    return new Element(tag);
  }

  createTextNode(t) {
    return new Text(t);
  }

  getElementById(id) {
    return this.querySelector('#' + id);
  }
}

const document = new Doc();
const win = new Target();
// the window's listeners are the global ones, as in a browser
globalThis.addEventListener = (...a) => win.addEventListener(...a);
globalThis.removeEventListener = (...a) => win.removeEventListener(...a);
globalThis.dispatchEvent = e => win.dispatchEvent(e);
globalThis.document = document;
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.top = globalThis;
globalThis.Element = Element;
globalThis.Event = Event;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.CSS = { escape: s => String(s).replace(/["\\]/g, '\\$&') };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.getComputedStyle = e => e.style;
globalThis.ResizeObserver = class {
  observe() {}
};
globalThis.requestAnimationFrame = fn => setTimeout(() => fn(performance.now()), 0);
globalThis.cancelAnimationFrame = id => clearTimeout(id);
// a picture loads at once, 1920 by 1080; a src ending in "missing.png" fails
globalThis.Image = class {
  set src(v) {
    this.url = v;
    this.naturalWidth = 1920;
    this.naturalHeight = 1080;
    setTimeout(() => (String(v).endsWith('missing.png') ? this.onerror && this.onerror() : this.onload && this.onload()), 0);
  }

  get src() {
    return this.url;
  }
};
/* A sound that plays nothing. */
globalThis.Audio = class {
  constructor(src) {
    this.src = src || '';
    this.paused = true;
    this.readyState = 0;
    this.currentTime = 0;
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }

  load() {}

  removeAttribute() {}
};
globalThis.AudioContext = function () {
  throw new Error('no audio output in a test');
};

/* localStorage in memory. */
class Storage {
  constructor() {
    this.map = new Map();
  }

  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }

  setItem(k, v) {
    this.map.set(k, String(v));
  }

  removeItem(k) {
    this.map.delete(k);
  }

  clear() {
    this.map.clear();
  }
}
Object.defineProperty(globalThis, 'localStorage', { value: new Storage(), configurable: true, writable: true });

/* The body of a page: its markup between <body> and </body> (or all of it), and the classes of <body>. */
export function page(html) {
  // the head too: the page icon link lives there
  const h = /<head>([\s\S]*)<\/head>/i.exec(html);
  document.head.replaceChildren(...(h ? parseHTML(h[1]) : []));
  const m = /<body([^>]*)>([\s\S]*)<\/body>/i.exec(html);
  document.body.replaceChildren(...parseHTML(m ? m[2] : html));
  const cls = m && /class="([^"]*)"/.exec(m[1]);
  document.body.className = cls ? cls[1] : '';
  document.activeElement = document.body;
}

export const $ = sel => document.querySelector(sel);
export const $$ = sel => document.querySelectorAll(sel);

/* A key pressed on the element that has the keyboard (or on el): keydown bubbles up to the window. */
export function press(key, el = document.activeElement) {
  const e = new Event('keydown', { bubbles: true, key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key });
  el.dispatchEvent(e);
  return e;
}

/* Lets timers and promises run: pictures loading, a game being built. */
export const settle = async (rounds = 10) => {
  for (let i = 0; i < rounds; i++) await new Promise(done => setTimeout(done, 1));
};

/* The text a user reads in an element, spaces made single. */
export const said = el => el.textContent.replace(/\s+/g, ' ').trim();
