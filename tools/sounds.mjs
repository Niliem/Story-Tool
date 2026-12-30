/* The sounds page: a page to listen to and tune the sounds the player makes itself. The local server gives it at
   /sounds, made anew at every request from js/player/synth.js as it is, the setting ranges (rules.js SYNTHS, SHOTS,
   SPACES) and the synth sounds and spaces of the catalogs of the core modules in data/: nothing of it is kept in a file. */
import fs from 'node:fs';
import path from 'node:path';
import { APP, DATA, isMain, command } from './cli.mjs';
import { SYNTHS, SHOTS, SPACES, VOLUME, ambientSynth, shotSynth, spaceSpec } from '../js/data/rules.js';
import { coreRules } from './fs-store.mjs';
import { DEF_APP } from '../js/state.js';

export const SOUNDS_PATH = 'sounds';

// what each setting is called on the page: its name and a note
const NAMES = {
  level: ['Volume', 'of the whole sound'],
  tone: ['Tone, Hz', 'lower is a dull rumble, higher is a bright noise'],
  tone_range: ['Tone range', 'how far the tone moves with the gusts'],
  gust: ['Gust strength', '0 is a steady flow, 1 dies down and rushes in'],
  gust_sec: ['A gust every, s', ''],
  howl: ['Howl', 'the whistle in the cracks'],
  howl_sharp: ['Howl sharpness', 'higher is thinner and more ghostly'],
  howl_pitch: ['Howl pitch, Hz', ''],
  howl_range: ['Howl range', 'how far the howl drifts in pitch'],
  hiss: ['Hiss', 'high noise: snow grains, steam'],
  flap: ['Cloth flaps, per second', 'the flap of a tent'],
  flap_tone: ['Flap dullness, Hz', ''],
  pitch: ['Lowest tone, Hz', ''],
  color: ['Dissonance', '0 is tones in tune, 1 grates'],
  tones: ['Volume of the tones', ''],
  noise: ['Noise under the tones', ''],
  wobble: ['Drift of the tones', 'how far they move in pitch'],
  pulse: ['Pulse', 'how deep the waves of volume are'],
  pulse_sec: ['Pulse period, s', ''],
  spark: ['Sparks, per second', 'bright clicks of discharge'],
  swell: ['Swell', 'how much the rumble rises and falls'],
  swell_sec: ['A swell every, s', ''],
  sub: ['Weight', 'the lowest tone under the rumble'],
  rocks: ['Stones, per second', 'knocks and falling rubble'],
  rocks_tone: ['Stone dullness, Hz', ''],
  roar: ['Roar of the flame', ''],
  roar_tone: ['Tone of the flame, Hz', ''],
  flutter: ['Flutter', 'how much the flame trembles'],
  crackle: ['Crackle, per second', ''],
  crackle_level: ['Volume of the crackle', ''],
  flow: ['Flow', 'the volume of running water'],
  flow_tone: ['Tone of the flow, Hz', ''],
  babble: ['Babble', ''],
  wave: ['Waves', '0 is none, 1 rolls in and out'],
  wave_sec: ['A wave every, s', ''],
  drops: ['Drops, per second', 'or bubbles'],
  drop_pitch: ['Drop pitch, Hz', 'high is a drop, low is a bubble of mud'],
  drop_range: ['Spread of the pitch', ''],
  drop_len: ['Drop length, s', ''],
  echo: ['Echo', 'the answer of the place'],
  draft: ['Draft', 'how much the tone of the room breathes'],
  draft_sec: ['A breath every, s', ''],
  creaks: ['Creaks, per minute', ''],
  creak_pitch: ['Creak pitch, Hz', ''],
  creak_level: ['Volume of the creak', ''],
  drop: ['Fall of the tone', 'how far the tone of the blow goes down'],
  ring: ['Ring, s', 'how long the blow hums'],
  thump: ['Thump of the skin', 'the click at the start'],
  len: ['Length, s', ''],
  count: ['Number of steps', ''],
  gap: ['Between steps, s', ''],
};

// what each setting of a space is called on the page (js/data/rules.js SPACES)
const SPACE_NAMES = {
  reverb: ['Echo', 'how much of the sound comes back from the walls'],
  reverb_sec: ['Echo length, s', 'how long the echo dies away'],
  damp: ['Dampness', 'how much sooner the high tones of the echo die: 0 is a ringing stone shaft'],
  walls: ['Walls let through', 'how loud the weather outside is heard inside'],
  walls_tone: ['Through the walls, Hz', 'the highest tone of the weather that comes through'],
  hum: ['Hush of the place', 'its own quiet sound'],
  hum_tone: ['Tone of the hush, Hz', ''],
};

/* The spaces of the catalog: name → its settings (rules.js spaceSpec). */
function synthSpaces(effects) {
  const out = {};
  for (const [name, v] of Object.entries(effects.spaces || {})) {
    const [space] = spaceSpec(v);
    if (space) out[name] = space;
  }
  return out;
}

/* The catalog's synth sounds: name → {synth: its kind, ...its settings}, background sounds first. */
function synthSounds(effects) {
  const sounds = {};
  for (const [name, v] of Object.entries(effects.ambient || {})) {
    const [synth] = ambientSynth(v);
    if (synth) sounds[name] = synth;
  }
  for (const group of ['ui', 'story']) {
    for (const [name, v] of Object.entries(effects[group] || {})) {
      const [synth] = shotSynth(v);
      if (synth) sounds[name] = synth;
    }
  }
  return sounds;
}

/* The page text. Throws when a setting has no name here. */
export function soundsPage(data = DATA) {
  const effects = coreRules(data).effects || {};
  const sounds = synthSounds(effects);
  if (!Object.keys(sounds).length) {
    const none = new Error('no synthesized sound in the catalogs of the core modules: the page would have nothing to play');
    none.code = 'NO_SOUNDS';
    throw none;
  }
  const synth = fs.readFileSync(path.join(APP, 'js/player/synth.js'), 'utf8').replace(/^export /gm, '');
  const all = { ...SYNTHS, ...SHOTS };
  const unnamed = [
    ...[...new Set(Object.values(all).flatMap(s => Object.keys(s)))].filter(k => !NAMES[k]),
    ...Object.keys(SPACES).filter(k => !SPACE_NAMES[k]),
  ];
  if (unnamed.length) throw new Error('settings without a name on the page: ' + unnamed.join(', '));
  // < as its code: a catalog name cannot close the script it is written into
  const json = JSON.stringify({ SYNTHS: all, SHOT_KINDS: Object.keys(SHOTS), sounds, NAMES, SPACES, SPACE_NAMES, spaces: synthSpaces(effects) })
    .replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sounds the player makes</title>
<style>
  :root { --ink: #0d1016; --ink-2: #141922; --ink-3: #1c2330; --line: #2a3343; --paper: #e9e6df; --dim: #aab2c0; --accent: #b8862f; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--ink); color: var(--paper); font: 15px/1.5 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 980px; margin: 0 auto; padding: 24px 16px 60px; }
  h1 { font: 700 26px/1.2 Georgia, serif; margin: 0 0 6px; }
  h2 { font: 700 14px/1.3 "Segoe UI", sans-serif; margin: 22px 0 8px; color: var(--dim); text-transform: uppercase; letter-spacing: .06em; }
  p { margin: 0 0 10px; color: var(--dim); }
  .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  button { font: inherit; color: var(--paper); background: var(--ink-3); border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #14100b; font-weight: 600; }
  button.big { padding: 10px 20px; font-weight: 600; }
  button.changed::after { content: " •"; color: #e2634a; }
  .grid { display: grid; grid-template-columns: 230px 1fr 64px; gap: 6px 12px; align-items: center; background: var(--ink-2); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
  .grid small { display: block; color: var(--dim); font-size: 12px; line-height: 1.3; }
  .grid output { font: 13px Consolas, monospace; color: var(--dim); text-align: right; }
  input[type=range] { width: 100%; accent-color: var(--accent); }
  canvas { width: 100%; height: 22px; background: var(--ink-2); border: 1px solid var(--line); border-radius: 6px; display: block; }
  pre { background: var(--ink-2); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; font: 13px/1.5 Consolas, monospace; overflow: auto; margin: 0; white-space: pre-wrap; }
  @media (max-width: 620px) { .grid { grid-template-columns: 1fr 56px; } .grid label { grid-column: 1 / -1; } }
</style>
</head>
<body>
<main>
  <h1>Sounds the player makes</h1>
  <p>Each sound is made in the browser by the player's own code, at the volume it has in a scene with the effects
     volume at ${DEF_APP.volFx} %. Pick a sound, listen, move the sliders. A changed sound is marked with a dot. The last ones in the
     list are one-off sounds: they play once, and Play starts them again.</p>
  <h2>Sound</h2>
  <div class="row" id="sounds"></div>
  <h2>Place</h2>
  <p>In the open air the sound is heard as it is; in a space it echoes from the walls, and the place has its own hush.
     Through the walls: the sound is the weather outside, heard inside.</p>
  <div class="row" id="places"></div>
  <div class="row" style="margin-top:6px"><button id="walls" aria-pressed="false">Through the walls</button></div>
  <h2>Listen</h2>
  <div class="row">
    <button class="big" id="play" aria-pressed="false">▶ Play</button>
    <button class="big" id="stop">■ Stop</button>
  </div>
  <p style="margin-top:10px">Output level: <span id="lufs">—</span></p>
  <canvas id="meter" width="940" height="22"></canvas>
  <h2 id="kind">Settings</h2>
  <div class="grid" id="sliders"></div>
  <div class="row" style="margin-top:10px"><button id="reset">Back to the catalog</button></div>
  <h2 id="spaceKind" hidden>Settings of the place</h2>
  <div class="grid" id="spaceSliders" hidden></div>
  <h2>Lines for the catalog</h2>
  <p>The sounds and places you have changed, as lines for the catalogs in effects/ of a core module (ambient.yaml, sounds.yaml, spaces.yaml; empty: nothing is changed).</p>
  <pre id="yaml"></pre>
</main>
<script>
${synth}
</script>
<script>
const DATA = ${json};
const $ = id => document.getElementById(id);
// the layer volume the player gives a single background sound at the default effects volume
const PLAYER_VOLUME = ${VOLUME.layer * DEF_APP.volFx / 100};
// and a one-off story sound
const SHOT_VOLUME = ${VOLUME.story * DEF_APP.volFx / 100};
// the loudness is measured over the last so many seconds
const LOUD_SEC = 10;
// the loudness of the voices, LUFS: what the background stays under
const VOICE_LUFS = -20.75;
const current = structuredClone(DATA.sounds);
const places = structuredClone(DATA.spaces);
const isShot = n => DATA.SHOT_KINDS.includes(current[n].synth);
let name = Object.keys(current)[0];
// the space the sound plays in ('' : the open air), and whether it is the weather heard through its walls
let place = '';
let walled = false;
let ctx = null;
// what plays now: the layers, the echo, the bus; each has stop()
let playing = [];
let restart = 0;
// the loudness measured lately: [time, mean square] of each frame
let loud = [];

function context() {
  if (!ctx) {
    ctx = new AudioContext();
    ctx.meter = ctx.createAnalyser();
    ctx.meter.fftSize = 2048;
    ctx.meter.connect(ctx.destination);
    // the loudness as LUFS weighs it (K-weighting): the tones above 1.5 kHz count more, the lowest are cut
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 1681;
    shelf.gain.value = 4;
    const low = ctx.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.value = 38;
    low.Q.value = 0.5;
    ctx.kmeter = ctx.createAnalyser();
    ctx.kmeter.fftSize = 2048;
    ctx.meter.connect(shelf).connect(low).connect(ctx.kmeter);
    drawMeter();
  }
  ctx.resume();
  return ctx;
}

function stopAll() {
  clearTimeout(restart);
  for (const x of playing) x.stop();
  playing = [];
  $('play').setAttribute('aria-pressed', 'false');
}

function play() {
  stopAll();
  loud = [];
  const ac = context();
  const space = place ? places[place] : null;
  // in a space: the sound goes through a bus, as is and into the echo; the weather outside through the walls first
  let out = ac.meter;
  // a one-off sound is not in the place: no echo, no hum under it
  if (space && !isShot(name)) {
    const bus = ac.createGain();
    bus.connect(ac.meter);
    const echo = spaceEcho(ac, space, ac.meter);
    bus.connect(echo.in);
    echo.weight = 1;
    playing.push(echo, { stop: () => bus.disconnect() });
    const hum = spaceHum(ac, space, bus);
    if (hum) {
      hum.volume = PLAYER_VOLUME;
      hum.play();
      playing.push(hum);
    }
    out = walled ? spaceWalls(ac, space, bus) : bus;
  }
  if (isShot(name)) {
    // a one-off sound plays once, and not in the place: the button is free again when it is over
    // the page plays through its own meter, not straight to the output
    const made = playShot(ac, { ...current[name] }, SHOT_VOLUME, () => {
      if (playing.includes(made)) stopAll();
    }, ac.meter);
    playing.push(made);
  } else {
    const layer = makeSynth(ac, { ...current[name] }, out);
    layer.volume = PLAYER_VOLUME;
    layer.play();
    playing.push(layer);
  }
  $('play').setAttribute('aria-pressed', 'true');
}

function meanSquare(an, data) {
  an.getFloatTimeDomainData(data);
  let sum = 0;
  for (const v of data) sum += v * v;
  return sum / data.length;
}

function drawMeter() {
  const cv = $('meter');
  const g = cv.getContext('2d');
  const data = new Float32Array(ctx.meter.fftSize);
  let shown = 0;
  const frame = () => {
    const ms = meanSquare(ctx.meter, data);
    const db = ms > 0 ? 10 * Math.log10(ms) : -90;
    shown += (Math.max(0, Math.min(1, (db + 60) / 60)) - shown) * 0.3;
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#b8862f';
    g.fillRect(0, 0, cv.width * shown, cv.height);
    // the loudness over the last seconds: the mean of the weighted squares; the analyser hears both ears as one, so
    // two ears count 3 dB more (about: LUFS also leaves out the quiet moments)
    if (playing.length) {
      const t = ctx.currentTime;
      loud.push([t, meanSquare(ctx.kmeter, data)]);
      while (loud.length && loud[0][0] < t - LOUD_SEC) loud.shift();
      const mean = loud.reduce((a, x) => a + x[1], 0) / loud.length;
      const lufs = mean > 0 ? -0.691 + 10 * Math.log10(mean) + 3.01 : -90;
      const span = Math.min(LOUD_SEC, t - loud[0][0]);
      $('lufs').textContent = 'about ' + lufs.toFixed(1) + ' LUFS over ' + span.toFixed(0) + ' s, '
        + (lufs - VOICE_LUFS).toFixed(1) + ' dB against the voices';
    }
    requestAnimationFrame(frame);
  };
  frame();
}

const line = (n, v) => n + ': {' + Object.entries(v).map(([k, x]) => k + ': ' + x).join(', ') + '}';
const changed = n => JSON.stringify(current[n]) !== JSON.stringify(DATA.sounds[n]);
const placeChanged = n => JSON.stringify(places[n]) !== JSON.stringify(DATA.spaces[n]);

function showYaml() {
  const sounds = Object.keys(current).filter(changed).map(n => line(n, current[n]));
  const spaces = Object.keys(places).filter(placeChanged).map(n => line(n, places[n]));
  $('yaml').textContent = [...sounds, ...(spaces.length ? ['# spaces.yaml', ...spaces] : [])].join('\\n');
  for (const b of $('sounds').children) b.classList.toggle('changed', changed(b.dataset.name));
  for (const b of $('places').children) b.classList.toggle('changed', !!b.dataset.name && placeChanged(b.dataset.name));
}

// the sound is made anew with the new settings, a moment after the slider stops
const replay = () => {
  showYaml();
  if (playing.length) {
    clearTimeout(restart);
    restart = setTimeout(play, 250);
  }
};

/* Sliders for the settings s in box: ranges {key: [min, max]}, names {key: [name, note]}. */
function sliders(box, s, ranges, names) {
  box.innerHTML = '';
  for (const [key, [min, max]] of Object.entries(ranges)) {
    const label = document.createElement('label');
    label.htmlFor = box.id + '-' + key;
    label.textContent = names[key][0];
    if (names[key][1]) {
      const small = document.createElement('small');
      small.textContent = names[key][1];
      label.append(small);
    }
    const input = document.createElement('input');
    input.type = 'range';
    input.id = box.id + '-' + key;
    input.min = min;
    input.max = max;
    input.step = key === 'count' ? 1 : max - min > 50 ? 10 : max - min > 5 ? 0.1 : 0.01;
    input.value = s[key];
    const out = document.createElement('output');
    out.textContent = s[key];
    input.oninput = () => {
      s[key] = +input.value;
      out.textContent = input.value;
      replay();
    };
    box.append(label, input, out);
  }
}

function drawSliders() {
  const s = current[name];
  $('kind').textContent = 'Settings: ' + name + ' (' + s.synth + ')';
  sliders($('sliders'), s, DATA.SYNTHS[s.synth], DATA.NAMES);
  $('spaceKind').hidden = $('spaceSliders').hidden = !place;
  if (place) {
    $('spaceKind').textContent = 'Settings of the place: ' + place;
    sliders($('spaceSliders'), places[place], DATA.SPACES, DATA.SPACE_NAMES);
  }
}

function pick(next) {
  name = next;
  for (const b of $('sounds').children) b.setAttribute('aria-pressed', String(b.dataset.name === next));
  drawSliders();
  if (playing.length) play();
}

function pickPlace(next) {
  place = next;
  for (const b of $('places').children) b.setAttribute('aria-pressed', String(b.dataset.name === next));
  $('walls').disabled = !place;
  drawSliders();
  if (playing.length) play();
}

for (const n of Object.keys(current)) {
  const b = document.createElement('button');
  b.dataset.name = n;
  b.textContent = n;
  b.onclick = () => pick(n);
  $('sounds').append(b);
}
for (const n of ['', ...Object.keys(places)]) {
  const b = document.createElement('button');
  b.dataset.name = n;
  b.textContent = n || 'open air';
  b.onclick = () => pickPlace(n);
  $('places').append(b);
}
$('walls').onclick = () => {
  walled = !walled;
  $('walls').setAttribute('aria-pressed', String(walled));
  if (playing.length) play();
};
$('play').onclick = play;
$('stop').onclick = stopAll;
$('reset').onclick = () => {
  current[name] = structuredClone(DATA.sounds[name]);
  if (place) places[place] = structuredClone(DATA.spaces[place]);
  drawSliders();
  showYaml();
  if (playing.length) play();
};
pick(name);
pickPlace('');
showYaml();
</script>
</body>
</html>
`;
}

if (isMain(import.meta.url)) {
  command('node tools/sounds.mjs');
  console.log(`The sounds page is given by the app: start it (start-app.bat or node server.mjs) and open /${SOUNDS_PATH} there.`);
}
