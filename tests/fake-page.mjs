/* The page of index.html in memory (dom.mjs), for playing a scene in a test: its own elements, selectors, events and
   focus, with frames and time moved by hand, pictures that can be held and sounds that only remember what they were
   asked. Import it before the player: it sets the globals the player finds in a browser. */
import fs from 'node:fs';
import { page, Event } from './dom.mjs';

page(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'));

let clock = 1000;
performance.now = () => clock;

// the frames asked for and not yet drawn, by request number
const frames = new Map();
let lastId = 0;
globalThis.requestAnimationFrame = fn => {
  frames.set(++lastId, fn);
  return lastId;
};
globalThis.cancelAnimationFrame = id => frames.delete(id);
// the timers that keep a hidden tab going, by number: run by hand (inBackground)
const timers = new Map();
globalThis.setInterval = fn => {
  timers.set(++lastId, fn);
  return lastId;
};
globalThis.clearInterval = id => timers.delete(id);
/* Pictures load as soon as they are asked for; while held, they wait for releasePictures(). */
export const pictures = { held: false, waiting: [] };
globalThis.Image = class {
  set src(v) {
    this.naturalWidth = 1920;
    this.naturalHeight = 1080;
    const load = () => this.onload && this.onload();
    if (pictures.held) pictures.waiting.push(load);
    else setTimeout(load, 0);
  }
};

/* The held pictures load, and those asked for later load at once. */
export function releasePictures() {
  pictures.held = false;
  pictures.waiting.splice(0).forEach(load => load());
}

/* The element of a selector on the page. */
export const $ = selector => document.querySelector(selector);

// the progress line: 1000 wide, so a click at x is at x/1000 of the scene
$('#pLine').getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 10, width: 1000, height: 10 });

/* A sound that plays nothing: FakeAudio.made lists every one made, each with the first file it was given. */
export class FakeAudio {
  static made = [];

  constructor(src) {
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.readyState = 0;
    this.currentTime = 0;
    this.duration = 2;
    this.file = '';
    FakeAudio.made.push(this);
    if (src) this.src = src;
  }

  set src(v) {
    this.first ??= v;
    this.file = v;
    setTimeout(() => this.onloadedmetadata && this.onloadedmetadata(), 0);
  }

  get src() {
    return this.file;
  }

  load() {
    if (this.file) this.readyState = 4;
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }

  removeAttribute() {
    this.file = '';
  }
}
globalThis.Audio = FakeAudio;
// no sound output: the synthesized background is left out, the recorded one-offs are still asked for
globalThis.AudioContext = function () {
  throw new Error('no audio output in a test');
};

/* Lets what waits for a timer or a promise go on (pictures loading, the scene being prepared). */
export const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise(done => setTimeout(done, 5));
};

/* The scene goes on for sec seconds, a frame every dt. */
export function run(sec, dt = 0.1) {
  for (let k = 0; k < Math.round(sec / dt); k++) {
    clock += dt * 1000;
    const due = [...frames.values()];
    frames.clear();
    for (const draw of due) draw(clock);
  }
}

/* The tab is in the background for sec seconds: no frame is drawn, its timer runs once at the end. */
export function inBackground(sec) {
  document.hidden = true;
  clock += sec * 1000;
  for (const tick of [...timers.values()]) tick();
  document.hidden = false;
}

/* The files of the sounds asked for since the list was last emptied, without the folder. */
export const heard = () => FakeAudio.made.map(a => String(a.first).split('/').pop());

/* The scene frames asked for (index.js loop; a sprite's one-off entrance frame is left out) and the timers running
   now. */
export const pending = () => ({ frames: [...frames.values()].filter(fn => fn.name === 'loop').length, timers: timers.size });

/* A key pressed where the focus is, as a browser does it: keydown goes up to the window, then Enter on a button presses
   that button. more: {code, ctrlKey, altKey, metaKey}. */
export function press(key, more = {}) {
  const target = document.activeElement;
  const e = new Event('keydown', { bubbles: true, key, code: '', ctrlKey: false, altKey: false, metaKey: false, ...more });
  target.dispatchEvent(e);
  if (key === 'Enter' && !e.defaultPrevented && target.closest('button')) target.click();
}
