/* The player's sound without a browser: synthesized layers, spaces, one-off sounds, the audio output, on a stand-in
   audio output and a stand-in recording (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { playSound, silenceShots, wakeAudio, keepAwake, closeAudio, buildAmbient, updateAmbient, startVoice, clearVoice } from '../js/player/sound.js';
import { makeSynth, playShot, spaceEcho, spaceWalls, spaceHum } from '../js/player/synth.js';
import { ctx, sceneState } from '../js/player/ctx.js';
import { lineCues, lateCues, voiceWaits } from '../js/player/index.js';

/* A stand-in AudioContext whose nodes connect and schedule nothing. made: every node in order; targets: setTargetAtTime
   calls; resumed, closed: call counts; shut: when true, disconnecting a node throws, as a closed output may. */
function fakeAudioContext(state = 'running') {
  const ac = { state, sampleRate: 100, currentTime: 0, made: [], targets: 0, resumed: 0, closed: 0, shut: false };
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    // the value last aimed at: what is heard once the ramp is over
    setTargetAtTime(v) {
      ac.targets++;
      this.target = v;
    },
  });
  const node = () => {
    const n = {
      gain: param(), frequency: param(), Q: param(), pan: param(), delayTime: param(), playbackRate: param(), onended: null,
      connect: to => to,
      disconnect() {
        if (ac.shut) throw new Error('the audio output is closed');
      },
      start() {},
      stop() {},
    };
    ac.made.push(n);
    return n;
  };
  ac.destination = node();
  ac.createBuffer = (channels, length) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, getChannelData: ch => data[ch] };
  };
  const makers = ['createBufferSource', 'createGain', 'createBiquadFilter', 'createOscillator', 'createStereoPanner', 'createDelay', 'createConvolver'];
  for (const make of makers) ac[make] = node;
  ac.resume = () => {
    ac.resumed++;
    ac.state = 'running';
    return Promise.resolve();
  };
  ac.close = () => {
    ac.closed++;
    return Promise.resolve();
  };
  return ac;
}

/* Run fn(waiting, wait) with the timers counted: waiting is the set of timers made and not yet run or cancelled;
   wait(ms) is a pause that is not counted. fn may be async: then the result is a promise of waiting. */
function countingTimers(fn) {
  const waiting = new Set();
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  const restore = () => {
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
  };
  globalThis.setTimeout = (run, ms) => {
    const id = set(() => {
      waiting.delete(id);
      run();
    }, ms);
    waiting.add(id);
    return id;
  };
  globalThis.clearTimeout = id => {
    waiting.delete(id);
    clear(id);
  };
  let result;
  try {
    result = fn(waiting, ms => new Promise(res => set(res, ms)));
  } catch (e) {
    restore();
    throw e;
  }
  if (result && typeof result.then === 'function') return result.finally(restore).then(() => waiting);
  restore();
  return waiting;
}

const WIND = {
  synth: 'wind', level: 1, tone: 400, tone_range: 0.5, gust: 0.5, gust_sec: 4, hiss: 0.2, howl: 0.3, howl_pitch: 600,
  howl_sharp: 8, howl_range: 0.3, flap: 1, flap_tone: 300,
};
const ROOM = { synth: 'room', level: 1, tone: 300, draft: 0.5, draft_sec: 5, creaks: 4, creak_pitch: 500, creak_level: 0.5 };

test('a synthesized layer that is stopped leaves no timer behind, the second snap of cloth included', () => {
  const random = Math.random;
  // every chance is taken: the cloth always snaps twice
  Math.random = () => 0.1;
  let waiting;
  try {
    waiting = countingTimers(now => {
      const layer = makeSynth(fakeAudioContext(), WIND);
      layer.play();
      // the gust, the two voices of the howl, the cloth, and the cloth's second snap
      assert.equal(now.size, 5);
      layer.stop();
    });
  } finally {
    Math.random = random;
  }
  assert.equal(waiting.size, 0);
});

test('the windy sounds of a scene share one wind: it blows while one of them plays, and stops with the last', () => {
  const waiting = countingTimers(now => {
    const ac = fakeAudioContext();
    const a = makeSynth(ac, { ...WIND, flap: 0, howl: 0 });
    const b = makeSynth(ac, { ...WIND, flap: 0, howl: 0 });
    a.play();
    const one = now.size;
    b.play();
    // the second wind adds its own drifts of the howl, not a second gust
    assert.equal(now.size, one + 2);
    a.stop();
    assert.ok(now.size > 0);
    b.stop();
  });
  assert.equal(waiting.size, 0);
});

test('a layer that only follows the wind does not make it gust more often', () => {
  const random = Math.random;
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  const timers = [];
  // no timer runs by itself; each wait is exactly its middle value
  Math.random = () => 0.5;
  globalThis.setTimeout = (run, ms) => timers.push({ run, ms });
  globalThis.clearTimeout = () => {};
  try {
    const ac = fakeAudioContext();
    const wind = makeSynth(ac, { ...WIND, gust_sec: 6, flap: 0, howl: 0 });
    const room = makeSynth(ac, ROOM);
    wind.play();
    const gust = timers.find(x => x.ms === 6000);
    assert.ok(gust, 'the wind gusts every 6 s');
    room.play();
    timers.length = 0;
    gust.run();
    assert.ok(timers.some(x => x.ms === 6000));
    wind.stop();
    room.stop();
    // alone, the room hears the wind at the usual pace
    timers.length = 0;
    const alone = makeSynth(fakeAudioContext(), ROOM);
    alone.play();
    assert.ok(timers.some(x => x.ms === 2500));
    alone.stop();
  } finally {
    Math.random = random;
    globalThis.setTimeout = set;
    globalThis.clearTimeout = clear;
  }
});

test('a silent layer keeps no timer running, and goes on when it plays again', async () => {
  await countingTimers(async (waiting, wait) => {
    // the shortest waits there are: a draft every 20 ms, no creaks
    const layer = makeSynth(fakeAudioContext(), { ...ROOM, draft_sec: 0.001, creaks: 0 });
    layer.play();
    assert.ok(waiting.size > 0);
    layer.pause();
    await wait(120);
    assert.equal(waiting.size, 0);
    layer.play();
    assert.ok(waiting.size > 0);
    layer.stop();
    assert.equal(waiting.size, 0);
  });
});

test('the volume of a synthesized layer set again to the same value schedules nothing', () => {
  const ac = fakeAudioContext();
  const layer = makeSynth(ac, WIND);
  layer.volume = 0.5;
  assert.equal(ac.targets, 1);
  for (let k = 0; k < 60; k++) layer.volume = 0.5;
  assert.equal(ac.targets, 1);
  layer.volume = 0.25;
  assert.equal(ac.targets, 2);
  assert.equal(layer.volume, 0.25);
  layer.stop();
});

test('a creak of wood that ends after the audio output is closed lets go without an error', () => {
  const ac = fakeAudioContext();
  const layer = makeSynth(ac, ROOM);
  layer.play();
  const ending = ac.made.filter(n => n.onended);
  assert.ok(ending.length > 0);
  layer.stop();
  ac.shut = true;
  for (const n of ending) assert.doesNotThrow(() => n.onended());
});

const CAVE = { reverb: 0.5, reverb_sec: 3, damp: 0.6, walls: 0.1, walls_tone: 250, hum: 0.3, hum_tone: 120 };

test('the echo of a space: as loud as a short sound, dying away, its high tones first; heard as much as its weight says', () => {
  const ac = fakeAudioContext();
  ac.sampleRate = 2000;
  const echo = spaceEcho(ac, CAVE, ac.destination);
  const conv = ac.made.find(n => n.buffer);
  const d = conv.buffer.getChannelData(0);
  // it starts a moment after the sound, its energy is that of the sound, and its end is far quieter than its start
  assert.equal(d[0], 0);
  assert.ok(Math.abs(d.reduce((e, x) => e + x * x, 0) - 1) < 1e-6);
  const loud = part => Math.sqrt(part.reduce((e, x) => e + x * x, 0) / part.length);
  assert.ok(loud(d.slice(-200)) < loud(d.slice(30, 230)) / 100);
  // the same settings make the same echo once
  spaceEcho(ac, { ...CAVE }, ac.destination);
  assert.equal(ac.made.filter(n => n.buffer).map(n => n.buffer).filter(b => b === conv.buffer).length, 2);
  echo.weight = 0.5;
  assert.equal(ac.targets, 1);
  // half its weight: half the space's reverb level goes into the echo
  assert.equal(echo.in.gain.target, 0.5 * CAVE.reverb);
  echo.weight = 0.5;
  assert.equal(ac.targets, 1);
  echo.weight = 1;
  assert.equal(echo.in.gain.target, CAVE.reverb);
  echo.stop();
});

test('the walls of a space let the weather through quieter and duller; a space without its own sound has no hum', () => {
  const ac = fakeAudioContext();
  const into = spaceWalls(ac, CAVE, ac.destination);
  assert.equal(into.frequency.value, 250);
  assert.ok(ac.made.some(n => n.gain.value === 0.1));
  assert.equal(spaceHum(ac, { ...CAVE, hum: 0 }, ac.destination), null);
  // the hum: a low sound at its tone, as loud as its level says, silent once stopped
  const heard = hum => {
    const made = ac.made.length;
    const layer = spaceHum(ac, hum, ac.destination);
    const mine = ac.made.slice(made);
    assert.ok(mine.some(n => n.type === 'lowpass' && n.frequency.value === hum.hum_tone));
    layer.play();
    layer.volume = 1;
    const loud = mine.find(n => n.gain.target > 0).gain.target;
    layer.pause();
    assert.equal(mine.filter(n => n.gain.target > 0).length, 0);
    layer.stop();
    return loud;
  };
  const quiet = heard(CAVE);
  assert.ok(Math.abs(heard({ ...CAVE, hum: 0.6 }) - 2 * quiet) < 1e-9);
});

/* A stand-in for the browser's Audio: play() ends as FakeAudio.result says. */
class FakeAudio {
  static made = [];

  static result = () => Promise.resolve();

  constructor(src) {
    this.src = src;
    this.paused = true;
    this.released = false;
    FakeAudio.made.push(this);
  }

  play() {
    this.paused = false;
    return FakeAudio.result();
  }

  pause() {
    this.paused = true;
  }

  removeAttribute() {
    this.released = true;
  }

  load() {}
}

/* Run fn(P, outputs) with an open scene whose sounds are a recording (thud) and a synthesized one-shot (drum), on
   stand-in audio; outputs are the audio outputs made, each starting in the given state. */
async function withScene(fn, state = 'running') {
  const outputs = [];
  globalThis.Audio = FakeAudio;
  globalThis.AudioContext = function () {
    const ac = fakeAudioContext(state);
    outputs.push(ac);
    return ac;
  };
  FakeAudio.made = [];
  FakeAudio.result = () => Promise.resolve();
  const before = { data: ctx.data, S: ctx.S, P: ctx.P };
  ctx.data = {
    sounds: { thud: ['m/sfx/thud.mp3'] },
    shots: { drum: { synth: 'hit', level: 1, pitch: 60, drop: 0.5, ring: 1, thump: 1 } },
  };
  ctx.S = {};
  ctx.P = { ...sceneState({ id: 'S-1' }), rand: () => 0 };
  try {
    await fn(ctx.P, outputs);
  } finally {
    // stop synthesized sounds still waiting to end: no timer outlives the test
    silenceShots();
    Object.assign(ctx, before);
    delete globalThis.Audio;
    delete globalThis.AudioContext;
  }
}

// lets pending promise callbacks run
const settled = () => new Promise(res => setImmediate(res));

test('inside, the weather is a layer heard through the walls, with the echo and the hush of the place as layers too', async () => {
  await withScene(async P => {
    ctx.data.synths = { gale: WIND, creaks: ROOM };
    ctx.data.spaces = { cave: CAVE };
    const items = [{ bg: 'yard', start: 3, end: 10 }, { bg: 'hall', start: 10, end: 20 }];
    const scene = {
      bgs: ['yard', 'hall'], sfx: { yard: ['gale'], hall: ['creaks'] }, outside: { yard: [], hall: ['gale'] },
      space: { yard: null, hall: 'cave' },
    };
    const p = { lead: 3, tail: 3, total: 23, items, scene };
    buildAmbient(p);
    assert.deepEqual(Object.keys(p.amb).sort(), ['echo:cave', 'hum:cave', 'sound:creaks', 'sound:gale', 'walls:cave:gale']);
    assert.deepEqual(p.segs.map(s => s.names), [['sound:gale'], ['sound:creaks', 'walls:cave:gale', 'echo:cave', 'hum:cave']]);
    // in the yard the wind is heard as it is; in the hall through the walls, and the echo of the cave is up
    P.playing = true;
    updateAmbient(p, 5);
    assert.ok(p.amb['sound:gale'].volume > 0 && p.amb['walls:cave:gale'].volume === 0 && p.amb['echo:cave'].weight === 0);
    updateAmbient(p, 15);
    assert.ok(p.amb['sound:gale'].volume === 0 && p.amb['walls:cave:gale'].volume > 0 && p.amb['echo:cave'].weight === 1);
    for (const a of Object.values(p.amb)) a.stop();
  });
});

test('a sound of the place that has no synth does not make the others quieter, and a fading one counts as its part', async () => {
  await withScene(async P => {
    const rules0 = ctx.R;
    ctx.data.synths = { gale: WIND, creaks: ROOM };
    ctx.data.spaces = {};
    ctx.R = {};
    P.playing = true;
    const made = sfx => {
      const items = [{ bg: 'yard', start: 3, end: 10 }, { bg: 'hall', start: 10, end: 20 }];
      const p = { lead: 3, tail: 3, total: 23, items, scene: { bgs: ['yard', 'hall'], sfx } };
      buildAmbient(p);
      return p;
    };
    const one = made({ yard: ['gale'], hall: [] });
    const missing = made({ yard: ['gale', 'unknown'], hall: [] });
    const two = made({ yard: ['gale', 'creaks'], hall: [] });
    const gale = (p, t) => {
      updateAmbient(p, t);
      return p.amb['sound:gale'].volume;
    };
    try {
      assert.ok(gale(one, 5) > 0);
      assert.equal(gale(missing, 5), gale(one, 5));
      assert.ok(gale(two, 5) < gale(one, 5));
      // while both fade out, each is less than a full layer: no step in the volume
      const ratio = t => gale(two, t) / gale(one, t);
      assert.ok(ratio(8.5) > ratio(5) && ratio(8.5) <= 1);
    } finally {
      ctx.R = rules0;
      for (const p of [one, missing, two]) for (const a of Object.values(p.amb)) a.stop();
    }
  });
});

test('a one-off of a line passed by a jump is not played; one passed by a long step of a background tab is', async () => {
  await withScene(async P => {
    ctx.data.moments = {};
    const it = { i: 0, start: 10, end: 20, l: { cues: ['thud@0.5'] } };
    const p = { hold: 0 };
    P.items = [it];
    // the sound is due at 15 s; the frame before was at 14 s, this one comes 4 s later
    lineCues(p, it, 14);
    assert.equal(FakeAudio.made.length, 0);
    lineCues(p, it, 18);
    assert.equal(FakeAudio.made.length, 1);
    lineCues(p, it, 19);
    assert.equal(FakeAudio.made.length, 1);
    // the same line entered again by a jump to 17 s
    P.fired = new Set();
    P.jumped = 17;
    lineCues(p, it, 18);
    assert.equal(FakeAudio.made.length, 1);
  });
});

test('the scene waits for a recording that is still loading, but not longer than three seconds a line', () => {
  const P = { voice: null, waited: 0 };
  assert.equal(voiceWaits(P, 0.1), false);
  P.voice = { readyState: 1, ended: false, error: null };
  assert.equal(voiceWaits(P, 1), true);
  assert.equal(voiceWaits(P, 1), true);
  assert.equal(voiceWaits(P, 1), true);
  assert.equal(voiceWaits(P, 1), false);
  // loaded, failed or over: nothing to wait for
  for (const voice of [{ readyState: 4 }, { readyState: 0, error: {} }, { readyState: 2, ended: true }]) {
    assert.equal(voiceWaits({ voice, waited: 0 }, 1), false);
  }
});

test('leaving a line silences every one-shot sound: a recording after a synthesized one too', async () => {
  await withScene(async P => {
    playSound('drum');
    playSound('thud');
    playSound('drum');
    playSound('thud');
    assert.equal(P.shots.length, 4);
    const synths = [P.shots[0], P.shots[2]];
    silenceShots();
    assert.equal(P.shots.length, 0);
    assert.ok(synths.every(s => s.ended));
    assert.equal(FakeAudio.made.length, 2);
    for (const a of FakeAudio.made) assert.ok(a.paused && a.released, 'the recording still plays');
  });
});

test('a recorded one-shot that ends, fails to load or cannot play leaves the list and lets go of its file', async () => {
  await withScene(async P => {
    // played to its end
    playSound('thud');
    FakeAudio.made[0].onended();
    assert.equal(P.shots.length, 0);
    // the file cannot be loaded
    playSound('thud');
    const broken = FakeAudio.made[1];
    broken.onerror();
    assert.equal(P.shots.length, 0);
    assert.ok(broken.released);
    // the browser refuses to play it
    FakeAudio.result = () => Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
    playSound('thud');
    await settled();
    assert.equal(P.shots.length, 0);
    assert.ok(FakeAudio.made[2].released);
    // a start interrupted by pause is kept: it plays on when the scene resumes
    FakeAudio.result = () => Promise.reject(Object.assign(new Error('interrupted'), { name: 'AbortError' }));
    playSound('thud');
    await settled();
    assert.deepEqual(P.shots, [FakeAudio.made[3]]);
    assert.ok(!FakeAudio.made[3].released);
  });
});

test('the audio output of a scene is made once and woken when it sleeps', async () => {
  await withScene(async (P, outputs) => {
    wakeAudio();
    assert.equal(outputs.length, 1);
    assert.equal(P.audio, outputs[0]);
    assert.equal(outputs[0].resumed, 1);
    // running: nothing more is done and no second output is made
    wakeAudio();
    playSound('drum');
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0].resumed, 1);
  }, 'suspended');
  // Safari's interrupted state (a call, a locked screen) is woken too
  await withScene(async (P, outputs) => {
    wakeAudio();
    assert.equal(outputs[0].resumed, 1);
  }, 'interrupted');
  // a browser without an audio output: the scene plays all the same, without the synthesized sounds
  await withScene(async P => {
    globalThis.AudioContext = function () {
      throw new Error('no audio output');
    };
    ctx.data.synths = { gale: WIND };
    assert.doesNotThrow(wakeAudio);
    assert.doesNotThrow(keepAwake);
    assert.equal(P.audio, null);
    const p = { lead: 3, tail: 3, total: 13, items: [{ bg: 'yard', start: 3, end: 10 }], scene: { sfx: { yard: ['gale'] } } };
    assert.doesNotThrow(() => buildAmbient(p));
    assert.deepEqual(p.amb, {});
    assert.doesNotThrow(() => updateAmbient(p, 5));
    assert.doesNotThrow(() => playSound('drum'));
    playSound('thud');
    assert.equal(P.shots.length, 1);
  });
});

test('the tone that keeps the output awake plays on the audio output of the scene, which is closed with it', async () => {
  await withScene(async (P, outputs) => {
    keepAwake();
    assert.equal(outputs.length, 1);
    assert.equal(P.audio, outputs[0]);
    // the tone and its volume, wired to the output
    assert.equal(outputs[0].made.length, 3);
    playSound('drum');
    assert.equal(outputs.length, 1);
    closeAudio();
    assert.equal(outputs[0].closed, 1);
    assert.equal(P.audio, null);
    // a scene closed before any sound was made has nothing to close
    assert.doesNotThrow(closeAudio);
    assert.equal(outputs.length, 1);
  });
});

test('a recording cut by a jump starts from its beginning when its line is entered again, not from where it stopped', async () => {
  await withScene(async P => {
    const it = { i: 0, l: { voice: 'm/voices/a-1_narr_01.mp3' } };
    // the line's start is noticed a frame late
    startVoice(it, 0.016);
    const a = P.voice;
    assert.equal(a.currentTime, 0);
    // four seconds in, a jump: the recording stays loaded where it was cut
    a.currentTime = 4;
    clearVoice();
    assert.equal(P.voice, null);
    startVoice(it, 0.016);
    assert.equal(P.voice, a);
    assert.equal(a.currentTime, 0);
    // resumed in the middle of the line (a pause in a background tab): from there
    clearVoice();
    startVoice(it, 2.5);
    assert.equal(a.currentTime, 2.5);
  });
});

test('the same cue twice in a line plays twice; the flash of a cue a jump passed is not shown', async () => {
  await withScene(async P => {
    ctx.data.moments = { flash: { color: '#ffffff', sec: 0.2, sound: 'thud' } };
    const prev = { i: 0, start: 0, end: 10, l: { cues: ['flash@0.95'] } };
    const it = { i: 1, start: 10, end: 20, l: { cues: ['thud@0.2', 'thud@0.2'] } };
    const p = { hold: 0 };
    P.items = [prev, it];
    // time ran on from the line before: the tail of its flash is still seen
    assert.ok(lineCues(p, it, 10.1).flash > 0);
    // the line was jumped to: nothing of the line before is shown
    P.jumped = 10;
    assert.equal(lineCues(p, it, 10.1).flash, 0);
    assert.equal(FakeAudio.made.length, 0);
    lineCues(p, it, 12.5);
    assert.equal(FakeAudio.made.length, 2);
    lineCues(p, it, 13);
    assert.equal(FakeAudio.made.length, 2);
  });
});

test('cues a long step of time went over sound when the next line is entered; not after a jump, not twice', async () => {
  await withScene(async P => {
    const old = { i: 0, start: 0, end: 10, l: { cues: ['thud@0.2', 'thud@0.8'] } };
    const next = { i: 1, start: 10, end: 20, l: { cues: ['thud@0.5'] } };
    const third = { i: 2, start: 20, end: 30, l: {} };
    P.prep = { hold: 0 };
    P.items = [old, next, third];
    P.item = old;
    // the first one sounded in its time, then a background tab stepped over the rest of the line
    P.fired = new Set([0]);
    lateCues(next);
    assert.equal(FakeAudio.made.length, 1);
    // the line was jumped to past its cues, or left by a jump forward: silence
    P.fired = new Set();
    P.jumped = 9;
    lateCues(next);
    assert.equal(FakeAudio.made.length, 1);
    // back to a line: nothing of the line left is played
    P.jumped = 0;
    P.item = next;
    lateCues(old);
    assert.equal(FakeAudio.made.length, 1);
    // a step over a whole line: what was left of the first line, and the cue of the line stepped over
    P.item = old;
    P.fired = new Set([0]);
    lateCues(third);
    assert.equal(FakeAudio.made.length, 3);
  });
});

test('a cue at the end of a line with no hold after it sounds inside the line; its flash fades while manual mode waits', async () => {
  await withScene(async P => {
    ctx.data.moments = { flash: { color: '#ffffff', sec: 0.5, sound: 'thud' } };
    const it = { i: 0, start: 0, end: 10, l: { cues: ['flash@1'] } };
    const p = { hold: 0 };
    P.items = [it];
    // where manual mode parks the time: a millisecond before the end
    assert.equal(lineCues(p, it, 9.999).flash, 1);
    assert.equal(FakeAudio.made.length, 1);
    // time stands there, the flash does not
    P.stood = 1.5;
    const fading = lineCues(p, it, 9.999).flash;
    assert.ok(fading > 0 && fading < 1, String(fading));
    P.stood = 20;
    assert.equal(lineCues(p, it, 9.999).flash, 0);
  });
});

test('a synth or one-off sound of an unknown kind is none, also a kind every object has (toString, constructor)', () => {
  for (const synth of ['thunder', 'toString', 'constructor', '__proto__']) {
    assert.equal(makeSynth(fakeAudioContext(), { ...WIND, synth }), null, synth);
    assert.equal(playShot(fakeAudioContext(), { synth, level: 1 }, 1, () => {}), null, synth);
  }
});
