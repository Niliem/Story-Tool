/* The player's buttons, keys and a click on the picture, on the page in memory (fake-page.mjs): play and pause,
   a line back and forward, full screen, closing (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { $, settle, run, press } from './fake-page.mjs';

const { Player } = await import('../js/player/index.js');
const { ctx } = await import('../js/player/ctx.js');
const { isOpen } = await import('../js/layers.js');
const { connect } = await import('../js/actions.js');

const DATA = {
  speakers: { kai: { name: 'Kai', plate: 'Kai' } },
  hidden_names: [],
  party: { heroes: ['kai'], companions: [] },
  bg: { hall: 'hall.jpg' },
  sounds: {},
  shots: {},
  moments: {},
  synths: {},
  spaces: {},
  visual: {},
  rules: {},
};

connect({ sceneEnded() {} });
Player.init(DATA, {});

// three lines in a hall, no title card and no outro
const SCENE = {
  id: 'C1', title: 'A scene', kind: 'scene', bgs: ['hall'], sfx: {}, outside: {}, space: {}, vfx: {},
  opening: null, outcome: null, voiced: 0, drawn: 1, fb: 0,
  lines: [
    { id: 'c1', who: 'kai', bg: 'hall', text: 'Hello there.' },
    { id: 'c2', who: 'narrator', bg: 'hall', text: 'The hall was quiet.' },
    { id: 'c3', who: 'kai', bg: 'hall', text: 'Goodbye.' },
  ],
};

/* The scene opened and playing into its first line, the focus on the picture (no button). */
async function opened(autoplay = true) {
  Player.open(SCENE, { autoplay, lang: 'en', seen: {}, known_names: {} });
  await settle();
  // past the lead before the first line: from there a step forward is the first line itself
  run(ctx.P.prep.items[0].start + 0.3);
  document.activeElement = $('#stage');
  return ctx.P;
}

/* The line on the frame after a step of time. */
function lineNow() {
  run(0.1);
  return ctx.P.item.i;
}

/* The player is closed: nothing playing, its layer gone. */
function closed() {
  assert.equal(ctx.P, null);
  assert.equal(isOpen('player'), false);
}

/* Full screen as a browser has it: requestFullscreen on the player, exitFullscreen on the page; returns the calls. */
function fullScreen(t) {
  const calls = [];
  $('#player').requestFullscreen = () => {
    calls.push('enter');
    document.fullscreenElement = $('#player');
    return Promise.resolve();
  };
  document.exitFullscreen = () => {
    calls.push('exit');
    document.fullscreenElement = null;
    return Promise.resolve();
  };
  t.after(() => {
    delete $('#player').requestFullscreen;
    delete document.exitFullscreen;
    document.fullscreenElement = null;
  });
  return calls;
}

test('the buttons: play pauses and resumes, back and forward go a line, full screen enters and leaves, close closes', async t => {
  const P = await opened();
  assert.equal(P.playing, true);
  $('#pPlay').onclick();
  assert.equal(P.playing, false);
  assert.equal($('#pPlay').getAttribute('aria-label'), 'p.resume');
  // paused: time stands
  const at = P.t;
  run(1);
  assert.equal(P.t, at);
  $('#pPlay').onclick();
  assert.equal(P.playing, true);
  assert.equal($('#pPlay').getAttribute('aria-label'), 'p.pause');
  assert.equal(lineNow(), 0);
  $('#pNext').onclick();
  assert.equal(lineNow(), 1);
  $('#pNext').onclick();
  assert.equal(lineNow(), 2);
  $('#pPrev').onclick();
  assert.equal(lineNow(), 1);
  const calls = fullScreen(t);
  $('#pFull').onclick();
  await settle();
  $('#pFull').onclick();
  await settle();
  assert.deepEqual(calls, ['enter', 'exit']);
  $('#pClose').onclick();
  closed();
});

test('the keys: arrows and Enter go a line, Space pauses, F is full screen, Escape closes; with Ctrl, Alt or Cmd the browser has them', async t => {
  const P = await opened();
  press('ArrowRight');
  assert.equal(lineNow(), 1);
  press('Enter');
  assert.equal(lineNow(), 2);
  press('ArrowLeft');
  assert.equal(lineNow(), 1);
  // a browser shortcut: the scene stays where it is
  for (const mod of ['ctrlKey', 'altKey', 'metaKey']) press('ArrowRight', { [mod]: true });
  assert.equal(lineNow(), 1);
  press(' ');
  assert.equal(P.playing, false);
  press(' ');
  assert.equal(P.playing, true);
  // F by its place on the keyboard, whatever letter the layout gives it
  const calls = fullScreen(t);
  press('а', { code: 'KeyF' });
  await settle();
  assert.deepEqual(calls, ['enter']);
  press('Escape');
  closed();
});

test('Space and Enter on a focused button press that button, not the player keys', async () => {
  const P = await opened();
  // Enter on "forward" goes one line, not two (the button, not also the key)
  document.activeElement = $('#pNext');
  press('Enter');
  assert.equal(lineNow(), 1);
  // Space on a button is the button's own: the key does not pause
  document.activeElement = $('#pPrev');
  press(' ');
  assert.equal(P.playing, true);
  press('Escape');
  closed();
});

test('a click on the picture: pause and resume when lines go on by themselves, the next line when they wait; the end card is its own', async () => {
  let P = await opened(true);
  const click = (target = $('#stage')) => $('#stage').onclick({ target });
  click();
  assert.equal(P.playing, false);
  click();
  assert.equal(P.playing, true);
  press('Escape');
  P = await opened(false);
  assert.equal(lineNow(), 0);
  click();
  assert.equal(lineNow(), 1);
  // a click on the end card (its buttons) is not a click on the picture
  click($('#eBack'));
  assert.equal(lineNow(), 1);
  press('Escape');
  closed();
});

test('keys do nothing once the player is closed', async () => {
  await opened();
  press('Escape');
  closed();
  for (const key of ['ArrowRight', 'ArrowLeft', ' ', 'Enter', 'Escape']) press(key);
  closed();
});
