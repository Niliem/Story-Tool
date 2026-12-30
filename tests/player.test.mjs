/* Player logic without a browser: text pages, transitions, timing, hidden names, a small game (node --test).
   Sound: sound.test.mjs; page layers: layers.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { wrap, paginate, paginateSubtitles, notePages, sentences } from '../js/player/text.js';
import { rules } from '../js/data/rules.js';
import { transition, ownTransitions, plateFor, revealedBy, prepare } from '../js/player/prepare.js';
import { segsOf, fadeGain, timeline, lineAt, jumpTarget, seekTarget } from '../js/player/timeline.js';
import { vfxSegs } from '../js/player/fx.js';
import { lineEnds } from '../js/player/index.js';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { I18N } from '../js/i18n.js';
import { localized } from '../js/state.js';
import { TALE, memStore, measure } from './helpers.mjs';

test('wrap: lines no wider than the limit', () => {
  const lines = wrap(measure, 'one two three four five', '', 100, 3, 0);
  assert.deepEqual(lines, ['one two', 'three four', 'five']);
  assert.ok(lines.every(l => measure(l) <= 100));
  // a word wider than a line is broken where the line is full; an emoji stays whole
  const long = wrap(measure, 'go abcdefghijklmnopqrstuvwxy \u{1F600}\u{1F600} end', '', 100, 9, 0);
  assert.deepEqual(long, ['go', 'abcdefghij', 'klmnopqrst', 'uvwxy \u{1F600}\u{1F600}', 'end']);
  assert.ok(long.every(l => measure(l) <= 100));
  // a word narrower than the line but wider than the room beside the page counter stays whole
  assert.deepEqual(wrap(measure, 'aaaaaaaaa bbbbbbbb', '', 100, 2, 40), ['aaaaaaaaa', 'bbbbbbbb']);
});

test('pages: whole sentences only, even in length', () => {
  const text = 'The first sentence. The second sentence. Third.';
  const pages = paginate(measure, text, '', 200, 1, 2, 0);
  assert.equal(pages.map(p => p.text).join(' '), text);
  assert.ok(pages.every(p => /[.!?…]$/.test(p.text)));
});

test('pages: a long sentence gets its own page with more lines', () => {
  const pages = paginate(measure, 'A very long sentence with many words.', '', 100, 2, 6, 0);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].lines.length > 2);
});

test('subtitle pages use the full width on the last line too', () => {
  // sentences of 10 and 9 characters: two full lines of 100 units
  const text = 'Aaaa bbbb. Cccc ddd.';
  const pages = paginateSubtitles(measure, text, '', 100, 2);
  assert.deepEqual(pages, [{ text, lines: ['Aaaa bbbb.', 'Cccc ddd.'] }]);
  // with room kept for the marker on the last line it needs two pages
  assert.equal(paginate(measure, text, '', 100, 2, 3, 20).length, 2);
});

test('subtitle pages: whole sentences, and a long sentence gets one line more', () => {
  const text = 'One two. Three four five six seven.';
  const pages = paginateSubtitles(measure, text, '', 100, 2);
  assert.equal(pages.map(p => p.text).join(' '), text);
  assert.deepEqual(pages.map(p => p.lines.length), [1, 3]);
  for (const p of pages) assert.ok(p.lines.every(l => measure(l) <= 100), p.text);
});

test('note sheet pages are no taller than the sheet allows', () => {
  // 240 + 3 × 62: three lines; 160 + 200: lines of 200 units
  const R = { notes: { style: { max_height: 426, width: 360 } } };
  const text = 'The first sentence is here. The second one is as long. A third one. And a fourth, the last one.';
  const pages = notePages(measure, R, text);
  assert.equal(pages.map(p => p.text).join(' '), text);
  assert.ok(pages.length > 1);
  for (const p of pages) {
    assert.ok(p.lines.length <= 3, p.text);
    assert.ok(p.lines.every(l => measure(l) <= 200), p.text);
  }
  // a taller sheet holds the same text on fewer pages
  const tall = { notes: { style: { max_height: 2000, width: 360 } } };
  assert.ok(notePages(measure, tall, text).length < pages.length);
});

test('a note sheet always has at least three lines', () => {
  const R = { notes: { style: { max_height: 100, width: 360 } } };
  // three sentences filling three lines stay on one page
  const pages = notePages(measure, R, 'One two three four. Five six seven. Eight.');
  assert.equal(pages.length, 1);
  assert.equal(pages[0].lines.length, 3);
});

test('empty text', () => {
  assert.deepEqual(paginate(measure, '  ', '', 100, 3, 4, 0), [{ text: '', lines: [] }]);
});

const R = {
  transitions: {
    own: {
      insert: { in: { type: 'crossfade', sec: 0.4, sound: 'insert' }, out: { type: 'crossfade', sec: 0.4 } },
      vision: { in: { type: 'dip_to_black', sec: 1.5 }, out: { type: 'crossfade', sec: 2 } },
    },
    same_place: { sec: 0.8 },
    new_place: { sec: 1 },
  },
};

test('transitions between pictures', () => {
  const own = { 'a-letter': 'insert' };
  assert.equal(transition(R, 'a-hall', 'a-hall', own).type, 'none');
  assert.equal(transition(R, 'a-hall', 'a-letter', own).type, 'crossfade');
  assert.equal(transition(R, 'a-hall', 'a-letter', own).sound, 'insert');
  assert.equal(transition(R, 'a-letter', 'a-hall', own).sec, 0.4);
  assert.equal(transition(R, 'a-hall', 'a-hall-burning', own).type, 'crossfade');
  assert.equal(transition(R, 'a-hall', 'b-road', own).type, 'dip_to_black');
  // a new kind of transition comes from the data alone
  own['a-dream'] = 'vision';
  assert.deepEqual(transition(R, 'a-hall', 'a-dream', own), { type: 'dip_to_black', sec: 1.5 });
  assert.deepEqual(transition(R, 'a-dream', 'a-hall', own), { type: 'crossfade', sec: 2 });
});

test('a line with a transition of its own gives it to its background', () => {
  const scene = { lines: [{ bg: 'a-hall' }, { bg: 'a-letter', transition: 'insert' }, { bg: 'a-hall', transition: 'insert' }] };
  assert.deepEqual(ownTransitions(scene), { 'a-letter': 'insert', 'a-hall': 'insert' });
  assert.deepEqual(ownTransitions({ lines: [{ bg: 'a-hall' }] }), {});
});

test('sound: fades in at the start, not interrupted between segments with the same sound', () => {
  const items = [{ bg: 'A', start: 3, end: 10 }, { bg: 'B', start: 10, end: 20 }, { bg: 'C', start: 20, end: 27 }];
  const p = { lead: 3, tail: 3, total: 30, items };
  const segs = segsOf(p, { A: ['wind'], B: ['wind', 'fire'], C: [] });
  assert.equal(segs[0].start, 0);
  assert.equal(segs[2].end, 30);
  // rises from zero
  assert.ok(fadeGain(p, segs, 'wind', 0.5) < 0.5);
  // does not dip at the A→B boundary
  assert.equal(fadeGain(p, segs, 'wind', 10), 1);
  // fire fades in early
  assert.ok(fadeGain(p, segs, 'fire', 8.5) > 0 && fadeGain(p, segs, 'fire', 8.5) < 1);
  // silence in a segment without sound
  assert.equal(fadeGain(p, segs, 'wind', 25), 0);
});

test('a weather mark on the same picture starts a segment of its own: its sounds and effects fade in from that line', () => {
  const items = [{ bg: 'A', start: 3, end: 10 }, { bg: 'A', air: 'A@snowing', start: 10, end: 20 }];
  const p = { lead: 3, tail: 3, total: 23, items };
  const segs = segsOf(p, { A: ['gale'], 'A@snowing': ['snow'] });
  assert.deepEqual(segs.map(s => [s.air, s.start, s.end]), [['A', 0, 10], ['A@snowing', 10, 23]]);
  assert.equal(fadeGain(p, segs, 'snow', 9.5, { early: false }), 0);
  assert.equal(fadeGain(p, segs, 'snow', 15, { early: false }), 1);
  assert.equal(fadeGain(p, segs, 'gale', 12), 0);
});

test('an outro on the last line\'s picture goes on in the weather of the last line', () => {
  const items = [{ bg: 'A', start: 3, end: 10 }, { bg: 'A', air: 'A@snowing', start: 10, end: 20 }];
  const p = { lead: 3, tail: 3, total: 26, speechEnd: 20, items, outcome: { bg: 'A' } };
  const segs = segsOf(p, { A: ['gale'], 'A@snowing': ['snow'] });
  assert.deepEqual(segs.map(s => [s.air, s.start, s.end]), [['A', 0, 10], ['A@snowing', 10, 26]]);
});

test('a visual effect fades in only once its picture is shown, and goes on over a picture that has it too', () => {
  const items = [{ bg: 'A', start: 3, end: 10 }, { bg: 'B', start: 10, end: 20 }, { bg: 'C', start: 20, end: 27 }];
  const p = { lead: 3, tail: 3, total: 30, items };
  const segs = segsOf(p, { A: [], B: ['snow'], C: ['snow'] });
  // nothing over the picture before
  assert.equal(fadeGain(p, segs, 'snow', 9.5, { early: false }), 0);
  assert.ok(fadeGain(p, segs, 'snow', 9.5) > 0);
  assert.ok(fadeGain(p, segs, 'snow', 11, { early: false }) > 0);
  assert.equal(fadeGain(p, segs, 'snow', 20, { early: false }), 1);
});

test('an effect of two places is not interrupted by the dip to black between them', () => {
  const items = [{ bg: 'yard', start: 3, end: 10 }, { bg: 'peak', start: 10, end: 20 }, { bg: 'cave', start: 20, end: 27 }];
  const p = { lead: 3, tail: 3, total: 30, items, own: {}, scene: { vfx: { yard: ['snow'], peak: ['snow'], cave: [] } } };
  const segs = vfxSegs(p, R);
  // the next place is shown at the middle of the dip (1 s): the effects of the place before stay until then
  assert.deepEqual(segs.map(s => [s.start, s.end]), [[0, 10.5], [10.5, 20.5], [20.5, 30]]);
  for (const t of [9.9, 10, 10.2, 10.5, 11]) assert.equal(fadeGain(p, segs, 'snow', t, { early: false }), 1, String(t));
  // gone by the time the place without it is shown
  assert.equal(fadeGain(p, segs, 'snow', 20.5, { early: false }), 0);
});

test('sound: the outro frame of another picture has its own sounds from the end of speech', () => {
  const items = [{ bg: 'A', start: 3, end: 10 }, { bg: 'B', start: 10, end: 20 }];
  const p = { lead: 3, tail: 2, total: 26, speechEnd: 20, items, outcome: { bg: 'C' } };
  const segs = segsOf(p, { A: ['wind'], B: [], C: ['fire'] });
  assert.deepEqual(segs.map(s => [s.air, s.start, s.end]), [['A', 0, 10], ['B', 10, 20], ['C', 20, 26]]);
  assert.equal(fadeGain(p, segs, 'fire', 22), 1);
  // an outro on the last line's picture goes on in its segment
  const same = segsOf({ ...p, outcome: { bg: 'B' } }, { A: [], B: ['rain'] });
  assert.deepEqual(same.map(s => [s.air, s.start, s.end]), [['A', 0, 10], ['B', 10, 26]]);
  // an outro in its own weather plays what that weather has there, not what the bare picture has
  const storm = segsOf({ ...p, outcome: { bg: 'C', air: 'C@storm' } }, { A: [], B: [], C: ['fire'], 'C@storm': ['fire', 'gale'] });
  assert.deepEqual(storm.at(-1), { air: 'C@storm', bg: 'C', start: 20, end: 26, names: ['fire', 'gale'] });
});

test('a named transition with a length that is not a usable number takes the length of its kind', () => {
  const rr = rules(R);
  const bad = { ...R, transitions: { ...R.transitions, own: { odd: { in: { type: 'dip_to_black' }, out: { type: 'crossfade', sec: 'slow' } }, huge: { in: { type: 'crossfade', sec: 600 } } } } };
  const own = { 'x-odd': 'odd', 'y-huge': 'huge' };
  assert.equal(transition(bad, 'a-hall', 'x-odd', own).sec, rr.newPlaceSec);
  assert.equal(transition(bad, 'x-odd', 'a-hall', own).sec, rr.samePlaceSec);
  assert.equal(transition(bad, 'a-hall', 'y-huge', own).sec, rr.samePlaceSec);
  assert.ok(Number.isFinite(transition(bad, 'a-hall', 'zz-none', { 'zz-none': 'missing' }).sec));
});

test('next and back: the title card, the last line and the outro', () => {
  const items = [{ start: 3, end: 10 }, { start: 10, end: 20 }, { start: 20, end: 30 }];
  const p = { items, speechEnd: 30, total: 34 };
  assert.equal(lineAt(items, 0), 0);
  assert.equal(lineAt(items, 15), 1);
  assert.equal(lineAt(items, 32), 2);
  // on the title card, next is the first line, not the second
  assert.deepEqual(jumpTarget(p, 1, 1), { line: 0 });
  // back on the title card goes to its start, never forward
  assert.deepEqual(jumpTarget(p, 1, -1), { t: 0 });
  // a page of lines from the title card or from the outro counts from there
  assert.deepEqual(jumpTarget(p, 1, 2), { line: 1 });
  assert.deepEqual(jumpTarget(p, 1, 5), { line: 2 });
  assert.deepEqual(jumpTarget(p, 31, -2), { line: 1 });
  assert.deepEqual(jumpTarget(p, 31, -5), { line: 0 });
  assert.deepEqual(jumpTarget(p, 12, 1), { line: 2 });
  assert.deepEqual(jumpTarget(p, 12, -1), { line: 0 });
  // the last line: the rest of it, then the outro
  assert.deepEqual(jumpTarget(p, 25, 1), { t: 30 });
  assert.deepEqual(jumpTarget(p, 31, 1), { t: 34 });
  // on the outro, back is the last line again
  assert.deepEqual(jumpTarget(p, 31, -1), { line: 2 });
  // at the end there is nothing further: next does not start the scene again; back is the last line
  assert.equal(jumpTarget(p, 34, 1), null);
  assert.equal(jumpTarget(p, 34, 5), null);
  assert.deepEqual(jumpTarget(p, 34, -1), { line: 2 });
  // several lines at once stop at the ends
  assert.deepEqual(jumpTarget(p, 12, 5), { line: 2 });
  assert.deepEqual(jumpTarget(p, 25, -5), { line: 0 });
});

const data = {
  speakers: { vesh: { plate: "Ve'sh" }, crowd: { plate: 'Voice from the crowd' } },
  hidden_names: [{ speaker: 'vesh', alias: 'Creature', revealed_by: ['s2_narr_01'] }],
};
const lineScene = { s1_vesh_01: 'S1', s2_narr_01: 'S2' };

test('hidden name: until the name is spoken or marked', () => {
  const line = { id: 's1_vesh_01', who: 'vesh', alias: 'vesh' };
  assert.equal(plateFor(data, lineScene, line, { known_names: {}, seen: {} }, 'S1'), 'Creature');
  assert.equal(plateFor(data, lineScene, line, { known_names: { vesh: true }, seen: {} }, 'S1'), "Ve'sh");
  assert.equal(plateFor(data, lineScene, line, { known_names: {}, seen: { S2: true } }, 'S1'), "Ve'sh");
  // the scene where the name is spoken does not count itself
  assert.equal(revealedBy(data, lineScene, 'vesh', { seen: { S2: true } }, 'S2'), '');
});

test('hidden name: on a route where the name is already known, the name', () => {
  const line = { id: 's1_vesh_01', who: 'vesh', alias: 'vesh', known_on_route: 'east' };
  assert.equal(plateFor(data, lineScene, line, { known_names: {}, seen: {}, route: 'west' }, 'S1'), 'Creature');
  assert.equal(plateFor(data, lineScene, line, { known_names: {}, seen: {}, route: 'east' }, 'S1'), "Ve'sh");
});

test('off-screen voice: caption instead of the name', () => {
  const line = { id: 'x', who: 'crowd', offscreen: 'caption', caption: 'Voice outside' };
  assert.equal(plateFor(data, lineScene, line, { known_names: {}, seen: {} }, 'S1'), 'Voice outside');
  const asSpeaker = { ...line, offscreen: 'name' };
  assert.equal(plateFor(data, lineScene, asSpeaker, { known_names: {}, seen: {} }, 'S1'), 'Voice from the crowd');
});

/* A game in one language, through the real localized() from state.js. */
function onLanguage(lang, of) {
  I18N.set(lang);
  return localized(of);
}

/* A small game made here: the same steps without the real modules. */
const small = build(await load(memStore({
  ...TALE,
  'tale_core/scenes/one.yaml': 'T1-A:\n  lines:\n    - {id: n1, bg: hall}\n    - {id: a1}\n    - {id: n2}\n',
  'tale_en/phrases/all.yaml': 'narrator: {n1: "The hall is cold and the fire is long dead.", n2: "'
    + 'Nobody answers. '.repeat(60).trim() + '"}\nkai: {a1: "Who goes there?"}\n',
})), 'tale');
const NO_PROGRESS = { known_names: {}, seen: {}, route: '' };

test('a scene of a small game is prepared and timed: pages, a picture, lines one after another, the outro after the last', () => {
  const d = onLanguage('en', small), s = d.scenes[0];
  const p = prepare(s, { data: d, R: d.rules, S: NO_PROGRESS, measure, lineScene: {} });
  timeline(p, [0, 2.5, 0]);
  assert.deepEqual(p.items.map(it => it.l.id), ['n1', 'a1', 'n2']);
  assert.deepEqual(p.items.map(it => it.narr), [true, false, true]);
  for (const it of p.items) assert.ok(it.pic.src && it.pages.length >= 1, it.l.id);
  // a long line takes several pages, and their time adds up to the line's
  const long = p.items[2];
  assert.ok(long.pages.length > 1);
  assert.equal(long.pages[0].start, long.start);
  // each line starts where the one before ended; the first after the lead-in
  assert.equal(p.items[0].start, p.lead);
  assert.equal(p.items[1].start, p.items[0].end);
  assert.equal(p.items[2].start, p.items[1].end);
  // a recorded line lasts as long as its recording and the hold after it
  assert.equal(p.items[1].voiceDur, 2.5);
  assert.ok(Math.abs(p.items[1].end - p.items[1].start - 2.5 - p.hold) < 1e-9);
  assert.equal(p.speechEnd, long.end);
  assert.ok(p.total > p.speechEnd);
  // the card of the scene tells the same length
  const [min, sec] = s.dur.split(':').map(Number);
  timeline(p, [0, 0, 0]);
  assert.ok(Math.abs(p.total - (min * 60 + sec)) <= 0.5 + 1e-9, `the card says ${s.dur}, the player plays ${p.total} s`);
});

test('two backgrounds are one place by as many words of their names as the rules say', () => {
  const words = n => ({ transitions: { ...R.transitions, same_place: { sec: 0.8, words: n } } });
  assert.equal(transition(words(1), 'a-hall', 'a-road').type, 'crossfade');
  assert.equal(transition(words(3), 'a-hall-x', 'a-hall-y').type, 'dip_to_black');
  // not a whole number above 0 (the check reports it): still at least one word
  assert.equal(transition(words(0.5), 'a-hall', 'b-hall').type, 'dip_to_black');
});

test('no lead-in or no fade-out: the sound cuts in and out, its volume is always a number', () => {
  const segs = [{ start: 0, end: 10, names: ['wind'] }, { start: 10, end: 20, names: ['fire'] }];
  for (const p of [{ lead: 0, tail: 0 }, { lead: 0, tail: 3 }, { lead: 3, tail: 0 }]) {
    for (const t of [0, 0.5, 5, 9.99, 10, 15, 19.99]) {
      for (const name of ['wind', 'fire']) assert.ok(Number.isFinite(fadeGain(p, segs, name, t)), `${JSON.stringify(p)} ${name} at ${t}`);
    }
  }
  assert.equal(fadeGain({ lead: 0, tail: 0 }, segs, 'wind', 0), 1);
  assert.equal(fadeGain({ lead: 0, tail: 0 }, segs, 'fire', 10), 1);
  assert.equal(fadeGain({ lead: 0, tail: 0 }, segs, 'wind', 10), 0);
});

test('a line of thousands of short sentences is split at once, and nothing of it is lost', () => {
  const text = 'Yes. '.repeat(5000).trim();
  const t0 = Date.now();
  const pages = paginate(measure, text, '', 1584, 3, 4, 140);
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
  assert.ok(pages.every(p => p.lines.length <= 3));
  assert.equal(pages.map(p => p.text).join(' '), text);
});

test('a click on the progress line: the title card, a line, the outro; a scene without them has lines only', () => {
  const items = [{ start: 3, end: 10 }, { start: 10, end: 20 }];
  const p = { items, lead: 3, speechEnd: 20, total: 27, opening: { key: 'title' }, outcome: { bg: 'end' } };
  assert.deepEqual(seekTarget(p, 0.5), { t: 0 });
  assert.deepEqual(seekTarget(p, 3), { line: 0 });
  assert.deepEqual(seekTarget(p, 12), { line: 1 });
  assert.deepEqual(seekTarget(p, 19.9), { line: 1 });
  assert.deepEqual(seekTarget(p, 20), { t: 20 });
  assert.deepEqual(seekTarget(p, 27), { t: 20 });
  const plain = { ...p, opening: null, outcome: null };
  assert.deepEqual(seekTarget(plain, 0.5), { line: 0 });
  assert.deepEqual(seekTarget(plain, 26), { line: 1 });
});

test('the narrator color goes into the page only when it is a color', () => {
  const d = onLanguage('en', small);
  const scene = d.scenes[0];
  const S = NO_PROGRESS;
  const color = value => {
    const R = structuredClone(d.rules);
    R.textbox = { ...R.textbox, narrator_text_color: value };
    const p = prepare(scene, { data: d, R, S, measure, lineScene: {} });
    return p.items.find(it => it.narr).color;
  };
  assert.equal(color('#aabbcc'), '#aabbcc');
  assert.equal(color('url(data:image/png;base64,AAAA)'), '#f2f0ea');
  assert.equal(color(7), '#f2f0ea');
});

test('a long line filled page by page: the same pages as one sentence at a time, and fast with any number of lines', () => {
  let calls = 0;
  const counted = t => {
    calls++;
    return measure(t);
  };
  // reference: the plain fill, one sentence at a time
  const oneByOne = (text, w, m) => {
    const sn = text.split(/(?<=[.!?…])\s+/);
    const fits = (i, j) => j - i === 1 || wrap(measure, sn.slice(i, j).join(' '), '', w, m, 0).length <= m;
    const pages = [];
    let from = 0;
    for (let j = 1; j <= sn.length; j++) {
      if (j < sn.length && fits(from, j + 1)) continue;
      pages.push(sn.slice(from, j).join(' '));
      from = j;
    }
    return pages;
  };
  const words = ['A.', 'Yes.', 'The long word here.', 'Short!', 'Is it so?', 'Xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.'];
  for (let r = 0; r < 40; r++) {
    const text = Array.from({ length: 61 + r * 9 }, (_, i) => words[(i * 13 + r) % words.length]).join(' ');
    for (const [w, m] of [[1584, 3], [700, 5], [300, 1]]) {
      assert.deepEqual(paginate(measure, text, '', w, m, m + 1, 0).map(p => p.text), oneByOne(text, w, m), `${r} ${w} ${m}`);
    }
  }
  paginate(counted, 'Yes. '.repeat(3000).trim(), '', 1584, 1000, 1001, 0);
  assert.ok(calls < 200000, `${calls} measures`);
});

test('layout numbers of another shape: the text is laid out as with the defaults', () => {
  const d = onLanguage('en', small);
  const scene = d.scenes[0];
  const S = NO_PROGRESS;
  const pages = R => prepare(scene, { data: d, R, S, measure, lineScene: {} }).items.map(it => it.pages.map(p => p.lines.length).join(','));
  const odd = structuredClone(d.rules);
  odd.textbox = { ...odd.textbox, width: '1680px', padding: [44, '48'], font: { size: '40px' } };
  assert.deepEqual(pages(odd), pages(d.rules));
  // the long line does take several pages: the comparison is not of one page with one page
  assert.ok(pages(d.rules).some(x => x.includes(',')), pages(d.rules).join(' | '));
  assert.equal(rules(odd).textWidth, rules(d.rules).textWidth);
});

test('a note darkens the frame only while its text is shown: not on the title card or the outro frame', () => {
  const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app.css'), 'utf8');
  // every rule that blurs or darkens under a note waits for the stage to leave idle (title card, outro)
  const rules = css.split('}').filter(r => /\.stage\.note\b/.test(r) && /filter\s*:/.test(r));
  assert.ok(rules.length > 0);
  for (const r of rules) {
    const selectors = r.split('{')[0].split(',').filter(s => s.includes('.stage.note'));
    for (const s of selectors) assert.ok(s.includes('.stage.note:not(.idle)'), s.trim());
  }
});

test('the characters and effects fade out of a note as the picture does: a filter transition outside the note too', () => {
  const css = fs.readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  const ruleOf = sel => {
    const at = css.indexOf(sel);
    assert.ok(at >= 0, sel);
    return css.slice(at, css.indexOf('}', at));
  };
  for (const sel of ['.fx-layer,.fx-canvas{', '.stage-sprites{']) assert.match(ruleOf(sel), /transition:[^;}]*filter .5s/, sel);
  // a state of the stage sets no transition of its own, which would replace the filter's
  for (const sel of ['.stage.idle .stage-sprites,.stage.lore .stage-sprites{', '.stage.note:not(.idle) .stage-bg,']) {
    assert.doesNotMatch(ruleOf(sel), /transition:/, sel);
  }
});

test('manual mode waits at the end of every line, the last one too, and not again once the click has passed it', () => {
  const last = { start: 20, end: 30 };
  assert.equal(lineEnds(last, 29.99, 30.01), true);
  assert.equal(lineEnds(last, 25, 26), false);
  // held just before the end, every frame reaches it again
  assert.equal(lineEnds(last, 29.999, 30.015), true);
  // after the click: the outro and the end of the scene play on
  assert.equal(lineEnds(last, 30, 30.016), false);
  assert.equal(lineEnds(last, 33, 34), false);
});

test('sentences end at . ! ? or … before spaces; the spaces between them are dropped, other dots keep a sentence whole', () => {
  assert.deepEqual(sentences('Go. Now!  Why?\nWait… So'),['Go.', 'Now!', 'Why?', 'Wait…', 'So']);
  assert.deepEqual(sentences('Mt.Byodo... is far. '), ['Mt.Byodo...', 'is far.', '']);
  assert.deepEqual(sentences('One'), ['One']);
  assert.deepEqual(sentences(''), ['']);
});
