/* The editor schemas of the module files (tools/schemas.mjs) and the rules table they come from (js/data/rules.js)
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { schemas, fileMap } from '../tools/schemas.mjs';
import { RULES, RULE_KEYS, rules } from '../js/data/rules.js';
import { APP } from '../tools/cli.mjs';
import { validate, globMatch } from './schema-check.mjs';

test('a schema names a key the app does not read and a value of the wrong kind', () => {
  const all = schemas();
  assert.deepEqual(validate(all.cast, { anwen: { color: '#fff', side: 'middle', hat: 1 } }), ['anwen.side: "middle" is not one of left, right', 'anwen.hat: a key the schema does not have']);
  // a color under a name the page keeps for something else
  assert.equal(validate(all.style, { colors: { glow: '#ffffff' } }).length, 0);
  assert.equal(validate(all.style, { colors: { serif: '#ffffff' } }).length, 1);
  // an unknown key on a line
  assert.deepEqual(validate(all.scenes, { 'A-1': { lines: [{ id: 'a', bg: 'b', fly: true }] } }), ['A-1.lines[0].fly: a key the schema does not have']);
  // a value of another kind than every shape: what kind it is and what it should be
  assert.deepEqual(validate(all.scenes, { 'A-1': { lines: [5] } }), ['A-1.lines[0]: an integer, not an object']);
  assert.deepEqual(validate(all.scenes, { 'A-1': { lines: [{ id: 'a_01' }, { id: 'a_02', bg: 'b' }] } }), []);
  // a bare ID and marks without an id are not lines
  assert.ok(validate(all.scenes, { 'A-1': { lines: ['a_01'] } }).length > 0);
  assert.ok(validate(all.scenes, { 'A-1': { lines: [{ bg: 'b' }] } }).length > 0);
  // lines by branch: a route block of lists of lines, nothing else beside route
  assert.deepEqual(validate(all.scenes, { 'A-1': { lines: [{ id: 'a_01' }, { route: { r: [{ id: 'a_02', bg: 'b' }], other: [] } }] } }), []);
  assert.ok(validate(all.scenes, { 'A-1': { lines: [{ route: { r: [{ bg: 'b' }] } }] } }).length > 0);
  assert.ok(validate(all.scenes, { 'A-1': { lines: [{ route: { r: [] }, bg: 'b' }] } }).length > 0);
  assert.ok(validate(all.rules, { textbox: { width: '1680px' } }).some(x => x.includes('textbox.width')));
  assert.ok(validate(all.rules, { frame: { fps: 30 } }).some(x => x.includes('frame.fps')));
  assert.deepEqual(validate(all.rules, { textbox: { width: 1600, padding: [40, 50], background: { corner_radius: 12 } } }), []);
  assert.ok(validate(all.phrases, { narrator: { a_01: 5 } }).length > 0);
  // a theme color name becomes a CSS variable: a-z, 0-9 and - only
  assert.deepEqual(validate(all.style, { colors: { 'ink-2': '#141922' } }), []);
  assert.ok(validate(all.style, { colors: { 'Bad Name': '#141922' } }).some(x => x.includes('colors.Bad Name')));
});

test('the rules table: every value in RULE_KEYS, defaults are usable values', () => {
  for (const [name, r] of Object.entries(RULES)) {
    let at = RULE_KEYS;
    for (const k of r.keys.filter(x => typeof x === 'string')) at = at[k];
    assert.ok(at !== undefined, `${name}: not in RULE_KEYS`);
    // the default is what an empty rules file gives
    assert.equal(rules({})[name], r.def, name);
  }
});

test('the player reads the rules only through rules(): no rule section is read as it is', () => {
  const dir = path.join(APP, 'js', 'player');
  // transitions.own is a catalog, read directly on purpose
  const sections = Object.keys(RULE_KEYS).filter(k => k !== 'transitions').join('|');
  const raw = new RegExp(`\\bR\\.(?:${sections})\\b|\\bR\\.transitions\\.(?!own\\b)\\w+`);
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((l, i) => {
      if (!l.trim().startsWith('//') && raw.test(l)) assert.fail(`js/player/${f}:${i + 1} reads the rules as they are: ${l.trim()}`);
    });
  }
});

test('a module file has one schema whatever the game is called: a game ID ending in a short word, a language with a subtag', () => {
  const kinds = rel => Object.entries(fileMap()).filter(([, globs]) => globs.some(g => globMatch(g, rel))).map(([k]) => path.basename(k, '.json'));
  for (const [rel, kind] of [
    ['data/tale_of_x_core/campaign.yaml', 'campaign'],
    ['data/tale_of_core/cast.yaml', 'cast'],
    ['data/my_ab_core/settings.yaml', 'settings'],
    ['data/tale_en/campaign.yaml', 'lang-campaign'],
    ['data/tale_of_x_en/cast.yaml', 'lang-cast'],
    ['data/tale_pt_br/settings.yaml', 'lang-settings'],
    ['data/tale_es_419/scenes.yaml', 'lang-scenes'],
    ['data/story_core/effects/own.yml', 'rules'],
  ]) {
    assert.deepEqual(kinds(rel), [kind], rel);
  }
});

test('the schemas take their limits from the rules: one corner radius, a font name, a catalog name, the original language', () => {
  const all = schemas();
  const bad = (schema, value) => validate(all[schema], value).length > 0;
  assert.equal(bad('rules', { textbox: { background: { corner_radius: 18 } } }), false);
  assert.equal(bad('rules', { textbox: { background: { corner_radius: 500 } } }), true);
  assert.equal(bad('rules', { textbox: { font: { family: 'PT Serif' } } }), false);
  assert.equal(bad('rules', { textbox: { font: { family: 'Serif"; color: red' } } }), true);
  assert.equal(bad('rules', { nameplate: { font: { weight: 600 } } }), false);
  assert.equal(bad('rules', { nameplate: { font: { weight: 950 } } }), true);
  assert.equal(bad('rules', { effects: { visual: { 'soft-snow': { overlay: 'fog' } } } }), false);
  assert.equal(bad('rules', { effects: { visual: { Snow_Fall: { overlay: 'fog' } } } }), true);
  assert.equal(bad('module', { id: 'g_core', kind: 'game', game: 'g', original: 'en', requires: 'story_core' }), false);
  assert.equal(bad('module', { id: 'g_core', kind: 'game', game: 'g', original: 'eng1' }), true);
  assert.equal(bad('module', { id: 'g_core', kind: 'game', game: 'g', requires: ['Story Core'] }), true);
});

test('the cast schema takes a character ID as the check does', () => {
  const cast = schemas().cast;
  assert.deepEqual(validate(cast, { 'river-warden': { color: '#ffffff' } }), []);
  assert.equal(validate(cast, { Old_Man2: { color: '#ffffff' } }).length, 1);
});
