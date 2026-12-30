/* tools/scene.mjs and tools/text.mjs: a scene as a script and as plain prose, from a small game kept in memory
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';

import { memStore, CORE_MODULE } from './helpers.mjs';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { sceneScript, pick, AskError } from '../tools/scene.mjs';
import { sceneText } from '../tools/text.mjs';

const STORY = {
  ...CORE_MODULE,
  'tale_core/module.yaml': 'id: tale_core\nkind: game\nuniverse: story\ngame: tale\n',
  'tale_core/campaign.yaml': 'parts: {one: {prefix: T1}}\n',
  'tale_core/settings.yaml': 'hidden_names: [kai]\n',
  'tale_core/cast.yaml': 'kai: {color: "#fff"}\nmira: {color: "#000"}\n',
  'tale_core/backgrounds.yaml': 'hall: {sfx: [wind]}\nyard: {}\n',
  // the build leaves out a background or opening image without its picture
  'tale_core/images/bg/hall.png': '',
  'tale_core/images/bg/yard.png': '',
  'tale_core/scenes/one.yaml': [
    'T1-A:',
    '  opening: yard',
    '  lines:',
    '    - {id: t1-a_narr_01, bg: hall}',
    '    - {id: t1-a_kai_01, alias: kai, cues: [door@0.5]}',
    '    - {id: t1-a_mira_01, bg: yard, offscreen: caption, reveals: kai}',
    '    - {id: t1-a_narr_02}',
    'T1-B:',
    '  lines: [{id: t1-b_narr_01, bg: hall}]',
    '',
  ].join('\n'),
  'tale_en/module.yaml': 'id: tale_en\nkind: lang\ngame: tale\nlang: en\n',
  'tale_en/scenes.yaml': 'T1-A: {title: "Part one › The hall", offscreen: {t1-a_mira_01: "A voice"}}\n',
  'tale_en/cast.yaml': 'kai: {name: Kai, alias: "The stranger"}\nmira: {name: Mira}\n',
  'tale_en/phrases/all.yaml': 'narrator: {t1-a_narr_01: "Night falls.", t1-b_narr_01: "Morning."}\nkai: {t1-a_kai_01: "Who goes there?"}\nmira: {t1-a_mira_01: "Open up!"}\n',
  'tale_en_voices/module.yaml': 'id: tale_en_voices\nkind: voices\ngame: tale\nlang: en\n',
};
const files = await load(memStore(STORY));
const d = build(files, 'tale');

test('a scene reads as a script: staging, names as the nameplate shows them, gaps marked', () => {
  const text = sceneScript(d, d.scenes[0], 'en', { voiced: true });
  const lines = text.split('\n');
  assert.equal(lines[0], '== T1-A — Part one › The hall · ' + d.scenes[0].dur.en);
  for (const s of ['[opening image yard]', '[background hall · sound wind]', '[effect door at 0.5]', 'Night falls. (no voice)',
    'The stranger (Kai): Who goes there? (no voice)', 'A voice (Mira, off screen): Open up! (no voice)',
    '[the name of kai is said here]', '[background yard]', '[no text] (no voice)']) {
    assert.ok(text.includes(s), s + '\n---\n' + text);
  }
  // the narrator has no nameplate
  assert.ok(lines.includes('Night falls. (no voice)'));
});

test('line IDs on request, recordings marked only when the language has a voices module, Markdown', () => {
  const plain = sceneScript(d, d.scenes[0], 'en');
  assert.ok(!plain.includes('no voice'));
  assert.ok(!plain.includes('‹'));
  assert.ok(sceneScript(d, d.scenes[0], 'en', { ids: true }).includes('Night falls.  ‹t1-a_narr_01›'));
  const md = sceneScript(d, d.scenes[0], 'en', { md: true, ids: true });
  assert.ok(md.startsWith('## T1-A — Part one › The hall'));
  assert.ok(md.includes('*background hall · sound wind*'));
  assert.ok(md.includes('**The stranger (Kai):** Who goes there? `t1-a_kai_01`'));
});

test('scenes are picked by scene, part or game ID in any case, with a language', () => {
  assert.deepEqual(pick(files, ['t1-a']).scenes.map(s => s.id), ['T1-A']);
  assert.deepEqual(pick(files, ['one', 'en']).scenes.map(s => s.id), ['T1-A', 'T1-B']);
  assert.deepEqual(pick(files, ['tale']).scenes.map(s => s.id), ['T1-A', 'T1-B']);
  // a scene named twice is shown once
  assert.deepEqual(pick(files, ['T1-A', 'one']).scenes.map(s => s.id), ['T1-A', 'T1-B']);
  const p = pick(files, ['T1-B']);
  assert.deepEqual([p.lang, p.voiced], ['en', true]);
  assert.throws(() => pick(files, ['nope']), /no game, part, scene or language nope/);
  assert.throws(() => pick(files, ['T1-A', 'de']), /no game, part, scene or language de/);
  assert.throws(() => pick(files, []), /name a scene, a part or a game/);
  // what is not found is told apart from a broken module file and from a mistake in the code
  assert.throws(() => pick(files, ['nope']), AskError);
});

test('scenes of two games are not mixed, whichever is named first; a game without scenes says so', async () => {
  // a second game without scenes
  const two = await load(memStore({ ...STORY, 'saga_core/module.yaml': 'id: saga_core\nkind: game\nuniverse: story\ngame: saga\n' }));
  assert.deepEqual(pick(two, ['T1-A', 'tale', 'en']).scenes.map(s => s.id), ['T1-A', 'T1-B']);
  assert.throws(() => pick(two, ['saga', 'T1-A']), /T1-A is in the game tale, the others asked for are in saga: one game at a time/);
  assert.throws(() => pick(two, ['T1-A', 'saga']), /saga is another game, the others asked for are in tale: one game at a time/);
  assert.throws(() => pick(two, ['tale', 'saga']), /one game at a time/);
  assert.throws(() => pick(two, ['saga']), /^Error: the game saga has no scenes$/);
  assert.throws(() => pick(two, ['saga', 'en']), /the game saga has no scenes/);
});

test('a scene as prose: lines one after another, a character after the name in brackets', () => {
  const text = sceneText(d, d.scenes[0], 'en');
  assert.equal(text, ['# T1-A — Part one › The hall', '', 'Night falls.', '', '[Kai] Who goes there?', '', '[Mira] Open up!', '', '[no text]', ''].join('\n'));
});

