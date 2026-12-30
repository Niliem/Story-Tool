/* Messages in the page instead of alert(): stacked at the bottom, closed by the user or after SHOW_MS, read out by
   screen readers. announce() tells screen readers without showing anything (progress of work under a lock). */
import { el } from './util.js';
import { T } from './i18n.js';

// paused while the mouse or the keyboard is on the message
const SHOW_MS = 12000;

// message → the page control that had the keyboard before the messages
const cameFrom = new WeakMap();

// the live regions (#notices, #announce) are in index.html from the start: a region created already filled is often
// not read

/* Show a message (plain text, never markup). Returns its element. */
export function notify(text) {
  const box = document.getElementById('notices');
  const item = el('div', 'notice');
  const close = el('button', 'icon-btn', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', T('notice.close'));
  let timer = 0;
  const remove = () => {
    const before = cameFrom.get(item);
    // hand the keyboard on: to the next message, the previous one, or where it came from
    if (item.contains(document.activeElement)) {
      const others = [...box.querySelectorAll('.notice')];
      const at = others.indexOf(item);
      const next = others[at + 1] || others[at - 1];
      const to = next ? next.querySelector('button') : before && before.isConnected ? before : null;
      if (to) to.focus({ preventScroll: true });
    }
    // after the keyboard has left: leaving restarts the timer
    clearTimeout(timer);
    item.remove();
  };
  // restarts once both the mouse and the keyboard have left
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(remove, SHOW_MS);
  };
  const hold = () => clearTimeout(timer);
  close.onclick = remove;
  item.addEventListener('mouseenter', hold);
  item.addEventListener('focusin', e => {
    hold();
    const from = e.relatedTarget;
    if (!from || item.contains(from)) return;
    // from the page: that control; from another message: the control that message came from
    const control = box.contains(from) ? cameFrom.get(from.closest('.notice')) : from;
    if (control) cameFrom.set(item, control);
  });
  item.addEventListener('mouseleave', () => {
    if (!item.contains(document.activeElement)) wait();
  });
  item.addEventListener('focusout', e => {
    if (!item.contains(e.relatedTarget) && !item.matches(':hover')) wait();
  });
  wait();
  item.append(el('p', '', text), close);
  box.append(item);
  return item;
}

// the pending text for screen readers: a newer one replaces it, so quick steps are not all read out
let announceTimer = 0;

/* Tell screen readers, showing nothing; emptied first so the same text is read again. */
export function announce(text) {
  const player = document.getElementById('player');
  const say = document.getElementById(player && !player.hidden ? 'pAnnounce' : 'announce');
  say.textContent = '';
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    say.textContent = text;
  }, 50);
}
