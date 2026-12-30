/* The voice sheet of a game in a language: every line in scene order as a CSV to generate voices from. The
   scenes, the speakers and the recordings are read as the app reads them; the text is taken as written in phrases/,
   stress marks and voice tags included. The voice of each speaker comes from a file given with --voices, kept with
   the material of making the game, not in a module: the app never reads it. */
import fs from 'node:fs';
import path from 'node:path';
import { load as yamlLoad } from '../js/vendor/js-yaml.js';
import { YAML_OPTIONS } from '../js/data/files.js';
import { DATA, isMain, command, stop, outRefusal, writeOut } from './cli.mjs';
import { fsStore } from './fs-store.mjs';
import { load, DataError } from '../js/data/files.js';
import { Modules, Source, sceneLines } from '../js/data/module-set.js';
import { asMap, has, isMap, isYaml, words, spokenLine } from '../js/data/values.js';

const COLUMNS = ['id', 'scene', 'order', 'speaker', 'voice_id', 'model', 'stability', 'similarity_boost', 'text', 'tts',
  'prev_id', 'next_id', 'file', 'recorded'];
// the keys of a speaker's voice in the voices file
const VOICE_KEYS = ['voice_id', 'model', 'stability', 'similarity_boost'];

/* A CSV field: quoted when it holds ; " or a line break. */
function field(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/* {line ID: its text as written} of the language module mid: the app's own reading takes the stress marks and the
   voice tags out. */
function writtenTexts(files, mid) {
  // by line ID: no inherited keys
  const out = Object.create(null);
  for (const f of files.names(`${mid}/phrases`).filter(isYaml)) {
    for (const lines of Object.values(asMap(files.yaml(`${mid}/phrases/${f}`, {})))) {
      for (const [id, text] of Object.entries(asMap(lines))) {
        if (!has(out, id) && words(text) !== null) out[id] = words(text);
      }
    }
  }
  return out;
}

/* The voices file as read: {voices: {speaker: {voice_id, model, stability, similarity_boost}}, problems: [text]}.
   doc: the file's value; cast: the game's cast.yaml. Like the module check, it names a value of the wrong shape and a
   speaker who is not a character; a speaker with a broken voice is left out. */
export function readVoices(doc, cast) {
  const voices = {};
  const problems = [];
  if (!isMap(doc)) {
    if (doc !== null && doc !== undefined) problems.push('it must be a set of characters, each with its voice');
    return { voices, problems };
  }
  const shown = v => JSON.stringify(v);
  for (const [c, v] of Object.entries(doc)) {
    // the narrator need not be in cast.yaml (data/README.md)
    if (c !== 'narrator' && !has(cast, c)) problems.push(`character ${c} is not in cast.yaml`);
    if (!isMap(v)) {
      problems.push(`${c} must be {voice_id, model, stability, similarity_boost}, not ${shown(v)}`);
      continue;
    }
    const before = problems.length;
    for (const k of Object.keys(v).filter(x => !VOICE_KEYS.includes(x))) problems.push(`${c}: unknown key "${k}"`);
    if (typeof v.voice_id !== 'string' || !v.voice_id) problems.push(`${c}: voice_id must be the ID of the voice in the speech service`);
    if (v.model !== undefined && v.model !== null && typeof v.model !== 'string') problems.push(`${c}: model must be the name of the speech model`);
    for (const k of ['stability', 'similarity_boost']) {
      if (v[k] !== undefined && v[k] !== null && !(typeof v[k] === 'number' && v[k] >= 0 && v[k] <= 1)) problems.push(`${c}: ${k} must be a number from 0 to 1`);
    }
    if (problems.length === before) voices[c] = v;
  }
  return { voices, problems };
}

/* The game in the module files: its Source. Throws an Error when there is no such game, or the game has no such
   language. */
function gameSource(files, game, lang) {
  const src = new Source(new Modules(files), game);
  if (!has(src.langs, lang)) throw new Error(`the game ${game} has no language ${lang}`);
  return src;
}

/* The character an ID of scene code names by the game's line_id scheme ({scene}_{who}_{nn} without one), or
   undefined when the ID does not follow it. */
function namedBy(scheme, code) {
  const pattern = scheme ? scheme.pattern : '{scene}_{who}_{nn}';
  const parts = pattern.split(/(\{scene\}|\{who\}|\{nn\})/);
  const escape = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const by = { '{scene}': escape(code.toLowerCase()), '{who}': '(.+?)', '{nn}': '\\d+' };
  const re = new RegExp('^' + parts.map(p => (Object.hasOwn(by, p) ? by[p] : escape(p))).join('') + '$');
  return id => {
    const m = re.exec(id);
    return m && pattern.includes('{who}') ? m[1] : undefined;
  };
}

/* The sheet rows of game in lang from the module folders in data (or the module files given). voices: {speaker: its
   voice settings} (readVoices); none: the voice columns stay empty. Throws an Error when the game has no such
   language. */
export async function sheet(game, lang, { data = DATA, files = null, voices = {} } = {}) {
  files ??= await load(fsStore(data));
  const src = gameSource(files, game, lang);
  const scheme = isMap(src.campaign.line_id) && typeof src.campaign.line_id.pattern === 'string' ? src.campaign.line_id : null;
  const narrator = (scheme && words(scheme.narrator)) || 'narr';
  const texts = writtenTexts(files, src.langs[lang]);
  const speaker = src.speakers().who;
  const recorded = src.texts[lang].voices;
  const rows = [];
  for (const { code, scene, used } of src.sceneEntries()) {
    if (!used) continue;
    // in the order written, a line of several branches once
    const ids = [...new Set(sceneLines(scene).map(l => l.id))];
    const whoOf = namedBy(scheme, code);
    ids.forEach((id, i) => {
      // a line no phrases file has yet: the ID says who speaks
      const named = whoOf(id);
      const who = speaker[id] || (named === narrator ? 'narrator' : named);
      const v = voices[who] || {};
      const row = {
        id, scene: code, order: i + 1, speaker: who,
        voice_id: v.voice_id, model: v.model, stability: v.stability, similarity_boost: v.similarity_boost,
        text: texts[id], tts: texts[id] && spokenLine(texts[id]), prev_id: ids[i - 1], next_id: ids[i + 1], file: id + '.mp3',
        recorded: has(recorded, id) ? 'yes' : '',
      };
      rows.push(row);
    });
  }
  return rows;
}

export const toCsv = rows => '\uFEFF' + [COLUMNS, ...rows.map(r => COLUMNS.map(c => r[c]))].map(r => r.map(field).join(';')).join('\r\n') + '\r\n';

if (isMain(import.meta.url)) {
  const usage = 'node tools/voice-sheet.mjs <game> <lang> --out <file.csv> [--voices <file.yaml>]';
  const given = command(usage, { out: true, values: ['--voices'], words: true });
  const [game, lang] = given.rest;
  if (!game || !lang || !given.out || given.rest.length > 2) stop(usage);
  const out = path.resolve(given.out);
  const refused = outRefusal(out, 'the voice sheet');
  if (refused) stop(refused);
  let files;
  try {
    files = await load(fsStore(DATA));
    // only a game and a language the modules have: a mistyped one stops here, before any file is written
    gameSource(files, game, lang);
  } catch (e) {
    // a module file that cannot be read keeps its place; no such game or language: one line
    if (e instanceof DataError || /^(?:no game|the game|game ")/.test(e.message)) stop(e.message);
    throw e;
  }
  let voices = {};
  const vfile = given.values['--voices'];
  if (vfile) {
    let doc;
    try {
      doc = yamlLoad(fs.readFileSync(path.resolve(vfile), 'utf8'), YAML_OPTIONS);
    } catch (e) {
      // missing or not YAML: one line, not a stack
      stop(`the voices file ${vfile} cannot be read: ${e.code === 'ENOENT' ? 'there is no such file' : (e.reason || e.message)}`);
    }
    const read = readVoices(doc, gameSource(files, game, lang).cast);
    // nothing is written while the voices are wrong: a sheet with a voice left out would be generated as it is
    if (read.problems.length) stop([`the voices file ${vfile}:`, ...read.problems.map(p => '  ' + p)].join('\n'));
    voices = read.voices;
  }
  const rows = await sheet(game, lang, { files, voices });
  // a game without its game module has no scenes: the sheet there is is left as it is
  if (!rows.length) stop(`the game ${game} has no lines (is ${game}_core in data/?): nothing is written`);
  writeOut(out, toCsv(rows), 'the voice sheet');
  const missing = rows.filter(r => !r.text).length;
  console.log(`${rows.length} lines written to ${out}; ${rows.filter(r => r.recorded).length} recorded, ${missing} without text`);
}
