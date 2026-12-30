/* Page layers (scene player, settings panel, left menu on a narrow screen, busy lock): their state and the one place
   that writes it to the page (sync): inert, scrim, aria-expanded, body classes. Moving the keyboard when a layer opens
   or closes stays with the part that opens it. */
import { $ } from './util.js';

/* The left menu slides out over the page. Same width as @media (max-width:980px) in app.css; null in the tests. */
export const narrow = typeof matchMedia === 'undefined' ? null : matchMedia('(max-width:980px)');

// drawer: the settings panel; rail: the left menu on a narrow screen
const open = { drawer: false, rail: false, player: false };

export const isOpen = name => open[name];

export function setLayer(name, on) {
  if (!(name in open)) throw new Error(`no layer ${name}`);
  open[name] = !!on;
  sync();
}

/* Work that changes the game (opening it, adding or removing modules) locks the settings and the module manager, so
   nothing changes under it. busy(true) and busy(false) come in pairs. */
let work = 0;
// whenIdle queue
let later = [];

export function busy(on) {
  work = Math.max(0, work + (on ? 1 : -1));
  // deferred, in case new work starts at once (a rebuild after a save)
  if (!work && later.length) setTimeout(runLater);
  sync();
}

export const isBusy = () => work > 0;

/* Run fn now, or once the work is over (e.g. giving the settings panel the keyboard back after a rebuild); the same fn
   is queued once. */
export function whenIdle(fn) {
  if (!work) {
    fn();
    return;
  }
  if (!later.includes(fn)) later.push(fn);
}

function runLater() {
  if (work) return;
  const waiting = later;
  later = [];
  // one failing must not drop the rest: the queue is already emptied
  for (const fn of waiting) {
    try {
      fn();
    } catch (e) {
      console.error(e);
    }
  }
}

let watching = false;

/* Keyboard and screen readers reach only what is in front: the player covers everything, the open settings panel the
   page; a closed panel and a slid-away menu are out of reach. A part missing from the page (the first screen) is
   skipped. */
export function sync() {
  if (typeof document === 'undefined') return;
  if (!watching && narrow) {
    watching = true;
    narrow.addEventListener('change', sync);
  }
  const body = document.body, locked = work > 0, small = !!narrow && narrow.matches;
  body.classList.toggle('busy', locked);
  // body.busy stops only the mouse; the locked parts stay visible, progress bar included
  for (const x of document.querySelectorAll('.drawer-body, .start .set')) x.inert = locked;
  const player = $('#player'), drawer = $('#drawer'), shell = $('.shell'), rail = $('.rail'), scrim = $('#scrim');
  if (player) player.hidden = !open.player;
  if (drawer) {
    drawer.classList.toggle('open', open.drawer);
    // inert also hides it from screen readers: no aria-hidden
    drawer.inert = open.player || !open.drawer;
  }
  if (shell) shell.inert = open.player || open.drawer;
  body.classList.toggle('rail-open', open.rail);
  if (rail) rail.inert = small && !open.rail;
  if (scrim) scrim.hidden = !open.drawer && !open.rail;
  const openSettings = $('#openSettings'), openRail = $('#openRail');
  if (openSettings) openSettings.setAttribute('aria-expanded', String(open.drawer));
  if (openRail) openRail.setAttribute('aria-expanded', String(open.rail));
  // behind the slid-out menu only the button that closes it stays reachable
  const behind = small && open.rail;
  const main = $('#main'), bar = $('.topbar');
  if (main) {
    for (const x of main.children) x.inert = behind && x !== bar;
  }
  if (bar) {
    for (const x of bar.children) x.inert = behind && x.id !== 'openRail';
  }
  if (openSettings) openSettings.inert = behind;
}
