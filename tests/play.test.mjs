/* A scene played from start to end on the page in memory (fake-page.mjs): what is on the frame and what sounds
   after a click on the progress line and after a long step of time (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { $, FakeAudio, settle, run, inBackground, heard } from './fake-page.mjs';

const { Player } = await import('../js/player/index.js');
const { ctx } = await import('../js/player/ctx.js');
const { connect } = await import('../js/actions.js');

const UI = ['scene-start', 'bg-change', 'location-change', 'sprite-enter', 'note-open', 'page-turn'];
const DATA = {
  speakers: { kai: { name: 'Kai', plate: 'Kai' }, wren: { name: 'Wren', plate: 'Wren' } },
  hidden_names: [],
  party: { heroes: ['kai'], companions: [] },
  bg: { title: 'title.jpg', hall: 'hall.jpg', forest: 'forest.jpg', fin: 'fin.jpg' },
  sounds: { thud: ['thud.mp3'], zap: ['zap.mp3'], ...Object.fromEntries(UI.map(n => [n, [n + '.mp3']])) },
  shots: {},
  moments: { flash: { color: '#ffffff', sec: 0.2, sound: 'zap' } },
  synths: {},
  spaces: {},
  visual: {},
  rules: {},
};
// a title card, two lines in a hall, one in a forest, an outro picture
const SCENE = {
  id: 'S1', title: 'The hall', kind: 'scene', bgs: ['hall', 'forest'], sfx: {}, outside: {}, space: {}, vfx: {},
  opening: 'title', outcome: 'fin', voiced: 0, drawn: 4, fb: 0,
  lines: [
    { id: 'l1', who: 'kai', bg: 'hall', text: 'Hello there, friend.', cues: ['thud@0.9'] },
    { id: 'l2', who: 'narrator', bg: 'hall', text: 'The hall was quiet and cold.', cues: ['flash@0.5'] },
    { id: 'l3', who: 'wren', bg: 'forest', text: 'Goodbye now.' },
  ],
};

const ended = [];
connect({ sceneEnded: s => ended.push(s.id) });
Player.init(DATA, {});

/* The scene opened and ready to play; the sounds asked for so far are forgotten. */
async function opened() {
  Player.open(SCENE, { autoplay: true, lang: 'en', seen: {}, known_names: {} });
  await settle();
  FakeAudio.made.length = 0;
  return ctx.P;
}

/* A click on the progress line at the time t of the scene, and the frame after it. */
function seek(P, t) {
  FakeAudio.made.length = 0;
  $('#pLine').onclick({ clientX: t / P.prep.total * 1000 });
  run(0.1);
}

const shown = P => ({ picture: P.picKey.split('|')[1], title: P.onOpening, outro: P.outro, line: P.item.i });

test('a click on the progress line: the title card, a line, the outro, each with its own picture, from wherever it is made', async () => {
  const P = await opened();
  const p = P.prep;
  run(0.5);
  assert.deepEqual(shown(P), { picture: 'title', title: true, outro: false, line: 0 });
  seek(P, p.items[1].start + 0.1);
  assert.deepEqual(shown(P), { picture: 'hall', title: false, outro: false, line: 1 });
  seek(P, p.speechEnd + 0.5);
  assert.deepEqual(shown(P), { picture: 'fin', title: false, outro: true, line: 2 });
  // a click in the outro while it shows, and one after the end: the outro's picture stays, not the last line's
  seek(P, p.speechEnd + 1);
  assert.deepEqual(shown(P), { picture: 'fin', title: false, outro: true, line: 2 });
  run(p.total);
  seek(P, p.speechEnd + 0.5);
  assert.deepEqual(shown(P), { picture: 'fin', title: false, outro: true, line: 2 });
  // back to the title from the outro: the title card, not the first line's picture under it
  seek(P, 0.2);
  assert.deepEqual(shown(P), { picture: 'title', title: true, outro: false, line: 0 });
  // the title gives way to the first line in its time
  run(p.lead + 0.5);
  assert.deepEqual(shown(P), { picture: 'hall', title: false, outro: false, line: 0 });
  Player.close();
});

test('a jump to the title card or the outro sounds as one change of place at most: no character enters a frame that shows none', async () => {
  const P = await opened();
  const p = P.prep;
  run(p.lead + 0.5);
  // from the hall to the outro: the last line is in the forest, but only the outro's own change is heard
  seek(P, p.speechEnd + 0.5);
  assert.deepEqual(heard(), ['location-change.mp3']);
  seek(P, 0.2);
  assert.deepEqual(heard(), []);
  Player.close();
});

test('played through: every cue sounds once, the scene ends, and from the end card a click goes back into it', async () => {
  // only this scene's end counts: a test before may have played one to its end
  ended.length = 0;
  const P = await opened();
  run(P.prep.total + 1);
  assert.equal(heard().filter(x => x === 'thud.mp3').length, 1);
  assert.equal(heard().filter(x => x === 'zap.mp3').length, 1);
  assert.equal(P.ended, true);
  assert.deepEqual(ended, ['S1']);
  assert.equal($('#sEnd').hidden, false);
  seek(P, 0.2);
  assert.equal(P.ended, false);
  assert.equal($('#sEnd').hidden, true);
  assert.deepEqual(shown(P), { picture: 'title', title: true, outro: false, line: 0 });
  Player.close();
});

test('a step of time over two lines (a tab in the background): their cues still sound, each once', async () => {
  const P = await opened();
  const p = P.prep;
  run(p.lead + 0.2);
  FakeAudio.made.length = 0;
  // from the start of the first line into the third
  inBackground(p.items[2].start - P.t + 0.3);
  assert.equal(P.item.i, 2);
  assert.equal(heard().filter(x => x === 'thud.mp3').length, 1);
  assert.equal(heard().filter(x => x === 'zap.mp3').length, 1);
  Player.close();
});
