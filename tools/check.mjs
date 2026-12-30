/* Module check from the command line, by the page's own build and check code (js/data/). Exits with 1 on a problem or
   a build warning (something the build left out). What the games share is checked once, before the games. */
import { fsStore } from './fs-store.mjs';
import { DATA, isMain, command } from './cli.mjs';
import { load, DataError } from '../js/data/files.js';
import { Modules } from '../js/data/module-set.js';
import { checkAll } from '../js/data/check.js';
import { everyLine, linePaths } from '../js/data/values.js';

// problems of one kind listed without --all
const SHOWN = 15;

/* Missing translations per language module of the game (v: its modules): lines, scene titles, names, and voices where
   the language is voiced at all (a voices module, or a recording); null where it is not. */
function gaps(d, v) {
  const lines = d.scenes.flatMap(everyLine);
  const out = {};
  for (const lang of Object.keys(v.langs)) {
    const silent = lines.filter(x => !(lang in x.voice)).length;
    out[lang] = {
      lines: lines.filter(x => !(lang in x.text)).length,
      titles: d.scenes.filter(s => !(lang in s.title)).length,
      names: Object.values(d.speakers).filter(p => !(lang in p.name)).length,
      voices: lang in v.voices || silent < lines.length ? silent : null,
    };
  }
  return out;
}

/* Prints {kind: [problems]}, the first ones or all; empty kinds only with empty. True when there are none. */
function listed(kinds, all, empty = true) {
  let ok = true;
  for (const [kind, items] of Object.entries(kinds)) {
    if (!items.length && !empty) continue;
    console.log(`    ${kind}: ${items.length}`);
    for (const x of all ? items : items.slice(0, SHOWN)) console.log('      ' + x);
    if (items.length > SHOWN && !all) console.log(`      … ${items.length - SHOWN} more (node tools/check.mjs --all shows all)`);
    if (items.length) ok = false;
  }
  return ok;
}

/* Prints what the games share (r: checkAll), silent when nothing is wrong. True when nothing is. */
function printShared(r, all) {
  if (!r.modules) {
    // a broken file of an interface module or a shared theme: say where, and go on with the games
    console.log(`modules: cannot read the data: ${r.broken[0].message}`);
    return false;
  }
  if (!Object.values(r.modules).flat().length) return true;
  console.log('modules (what the games share):');
  return listed(r.modules, all, false);
}

/* Prints game g (v: its modules, found: its part of checkAll), without what printShared covers. True when nothing
   is wrong. */
function printGame(g, v, found, all) {
  if (!v.core || !Object.keys(v.langs).length) {
    const missing = [[g + '_core', v.core], [g + '_<lang>', Object.keys(v.langs).length]].filter(([, ok]) => !ok).map(([x]) => x);
    console.log(`${g}: no module ${missing.join(' and ')}; the app will show only what exists`);
  }
  if (found.error) {
    // a broken file: say where, and go on with the next game
    console.log(`${g}: cannot read the data: ${found.error.message}`);
    return false;
  }
  const d = found.built;
  const lines = d.scenes.reduce((a, s) => a + everyLine(s).length, 0);
  const sounds = Object.values(d.sounds).reduce((a, s) => a + s.length, 0);
  // without a language module the game is shown in the interface languages: it has none of its own
  console.log(`${g}: langs ${Object.keys(v.langs).join(',') || 'none'} scenes ${d.scenes.length} lines ${lines} `
    + `speakers ${Object.keys(d.speakers).length} sounds ${sounds}`);
  for (const [lang, x] of Object.entries(gaps(d, v))) {
    const voices = x.voices === null ? 'not voiced' : `voices ${x.voices}`;
    console.log(`    ${lang} missing: lines ${x.lines} titles ${x.titles} names ${x.names} ${voices}`);
  }
  // the first line of a scene sets its weather as it sets its background; one without starts in default_weather: said,
  // so it gets one, but not a failure
  const noWeather = d.scenes.filter(s => linePaths(s).some(p => p.length && typeof p[0].weather !== 'string')).map(s => s.id);
  if (noWeather.length) {
    console.log(`    scenes whose first line has no weather mark (they start in default_weather): ${noWeather.length}`);
    for (const x of all ? noWeather : noWeather.slice(0, SHOWN)) console.log('      ' + x);
    if (noWeather.length > SHOWN && !all) console.log(`      … ${noWeather.length - SHOWN} more (node tools/check.mjs --all shows all)`);
  }
  // a build warning fails the check too; one a check names already is not listed again
  const ok = listed({ ...found.out, 'build warnings': found.warnings }, all);
  return ok;
}

/* Prints what no game uses and is not a problem: the pictures kept for later, and the files of a kind the app cannot
   read. By folder, and nothing when there are none. */
function printKept(r) {
  const byFolder = (title, paths) => {
    if (!paths.length) return;
    const folders = {};
    for (const x of paths) {
      const f = x.slice(0, x.lastIndexOf('/'));
      folders[f] = (folders[f] || 0) + 1;
    }
    console.log(`${title}: ${paths.length}`);
    for (const f of Object.keys(folders).sort()) console.log(`    ${f}: ${folders[f]}`);
  };
  byFolder('pictures no game shows, kept for later', r.reserve);
  byFolder('files of a kind the app cannot read (packed with their module, never shown)', r.unread);
}

/* Checks the modules in data (all: every problem in full); returns the exit code. */
export async function run({ all = false, data = DATA } = {}) {
  const store = fsStore(data);
  const files = await load(store);
  for (const p of store.links) console.log(`skipped, a link or junction: ${p} (neither checked nor packed)`);
  const mods = new Modules(files);
  let found;
  try {
    found = mods.modules();
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    // a broken module.yaml: nothing can be built until it is fixed
    console.log(`cannot read the modules: ${e.message}`);
    return 1;
  }
  console.log('module folders:', data);
  console.log('modules:', Object.keys(found).join(', '));
  const games = mods.games();
  const r = checkAll(files);
  let failed = !printShared(r, all);
  if (!Object.keys(mods.universes()).length) {
    console.log('no core module (kind: core) with a universe: no game can be built without one');
    failed = true;
  } else if (!Object.keys(games).length) {
    console.log('no games: at least one <game>_core or <game>_<lang> module of an added universe is needed');
    failed = true;
  }
  for (const [g, v] of Object.entries(games)) {
    if (!printGame(g, v, r.games[g], all)) failed = true;
  }
  printKept(r);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) {
  const given = command('node tools/check.mjs [--all]', { flags: ['--all'] });
  process.exit(await run({ all: given.flags.has('--all') }));
}
