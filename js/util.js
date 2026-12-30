/* Small helpers shared by the parts of the page. */
import { folderUrl } from './data/http-store.js';

/* The page runs as the site (tools/site.mjs marks it): no local server, so no module folders. */
export const SITE = typeof document !== 'undefined' && !!document.querySelector('meta[name="story-tool-site"]');

/* Address of a module picture or recording by path; main.js points it at the opened modules (sources.js url). */
let address = folderUrl;
export const media = path => address(path);

export function setMedia(fn) {
  address = fn;
}

export const $ = selector => document.querySelector(selector);

// reduced motion: particles stand still, letters do not rise (player/stage.js reveal); CSS stops the rest
export const stillness = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');

/* An element of index.html, looked up once: for parts drawn many times a second (player frames). Only for elements
   that are never replaced. */
const kept = new Map();
export function cachedEl(selector) {
  let e = kept.get(selector);
  if (!e || !e.isConnected) {
    e = document.querySelector(selector);
    kept.set(selector, e);
  }
  return e;
}

/* The data-key of the control in box that has the keyboard; '' when the keyboard is elsewhere or the control has
   none. */
export function focusedKey(box) {
  const had = document.activeElement;
  return box && had && box.contains(had) && had.dataset ? had.dataset.key || '' : '';
}

/* The control at index at of controls if it can take the keyboard (not disabled or hidden), else the nearest one
   after it that can, else before it; null if none. */
export function liveControl(controls, at) {
  const live = x => !!x && !x.disabled && !x.hidden;
  if (at < 0) return null;
  return controls.slice(at).find(live) || controls.slice(0, at).reverse().find(live) || null;
}

function byKey(box, key) {
  return key ? box.querySelector(`[data-key="${CSS.escape(key)}"]`) : null;
}

/* Focus the control in box with this data-key; if it is disabled (a button whose work is done), the nearest live
   one, so the keyboard is not left on nothing. */
function focusByKey(box, key) {
  if (!box || !key) return;
  const again = byKey(box, key);
  if (!again) return;
  const controls = [...box.querySelectorAll('button,select,input,textarea,[tabindex]')];
  const to = liveControl(controls, controls.indexOf(again));
  if (to) to.focus({ preventScroll: true });
}

/* Focus the control with data-key key (or fallback) only if the keyboard is free: on the body, or on the settings
   close button where opening the panel puts it. A control the user moved to meanwhile keeps it. */
export function focusIfFree(box, key, fallback = '') {
  const now = document.activeElement;
  if (now && now !== document.body && now.id !== 'closeSettings') return;
  if (!box || !key) return;
  const target = byKey(box, key) || byKey(box, fallback);
  if (target) target.focus({ preventScroll: true });
}

/* Redraw a part without losing the keyboard: the control that had it gets it back, found by its data-key. */
export function keepFocus(box, draw) {
  const key = focusedKey(box);
  draw();
  focusByKey(box, key);
}

/* A file input whose chooser is marked while it is open (data-choosing): what is drawn around it is not made anew
   meanwhile, or the pick would land on an input that is no longer on the page. */
export function chooser(input) {
  input.addEventListener('click', () => {
    input.dataset.choosing = '1';
  });
  for (const closed of ['change', 'cancel']) {
    input.addEventListener(closed, () => {
      delete input.dataset.choosing;
    });
  }
}

/* New element: tag, class, text (set as text, never markup, so module text is safe here). */
export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/* New element with markup. Only for interface strings (T(), sanitized by i18n.js clean()) and markup the code builds
   itself with every module value passed through esc(). */
export function html(tag, cls, markup) {
  const e = el(tag, cls);
  if (markup != null) e.innerHTML = markup;
  return e;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = s => String(s).replace(/[&<>"]/g, m => ESC[m]);

/* A path escaped for url('…') in a style. */
const pct = c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
export const cssUrl = p => String(p).replace(/['"()&\\\s]/g, pct);

/* Relative luminance of a color #rgb or #rrggbb (WCAG), or null for any other way of writing a color. */
function luminance(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color));
  if (!m) return null;
  const hex = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1];
  const part = i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(0) + 0.7152 * part(2) + 0.0722 * part(4);
}

/* light or dark, whichever contrasts more with bg (all #rgb or #rrggbb); light if any is written otherwise. */
export function readableOn(bg, light, dark) {
  const b = luminance(bg), l = luminance(light), d = luminance(dark);
  if (b === null || l === null || d === null) return light;
  const ratio = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  return ratio(l, b) >= ratio(d, b) ? light : dark;
}

/* NaN gives a: a volume or an opacity must always be a number. */
export const clamp = (x, a = 0, b = 1) => (Number.isNaN(x) ? a : Math.max(a, Math.min(b, x)));

/* Size in units of the 1920×1080 frame layout: --u is screen pixels per unit. */
export const U = n => `calc(var(--u)*${n})`;

/* FNV-1a hash and a seeded generator (mulberry32): the same scene picks the same sounds. */
export function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function rng(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function download(blob, name) {
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
