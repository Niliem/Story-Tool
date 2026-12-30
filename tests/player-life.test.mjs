/* The player's life on the page in memory (fake-page.mjs): a scene closed while it waits for the fonts or its
   pictures, played again twice in a row, one that cannot be set up, and the focus at the end (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { $, FakeAudio, settle, run, heard, pending, press, pictures, releasePictures } from './fake-page.mjs';
import { hush } from './helpers.mjs';

const { Player } = await import('../js/player/index.js');
const { I18N } = await import('../js/i18n.js');
const { ctx } = await import('../js/player/ctx.js');
const { isOpen } = await import('../js/layers.js');
const { connect } = await import('../js/actions.js');

const DATA = {
  speakers: { kai: { name: 'Kai', plate: 'Kai' } },
  hidden_names: [],
  party: { heroes: ['kai'], companions: [] },
  bg: { hall: 'hall.jpg', cave: 'cave.jpg', dock: 'dock.jpg', yard: 'yard.jpg' },
  sounds: { 'scene-start': ['scene-start.mp3'] },
  shots: {},
  moments: {},
  synths: {},
  spaces: {},
  visual: {},
  rules: {},
};
const SETTINGS = { autoplay: true, lang: 'en', seen: {}, known_names: {} };

connect({ sceneEnded() {} });
Player.init(DATA, {});

/* A scene of two lines in the place bg. */
const scene = (id, bg = 'hall') => ({
  id, title: 'A scene', kind: 'scene', bgs: [bg], sfx: {}, outside: {}, space: {}, vfx: {},
  opening: null, outcome: null, voiced: 0, drawn: 1, fb: 0,
  lines: [
    { id: id + '1', who: 'kai', bg, text: 'Hello there.' },
    { id: id + '2', who: 'narrator', bg, text: 'The end.' },
  ],
});

/* A promise resolved by hand: {promise, resolve}. */
function held() {
  let resolve;
  const promise = new Promise(res => {
    resolve = res;
  });
  return { promise, resolve };
}

/* The fonts load only when the returned function is called. */
function holdFonts(t) {
  const fonts = held();
  document.fonts.load = () => fonts.promise;
  t.after(() => {
    document.fonts.load = () => Promise.resolve();
  });
  return fonts.resolve;
}

const startSounds = () => heard().filter(x => x === 'scene-start.mp3').length;

/* Lets promises go on without running any timer (for tests with mocked timers). */
const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise(done => setImmediate(done));
};

/* Nothing of a scene is running and the player is closed. */
function closedForGood() {
  assert.equal(ctx.P, null);
  assert.equal(Player.isOpen(), false);
  assert.equal(isOpen('player'), false);
  assert.deepEqual(pending(), { frames: 0, timers: 0 });
}

/* One scene is running: one frame asked for, one timer, one start sound since the list was emptied. */
function runningOnce(id) {
  assert.equal(ctx.P.scene.id, id);
  assert.equal(ctx.P.ready, true);
  assert.equal(isOpen('player'), true);
  assert.deepEqual(pending(), { frames: 1, timers: 1 });
  assert.equal(startSounds(), 1);
}

test('closed while the fonts load: the scene never starts, not even its pictures, and the next scene opens as usual', async t => {
  const fontsLoad = holdFonts(t);
  pictures.held = true;
  Player.open(scene('F1'), SETTINGS);
  Player.close();
  FakeAudio.made.length = 0;
  fontsLoad();
  await settle();
  closedForGood();
  assert.equal(pictures.waiting.length, 0);
  assert.deepEqual(heard(), []);
  releasePictures();
  Player.open(scene('F2'), SETTINGS);
  await settle();
  runningOnce('F2');
  Player.close();
  closedForGood();
});

test('another scene opened while the first waits for the fonts: only the second one starts', async t => {
  const fontsLoad = holdFonts(t);
  Player.open(scene('F3'), SETTINGS);
  const first = ctx.P;
  Player.close();
  Player.open(scene('F4'), SETTINGS);
  FakeAudio.made.length = 0;
  fontsLoad();
  await settle();
  runningOnce('F4');
  assert.equal(first.ready, false);
  assert.equal(first.raf, 0);
  Player.close();
  closedForGood();
});

test('closed while the pictures load: nothing of the scene starts once they come, and the next scene opens as usual', async () => {
  pictures.held = true;
  Player.open(scene('P1', 'cave'), SETTINGS);
  await settle();
  assert.ok(pictures.waiting.length > 0);
  const first = ctx.P;
  assert.equal(first.ready, false);
  Player.close();
  FakeAudio.made.length = 0;
  releasePictures();
  await settle();
  closedForGood();
  assert.equal(first.ready, false);
  assert.deepEqual(heard(), []);
  Player.open(scene('P2', 'dock'), SETTINGS);
  await settle();
  runningOnce('P2');
  Player.close();
  closedForGood();
});

test('another scene opened while the first waits for its pictures: only the second one starts, untouched by the first', async () => {
  pictures.held = true;
  Player.open(scene('P3', 'yard'), SETTINGS);
  await settle();
  const first = ctx.P;
  Player.close();
  Player.open(scene('P4', 'hall'), SETTINGS);
  FakeAudio.made.length = 0;
  releasePictures();
  await settle();
  runningOnce('P4');
  assert.equal(first.ready, false);
  assert.equal(first.raf, 0);
  run(1);
  assert.ok(ctx.P.t > 0);
  Player.close();
  closedForGood();
});

test('"Play again" pressed twice at the end: one scene runs, with nothing left of the first replay', async () => {
  Player.open(scene('R1'), SETTINGS);
  await settle();
  run(ctx.P.prep.total + 1);
  assert.equal(ctx.P.ended, true);
  assert.equal($('#sEnd').hidden, false);
  FakeAudio.made.length = 0;
  $('#eAgain').onclick();
  const first = ctx.P;
  $('#eAgain').onclick();
  await settle();
  runningOnce('R1');
  assert.notEqual(ctx.P, first);
  assert.equal(first.ready, false);
  assert.equal(first.raf, 0);
  assert.equal(ctx.P.ended, false);
  run(1);
  assert.ok(ctx.P.t > 0);
  assert.deepEqual(pending(), { frames: 1, timers: 1 });
  Player.close();
  closedForGood();
});

test('a replay asked for twice in a row while playing: one scene runs from the start', async () => {
  Player.open(scene('R2'), SETTINGS);
  await settle();
  run(1);
  FakeAudio.made.length = 0;
  Player.open(scene('R2'), SETTINGS, true);
  Player.open(scene('R2'), SETTINGS, true);
  await settle();
  runningOnce('R2');
  assert.equal(ctx.P.t, 0);
  Player.close();
  closedForGood();
});

test('a scene that cannot even be shown: the player closes with the reason, and a close after it does nothing more', t => {
  hush(t, 'error');
  // the notice stays for seconds on a timer
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const notices = $('#notices').children.length;
  // the reason as the error says it, quotes and angle brackets too: the notice is text, nothing escaped shows
  I18N.load({ en: { 'err.scene': 'The scene stopped: {0}' } });
  t.after(() => I18N.load({}, true));
  const odd = scene('B1');
  Object.defineProperty(odd, 'lines', { get() { throw new Error('the "lines" are <odd> & broken'); } });
  Player.open(odd, SETTINGS);
  closedForGood();
  assert.equal($('#notices').children.length, notices + 1);
  assert.match([...$('#notices').children].at(-1).textContent, /the "lines" are <odd> & broken/);
  Player.close();
  closedForGood();
});

test('a scene that cannot be set up after the fonts: the player closes with the reason instead of hanging on "Preparing"', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const errors = hush(t, 'error');
  const notices = $('#notices').children.length;
  // no lines: the first frame finds no line to draw
  const odd = { ...scene('B2'), bgs: [], lines: [] };
  Player.open(odd, SETTINGS);
  assert.equal(isOpen('player'), true);
  await flush();
  closedForGood();
  // Node 22.2 prints an ExperimentalWarning for mock timers once, through console.error
  assert.equal(errors.filter(line => !line.startsWith('(node:')).length, 1);
  assert.equal($('#notices').children.length, notices + 1);
  Player.close();
  closedForGood();
});

test('at the end the focus is on "Back to scenes": Enter closes the player and does not play the scene again', async () => {
  Player.open(scene('E1'), SETTINGS);
  await settle();
  run(ctx.P.prep.total + 1);
  assert.equal(ctx.P.ended, true);
  assert.equal(document.activeElement, $('#eBack'));
  FakeAudio.made.length = 0;
  press('Enter');
  await settle();
  closedForGood();
  assert.equal(startSounds(), 0);
});
