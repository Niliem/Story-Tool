/* The app started as a browser starts it (js/main.js) on a page in memory, its module folders served by a stand-in
   for the local server: the first game opens, another is picked, the modules change under it, no game can open and
   the first screen says so (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { $, $$, page, settle, said } from './dom.mjs';
import { GAME, INDEX } from './page-game.mjs';
import { enc } from './helpers.mjs';

// a second game, as small as a game can be
const HOLLOW = {
  'h_core/module.yaml': 'id: h_core\nkind: game\nuniverse: story\ngame: h\n',
  'h_core/backgrounds.yaml': 'cave: {}\n',
  'h_core/images/bg/cave.png': 'x',
  // a light theme
  'h_core/style.yaml': 'colors: {ink: "#f4f1ea", paper: "#1a1a1a"}\n',
  'h_core/scenes/main.yaml': 'H-1:\n  lines: [{id: h-1_narr_01, bg: cave}]\n',
  'h_en/module.yaml': 'id: h_en\nkind: lang\ngame: h\nlang: en\n',
  'h_en/campaign.yaml': 'title: "Hollow"\n',
  'h_en/scenes.yaml': 'H-1: {title: "The cave"}\n',
  'h_en/phrases/narrator.yaml': 'narrator: {h-1_narr_01: "Dark."}\n',
};

/* The module folders the stand-in server serves: {path: text}. */
let served = {
  ...GAME,
  ...HOLLOW,
  // the page icon comes from story_core
  'story_core/style.yaml': 'app_icon: story_core/images/brand/icon.png\n',
  'story_core/images/brand/icon.png': 'x',
};

globalThis.fetch = async (url, opts = {}) => {
  const reply = (status, body) => new Response(body, { status });
  if (url === 'api/files') {
    return reply(200, JSON.stringify(Object.entries(served).map(([path, text]) => ({ path, size: enc.encode(text).length, mtime: 1 }))));
  }
  const path = url.replace(/^data\//, '').split('/').map(decodeURIComponent).join('/');
  if (!(path in served)) return reply(404, 'not found');
  const bytes = enc.encode(served[path]);
  const range = /^bytes=(\d+)-(\d+)$/.exec((opts.headers || {}).Range || '');
  return reply(range ? 206 : 200, range ? bytes.subarray(+range[1], +range[2] + 1) : bytes);
};

page(INDEX);
// the console is told why a game did not open: kept out of the test output
const told = [];
for (const m of ['error', 'warn']) console[m] = (...args) => told.push(args.join(' '));

await import('../js/main.js');
const { actions } = await import('../js/actions.js');
const { app } = await import('../js/state.js');
const { isBusy } = await import('../js/layers.js');

/* Waits until the app has done what it was asked (a game opened or failed). */
async function idle() {
  for (let i = 0; i < 200; i++) {
    await settle(2);
    if (!isBusy() && !document.body.classList.contains('booting')) return;
  }
  throw new Error('the app is still busy');
}

const cards = () => $$('#gallery .card').map(c => c.dataset.id);
const firstScreen = () => !$('#start').hidden && $('.shell').hidden && document.body.classList.contains('start-page');

test('at start-up the first game opens: its title in the tab, its scenes in the gallery, and it is remembered', async () => {
  await idle();
  assert.equal(firstScreen(), false);
  assert.equal(document.title, 'Tale');
  assert.match($('#appIcon').href, /story_core\/images\/brand\/icon\.png$/);
  assert.deepEqual(cards(), ['M1-A', 'M1-B', 'M2-A', 'Q1-A', 'J-1']);
  assert.equal(said($('.brand b')), 'Tale');
  assert.equal(JSON.parse(localStorage.getItem('story-tool-app')).game, 'g');
});

test('a game picked in the game list opens in place of the one before', async () => {
  await idle();
  $('#gameBtn').click();
  assert.deepEqual($$('#gameList li').map(li => li.dataset.id), ['g', 'h']);
  $('#gameList li[data-id="h"]').click();
  await idle();
  assert.equal(document.title, 'Hollow');
  assert.deepEqual(cards(), ['H-1']);
  // the browser's own controls follow the theme: light here, dark in the game before
  assert.equal(document.documentElement.style.colorScheme, 'light');
  assert.equal(JSON.parse(localStorage.getItem('story-tool-app')).game, 'h');
  // and back
  actions.switchGame('g');
  await idle();
  assert.equal(document.title, 'Tale');
  assert.equal(document.documentElement.style.colorScheme, 'dark');
});

test('when the modules change, the open game is built again with them; the search typed stays', async () => {
  await idle();
  const q = $('#q');
  q.value = 'gate';
  q.oninput({ target: q });
  assert.deepEqual(cards(), ['M1-A', 'M1-B']);
  served = {
    ...served,
    'g_core/scenes/main.yaml': served['g_core/scenes/main.yaml'] + 'M1-C:\n  lines: [{id: m1-c_narr_01, bg: hall}]\n',
    'g_en/scenes.yaml': served['g_en/scenes.yaml'] + 'M1-C: {title: "Act — The Gate › Escape"}\n',
  };
  actions.rebuild();
  await idle();
  assert.equal(app.game.id, 'g');
  assert.deepEqual(cards(), ['M1-A', 'M1-B', 'M1-C']);
  assert.equal(app.filter.q, 'gate');
  q.value = '';
  q.oninput({ target: q });
});

test('with no game left to open, the first screen says why and offers the module manager; a game back brings the page back', async () => {
  await idle();
  const all = served;
  // the game modules are gone: a known reason, the module manager explains it, the error is not shown
  served = Object.fromEntries(Object.entries(all).filter(([p]) => p.startsWith('story_core/')));
  actions.rebuild();
  await idle();
  assert.equal(firstScreen(), true);
  assert.equal(app.data, null);
  assert.equal(document.title, 'Story Tool');
  assert.ok($('#start .set'), 'no module manager');
  assert.equal($('#start .start-why'), null);
  // a broken module file: the reason is shown
  served = { ...all, 'g_core/campaign.yaml': 'parts: [\n', 'h_core/scenes/main.yaml': 'H-1: [\n' };
  actions.rebuild();
  await idle();
  assert.equal(firstScreen(), true);
  // the file and the place in it; the words after are the YAML parser's
  assert.match($('#start .start-why code')?.textContent ?? '', /^g_core\/campaign\.yaml, line 2, column 1: /);
  // the modules are whole again
  served = all;
  actions.rebuild();
  await idle();
  assert.equal(firstScreen(), false);
  assert.equal($('#start').hidden, true);
  // every scene as before, the one the test before added too
  assert.deepEqual(cards(), ['M1-A', 'M1-B', 'M1-C', 'M2-A', 'Q1-A', 'J-1']);
});
