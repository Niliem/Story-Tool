/* A small game opened on the page in memory (dom.mjs), as main.js opens one: index.html, a game built from module
   files in memory, its state. For the tests of the gallery and the settings panel. Import dom.mjs first. */
import fs from 'node:fs';
import { page } from './dom.mjs';
import { CORE_MODULE, memStore } from './helpers.mjs';

const { load } = await import('../js/data/files.js');
const { build } = await import('../js/data/build.js');
const { I18N } = await import('../js/i18n.js');
const { app, localized, openGame } = await import('../js/state.js');

export const INDEX = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const scene = (id, extra = '') => `${id}:\n  lines: [{id: ${id.toLowerCase()}_narr_01, bg: hall${extra}}]\n`;

/* Three parts: the main one with two missions, a part of the west branch, an extra part of logs; two branches, a fate
   token, three party members and a hidden name. */
export const GAME = {
  ...CORE_MODULE,
  'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
  'g_core/campaign.yaml': "mission_code: 'M\\d'\nquest_code: 'Q\\d'\n"
    + 'parts:\n  main: {prefix: M}\n  west: {prefix: Q1, route: west}\n  logs: {extra: true}\n'
    + 'routes: {west: [Q1], east: [Q2]}\n',
  'g_core/settings.yaml': 'party: {heroes: [kai, wren], companions: [ash]}\nhidden_names: [wren]\n'
    + 'fates:\n  - {id: red, letters: AB}\n',
  'g_core/cast.yaml': 'kai: {color: "#ff0000"}\nwren: {color: "#00ff00"}\nash: {color: "#0000ff"}\n',
  'g_core/backgrounds.yaml': 'hall: {}\n',
  'g_core/images/bg/hall.png': 'x',
  'g_core/scenes/main.yaml': scene('M1-A') + scene('M1-B') + scene('M2-A'),
  'g_core/scenes/west.yaml': scene('Q1-A'),
  'g_core/scenes/logs.yaml': scene('J-1'),
  'g_core/conditions.yaml': 'J-1: {at: [M1], needs: [red-A]}\n',
  'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
  'g_en/campaign.yaml': 'title: "Tale"\nparts:\n  main: {name: "Main", chapter: "Act — {title}"}\n'
    + '  west: {name: "West"}\n  logs: {name: "Logs"}\nroutes: {west: "West road", east: "East road"}\n',
  'g_en/settings.yaml': 'fates: {names: {red: "Red"}, token: {red: "Red token"}}\n',
  'g_en/scenes.yaml': 'M1-A: {title: "Act — The Gate › Arrival", when: "At the start"}\n'
    + 'M1-B: {title: "Act — The Gate › Fight"}\nM2-A: {title: "Act — The Road › Start"}\n'
    + 'Q1-A: {title: "West road"}\nJ-1: {title: "A log"}\n',
  'g_en/cast.yaml': 'kai: {name: "Kai"}\nwren: {name: "Wren", alias: "The stranger"}\nash: {name: "Ash"}\n',
  'g_en/phrases/narrator.yaml': 'narrator: {m1-a_narr_01: "One.", m1-b_narr_01: "Two.", m2-a_narr_01: "Three.", '
    + 'q1-a_narr_01: "Four.", j-1_narr_01: "Five."}\n',
};

/* Interface strings with the values they show, for the tests that read them; any other string shows its key. */
export const STRINGS = {
  'set.party.count': '{0} in the party',
  'set.seen.n': '{0} of {1} watched',
  'set.file.saved': 'Saved',
  'set.file.loaded': 'Loaded {0} into {1}',
  'set.file.fail': 'Not loaded: {0}',
  'file.bad': 'not a progress file',
  'file.wrong': 'a file of {0}, not of {1}',
  'file.missing': 'a file of the game {0}, which is not here',
};

/* index.html on the page and GAME (or files) built and opened in English: returns app.built. */
export async function openTale(files = GAME) {
  page(INDEX);
  localStorage.clear();
  const built = build(await load(memStore(files)), 'g');
  I18N.load(built.ui, true);
  I18N.load({ en: STRINGS });
  I18N.set('en');
  app.built = built;
  openGame(localized(built));
  return built;
}
