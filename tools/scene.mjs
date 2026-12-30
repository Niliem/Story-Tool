/* A scene as a script: the staging with the lines of one language, by the page's own build; for proofreading and
   voice actors. Missing texts show as [no text], so gaps are visible. A --out file ending in .md is Markdown. */
import path from 'node:path';
import { fsStore } from './fs-store.mjs';
import { DATA, isMain, command, stop, outRefusal, writeOut } from './cli.mjs';
import { load, DataError } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { Modules } from '../js/data/module-set.js';
import { has, stem, basename } from '../js/data/values.js';

const base = p => (p ? stem(basename(p)) : '');

/* What was asked for is not there (pick): the tool says so with its usage. */
export class AskError extends Error {}

/* pick() for a command: what is not found ends it with the usage, a module file that cannot be read with its place;
   anything else is a mistake in the code and keeps its stack. */
export function pickOrStop(files, words, usage) {
  try {
    return pick(files, words);
  } catch (e) {
    if (e instanceof AskError) stop(`${e.message}. ${usage}`);
    if (e instanceof DataError) stop(e.message);
    throw e;
  }
}

/* One scene as lines of text. d: a built game; lang: the language; ids: add the line IDs; md: Markdown; voiced: the
   language has a voices module, so a line without a recording is marked. */
export function sceneScript(d, scene, lang, { ids = false, md = false, voiced = false } = {}) {
  const out = [];
  const stage = text => out.push(md ? `*${text}*` : `   [${text}]`);
  const title = scene.title[lang] || '[no title]';
  const dur = scene.dur[lang] ? ` · ${scene.dur[lang]}` : '';
  out.push(md ? `## ${scene.id} — ${title}${dur}` : `== ${scene.id} — ${title}${dur}`);
  if (scene.cond[lang]) out.push(md ? `> ${scene.cond[lang]}` : `   ${scene.cond[lang]}`);
  out.push('');
  if (scene.opening) stage(`opening image ${scene.opening}`);
  // hidden names by character, in this language
  const alias = Object.fromEntries(d.hidden_names.map(k => [k.speaker, k.alias[lang]]));
  // the lines without a branch of their own, then each branch the scene plays otherwise (route blocks), in full
  for (const [route, lines] of [[null, scene.lines], ...Object.entries(scene.route_lines || {})]) {
    if (route) stage(`on the branch ${route}${scene.route_dur[route][lang] ? ` · ${scene.route_dur[route][lang]}` : ''}`);
    let bg = null;
    let air = null;
    let figure = null;
    for (const l of lines) {
      // the background in the line's weather (build.js air)
      const now = l.air || l.bg;
      if (l.bg !== bg || now !== air) {
        const vfx = (scene.vfx[now] || []).join(', ');
        const sfx = (scene.sfx[now] || []).join(', ');
        const what = l.bg !== bg ? `background ${l.bg}` : `weather ${l.weather || 'changes'}`;
        stage(`${what}${vfx ? ` · effects ${vfx}` : ''}${sfx ? ` · sound ${sfx}` : ''}`);
        bg = l.bg;
        air = now;
      }
      const fig = l.figure || null;
      if (fig !== figure) {
        stage(fig ? `figure ${base(fig)}` : 'figure removed');
        figure = fig;
      }
      for (const o of l.cues || []) stage(`effect ${o.replace('@', ' at ')}`);
      const who = l.who === 'narrator' ? '' : (d.speakers[l.who] || {}).plate?.[lang] || l.who;
      // what the nameplate says: the caption of an off-screen voice, the hidden name, or the name
      let plate = who;
      if (l.offscreen && l.caption && l.caption[lang]) plate = `${l.caption[lang]} (${who}, off screen)`;
      else if (l.alias && Object.hasOwn(alias, l.alias) && alias[l.alias]) plate = `${alias[l.alias]} (${who})`;
      if (l.note) plate = `${plate ? plate + ', ' : ''}note`;
      const text = l.text[lang] || '[no text]';
      const sec = (l.voice_sec || {})[lang];
      let voice = '';
      if (sec) voice = ` (voice ${sec.toFixed(1)} s)`;
      else if (l.voice[lang]) voice = ' (voice)';
      else if (voiced) voice = ' (no voice)';
      const id = ids ? (md ? ` \`${l.id}\`` : `  ‹${l.id}›`) : '';
      if (md) out.push(`${plate ? `**${plate}:** ` : ''}${text}${voice}${id}`, '');
      else out.push(`${plate ? plate + ': ' : ''}${text}${voice}${id}`);
      if (l.reveals) stage(`the name of ${l.reveals.join(', ')} is said here`);
    }
  }
  if (scene.outcome) stage(`outcome frame ${scene.outcome}`);
  out.push('');
  return out.join('\n');
}

/* Scenes asked for by words: a game ID, a part ID or a scene ID (any case), or <game>:<ID> for an ID of several
   games; a language code of a game picks the language. Returns {d (the built game), lang, voiced (the language has a
   voices module), scenes}, or throws an AskError with what was not found, for words of two games, or for a game
   without scenes. */
export function pick(files, words) {
  const no = message => new AskError(message);
  const mods = new Modules(files);
  const games = Object.keys(mods.games());
  // by game ID: no inherited keys
  const built = Object.create(null);
  const game = g => (built[g] ??= build(files, g));
  // why a game was passed over: told when the word is found nowhere
  const unread = [];
  // looking for a word in every game: a game with a file that cannot be read is passed over, unless it is asked for
  const readable = g => {
    try {
      return game(g);
    } catch (e) {
      if (!(e instanceof DataError)) throw e;
      if (!unread.includes(e.message)) unread.push(e.message);
      return null;
    }
  };
  let lang = null;
  const found = [];
  let where = null;
  // the scenes asked for are of one game: g is the game of the word w
  const oneGame = (g, w) => {
    where ??= g;
    if (where !== g) throw no(`${w} is in the game ${g}, the others asked for are in ${where}: one game at a time`);
  };
  for (const w of words) {
    const low = w.toLowerCase();
    if (games.includes(low)) {
      if (where !== null && where !== low) throw no(`${w} is another game, the others asked for are in ${where}: one game at a time`);
      where = low;
      found.push(...game(low).scenes);
      continue;
    }
    // <game>:<ID> names a part or scene of that game, for an ID that several games have
    const [, named, id] = /^([^:]+):(.+)$/.exec(low) || [null, null, low];
    if (named !== null && !games.includes(named)) throw no(`no game ${named} (in ${w})`);
    const hits = [];
    for (const g of named === null ? games : [named]) {
      const d = named === null ? readable(g) : game(g);
      if (!d) continue;
      const scenes = d.scenes.filter(s => String(s.part).toLowerCase() === id || s.id.toLowerCase() === id);
      if (scenes.length) hits.push({ g, scenes });
    }
    // an ID of several games: the game already asked for, or none of them
    const mine = hits.some(h => h.g === where) ? hits.filter(h => h.g === where) : hits;
    if (mine.length > 1) {
      const names = mine.map(h => h.g);
      throw no(`${w} is a part or scene ID in several games (${names.join(', ')}): name the game with it, as in ${names[0]}:${w}`);
    }
    if (mine.length) {
      oneGame(mine[0].g, w);
      found.push(...mine[0].scenes);
      continue;
    }
    if (named !== null) throw no(`the game ${named} has no part or scene ${id}`);
    // a language code, looked at last: a part may have a short ID like "one"
    if (games.some(g => has(mods.games()[g].langs, low))) {
      lang = low;
      continue;
    }
    throw no(`no game, part, scene or language ${w}` + (unread.length ? ` (a game was not read: ${unread.join('; ')})` : ''));
  }
  if (!found.length && where !== null) throw no(`the game ${where} has no scenes`);
  if (!found.length) throw no('name a scene, a part or a game');
  const d = game(where);
  lang ??= d.game.langs.includes('en') ? 'en' : d.game.langs[0];
  if (!d.game.langs.includes(lang)) throw no(`the game ${where} has no language ${lang} (it has ${d.game.langs.join(', ')})`);
  const voiced = has(mods.games()[where].voices, lang);
  return { d, lang, voiced, scenes: [...new Map(found.map(s => [s.id, s])).values()] };
}

if (isMain(import.meta.url)) {
  const usage = 'node tools/scene.mjs <scene|part|game|game:scene|game:part> [lang] [--ids] [--out <file>]';
  const given = command(usage, { flags: ['--ids'], out: true, words: true });
  const refused = given.out ? outRefusal(given.out, 'the script') : null;
  if (refused) stop(refused);
  const files = await load(fsStore(DATA));
  const asked = pickOrStop(files, given.rest, usage);
  const md = !!given.out && given.out.toLowerCase().endsWith('.md');
  const opts = { ids: given.flags.has('--ids'), md, voiced: asked.voiced };
  const text = asked.scenes.map(s => sceneScript(asked.d, s, asked.lang, opts)).join('\n');
  if (given.out) {
    const file = path.resolve(given.out);
    writeOut(file, text, 'the script');
    console.log(`${asked.scenes.length} scenes (${asked.lang}) written to ${file}`);
  } else {
    process.stdout.write(text);
  }
}
