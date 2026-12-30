/* What works with the modules there are, for the user rather than a module author.
   modules: {id: module.yaml} (Modules.modules()). Returns [{level, key, game, args}]:
     level  'ok'; 'need' — the game or the app does not work without it; 'less' — something is lost, the game still opens
     key    the interface string; in args a string is a module ID, a list is language codes */
import { gamesOf, missingRequires, universesOf } from './module-set.js';
import { sorted, has, truthy } from './values.js';

export function status(modules) {
  const out = [];
  const list = Object.values(modules);
  if (!list.length) return out;
  const universes = universesOf(modules);
  const anyUniverse = truthy(universes);
  if (!anyUniverse) out.push({ level: 'need', key: 'mod.s.core', args: ['kind: core'] });
  // without an interface module the page shows the keys of its strings
  if (!list.some(m => m.kind === 'ui' && m.lang)) out.push({ level: 'less', key: 'mod.s.noui', args: ['tool_<lang>', 'tool_en'] });
  // gamesOf, not Modules.games: the games are listed also while their universe is missing
  const games = gamesOf(modules);
  for (const g of sorted(Object.keys(games))) {
    const x = games[g];
    const langs = sorted(Object.keys(x.langs));
    if (!x.core) out.push({ level: 'need', key: 'mod.s.nocore', game: g, args: [g + '_core'] });
    if (!langs.length) out.push({ level: 'need', key: 'mod.s.nolang', game: g, args: [g + '_<lang>'] });
    const inUniverse = Boolean(x.universe) && has(universes, x.universe);
    // with no universe at all mod.s.core says it once for every game
    if (x.core && !inUniverse && anyUniverse) {
      out.push(x.universe
        ? { level: 'need', key: 'mod.s.world', game: g, args: [x.universe] }
        : { level: 'need', key: 'mod.s.nouniverse', game: g, args: [] });
    }
    // without the core module of its universe no game opens: only what is missing is said
    if (!x.core || !langs.length || !inUniverse) continue;
    out.push({ level: 'ok', key: 'mod.s.ready', game: g, args: [langs] });
    const voiced = langs.filter(l => l in x.voices);
    const silent = langs.filter(l => !(l in x.voices));
    if (voiced.length) out.push({ level: 'ok', key: 'mod.s.voiced', game: g, args: [voiced] });
    if (silent.length) out.push({ level: 'less', key: 'mod.s.silent', game: g, args: [silent, silent.map(l => `${g}_${l.replace(/-/g, '_')}_voices`).join(', ')] });
    // a module the game's own modules require that is not added
    const own = [x.core, ...Object.values(x.langs), ...Object.values(x.voices)];
    const needed = new Set(missingRequires(modules, own).map(([, r]) => r));
    for (const r of sorted(needed)) out.push({ level: 'less', key: 'mod.s.needs', game: g, args: [r] });
  }
  return out;
}
