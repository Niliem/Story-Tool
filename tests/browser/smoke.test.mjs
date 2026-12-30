/* The page in a real browser (an installed Chrome, Edge or Chromium, headless): what the fake DOM of the other tests
   cannot show. A small game is served from a temporary folder; the test opens a scene, hears the voice and the
   background sound start, sees the picture and the snow drawn, pauses and closes it from the keyboard, switches the
   language and plays the scene again. Skipped without a browser (set STORY_BROWSER to its program).
   node --test tests/browser/*.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createServer } from '../../server.mjs';
import { put, tempDir, TALE } from '../helpers.mjs';
import { findBrowser, launch } from './cdp.mjs';

const BROWSER = findBrowser();

/* A PNG of w×h pixels of one color [r, g, b]. */
function png(w, h, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  // 8 bits a channel, RGB
  head[8] = 8;
  head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const pixels = zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

/* A WAV of a quiet tone, sec seconds long. */
function wav(sec) {
  const rate = 8000;
  const n = Math.round(rate * sec);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(2000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return b;
}

/* The small game: two voiced lines in English, the same in a second language without voices, snow by default. */
function game(data) {
  const files = {
    ...TALE,
    'tale_core/images/bg/hall.png': png(64, 36, [40, 60, 90]),
    'tale_core/scenes/one.yaml': 'T1-A:\n  lines:\n    - {id: a1, bg: hall}\n    - {id: a2}\n',
    'tale_en/phrases/all.yaml': 'kai: {a1: "Who goes there?", a2: "Only the wind."}\n',
    'tale_xx/module.yaml': 'id: tale_xx\nkind: lang\ngame: tale\nlang: xx\n',
    'tale_xx/scenes.yaml': 'T1-A: {title: "XX hall", when: "XX start"}\n',
    'tale_xx/cast.yaml': 'kai: {name: "XX Kai"}\n',
    'tale_xx/phrases/all.yaml': 'kai: {a1: "XX who goes there?", a2: "XX only the wind."}\n',
    'tale_en_voices/module.yaml': 'id: tale_en_voices\nkind: voices\ngame: tale\nlang: en\n',
    'tale_en_voices/voices/a1.wav': wav(1.5),
    'tale_en_voices/voices/a2.wav': wav(1.5),
    'story_core/style.yaml': 'app_logo: story_core/images/brand/logo.png\n',
    'story_core/images/brand/logo.png': png(300, 100, [255, 255, 255]),
    'story_core/effects/main.yaml': [
      'effects:',
      '  ambient:',
      '    breeze: {synth: wind, level: 0.35, tone: 340, tone_range: 0.15, gust: 0.15, gust_sec: 3.2, howl: 0.06, howl_sharp: 6,',
      '             howl_pitch: 480, howl_range: 0.3, hiss: 0.02, flap: 0, flap_tone: 220}',
      '  visual:',
      '    snowfall:',
      '      layer: over_characters',
      '      particles: {count: 140, fall: [20, 70], drift: [-12, 12], size: [1.5, 4], opacity: [0.5, 0.95], color: "#ffffff"}',
      '  weather:',
      '    snowing: {sfx: breeze, vfx: snowfall}',
      '  default_weather: snowing',
      '',
    ].join('\n'),
  };
  for (const [p, v] of Object.entries(files)) put(data, p, v);
}

// what the page plays: the sources whose play() went through or was refused, and the audio contexts it makes
const LISTEN = `
window.smoke = { played: [], refused: [], contexts: [] };
const play = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  const p = play.call(this);
  const src = this.currentSrc || this.src;
  p.then(() => smoke.played.push(src), e => smoke.refused.push(src + ' ' + e.name));
  return p;
};
const Context = window.AudioContext;
window.AudioContext = class extends Context {
  constructor(...a) {
    super(...a);
    smoke.contexts.push(this);
  }
};`;

const shown = sel => `(e => !!e && !e.hidden && e.getClientRects().length > 0)(document.querySelector(${JSON.stringify(sel)}))`;

// some pixel of the front effects canvas is drawn
const SNOW = `(() => {
  const c = document.querySelector('#sFx');
  if (!c || !c.width || !c.height) return false;
  const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < px.length; i += 4) if (px[i]) return true;
  return false;
})()`;

test('a scene in a real browser: picture, snow, voice and wind; pause and close from the keyboard; another language', { skip: BROWSER ? false : 'no Chrome, Edge or Chromium found: set STORY_BROWSER to its program', timeout: 90000 }, async t => {
  const data = tempDir(t, 'story-browser-data-');
  game(data);
  let port = 0;
  const srv = createServer(() => new Set([`127.0.0.1:${port}`]), data);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;
  t.after(() => srv.close());
  const { page, problems, close } = await launch(BROWSER);
  t.after(close);
  await page.run('Page.addScriptToEvaluateOnNewDocument', { source: LISTEN });
  await page.run('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.run('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await page.until(`!!document.querySelector('#gallery .card')`, 'the scene card in the gallery');
  // the logo of the universe in a box of its own shape (300 by 100), not of another logo's
  await page.until(`[...document.querySelectorAll('.app-logo')].some(e => getComputedStyle(e).aspectRatio === '300 / 100')`, 'the logo in its own shape');

  // the scene opens and plays: the picture, the first line, the voice, the wind, the snow
  await page.value(`document.querySelector('#gallery .card').click()`);
  await page.until(shown('#player'), 'the player is shown');
  await page.until(`/Who goes there\\?/.test(document.querySelector('#sText').textContent)`, 'the first line on the stage');
  await page.until(`smoke.played.some(s => s.endsWith('/voices/a1.wav'))`, 'the voice of the first line plays');
  await page.until(`smoke.contexts.some(c => c.state === 'running')`, 'the background sound runs');
  assert.match(await page.value(`[...document.querySelectorAll('#sBgA, #sBgB')].map(e => getComputedStyle(e).backgroundImage + (e.src || '')).join(' ')`), /hall\.png/);
  await page.until(SNOW, 'snow is drawn on the effects canvas');
  await page.until(`smoke.played.some(s => s.endsWith('/voices/a2.wav'))`, 'the second line plays after the first');

  // Space pauses, Escape closes
  const playLabel = () => page.value(`document.querySelector('#pPlay').getAttribute('aria-label')`);
  const playing = await playLabel();
  await page.key(' ', 'Space', 32);
  await page.until(`document.querySelector('#pPlay').getAttribute('aria-label') !== ${JSON.stringify(playing)}`, 'Space pauses');
  await page.key('Escape', 'Escape', 27);
  await page.until(`!(${shown('#player')})`, 'Escape closes the player');

  // another language: the gallery and the scene in it
  await page.value(`document.querySelector('#openSettings').click()`);
  await page.until(`!!document.querySelector('[data-key="lang:xx"]')`, 'the language choice in the settings');
  await page.value(`document.querySelector('[data-key="lang:xx"]').click()`);
  await page.until(`/XX hall/.test(document.querySelector('#gallery').textContent)`, 'the gallery in the other language');
  await page.value(`document.querySelector('#closeSettings')?.click()`);
  await page.value(`document.querySelector('#gallery .card').click()`);
  await page.until(`/XX who goes there\\?/.test(document.querySelector('#sText').textContent)`, 'the line in the other language');

  assert.deepEqual(await page.value('smoke.refused'), []);
  assert.deepEqual(problems, []);
});
