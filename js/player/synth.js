/* Synthesized sound: ambient layers, space echo, walls and hum, one-offs; the settings and their ranges are in
   rules.js (SYNTHS, SPACES, SHOTS), what each one does in tools/schemas.mjs (the editor hints). An ambient layer is
   driven by sound.js through volume, paused, play(), pause() and stop(). Events are random every time; the windy
   layers of a scene share one wind (gustOf). The sounds page (tools/sounds.mjs, /sounds on the local server) embeds
   this file as it is. */

// level 1 of a synth: its loudness at the full layer volume
const SYNTH_GAIN = 2.6;
// long enough that the noise loop is not heard under the filters
const NOISE_SEC = 10;

const rand = (a, b) => a + Math.random() * (b - a);
/* The buffers below are made once per sample rate and kept for the page: a buffer is not bound to the audio context
   that made it, and every scene has its own context, so a scene after the first costs nothing. */
// noise buffer by sample rate
const noises = new Map();

/* Pink noise, different in each ear (Paul Kellet's filter of white noise). */
function noiseBuffer(ac) {
  if (noises.has(ac.sampleRate)) return noises.get(ac.sampleRate);
  const buffer = ac.createBuffer(2, ac.sampleRate * NOISE_SEC, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < d.length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  }
  noises.set(ac.sampleRate, buffer);
  return buffer;
}

/* A filtered noise burst at time at. Returns {source, last}: the node that ends, and the end of its chain. */
function noiseAt(ac, out, at, { type, freq, q = 1, len, gain: level, attack = 0.004 }) {
  const b = ac.createBufferSource();
  b.buffer = noiseBuffer(ac);
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + len);
  b.connect(f).connect(g).connect(out);
  b.start(at, rand(0, NOISE_SEC - 1), attack + len + 0.05);
  return { source: b, last: g };
}

/* A tone gliding from freq to end, dying over len. Returns {source, last} as noiseAt does. */
function toneAt(ac, out, at, { freq, end, glide, len, gain: level, type = 'sine' }) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, end), at + glide);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + len + 0.05);
  return { source: o, last: g };
}

// slow noise by sample rate: a new random point (-1…1) SLOW_HZ times a second
const slows = new Map();
const SLOW_HZ = 40;
const SLOW_SEC = 30;

/* Smooth random modulation (cosine between points); playbackRate sets its speed (tremble). */
function slowBuffer(ac) {
  if (slows.has(ac.sampleRate)) return slows.get(ac.sampleRate);
  const step = Math.max(1, Math.round(ac.sampleRate / SLOW_HZ));
  // whole steps, so the last point meets the first where the loop wraps
  const n = step * Math.round((ac.sampleRate * SLOW_SEC) / step);
  const buffer = ac.createBuffer(1, n, ac.sampleRate);
  const d = buffer.getChannelData(0);
  const points = Array.from({ length: Math.ceil(n / step) + 1 }, () => Math.random() * 2 - 1);
  // a seamless loop
  points[points.length - 1] = points[0];
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / step), x = (i % step) / step;
    const w = (1 - Math.cos(x * Math.PI)) / 2;
    d[i] = points[k] * (1 - w) + points[k + 1] * w;
  }
  slows.set(ac.sampleRate, buffer);
  return buffer;
}

/* A synth layer into out (default: the output); build(kit) wires its nodes into kit.out. The kit:
     ac, s (settings), out, src (looping noise); filter(), gain(), osc() (starts with the layer)
     tremble(param, depth, hz)  param wanders ±depth about hz times a second, in the audio graph (no timer)
     every(wait, fn)            fn now and then every wait() seconds while playing
     events(rate, fn, cluster)  fn(k) at random (Poisson), about rate per second, at most EVENTS_MAX per EVENTS_SEC;
                                with probability cluster an event starts a quick series (k: index in it)
     gusts(fn, sets), force()   fn(force) on every gust of the shared wind; force() is its strength now (0…1);
                                sets false: the layer only follows the wind and has no say in how often it gusts
     after(sec, fn)             fn once, unless the layer stops first
     once(node, last)           disconnect last when node ends
     burst({...}), blip({...})  a noise burst or a gliding tone, each at a random place between left and right */
function layer(ac, s, build, out) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac);
  src.loop = true;
  const master = ac.createGain();
  master.gain.value = 0;
  master.connect(out);

  let alive = true;
  let started = false;
  let playing = false;
  let volume = 0;
  const timers = new Set();
  const oscillators = [];
  const loops = [];
  // the loops that stopped while the layer was silent, to go on when it plays again
  const parked = [];
  let gust = null;
  let onGust = null;
  let setsGusts = true;

  const filter = (type, freq, q = 0.7) => {
    const f = ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  };
  const gain = (value = 1) => {
    const g = ac.createGain();
    g.gain.value = value;
    return g;
  };
  const osc = (type, freq) => {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    oscillators.push(o);
    return o;
  };
  const tremble = (param, depth, hz) => {
    const b = ac.createBufferSource();
    b.buffer = slowBuffer(ac);
    b.loop = true;
    b.playbackRate.value = hz / SLOW_HZ;
    const g = gain(depth);
    b.connect(g).connect(param);
    // a random offset so tremblings differ
    oscillators.push({ start: () => b.start(0, rand(0, SLOW_SEC)), stop: () => b.stop() });
  };
  // timers are kept so stop() cancels them all
  const after = (sec, fn) => {
    const id = setTimeout(() => {
      timers.delete(id);
      if (alive) fn();
    }, sec * 1000);
    timers.add(id);
  };
  const every = (wait, fn) => {
    loops.push(() => {
      const tick = () => {
        if (!alive) return;
        // a silent layer keeps no timer running
        if (!playing) {
          parked.push(tick);
          return;
        }
        fn();
        after(Math.max(0.02, wait()), tick);
      };
      tick();
    });
  };
  const lately = [];
  const allowed = () => {
    const now = ac.currentTime;
    while (lately.length && lately[0] < now - EVENTS_SEC) lately.shift();
    if (lately.length >= EVENTS_MAX) return false;
    lately.push(now);
    return true;
  };
  const events = (rate, fn, cluster = 0) => {
    if (!(rate > 0)) return;
    loops.push(() => {
      const wait = () => after(Math.max(0.02, -Math.log(1 - Math.random()) / rate), tick);
      const tick = () => {
        if (!alive) return;
        if (!playing) {
          parked.push(wait);
          return;
        }
        if (allowed()) {
          fn(0);
          if (Math.random() < cluster) {
            const more = 2 + Math.floor(Math.random() * 5);
            let t = 0;
            for (let k = 1; k <= more; k++) {
              t += rand(0.04, 0.14);
              after(t, () => playing && allowed() && fn(k));
            }
          }
        }
        // exponential wait
        wait();
      };
      wait();
    });
  };
  const gusts = (fn, sets = true) => {
    onGust = fn;
    setsGusts = sets;
  };
  const force = () => (gust ? gust.force : 0.5);
  const once = (node, last) => {
    node.onended = () => {
      try {
        last.disconnect();
      } catch (e) {
        // the audio context is closed already
      }
    };
  };
  const side = () => {
    const p = ac.createStereoPanner();
    p.pan.value = rand(-EVENT_PAN, EVENT_PAN);
    p.connect(master);
    return p;
  };
  const burst = ({ type = 'bandpass', freq, q = 1, len, gain: level, attack = 0.004 }) => {
    const p = side();
    const made = noiseAt(ac, p, ac.currentTime, { type, freq, q, len, gain: level, attack });
    once(made.source, p);
  };
  const blip = ({ freq, end = freq, len, gain: level }) => {
    const p = side();
    const made = toneAt(ac, p, ac.currentTime, { freq, end, glide: len, len, gain: level, type: 'sine' });
    once(made.source, p);
  };

  build({ ac, s, out: master, src, filter, gain, osc, tremble, every, events, gusts, force, after, once, burst, blip });

  const level = () => {
    const to = playing ? volume * s.level * SYNTH_GAIN : 0;
    master.gain.setTargetAtTime(to, ac.currentTime, 0.05);
  };

  return {
    get volume() {
      return volume;
    },
    set volume(v) {
      // set every frame: an unchanged volume schedules nothing
      if (v === volume) return;
      volume = v;
      level();
    },
    get paused() {
      return !playing;
    },
    play() {
      if (!alive) return Promise.resolve();
      playing = true;
      if (!started) {
        started = true;
        // each layer from its own place in the shared noise, so two layers never play the same samples at once
        src.start(0, rand(0, NOISE_SEC));
        for (const o of oscillators) o.start();
        for (const run of loops) run();
      }
      for (const run of parked.splice(0)) run();
      // only a playing layer of the wind itself sets how often the shared wind gusts
      if (onGust && !gust) gust = gustOf(ac).listen(setsGusts ? s.gust_sec || GUST_SEC : Infinity, onGust);
      level();
      return Promise.resolve();
    },
    pause() {
      playing = false;
      if (gust) gust.leave();
      gust = null;
      level();
    },
    stop() {
      if (!alive) return;
      alive = false;
      playing = false;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      if (gust) gust.leave();
      try {
        if (started) {
          src.stop();
          for (const o of oscillators) o.stop();
        }
        master.disconnect();
      } catch (e) {
        // the audio context is closed already
      }
    },
  };
}

// gust interval when no layer sets one
const GUST_SEC = 2.5;
// one wind per audio context
const winds = new WeakMap();

/* The scene's shared wind, so one gust moves every windy layer at once. listen(sec, fn) calls fn(force 0…1) on each
   gust and returns {force, leave()}; gusts come about every sec, the shortest of the listeners'. */
function gustOf(ac) {
  if (winds.has(ac)) return winds.get(ac);
  const listeners = new Map();
  let timer = 0;
  const wind = {
    force: 0.5,
    listen(sec, fn) {
      const key = {};
      listeners.set(key, { sec, fn });
      if (listeners.size === 1) blow();
      return {
        get force() {
          return wind.force;
        },
        leave() {
          listeners.delete(key);
          if (!listeners.size) clearTimeout(timer);
        },
      };
    },
  };
  function blow() {
    if (!listeners.size) return;
    wind.force = Math.pow(Math.random(), 1.4);
    for (const { fn } of listeners.values()) fn(wind.force);
    const sec = Math.min(...[...listeners.values()].map(x => x.sec));
    timer = setTimeout(blow, (Number.isFinite(sec) ? sec : GUST_SEC) * rand(0.5, 1.5) * 1000);
  }
  winds.set(ac, wind);
  return wind;
}

// hiss: noise above this, Hz
const HISS_FROM = 3200;
const HOWL_PAN = 0.45;
// pan range of events (-1…1)
const EVENT_PAN = 0.6;
// per layer: a series never covers speech
const EVENTS_MAX = 6;
const EVENTS_SEC = 0.5;
// pitch rise of a bubble against its decay (van den Doel)
const BUBBLE_RISE = 0.1;

// a body that opens with the gusts, a howl of two drifting bands, blown snow, cloth flaps
function wind({ ac, s, out, src, filter, gain, every, gusts, force, after, burst }) {
  const body = filter('lowpass', s.tone);
  const bodyGain = gain();
  src.connect(body).connect(bodyGain).connect(out);
  const howls = [-HOWL_PAN, HOWL_PAN].map(side => {
    const band = filter('bandpass', s.howl_pitch, s.howl_sharp);
    const g = gain(0);
    const pan = ac.createStereoPanner();
    pan.pan.value = side;
    src.connect(band).connect(g).connect(pan).connect(out);
    return { band, gain: g };
  });
  const hiss = gain(0);
  src.connect(filter('highpass', HISS_FROM)).connect(hiss).connect(out);
  // half follows the wind's force (stronger whistles higher), half drifts
  const howlPitch = f => s.howl_pitch * Math.pow(2, s.howl_range * ((f - 0.5) + 0.5 * rand(-1, 1)));
  let last = 0.5;

  // a gust rushes in and dies down slower
  gusts(f => {
    const glide = Math.max(0.15, s.gust_sec * 0.45) * (f > last ? 0.5 : 1.3);
    last = f;
    const now = ac.currentTime;
    bodyGain.gain.setTargetAtTime(1 - s.gust + s.gust * f, now, glide);
    body.frequency.setTargetAtTime(s.tone * (1 - s.tone_range * 0.6 + s.tone_range * 1.6 * f), now, glide);
    hiss.gain.setTargetAtTime(s.hiss * (0.25 + 0.75 * f), now, glide);
    for (const h of howls) {
      const share = 0.35 + 0.65 * Math.pow(Math.random(), 0.8) * (0.5 + 0.5 * f);
      h.gain.gain.setTargetAtTime(s.howl * share, now, glide * 1.5);
      h.band.frequency.setTargetAtTime(howlPitch(f), now, glide * 1.5);
    }
  });
  // between gusts each howl voice drifts on its own
  howls.forEach((h, k) => every(() => rand(1.2, 3.5) + k * 0.4, () => {
    h.band.frequency.setTargetAtTime(howlPitch(force()), ac.currentTime, rand(0.6, 1.8));
  }));
  // often two snaps in a row, harder in a gust
  if (s.flap > 0) {
    const snap = () => burst({ type: 'bandpass', freq: s.flap_tone * rand(0.7, 1.4), q: 0.6, len: rand(0.05, 0.12), gain: rand(1, 2) * (0.35 + 0.65 * force()) });
    every(() => rand(0.4, 1.6) / s.flap / (0.5 + force()), () => {
      snap();
      if (Math.random() < 0.5) after(rand(0.07, 0.14), snap);
    });
  }
}

// tone ratios; color blends from the first set to the second
const CONSONANT = [1, 1.5, 2, 3, 4.01];
const DISSONANT = [1, 1.06, 1.41, 2.09, 2.83];

// a noise bed under slowly beating tones, all through a slow pulse, with sparks
function drone({ ac, s, out, src, filter, gain, osc, every, events, burst }) {
  const pulse = gain(1 - s.pulse / 2);
  pulse.connect(out);
  if (s.pulse > 0) {
    const lfo = osc('sine', 1 / s.pulse_sec);
    const depth = gain(s.pulse / 2);
    lfo.connect(depth).connect(pulse.gain);
  }
  const bed = gain(s.noise);
  src.connect(filter('lowpass', s.tone)).connect(bed).connect(pulse);
  const voices = CONSONANT.map((c, k) => {
    const ratio = c + (DISSONANT[k] - c) * s.color;
    const o = osc(k < 2 ? 'sine' : 'triangle', s.pitch * ratio);
    const g = gain(0);
    o.connect(g).connect(pulse);
    return { o, g, base: s.pitch * ratio, share: 0.5 / (k + 1) };
  });
  // each tone comes, goes and drifts on its own, so the beating never settles
  voices.forEach(v => every(() => rand(1.5, 5), () => {
    const now = ac.currentTime;
    v.g.gain.setTargetAtTime(s.tones * v.share * rand(0.35, 1), now, rand(0.8, 2.5));
    v.o.frequency.setTargetAtTime(v.base * Math.pow(2, rand(-1, 1) * s.wobble * 0.06), now, rand(1, 3));
  }));
  events(s.spark, () => {
    burst({ type: 'highpass', freq: rand(1800, 5000), len: rand(0.01, 0.06), gain: rand(0.3, 1.2) });
  }, 0.15);
}

// a swelling low roll over a sub-bass, with falling stones
function rumble({ ac, s, out, src, filter, gain, osc, every, events, burst }) {
  const roll = gain(1);
  const low = filter('lowpass', s.tone);
  src.connect(low).connect(roll).connect(out);
  // sub-bass, too low to read as a note
  const sub = osc('sine', 34);
  const subGain = gain(0);
  sub.connect(subGain).connect(out);
  every(() => s.swell_sec * rand(0.5, 1.5), () => {
    const force = Math.random();
    const glide = Math.max(0.2, s.swell_sec * 0.4);
    const now = ac.currentTime;
    roll.gain.setTargetAtTime(2.5 * (1 - s.swell + s.swell * force), now, glide);
    low.frequency.setTargetAtTime(s.tone * (0.7 + 0.8 * force), now, glide);
    subGain.gain.setTargetAtTime(s.sub * 0.5 * (0.4 + 0.6 * force), now, glide);
    sub.frequency.setTargetAtTime(rand(28, 42), now, glide);
  });
  events(s.rocks, k => {
    burst({ type: 'lowpass', freq: s.rocks_tone * rand(0.5, 1.8), len: rand(0.06, 0.35), gain: rand(0.6, 2.8) * (k ? 0.6 : 1) });
  }, 0.2);
}

// a fluttering roar, a breathing hiss, crackles and pops
function fire({ s, out, src, filter, gain, tremble, events, burst }) {
  // no sub-bass: under a wind it would sound like more wind
  const body = filter('lowpass', s.roar_tone);
  const roar = gain(s.roar * 2 * (1 - s.flutter / 2));
  src.connect(filter('highpass', 90)).connect(body).connect(roar).connect(out);
  tremble(roar.gain, s.roar * s.flutter, 9);
  tremble(body.frequency, s.roar_tone * s.flutter * 0.4, 5);
  const hiss = gain(s.hiss * 0.6);
  src.connect(filter('highpass', HISS_FROM)).connect(hiss).connect(out);
  tremble(hiss.gain, s.hiss * 0.6, 1.5);
  // crackles ring in a narrow band; now and then a lower pop
  events(s.crackle, k => {
    const pop = !k && Math.random() < 0.1;
    burst({
      type: 'bandpass', freq: pop ? rand(500, 1400) : rand(1500, 5000), q: pop ? 1.5 : rand(4, 9),
      len: pop ? rand(0.03, 0.09) : rand(0.004, 0.03), attack: 0.001,
      gain: s.crackle_level * Math.pow(Math.random(), 2) * (pop ? 6 : 8) * (k ? 0.7 : 1),
    });
  }, 0.25);
}

// a babbling flow under slow waves, a hiss, drops and bubbles; the echo comes from the space
function water({ ac, s, out, src, filter, gain, tremble, every, events, blip }) {
  const wave = gain(1);
  wave.connect(out);
  const band = filter('bandpass', s.flow_tone, 0.8);
  const flow = gain(s.flow * 2 * (1 - s.babble * 0.35));
  src.connect(band).connect(flow).connect(wave);
  src.connect(filter('highpass', HISS_FROM)).connect(gain(s.hiss)).connect(out);
  if (s.babble > 0) {
    tremble(flow.gain, s.flow * 2 * s.babble * 0.35, 9);
    tremble(band.frequency, s.flow_tone * s.babble * 0.4, 6);
  }
  // a wave comes in quickly and draws back slowly
  if (s.wave > 0) {
    every(() => s.wave_sec * rand(0.7, 1.3), () => {
      const now = ac.currentTime;
      wave.gain.setTargetAtTime(1, now, s.wave_sec * 0.1);
      wave.gain.setTargetAtTime(1 - s.wave, now + s.wave_sec * 0.35, s.wave_sec * 0.22);
    });
  }
  // bubbles (van den Doel): smaller rings higher, shorter and softer, and rises in pitch as it dies
  events(s.drops, () => {
    const f = s.drop_pitch * Math.pow(2, rand(-1, 1) * s.drop_range);
    const big = s.drop_pitch / f;
    const len = s.drop_len * Math.pow(big, 0.8) * rand(0.8, 1.25);
    blip({ freq: f, end: f * (1 + BUBBLE_RISE * 6.9), len, gain: Math.min(0.8, rand(0.15, 0.5) * Math.pow(big, 0.3)) });
  }, 0.1);
}

/* A stick-slip creak: impulses at a wandering pace around rate per second, rendered into a buffer for exact timing. */
function creakBuffer(ac, len, rate) {
  const n = Math.max(1, Math.round(ac.sampleRate * len));
  const buffer = ac.createBuffer(1, n, ac.sampleRate);
  const d = buffer.getChannelData(0);
  const top = rand(0.1, 0.4);
  let t = 0;
  while (t < len) {
    const x = t / len;
    const env = Math.sin(Math.PI * Math.min(1, x / (1 - top * 0.5)));
    const i = Math.round(t * ac.sampleRate);
    if (i < n) d[i] = env * rand(0.5, 1) * (Math.random() < 0.5 ? -1 : 1);
    t += 1 / (rate * rand(0.6, 1.4));
  }
  return buffer;
}

// a breathing room tone and wood creaks
function room({ ac, s, out, src, filter, gain, every, force, gusts, once }) {
  const bed = gain(1);
  src.connect(filter('lowpass', s.tone)).connect(bed).connect(out);
  every(() => s.draft_sec * rand(0.6, 1.4), () => {
    bed.gain.setTargetAtTime(2 * (1 - s.draft + s.draft * Math.random()), ac.currentTime, s.draft_sec * 0.4);
  });
  // follow the wind so force() is its strength: creaks come more often in a gust
  gusts(() => {}, false);
  if (s.creaks > 0) {
    every(() => rand(0.3, 1.7) * 60 / s.creaks / (0.5 + force()), () => {
      const now = ac.currentTime;
      const len = rand(0.25, 0.9);
      const b = ac.createBufferSource();
      b.buffer = creakBuffer(ac, len, rand(22, 60));
      const pitch = s.creak_pitch * rand(0.7, 1.4);
      const g = gain(s.creak_level * rand(0.5, 1) * 6);
      const p = ac.createStereoPanner();
      p.pan.value = rand(-EVENT_PAN, EVENT_PAN);
      // a beam rings at two resonances
      for (const [k, q] of [[1, 7], [1.7, 9]]) {
        const band = filter('bandpass', pitch * k, q);
        band.frequency.linearRampToValueAtTime(pitch * k * rand(0.85, 1.15), now + len);
        b.connect(band).connect(g);
      }
      g.connect(p).connect(out);
      once(b, p);
      b.start(now);
    });
  }
}

const KINDS = { wind, drone, rumble, fire, water, room };

/* spec: {synth: kind, ...settings}; null for an unknown kind. */
export function makeSynth(ac, spec, out = ac.destination) {
  // own kinds only: toString and the like are no kind
  const build = Object.hasOwn(KINDS, spec.synth) ? KINDS[spec.synth] : null;
  return build ? layer(ac, spec, build, out) : null;
}

// longer echoes would only cost memory
const ECHO_MAX_SEC = 8;
// seconds to the nearest wall and back
const ECHO_DELAY = 0.012;
// impulse responses by sample rate and settings; more than a game has spaces
const echoes = new Map();
const ECHOES_KEPT = 12;

/* Impulse response: stereo noise decaying 60 dB over reverb_sec, highs dying sooner the higher damp is. */
function echoBuffer(ac, space) {
  const key = `${ac.sampleRate}|${space.reverb_sec}|${space.damp}`;
  if (echoes.has(key)) return echoes.get(key);
  // the sounds page makes an echo for every value tried: the oldest go
  while (echoes.size >= ECHOES_KEPT) echoes.delete(echoes.keys().next().value);
  const sec = Math.min(ECHO_MAX_SEC, space.reverb_sec);
  const n = Math.ceil(ac.sampleRate * (sec + ECHO_DELAY));
  const buffer = ac.createBuffer(2, n, ac.sampleRate);
  const start = Math.round(ac.sampleRate * ECHO_DELAY);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    let low = 0, energy = 0;
    for (let i = start; i < n; i++) {
      const t = (i - start) / ac.sampleRate;
      // a one-pole lowpass that closes over time
      const open = Math.exp(-space.damp * 5 * t / sec);
      low += (0.05 + 0.95 * open) * (Math.random() * 2 - 1 - low);
      d[i] = low * Math.exp(-6.9 * t / sec);
      energy += d[i] * d[i];
    }
    // unit energy, so reverb alone sets the level whatever the length
    const k = 1 / Math.sqrt(energy || 1);
    for (let i = start; i < n; i++) d[i] *= k;
  }
  echoes.set(key, buffer);
  return buffer;
}

/* Send into .in; weight (0…1, set every frame) is how much the scene is in this space now. */
export function spaceEcho(ac, space, out) {
  const input = ac.createGain();
  input.gain.value = 0;
  const conv = ac.createConvolver();
  conv.normalize = false;
  conv.buffer = echoBuffer(ac, space);
  input.connect(conv).connect(out);
  let weight = 0;
  return {
    in: input,
    get weight() {
      return weight;
    },
    set weight(w) {
      if (w === weight) return;
      weight = w;
      input.gain.setTargetAtTime(w * space.reverb, ac.currentTime, 0.05);
    },
    stop() {
      try {
        input.disconnect();
        conv.disconnect();
      } catch (e) {
        // the audio context is closed already
      }
    },
  };
}

/* Returns the input node: sound through the walls, at walls gain, lowpassed at walls_tone. */
export function spaceWalls(ac, space, out) {
  const low = ac.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = space.walls_tone;
  low.Q.value = 0.5;
  // two stages for a steep slope
  const lower = ac.createBiquadFilter();
  lower.type = 'lowpass';
  lower.frequency.value = space.walls_tone;
  lower.Q.value = 0.5;
  const g = ac.createGain();
  g.gain.value = space.walls;
  low.connect(lower).connect(g).connect(out);
  return low;
}

/* The space's own quiet sound as a layer; null without hum. */
export function spaceHum(ac, space, out) {
  if (!(space.hum > 0)) return null;
  return layer(ac, { level: space.hum }, ({ src, filter, out: o }) => {
    src.connect(filter('lowpass', space.hum_tone)).connect(o);
  }, out);
}

// a test compares these with rules.js SYNTHS
export const SYNTH_KINDS = Object.keys(KINDS);

/* One-off synths are scheduled entirely at start, so they need no timers while playing. */

// level 1 against a recording at the same volume
const SHOT_GAIN = 1.4;
// a one-off stopped before its end fades out over this, s
const STOP_FADE = 0.06;

/* Each kind schedules its sound from time at and returns its length in seconds. */
const SHOT_MAKERS = {
  hit(ac, out, at, s) {
    const low = s.pitch * (1 - s.drop * 0.6);
    toneAt(ac, out, at, { freq: s.pitch, end: low, glide: 0.25, len: s.ring, gain: 1 });
    // the drum body, gone sooner
    toneAt(ac, out, at, { freq: s.pitch * 1.5, end: low * 1.5, glide: 0.2, len: s.ring * 0.4, gain: 0.35, type: 'triangle' });
    noiseAt(ac, out, at, { type: 'lowpass', freq: 500, len: 0.09, gain: s.thump * 1.5, attack: 0.002 });
    return s.ring;
  },
  quake(ac, out, at, s) {
    const roll = ac.createBufferSource();
    roll.buffer = noiseBuffer(ac);
    roll.loop = true;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = s.tone;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(3, at + Math.min(0.5, s.len * 0.15));
    g.gain.setValueAtTime(3, at + s.len * 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, at + s.len);
    roll.connect(f).connect(g).connect(out);
    roll.start(at, rand(0, NOISE_SEC - 1));
    roll.stop(at + s.len + 0.05);
    toneAt(ac, out, at, { freq: 38, end: 30, glide: s.len, len: s.len, gain: 0.5 });
    const knocks = Math.round(s.rocks * s.len * 0.7);
    for (let k = 0; k < knocks; k++) {
      noiseAt(ac, out, at + rand(0.1, s.len * 0.8), { type: 'lowpass', freq: rand(400, 1400), len: rand(0.06, 0.3), gain: rand(0.4, 1.6) });
    }
    return s.len;
  },
  steps(ac, out, at, s) {
    // the hall's echo: a feedback delay
    const wet = ac.createGain();
    wet.gain.value = s.echo * 0.6;
    const delay = ac.createDelay(1);
    delay.delayTime.value = 0.21;
    const back = ac.createGain();
    back.gain.value = s.echo * 0.45;
    wet.connect(delay);
    delay.connect(back).connect(delay);
    delay.connect(out);
    let t = at;
    for (let k = 0; k < s.count; k++) {
      const hard = rand(0.7, 1);
      for (const to of [out, wet]) {
        noiseAt(ac, to, t, { type: 'lowpass', freq: s.tone * rand(0.8, 1.25), len: 0.07, gain: 2 * hard, attack: 0.002 });
        toneAt(ac, to, t, { freq: 95, end: 55, glide: 0.06, len: 0.1, gain: 0.5 * hard });
      }
      t += s.gap * rand(0.92, 1.08);
    }
    return t - at + 0.8;
  },
};

/* Returns a recording-like handle (paused, ended, pause, play, stop), or null for an unknown kind. pause() is a no-op:
   a one-off plays out. dest: where it sounds (the sounds page plays through its meter). */
export function playShot(ac, spec, volume, ended, dest = ac.destination) {
  const make = Object.hasOwn(SHOT_MAKERS, spec.synth) ? SHOT_MAKERS[spec.synth] : null;
  if (!make) return null;
  const out = ac.createGain();
  out.gain.value = volume * spec.level * SHOT_GAIN;
  out.connect(dest);
  const shot = { paused: false, ended: false, pause() {}, play: () => Promise.resolve(), stop: () => finish(STOP_FADE) };
  let timer = 0;
  const cut = () => {
    try {
      out.disconnect();
    } catch (e) {
      // the audio context is closed already
    }
  };
  // fade: seconds to fade out first, so a shot stopped while it sounds does not click
  const finish = (fade = 0) => {
    if (shot.ended) return;
    shot.ended = true;
    clearTimeout(timer);
    if (fade > 0) {
      try {
        out.gain.setTargetAtTime(0, ac.currentTime, fade / 4);
      } catch (e) {
        // the audio context is closed already
      }
      setTimeout(cut, fade * 1000);
    } else {
      cut();
    }
    ended();
  };
  const len = make(ac, out, ac.currentTime + 0.02, spec);
  timer = setTimeout(finish, (len + 0.3) * 1000);
  return shot;
}

// a test compares these with rules.js SHOTS
export const SHOT_KINDS = Object.keys(SHOT_MAKERS);
