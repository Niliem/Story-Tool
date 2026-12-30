/* Small helpers without a browser: line text, recording lengths, util.js, actions.js, search text, DATA_FILE
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';

import { audioSeconds } from '../js/data/audio.js';
import { hash, rng, cssUrl, esc, clamp, readableOn, liveControl } from '../js/util.js';
import { load } from '../js/data/files.js';
import { httpStore, tidyDurations, folderUrl } from '../js/data/http-store.js';
import { searchable, sceneText } from '../js/gallery.js';
import { DATA_FILE } from '../js/data/values.js';
import { actions, connect } from '../js/actions.js';
import { I18N, T } from '../js/i18n.js';

test('stored recording lengths of another shape are left out: they never stop the modules from loading', () => {
  for (const v of ['old', 5, true, null, [1, 2], { a: 'x' }]) {
    const d = tidyDurations(v);
    // the store writes into it
    d['x_voices/voices/a.ogg'] = [1, 2, 3];
    assert.deepEqual(Object.keys(d), ['x_voices/voices/a.ogg']);
  }
  const d = tidyDurations({ good: [10, 20, 1.5], short: [1, 2], text: ['1', 2, 3], minus: [1, 2, -1], nan: [1, 2, null] });
  assert.deepEqual(Object.keys(d), ['good']);
});

test('the address of a module folder file encodes each part of its path', () => {
  assert.equal(folderUrl('g_core/images/bg/a b#1.png'), 'data/g_core/images/bg/a%20b%231.png');
});

/* read(start, end) over bytes in memory. */
const reader = bytes => async (start, end) => bytes.subarray(start, end);

function putAscii(b, i, s) {
  for (let k = 0; k < s.length; k++) b[i + k] = s.charCodeAt(k);
}

function putU32le(b, i, n) {
  new DataView(b.buffer, b.byteOffset).setUint32(i, n, true);
}

function putU32be(b, i, n) {
  new DataView(b.buffer, b.byteOffset).setUint32(i, n, false);
}

/* A wav file of size bytes: RIFF header, fmt chunk with byteRate, an optional extra chunk, then data. */
function wav(size, byteRate, extra = 0) {
  const b = new Uint8Array(size);
  putAscii(b, 0, 'RIFF');
  putU32le(b, 4, size - 8);
  putAscii(b, 8, 'WAVE');
  putAscii(b, 12, 'fmt ');
  putU32le(b, 16, 16);
  putU32le(b, 28, byteRate);
  let i = 36;
  if (extra) {
    putAscii(b, i, 'LIST');
    putU32le(b, i + 4, extra);
    // a chunk of odd length is followed by one pad byte
    i += 8 + extra + (extra & 1);
  }
  putAscii(b, i, 'data');
  putU32le(b, i + 4, size - i - 8);
  return b;
}

test('wav length comes from the byte rate and the size of the sound data', async () => {
  const b = wav(44 + 32000, 16000);
  assert.equal(await audioSeconds('a.wav', b.length, reader(b)), 2);
});

test('wav: chunks before the sound data are skipped, odd ones with their pad byte', async () => {
  // 36 + 8 + 3 + 1 pad + 8 = 56 bytes before the sound
  const b = wav(56 + 8000, 8000, 3);
  assert.equal(await audioSeconds('a.WAV', b.length, reader(b)), 1);
});

test('wav: what follows the sound data (tags, a cover picture) is not counted', async () => {
  // one second of sound, then a 4000-byte chunk
  const b = wav(44 + 8000 + 8 + 4000, 8000);
  putU32le(b, 40, 8000);
  putAscii(b, 44 + 8000, 'LIST');
  putU32le(b, 44 + 8000 + 4, 4000);
  assert.equal(await audioSeconds('a.wav', b.length, reader(b)), 1);
  // a data chunk with size 0 or past the end of the file runs to the end of the file
  const open = wav(44 + 8000, 8000);
  putU32le(open, 40, 0);
  assert.equal(await audioSeconds('a.wav', open.length, reader(open)), 1);
  putU32le(open, 40, 0xffffffff);
  assert.equal(await audioSeconds('a.wav', open.length, reader(open)), 1);
});

test('wav: a file that is not RIFF has no length', async () => {
  const b = new Uint8Array(100);
  assert.equal(await audioSeconds('a.wav', b.length, reader(b)), 0);
});

/* An mp3 frame header: MPEG 1 layer 3, 128 kbit/s, 44100 Hz, stereo. */
const FRAME = [0xff, 0xfb, 0x90, 0x00];

test('mp3 of constant bitrate: length from the size and the bitrate', async () => {
  // 16000 bytes at 128 kbit/s: one second
  const b = new Uint8Array(16000);
  b.set(FRAME, 0);
  assert.equal(await audioSeconds('a.mp3', b.length, reader(b)), 1);
});

test('mp3 in mono and of the lower sample rates (MPEG 2): the bitrate table, the frame size and the place of the Xing tag are their own', async () => {
  // MPEG 1 mono: 17 bytes of side data
  const mono = new Uint8Array(8000);
  mono.set([0xff, 0xfb, 0x90, 0xc0], 0);
  putAscii(mono, 4 + 17, 'Info');
  mono[4 + 17 + 7] = 1;
  putU32be(mono, 4 + 17 + 8, 441);
  assert.equal(await audioSeconds('a.mp3', mono.length, reader(mono)), 441 * 1152 / 44100);
  // MPEG 2 layer 3, 64 kbit/s, 22050 Hz, stereo: 576 samples a frame, 17 bytes of side data
  const low = new Uint8Array(8000);
  low.set([0xff, 0xf3, 0x80, 0x00], 0);
  assert.equal(await audioSeconds('a.mp3', low.length, reader(low)), 1);
  putAscii(low, 4 + 17, 'Xing');
  low[4 + 17 + 7] = 1;
  putU32be(low, 4 + 17 + 8, 100);
  assert.equal(await audioSeconds('a.mp3', low.length, reader(low)), 100 * 576 / 22050);
  // MPEG 2 mono: 9 bytes of side data
  const lowMono = new Uint8Array(8000);
  lowMono.set([0xff, 0xf3, 0x80, 0xc0], 0);
  putAscii(lowMono, 4 + 9, 'Xing');
  lowMono[4 + 9 + 7] = 1;
  putU32be(lowMono, 4 + 9 + 8, 50);
  assert.equal(await audioSeconds('a.mp3', lowMono.length, reader(lowMono)), 50 * 576 / 22050);
});

test('mp3 with a Xing tag: length from the frame count', async () => {
  const b = new Uint8Array(8000);
  b.set(FRAME, 0);
  // stereo MPEG 1: the tag comes after 4 bytes of header and 32 bytes of side data
  const x = 4 + 32;
  putAscii(b, x, 'Xing');
  // flags: frame count present
  b[x + 7] = 1;
  putU32be(b, x + 8, 441);
  // 441 frames of 1152 samples at 44100 Hz
  assert.equal(await audioSeconds('a.mp3', b.length, reader(b)), 441 * 1152 / 44100);
});

test('mp3 with an ID3 tag longer than the first bytes: the frame is read after the tag', async () => {
  // a 10000-byte tag after its 10-byte header; the size is in 7-bit bytes
  const tag = 10000;
  const size = 10 + tag + 16000;
  const b = new Uint8Array(size);
  putAscii(b, 0, 'ID3');
  b[6] = (tag >> 21) & 127;
  b[7] = (tag >> 14) & 127;
  b[8] = (tag >> 7) & 127;
  b[9] = tag & 127;
  b.set(FRAME, 10 + tag);
  const asked = [];
  const read = async (start, end) => {
    asked.push(start);
    return b.subarray(start, end);
  };
  assert.equal(await audioSeconds('a.mp3', size, read), 1);
  assert.deepEqual(asked, [0, 10 + tag]);
});

test('mp3: bytes without a frame have no length', async () => {
  const b = new Uint8Array(500);
  assert.equal(await audioSeconds('a.mp3', b.length, reader(b)), 0);
});

test('mp3: bytes that only look like the start of a frame are passed over, the frame after them is read', async () => {
  // reserved version, reserved layer, invalid bitrate, invalid sample rate, then the frame
  const junk = [0xff, 0xeb, 0x90, 0x00, 0xff, 0xf9, 0x90, 0x00, 0xff, 0xfb, 0xf0, 0x00, 0xff, 0xfb, 0x9c, 0x00, 0xff, 0xff, 0xff, 0xff];
  const b = new Uint8Array(junk.length + 16000);
  b.set(junk, 0);
  b.set(FRAME, junk.length);
  assert.equal(await audioSeconds('a.mp3', b.length, reader(b)), 1);
  // junk alone: no length
  const none = new Uint8Array(500);
  none.set(junk, 0);
  assert.equal(await audioSeconds('a.mp3', none.length, reader(none)), 0);
});

test('an mp3 with a small ID3 tag is read once: the frame after the tag is in the first bytes', async () => {
  // a 200-byte tag after its 10-byte header, then one second at 128 kbit/s
  const tag = 200;
  const size = 10 + tag + 16000;
  const b = new Uint8Array(size);
  b.set([0x49, 0x44, 0x33], 0);
  b[8] = (tag >> 7) & 127;
  b[9] = tag & 127;
  b.set([0xff, 0xfb, 0x90, 0x00], 10 + tag);
  const asked = [];
  const read = async (start, end) => {
    asked.push(start);
    return b.subarray(start, end);
  };
  assert.equal(await audioSeconds('a.mp3', size, read), 1);
  assert.deepEqual(asked, [0]);
});

/* An mp3 whose ID3 tag ends at byte 3000 of the 4 KB head, then pad bytes, then a frame with a Xing header of 1000
   frames (26.122 s): the frame or its header lies past the head, so a cut header must not be measured. */
function vbrMp3(pad) {
  const start = 3000;
  const size = start + pad + 200000;
  const b = new Uint8Array(size);
  b.set([0x49, 0x44, 0x33], 0);
  const tag = start - 10;
  b[7] = (tag >> 14) & 127;
  b[8] = (tag >> 7) & 127;
  b[9] = tag & 127;
  const f = start + pad;
  // MPEG 1 layer III, 128 kbit/s, 44.1 kHz, stereo: the Xing header follows 32 bytes of side information
  b.set([0xff, 0xfb, 0x90, 0x00], f);
  const x = f + 4 + 32;
  b.set([0x58, 0x69, 0x6e, 0x67, 0, 0, 0, 1, 0, 0, 0x03, 0xe8], x);
  return b;
}

test('an mp3 whose frame or Xing header lies past the first bytes read is measured from the bytes after its tag', async () => {
  for (const pad of [1060, 1200, 3000]) {
    const b = vbrMp3(pad);
    const read = async (start, end) => b.subarray(start, end);
    const s = await audioSeconds('a.mp3', b.length, read);
    assert.ok(Math.abs(s - 1000 * 1152 / 44100) < 1e-9, `padding ${pad}: ${s}`);
  }
});

test('a sound that is neither mp3 nor wav has no length read from it, and is not read', async () => {
  // an Ogg page holding bytes that look like an mp3 frame header
  const b = new Uint8Array(4000);
  putAscii(b, 0, 'OggS');
  b.set(FRAME, 27);
  let reads = 0;
  const read = async (start, end) => {
    reads++;
    return b.subarray(start, end);
  };
  assert.equal(await audioSeconds('a.ogg', b.length, read), 0);
  assert.equal(await audioSeconds('a.OGG', b.length, read), 0);
  assert.equal(reads, 0);
});

test('hash is the 32-bit FNV-1a of the string: the same number on every load, so a scene picks the same sounds', () => {
  // the offset basis and the published FNV-1a test values
  assert.equal(hash(''), 2166136261);
  assert.equal(hash('a'), 0xe40c292c);
  assert.equal(hash('foobar'), 0xbf9cf968);
  assert.notEqual(hash('scene-1'), hash('scene-2'));
  // non-Latin text: each character's code, an unsigned number
  assert.equal(hash('\u0412\u0435\u0434\u044c\u043c\u0430'), 793749116);
});

test('rng repeats the same numbers for the same seed, all between 0 and 1', () => {
  const a = rng(42);
  const b = rng(42);
  const c = rng(43);
  const first = Array.from({ length: 20 }, a);
  assert.deepEqual(Array.from({ length: 20 }, b), first);
  assert.notDeepEqual(Array.from({ length: 20 }, c), first);
  assert.ok(first.every(x => x >= 0 && x < 1));
});

test('cssUrl escapes quotes, parentheses, &, backslash and spaces', () => {
  assert.equal(cssUrl('m/images/a b.png'), 'm/images/a%20b.png');
  assert.equal(cssUrl(`it's "x" (1) & 2\\3`), 'it%27s%20%22x%22%20%281%29%20%26%202%5C3');
  assert.equal(cssUrl('tab\there'), 'tab%09here');
  assert.equal(cssUrl('plain/path-1_2.webp'), 'plain/path-1_2.webp');
});

test('esc makes text safe inside HTML and attributes', () => {
  assert.equal(esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc("it's"), "it's");
  assert.equal(esc(5), '5');
});

test('an action that is not connected says so in the console', t => {
  const said = [];
  t.mock.method(console, 'error', m => said.push(m));
  actions.sceneEnded({ id: 'X' });
  assert.equal(said.length, 1);
  assert.match(said[0], /actions\.sceneEnded is not connected/);
});

test('connect sets the known actions and refuses an unknown name', t => {
  const before = actions.switchGame;
  t.after(() => connect({ switchGame: before }));
  const got = [];
  connect({ switchGame: id => got.push(id) });
  actions.switchGame('g');
  assert.deepEqual(got, ['g']);
  assert.throws(() => connect({ swichGame: () => {} }), /no action swichGame/);
});

test('the search takes lowercase and the Cyrillic yo as ye', () => {
  // capital yo and zhe
  assert.equal(searchable('\u0401\u0436 A1M01'), '\u0435\u0436 a1m01');
  assert.equal(searchable(5), '5');
});

test('a recording that cannot be read has no length, and no length is remembered for it', async () => {
  const failing = () => Promise.reject(new Error('the server is gone'));
  assert.equal(await audioSeconds('a.mp3', 5000, failing), null);
  // a readable file without a length gives 0
  assert.equal(await audioSeconds('a.mp3', 4, () => Promise.resolve(new Uint8Array(4))), 0);
  const remembered = [];
  const store = {
    list: async () => [{ path: 'g_ru_voices/voices/x_narr_01.mp3', size: 5000, mtime: 1 }],
    read: failing,
    known: () => undefined,
    remember: (f, s) => remembered.push([f.path, s]),
  };
  const files = await load(store);
  assert.equal(files.duration('g_ru_voices/voices/x_narr_01.mp3'), 0);
  assert.deepEqual(remembered, []);
});

test('clamp keeps a value inside its range, and one that is not a number at the low end, never NaN', () => {
  assert.equal(clamp(NaN), 0);
  assert.equal(clamp(NaN, 3, 5), 3);
  assert.equal(clamp(0.5), 0.5);
  // past either end, infinities too: the nearest end
  assert.equal(clamp(-0.5), 0);
  assert.equal(clamp(Infinity), 1);
  assert.equal(clamp(-Infinity, 2, 4), 2);
  assert.equal(clamp(9, 2, 4), 4);
});

test('text on a color: white or dark, whichever reads better', () => {
  // gold needs dark text, red white
  assert.equal(readableOn('#b8862f', '#ffffff', '#0d1016'), '#0d1016');
  assert.equal(readableOn('#c8452f', '#ffffff', '#071019'), '#ffffff');
  assert.equal(readableOn('#fff', '#ffffff', '#000'), '#000');
  // an unparsed color format: the light one
  assert.equal(readableOn('rgb(1, 2, 3)', '#ffffff', '#000000'), '#ffffff');
});

test('the keyboard goes to the nearest control that can take it when its own is disabled or hidden', () => {
  const a = { id: 'a' };
  const off = { id: 'off', disabled: true };
  const gone = { id: 'gone', hidden: true };
  const b = { id: 'b' };
  // the control itself when it can
  assert.equal(liveControl([a, off, b], 0), a);
  // otherwise the next live one, past a hidden one; otherwise the one before
  assert.equal(liveControl([a, off, gone, b], 1), b);
  assert.equal(liveControl([a, off, gone], 1), a);
  // none live, or an index outside the list
  assert.equal(liveControl([off, gone], 0), null);
  assert.equal(liveControl([a, b], -1), null);
});

test('a broken ID3 tag gives no length, never a negative one, and nothing past the end is asked for', async t => {
  // an ID3 tag claiming 100 000 bytes in a 5000-byte file
  const b = new Uint8Array(5000);
  b.set([73, 68, 51, 3, 0, 0, 0, 6, 13, 32]);
  const asked = [];
  assert.equal(await audioSeconds('a.mp3', 5000, async (s, e) => {
    asked.push([s, e]);
    return b.subarray(s, e);
  }), 0);
  assert.ok(asked.every(([s, e]) => e > s && e <= 5000), JSON.stringify(asked));
  // a stored negative length counts as none
  const files = await load({ list: async () => [{ path: 'g_ru_voices/voices/x.mp3', size: 5000 }], read: async () => b, known: () => -3 });
  assert.equal(files.duration('g_ru_voices/voices/x.mp3'), 0);
  // an empty range (end before start) makes no request
  const fetched = [];
  const was = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    fetched.push(args);
    throw new Error('no fetch here');
  };
  t.after(() => {
    globalThis.fetch = was;
  });
  assert.equal((await httpStore().read('a/x.mp3', 10, 10)).length, 0);
  assert.deepEqual(fetched, []);
});

test('a translated attribute goes back to what the page had when its string is gone; one the page did not have is taken off', t => {
  const attrs = { 'aria-label': 'Full screen' };
  const button = {
    dataset: { i18nAttr: 'title:p.full; aria-label:p.full' },
    textContent: '',
    getAttribute: k => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = v; },
    removeAttribute: k => { delete attrs[k]; },
  };
  globalThis.document = { documentElement: {}, querySelectorAll: q => (q === '[data-i18n-attr]' ? [button] : []) };
  t.after(() => {
    delete globalThis.document;
    I18N.load({}, true);
    I18N.set('en');
  });
  I18N.load({ zz: { 'p.full': 'Zz' } }, true);
  I18N.set('zz');
  assert.deepEqual(attrs, { 'aria-label': 'Zz', title: 'Zz' });
  // drawn again in the same language: what the page had is still remembered, not the translation
  I18N.set('zz');
  // the interface module was removed
  I18N.load({}, true);
  I18N.set('zz');
  assert.deepEqual(attrs, { 'aria-label': 'Full screen' });
});

test('values put into an interface string are escaped for the page; T.text puts them in as they are', t => {
  t.after(() => {
    I18N.load({}, true);
    I18N.set('en');
  });
  I18N.load({ zz: { 'x.k': '<b>{0}</b> and {1}', 'x.n': { one: '{0} line', other: '{0} lines' } } }, true);
  I18N.set('zz');
  const name = '<img src=x onerror=alert(1)> & "Co"';
  assert.equal(T('x.k', name, 2), '<b>&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot;</b> and 2');
  assert.equal(T.text('x.k', name, 2), `<b>${name}</b> and 2`);
  // numbers pick the plural form and go in unchanged; a missing value leaves its place holder
  assert.equal(T('x.n', 1), '1 line');
  assert.equal(T('x.n', 5), '5 lines');
  assert.equal(T('x.k', 'a'), '<b>a</b> and {1}');
});

test('a key an object inherits is no string; __proto__ in a module changes no dictionary', t => {
  t.after(() => {
    I18N.load({}, true);
    I18N.set('en');
  });
  I18N.load({}, true);
  I18N.set('en');
  assert.equal(T('toString'), 'toString');
  assert.equal(T('constructor'), 'constructor');
  I18N.load({ zz: JSON.parse('{"__proto__": {"polluted": "yes"}, "toString": "own"}') }, true);
  I18N.set('zz');
  assert.equal(T('polluted'), 'polluted');
  assert.equal(T('toString'), 'own');
  assert.equal(T('hasOwnProperty'), 'hasOwnProperty');
  assert.equal({}.polluted, undefined);
});

test('the search text of a scene: its code, titles and lines in every language, made once', () => {
  const scene = {
    id: 'A1M01-START',
    _all: { title: { en: 'The Gate', ru: '\u0412\u043e\u0440\u043e\u0442\u0430' } },
    lines: [{ _all: { text: { en: 'Open it.', ru: '\u0401\u0436' } } }, { _all: { text: {} } }],
  };
  const text = sceneText(scene);
  for (const part of ['a1m01-start', 'the gate', 'open it.', '\u0432\u043e\u0440\u043e\u0442\u0430', '\u0435\u0436']) assert.ok(text.includes(part), part);
  // cached: later changes are not read (a new build gives new scenes)
  scene.lines.push({ _all: { text: { en: 'Later.' } } });
  assert.equal(sceneText(scene), text);
});

test('a module file the app reads: YAML, pictures and sound anywhere, JSON only as an interface file', () => {
  for (const p of ['m/module.yaml', 'm/scenes/act1.yml', 'm/images/bg/a.JPG', 'm/voices/x.mp3', 'm/ui/en.json', 'm/ui/pt-br.JSON']) assert.ok(DATA_FILE.test(p), p);
  for (const p of ['m/sfx/_manifest.json', 'm/notes.json', 'm/ui/more/x.json', 'm/readme.md', 'm/images/a.svg', 'M-x/a.yaml']) assert.ok(!DATA_FILE.test(p), p);
});
