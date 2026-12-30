/* The voice sheet (tools/voice-sheet.mjs): rows, voice tags, CSV, the command (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { put, tempDir } from './helpers.mjs';
import { APP, DATA } from '../tools/cli.mjs';
import { sheet, toCsv, readVoices } from '../tools/voice-sheet.mjs';

const TOOL = path.join(APP, 'tools', 'voice-sheet.mjs');

/* The rows of a CSV as Excel reads it: ; between cells, "" for a quote inside a quoted cell, the BOM and CR left out. */
function readCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted && c === '"' && s[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (quoted && c === '"') {
      quoted = false;
    } else if (quoted) {
      cell += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ';') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/* A game "g" in folder data: two parts, the first part's file holding two scenes; texts in lang. */
function game(data, lang = 'ru') {
  const text = `g_${lang.replace(/-/g, '_')}`;
  put(data, 'story_core/module.yaml', 'id: story_core\nkind: core\nuniverse: story\n');
  put(data, 'g_core/module.yaml', 'id: g_core\nkind: game\nuniverse: story\ngame: g\n');
  put(data, `${text}/module.yaml`, `id: ${text}\nkind: lang\ngame: g\nlang: ${lang}\n`);
  put(data, `${text}_voices/module.yaml`, `id: ${text}_voices\nkind: voices\ngame: g\nlang: ${lang}\n`);
  put(data, 'g_core/campaign.yaml', 'line_id: {pattern: \'{scene}_{who}_{nn}\', narrator: narr}\nparts:\n  one: {prefix: "A"}\n  two: {prefix: "B"}\n');
  // the parts give the order, not the file names
  put(data, 'g_core/scenes/two.yaml', 'B1:\n  lines:\n    - {id: b1_narr_01}\n');
  put(data, 'g_core/scenes/one.yaml', 'A1:\n  lines:\n    - {id: a1_narr_01}\n    - {id: a1_hero_01}\n    - {id: a1_narr_02}\nA2:\n  lines:\n    - {id: a2_guard_01}\n');
  put(data, `${text}/phrases/narrator.yaml`, 'narrator:\n  a1_narr_01: "Snow; and \\"wind\\"."\n  a1_narr_02: "Dawn."\n  b1_narr_01: "End."\n');
  put(data, `${text}/phrases/hero.yaml`, 'hero:\n  a1_hero_01: "Го́ры."\n');
  // a minor voice in minor.yaml: the speaker is the key inside, not the file name
  put(data, `${text}/phrases/minor.yaml`, 'guard:\n  a2_guard_01: "Halt!"\n');
  return text;
}

test('the sheet: every line in part and scene order, its speaker, neighbours in the scene, text with stress marks', async t => {
  const data = tempDir(t);
  game(data);
  const rows = await sheet('g', 'ru', { data });
  assert.deepEqual(rows.map(r => r.id), ['a1_narr_01', 'a1_hero_01', 'a1_narr_02', 'a2_guard_01', 'b1_narr_01']);
  assert.deepEqual(rows.map(r => r.speaker), ['narrator', 'hero', 'narrator', 'guard', 'narrator']);
  assert.deepEqual(rows.map(r => r.order), [1, 2, 3, 1, 1]);
  assert.equal(rows[0].prev_id, undefined);
  assert.equal(rows[0].next_id, 'a1_hero_01');
  // a scene's last line has no next one, even when another scene follows
  assert.equal(rows[2].next_id, undefined);
  assert.equal(rows[1].text, 'Го́ры.');
  assert.equal(rows[1].file, 'a1_hero_01.mp3');
});

test('voices: settings by speaker, empty without a chosen voice; recorded from the voices module, any subfolder and kind', async t => {
  const data = tempDir(t);
  const text = game(data);
  put(data, `${text}_voices/voices/act/a1_narr_01.mp3`, '');
  put(data, `${text}_voices/voices/a1_hero_01.wav`, '');
  // not a recording
  put(data, `${text}_voices/voices/a1_narr_02.txt`, '');
  const voices = { narrator: { voice_id: 'V1', model: 'eleven_v4', stability: 0.5, similarity_boost: 0.75 } };
  const rows = await sheet('g', 'ru', { data, voices });
  assert.deepEqual(rows.map(r => r.recorded), ['yes', 'yes', '', '', '']);
  assert.equal(rows[0].voice_id, 'V1');
  assert.equal(rows[0].stability, 0.5);
  assert.equal(rows[1].voice_id, undefined);
});

test('the voices file: the voice of each speaker; a value of the wrong shape and a speaker not in the cast are named', () => {
  const cast = { hero: {}, guard: {} };
  const good = readVoices({ hero: { voice_id: 'H1', model: 'eleven_v4', stability: 0.4, similarity_boost: 0.8 }, narrator: { voice_id: 'N1' } }, cast);
  assert.deepEqual(good.problems, []);
  assert.deepEqual(Object.keys(good.voices), ['hero', 'narrator']);
  const bad = readVoices({
    hero: { voice_id: 'H1' },
    guard: { voice_id: '', stability: 2, pitch: 3 },
    ghost: { voice_id: 'G1' },
    king: 'K1',
  }, cast);
  assert.deepEqual(bad.problems, [
    'guard: unknown key "pitch"',
    'guard: voice_id must be the ID of the voice in the speech service',
    'guard: stability must be a number from 0 to 1',
    'character ghost is not in cast.yaml',
    'character king is not in cast.yaml',
    'king must be {voice_id, model, stability, similarity_boost}, not "K1"',
  ]);
  // a speaker with a broken voice is left out
  assert.deepEqual(Object.keys(bad.voices), ['hero', 'ghost']);
  assert.deepEqual(readVoices([1, 2], cast).problems, ['it must be a set of characters, each with its voice']);
  // an empty file gives no voices and no problem
  assert.deepEqual(readVoices(null, cast), { voices: {}, problems: [] });
});

test('voices: none given, the voice columns stay empty; a voices.yaml left in the voices module is not read', async t => {
  const data = tempDir(t);
  const text = game(data);
  put(data, `${text}_voices/voices.yaml`, 'hero: {voice_id: H1, model: eleven_v4, stability: 0.4, similarity_boost: 0.8}\n');
  const rows = await sheet('g', 'ru', { data });
  assert.ok(rows.every(r => r.voice_id === undefined));
});
test('tts: the text with its voice tags in square brackets and its stress marks; a line without text stays in', async t => {
  const data = tempDir(t);
  const text = game(data);
  put(data, `${text}/phrases/hero.yaml`, 'hero:\n  a1_hero_01: "{whispers} Го́ры… {sighs} [sic] горы."\n');
  put(data, `${text}/phrases/minor.yaml`, 'guard:\n  a2_guard_99: "Elsewhere."\n');
  const rows = await sheet('g', 'ru', { data });
  const hero = rows.find(r => r.id === 'a1_hero_01');
  assert.equal(hero.text, '{whispers} Го́ры… {sighs} [sic] горы.');
  // a square bracket of the text would be read as a tag: it becomes a round one
  assert.equal(hero.tts, '[whispers] Го́ры… [sighs] (sic) горы.');
  assert.equal(rows.find(r => r.id === 'a1_narr_02').tts, 'Dawn.');
  // the guard's line is gone from the texts: its row stays, with no text, the speaker from the ID
  const guard = rows.find(r => r.id === 'a2_guard_01');
  assert.equal(guard.text, undefined);
  assert.equal(guard.tts, undefined);
  assert.equal(guard.speaker, 'guard');
});

test('a language with a subtag reads <game>_pt_br and its voices', async t => {
  const data = tempDir(t);
  const text = game(data, 'pt-br');
  put(data, `${text}_voices/voices/b1_narr_01.mp3`, '');
  const rows = await sheet('g', 'pt-br', { data });
  assert.equal(rows.length, 5);
  assert.equal(rows.find(r => r.id === 'b1_narr_01').recorded, 'yes');
});

test('the CSV: BOM, ; between columns, quotes where needed, the columns of the sheet; read back as written', async t => {
  const data = tempDir(t);
  const text = game(data);
  put(data, `${text}/phrases/hero.yaml`, 'hero:\n  a1_hero_01: "{low, steady voice} Go;\\nnow."\n');
  const rows = await sheet('g', 'ru', { data });
  const csv = toCsv(rows);
  assert.ok(csv.startsWith('\uFEFFid;scene;order;speaker;voice_id;model;stability;similarity_boost;text;tts;prev_id;next_id;file;recorded\r\n'));
  assert.ok(csv.includes('"Snow; and ""wind""."'));
  assert.ok(csv.endsWith('\r\n'));
  const back = readCsv(csv);
  assert.equal(back.length, rows.length);
  assert.equal(back[0].text, 'Snow; and "wind".');
  assert.equal(back[1].text, '{low, steady voice} Go;\nnow.');
  assert.equal(back[1].tts, '[low, steady voice] Go;\nnow.');
  assert.equal(back[1].order, '2');
});

test('the command: refuses an output inside the app, an unknown option, a missing game, language or --out', t => {
  const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });
  const inData = path.join(DATA, 'voice-sheet-test.csv');
  // should the refusal ever fail, the file it wrote is not left among the modules
  t.after(() => fs.rmSync(inData, { force: true }));
  const refused = run('tale', 'ru', '--out', inData);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /inside the app folder: choose a place outside the app/);
  assert.equal(fs.existsSync(inData), false);
  // a missing --out or language: the usage line, not a crash
  for (const r of [run('tale', 'ru'), run('tale', '--out', path.join(tempDir(t), 'x.csv'))]) {
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^node tools\/voice-sheet\.mjs <game> <lang> --out/);
    assert.equal(r.stderr, '');
  }
  assert.match(run('tale', 'ru', '--fast', '--out', 'x.csv').stdout, /unknown argument --fast/);
  assert.match(run('tale', 'ru', '--out', 'x.csv', '--voices').stdout, /^--voices needs a file: --voices <file>/);
  assert.match(run('tale', 'ru', '--out', 'x.csv', '--voices', 'a.yaml', '--voices=b.yaml').stdout, /^--voices is given twice/);
  assert.match(run('nosuchgame', 'ru', '--out', path.join(tempDir(t), 'x.csv')).stdout, /^no game "nosuchgame"/);
});

test('a scene file that is not named after a part is in the sheet too, after the parts', async t => {
  const data = tempDir(t);
  const text = game(data);
  put(data, 'g_core/scenes/extra.yml', 'X1:\n  lines:\n    - {id: x1_narr_01}\n');
  put(data, `${text}/phrases/extra.yaml`, 'narrator:\n  x1_narr_01: "Later."\n');
  const rows = await sheet('g', 'ru', { data });
  assert.deepEqual(rows.map(r => r.id), ['a1_narr_01', 'a1_hero_01', 'a1_narr_02', 'a2_guard_01', 'b1_narr_01', 'x1_narr_01']);
  assert.equal(rows[5].text, 'Later.');
});

test('a line no phrases file has yet: its speaker is read from the ID by the game line_id pattern', async t => {
  const data = tempDir(t);
  game(data);
  put(data, 'g_core/campaign.yaml', 'line_id: {pattern: \'{who}-{scene}-{nn}\', narrator: n}\nparts:\n  one: {prefix: "A"}\n  two: {prefix: "B"}\n');
  put(data, 'g_core/scenes/two.yaml', 'B1:\n  lines:\n    - {id: n-b1-01}\n    - {id: old-guard-b1-02}\n    - {id: odd_id}\n');
  const rows = await sheet('g', 'ru', { data });
  const b1 = rows.filter(r => r.scene === 'B1');
  assert.deepEqual(b1.map(r => r.speaker), ['narrator', 'old-guard', undefined]);
});
