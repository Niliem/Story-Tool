/* Voice tags in lines: never shown, as sent to the voice service, and what the check names (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { shownLine, spokenLine, voiceTagProblems } from '../js/data/values.js';
import { check } from '../js/data/check.js';
import { memStore, TALE, problems } from './helpers.mjs';

test('voice tags are never shown: a tag between words leaves one space, by punctuation, a quote or an end none', () => {
  assert.equal(shownLine('{whispers} Тише.'), 'Тише.');
  assert.equal(shownLine('Ве́тер стих… {sighs} Но ненадолго.'), 'Ветер стих… Но ненадолго.');
  assert.equal(shownLine('Ветер стих {sighs}.'), 'Ветер стих.');
  assert.equal(shownLine('«{whispers} Тише»'), '«Тише»');
  assert.equal(shownLine('Тише {sighs} — нет'), 'Тише — нет');
  // several tags in a row are one gap
  assert.equal(shownLine('x {sad} {whispers} y'), 'x y');
  assert.equal(shownLine('one\n{sighs} two'), 'one\ntwo');
  // a tag written into a word leaves the word whole
  assert.equal(shownLine('tea{gulps}time'), 'teatime');
  assert.equal(shownLine('Plain text, [sic] kept.'), 'Plain text, [sic] kept.');
});

test('voice tags as sent to the voice service: in square brackets; a square bracket of the text becomes round', () => {
  assert.equal(spokenLine('{low, steady voice} Го́ры [sic]. {sighs}'), '[low, steady voice] Го́ры (sic). [sighs]');
});

test('voice tags: a brace without its pair, a tag inside another, an empty one, one not in English, a line of tags only', () => {
  assert.deepEqual(voiceTagProblems('{whispers} Тише. {low, steady voice} Don\'t {half-laughs}.'), []);
  const unpaired = ['a brace without its pair, or a voice tag inside another: write {whispers}'];
  assert.deepEqual(voiceTagProblems('{whispers Тише.'), unpaired);
  assert.deepEqual(voiceTagProblems('whispers} Тише.'), unpaired);
  assert.deepEqual(voiceTagProblems('{a {b}} Тише.'), unpaired);
  assert.deepEqual(voiceTagProblems('{ } Тише.'), ['an empty voice tag {}']);
  assert.deepEqual(voiceTagProblems('{шёпотом} Тише.'), ['voice tag {шёпотом}: English words only (Latin letters, spaces, commas, hyphens, apostrophes)']);
  // a stress mark belongs to the words, not to a tag
  assert.equal(voiceTagProblems('{whíspers} Тише.').length, 1);
  assert.deepEqual(voiceTagProblems('{sighs} {laughs}'), ['voice tags with no words to show or say']);
});

test('voice tags in the game: the built line is without them; the check names a broken one with its file and line', async () => {
  const tagged = { ...TALE, 'tale_en/phrases/all.yaml': 'kai: {a1: "{whispers} Who goes there? {sighs}"}\n' };
  const d = build(await load(memStore(tagged)), 'tale');
  assert.equal(d.scenes[0].lines[0].text.en, 'Who goes there?');
  assert.deepEqual(await problems(tagged), []);
  const broken = { ...TALE, 'tale_en/phrases/all.yaml': 'kai: {a1: "{шёпотом Who goes there?"}\n' };
  assert.deepEqual(await problems(broken), ['tale_en/phrases/all.yaml: a1: a brace without its pair, or a voice tag inside another: write {whispers}']);
});

test('voice tags at the edges: a no-break space, a tag after the end of a sentence, spaces inside a tag', () => {
  const nbsp = String.fromCharCode(0xa0);
  const acute = String.fromCharCode(0x301);
  assert.equal(shownLine(`Hi${nbsp}{sighs}${nbsp}there`), 'Hi there');
  assert.equal(shownLine('Stop.{sighs}Go.'), 'Stop. Go.');
  assert.equal(spokenLine(' {  whispers } Hi '), '[whispers] Hi');
  assert.equal(spokenLine(' {sighs} Fine. '), '[sighs] Fine.');
  assert.deepEqual(voiceTagProblems(`{growls}${acute}`), ['voice tags with no words to show or say']);
});

test('voice tags with punctuation alone around them are named: a tag tells how words are said', () => {
  const said = ['voice tags with no words to show or say'];
  assert.deepEqual(voiceTagProblems('{growls}.'), said);
  assert.deepEqual(voiceTagProblems('{growls} —'), said);
  assert.deepEqual(voiceTagProblems('{growls} 3!'), []);
});
