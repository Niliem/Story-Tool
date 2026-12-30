/* Scene sound: synthesized ambient layers with fades, one-shots and voice. */
import { media, clamp } from '../util.js';
import { ctx } from './ctx.js';
import { DEF_APP } from '../state.js';
import { rules, VOLUME } from '../data/rules.js';
import { makeSynth, playShot, spaceEcho, spaceWalls, spaceHum } from './synth.js';
import { segsOf, fadeGain } from './timeline.js';

// a 0–100 setting as a fraction; anything else takes the default
const level = (v, def) => (Number.isFinite(v) ? clamp(v / 100) : def / 100);
const amp = () => ({ voice: level(ctx.S.volVoice, DEF_APP.volVoice), fx: level(ctx.S.volFx, DEF_APP.volFx) });

/* A random file of the sound: seeded per scene, never the same twice in a row. */
function pickFile(name) {
  const P = ctx.P, files = ctx.data.sounds[name] || [];
  if (!files.length) return null;
  let i = Math.floor(P.rand() * files.length);
  if (files.length > 1 && P.picked[name] === i) i = (i + 1) % files.length;
  P.picked[name] = i;
  return media(files[i]);
}

export function playSound(name, volume = VOLUME.story) {
  const list = ctx.P.shots;
  const forget = a => {
    const k = list.indexOf(a);
    if (k >= 0) list.splice(k, 1);
  };
  const spec = (ctx.data.shots || {})[name];
  if (spec) {
    const ac = audioContext();
    if (!ac) return;
    const made = playShot(ac, spec, clamp(volume * amp().fx), () => forget(made));
    if (made) list.push(made);
    return;
  }
  const src = pickFile(name);
  if (!src) return;
  const a = new Audio(src);
  // a recording that fails never fires ended
  const drop = () => {
    forget(a);
    silence(a);
  };
  a.volume = clamp(volume * amp().fx);
  list.push(a);
  a.onended = () => forget(a);
  a.onerror = drop;
  a.play().catch(e => {
    // AbortError: interrupted by pause; it plays on when the scene resumes
    if (!e || e.name !== 'AbortError') drop();
  });
}

/* Silence the open scene's one-shots (after a jump). */
export function silenceShots() {
  const P = ctx.P;
  // a copy: a synth shot removes itself from the list when stopped
  [...P.shots].forEach(silence);
  P.shots.length = 0;
}

/* A background layer: a sound of the place (sound), a sound outside heard through the walls of a space (walls), or
   the echo or the hum of a space. Its key is the same on every background that has it, so it plays on across them. */
const layer = (kind, space, sound) => ({ key: [kind, space, sound].filter(Boolean).join(':'), kind, space, sound });

/* {air: [layer keys]} for every background in every weather the scene plays (build.js air), and every layer by its
   key. */
function layersOf(p) {
  const s = p.scene, spaces = ctx.data.spaces || {}, byAir = {}, all = new Map();
  for (const air of Object.keys(s.sfx || {})) {
    const space = (s.space || {})[air];
    const inside = space && spaces[space];
    const here = [
      ...((s.sfx || {})[air] || []).map(n => layer('sound', null, n)),
      ...(inside ? ((s.outside || {})[air] || []).map(n => layer('walls', space, n)) : []),
      ...(inside ? [layer('echo', space), layer('hum', space)] : []),
    ];
    for (const x of here) all.set(x.key, x);
    byAir[air] = here.map(x => x.key);
  }
  return { byAir, all };
}

export function buildAmbient(p) {
  const { byAir, all } = layersOf(p);
  p.segs = segsOf(p, byAir);
  p.layers = all;
  p.amb = {};
  const synths = ctx.data.synths || {}, spaces = ctx.data.spaces || {};
  const keys = new Set(p.segs.flatMap(s => s.names));
  if (!keys.size) return;
  const ac = audioContext();
  if (!ac) return;
  // the bus feeds the output and every space's echo
  const bus = ac.createGain();
  bus.connect(ac.destination);
  const walls = {};
  for (const key of keys) {
    const x = all.get(key);
    let made = null;
    if (x.kind === 'echo') {
      made = spaceEcho(ac, spaces[x.space], ac.destination);
      bus.connect(made.in);
    } else if (x.kind === 'hum') {
      made = spaceHum(ac, spaces[x.space], bus);
    } else {
      const out = x.kind === 'walls' ? (walls[x.space] ??= spaceWalls(ac, spaces[x.space], bus)) : bus;
      made = synths[x.sound] ? makeSynth(ac, synths[x.sound], out) : null;
    }
    if (made) p.amb[key] = made;
  }
}

export function updateAmbient(p, t) {
  const a = amp();
  const kind = key => p.layers.get(key).kind;
  const fades = {};
  // how many layers sound now: one that fades counts as its part, so the volume of the others does not jump between
  // places; echo and hum do not count, nor does a sound that has no synth
  let layers = 0;
  for (const name of Object.keys(p.amb)) {
    fades[name] = fadeGain(p, p.segs, name, t);
    if (kind(name) === 'sound' || kind(name) === 'walls') layers += fades[name];
  }
  // more layers, quieter each
  const layerGain = Math.pow(10, (rules(ctx.R).layerGainDb * (Math.max(1, layers) - 1)) / 20);
  for (const [name, au] of Object.entries(p.amb)) {
    if (kind(name) === 'echo') {
      au.weight = ctx.P.playing ? Math.sin(fades[name] * Math.PI / 2) : 0;
      continue;
    }
    // equal-power crossfade
    const g = Math.sin(fades[name] * Math.PI / 2) * VOLUME.layer * a.fx * layerGain;
    au.volume = clamp(g);
    if (g > 0.001 && ctx.P.playing && au.paused) au.play().catch(() => {});
    else if ((g <= 0.001 || !ctx.P.playing) && !au.paused) au.pause();
  }
}

/* Voice: recordings are loaded ahead: one started before it is decoded loses its first sound. An output that sleeps in
   silence wakes late and clips it too; keepAwake prevents that. */

function voiceEl(it) {
  const P = ctx.P;
  let a = P.vcache.get(it.i);
  if (!a) {
    a = new Audio();
    a.preload = 'auto';
    a.src = media(it.l.voice);
    a.load();
    P.vcache.set(it.i, a);
  }
  return a;
}

export function preloadVoices(from) {
  const P = ctx.P;
  // the last line loaded ahead
  let upto = from;
  for (let k = from, n = 0; k < P.items.length && n < 3; k++) {
    if (P.items[k].l.voice) {
      voiceEl(P.items[k]);
      upto = k;
      n++;
    }
  }
  // drop voices behind and those beyond the window after a jump back; enterLine (index.js) has stopped the playing
  // voice already
  for (const [i, a] of P.vcache) {
    if (i < from - 1 || i > upto) {
      silence(a);
      P.vcache.delete(i);
    }
  }
}

// a recording is started from its beginning unless the line is at least this far in, s
const VOICE_SEEK_FROM = 0.15;

export function startVoice(it, at) {
  const a = voiceEl(it);
  a.volume = clamp(amp().voice);
  // a line's start is noticed a frame late: seeking by that much would clip the first sound. A recording cut by a jump
  // is kept loaded where it stopped (preloadVoices), so it is put back to its start all the same
  const to = at > VOICE_SEEK_FROM ? at : 0;
  if (a.currentTime !== to) {
    try {
      a.currentTime = to;
    } catch (e) {
      // not seekable yet: start from the beginning
    }
  }
  a.play().catch(() => {});
  ctx.P.voice = a;
}

export function clearVoice() {
  if (ctx.P.voice) {
    ctx.P.voice.pause();
    ctx.P.voice = null;
  }
}

/* One audio context per scene, closed with it (closeAudio); null without an audio output: the scene then plays
   without synthesized sound. */
function audioContext() {
  const P = ctx.P;
  try {
    P.audio ??= new AudioContext();
  } catch (e) {
    return null;
  }
  return P.audio;
}

/* Create or resume the audio context. Call inside user gestures: browsers start contexts suspended and resume them
   only there. Safari also stops one as interrupted (a call, a locked screen, another app's sound). */
export function wakeAudio() {
  const ac = audioContext();
  if (ac && ac.state !== 'running' && ac.state !== 'closed') ac.resume().catch(() => {});
}

/* An inaudible tone that keeps the audio output from sleeping. */
export function keepAwake() {
  const ac = audioContext();
  if (!ac) return;
  try {
    const o = ac.createOscillator();
    const g = ac.createGain();
    g.gain.value = 0.0002;
    o.frequency.value = 40;
    o.connect(g).connect(ac.destination);
    o.start();
  } catch (e) {
    // no audio output: the scene plays all the same
  }
}

export function closeAudio() {
  const P = ctx.P;
  try {
    if (P.audio) {
      P.audio.close();
      P.audio = null;
    }
  } catch (e) {
    // left to the browser
  }
}

/* Stop a recording or a synth layer and release its file. */
export function silence(a) {
  try {
    if (a.stop) {
      a.stop();
      return;
    }
    a.onended = null;
    a.onloadedmetadata = null;
    a.onerror = null;
    a.pause();
    // src = '' would fire an error for an empty URL
    a.removeAttribute('src');
    a.load();
  } catch (e) {
    // already released
  }
}
