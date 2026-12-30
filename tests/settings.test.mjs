/* The settings panel as the user sees it (js/settings.js) on a page in memory: where the party is, the branch, who is
   in the party, known names, fate tokens, watched scenes, the progress file saved and loaded, reset (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { $, $$, Event, settle, said } from './dom.mjs';
import { GAME, STRINGS, openTale } from './page-game.mjs';

const { toggleDrawer, redrawDrawer } = await import('../js/settings.js');
const { renderAll } = await import('../js/gallery.js');
const { app, takeStored } = await import('../js/state.js');
const { connect } = await import('../js/actions.js');
const { I18N } = await import('../js/i18n.js');

const switched = [];
connect({ switchLang: msg => switched.push(msg) });

/* The game opened afresh and drawn, the panel open. */
async function panel() {
  await openTale();
  renderAll();
  toggleDrawer(true);
  switched.length = 0;
}

const key = k => $(`#drawerBody [data-key="${k}"]`);
const stored = () => JSON.parse(localStorage.getItem('story-tool-game:g'));
const card = id => $(`#gallery .card[data-id="${id}"]`);

/* window.confirm answering yes or no until t ends; returns the questions asked. */
function answer(t, yes) {
  const questions = [];
  globalThis.confirm = q => {
    questions.push(q);
    return yes;
  };
  t.after(() => {
    delete globalThis.confirm;
  });
  return questions;
}

test('the panel opens with the keyboard on its close button and gives it back to the settings tab when closed', async () => {
  await panel();
  assert.ok($('#drawer').classList.contains('open'));
  assert.equal($('#drawer').inert, false);
  assert.equal(document.activeElement, $('#closeSettings'));
  const headings = $$('#drawerBody h3').map(said);
  for (const h of ['set.where', 'set.route', 'set.party', 'set.names', 'set.fates', 'set.seen', 'set.file', 'set.reset']) {
    assert.ok(headings.includes(h), h);
  }
  toggleDrawer(false);
  assert.ok(!$('#drawer').classList.contains('open'));
  assert.equal($('#drawer').inert, true);
  assert.equal(document.activeElement, $('#openSettings'));
});

test('the party: heroes are in from the start; a press takes a member in or out, counted, stored', async () => {
  await panel();
  const pressed = () => $$('#drawerBody .pc').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.key);
  assert.deepEqual(pressed(), ['party:kai', 'party:wren']);
  assert.equal(said($('#drawerBody .note-box')), '2 in the party');
  key('party:ash').click();
  assert.deepEqual(pressed(), ['party:kai', 'party:wren', 'party:ash']);
  assert.equal(said($('#drawerBody .note-box')), '3 in the party');
  assert.equal(stored().party.ash, true);
  key('party:kai').click();
  assert.deepEqual(pressed(), ['party:wren', 'party:ash']);
  assert.equal(stored().party.kai, false);
  // no art: the first letter of the name
  assert.equal(said(key('party:kai').querySelector('.pc-face')), 'K');
});

test('the branch: a press picks it, keeps the keyboard on it and dims the scenes of the other branch', async () => {
  await panel();
  const options = $$('#drawerBody .seg button').filter(b => b.dataset.key.startsWith('route:'));
  assert.deepEqual(options.map(said), ['set.route.none', 'West road', 'East road']);
  // the row is a named group: a screen reader says what is being chosen
  assert.equal(options[0].parentNode.getAttribute('role'), 'group');
  assert.equal(options[0].parentNode.getAttribute('aria-label'), 'set.route');
  key('route:east').focus();
  key('route:east').click();
  assert.equal(app.S.route, 'east');
  assert.equal(stored().route, 'east');
  assert.equal(key('route:east').getAttribute('aria-pressed'), 'true');
  assert.equal(key('route:').getAttribute('aria-pressed'), 'false');
  // the panel was drawn anew: the keyboard is on the same button
  assert.equal(document.activeElement, key('route:east'));
  assert.ok(card('Q1-A').classList.contains('locked'));
});

test('where the party is: the list of missions by part, a pick moves "Now at the table"', async () => {
  await panel();
  const sel = key('mission');
  assert.deepEqual(sel.querySelectorAll('optgroup').map(g => g.label), ['Main']);
  assert.deepEqual(sel.options.map(o => [o.value, said(o)]), [['M1', 'The Gate'], ['M2', 'The Road']]);
  assert.equal(sel.value, 'M1');
  sel.value = 'M2';
  sel.dispatchEvent(new Event('change'));
  assert.equal(app.S.mission, 'M2');
  assert.deepEqual($$('#now .card').map(c => c.dataset.id), ['M2-A']);
});

test('a hidden name: shown by its alias until marked known; a fate token: held or not, and the scenes that need it', async () => {
  await panel();
  const names = key('names:wren');
  assert.equal(names.getAttribute('aria-checked'), 'false');
  assert.match(said(names.closest('.row')), /set\.names\.alias/);
  names.click();
  assert.equal(app.S.known_names.wren, true);
  assert.equal(key('names:wren').getAttribute('aria-checked'), 'true');
  assert.ok(card('J-1').classList.contains('unmet'));
  key('fate:red:A').click();
  assert.equal(key('fate:red:A').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(stored().fates, { 'red:A': true });
  assert.ok(!card('J-1').classList.contains('unmet'));
});

test('watched scenes: forgotten only after a yes; nothing to forget, nothing to press', async t => {
  await panel();
  assert.equal(key('seen').disabled, true);
  app.S.seen['M1-A'] = true;
  redrawDrawer();
  assert.equal(key('seen').disabled, false);
  assert.match(said(key('seen').closest('section')), /1 of 5 watched/);
  const no = answer(t, false);
  key('seen').click();
  assert.equal(no.length, 1);
  assert.equal(app.S.seen['M1-A'], true);
  answer(t, true);
  key('seen').click();
  assert.deepEqual({ ...app.S.seen }, {});
  assert.match(said(key('seen').closest('section')), /0 of 5 watched/);
});

test('reset after a yes: party, branch, tokens and the place at the table go back to the start', async t => {
  await panel();
  key('party:ash').click();
  key('route:west').click();
  key('fate:red:B').click();
  answer(t, false);
  key('reset').click();
  assert.equal(app.S.route, 'west');
  answer(t, true);
  key('reset').click();
  assert.equal(app.S.route, '');
  assert.deepEqual({ ...app.S.fates }, {});
  assert.equal(app.S.party.ash, false);
  assert.equal(stored().route, '');
  assert.equal(key('route:').getAttribute('aria-pressed'), 'true');
});

/* The file a press on "save" gives the browser to download: {name, data}. */
async function savedFile() {
  let a = null;
  const catcher = e => {
    if (e.target.localName === 'a') a = e.target;
  };
  document.body.addEventListener('click', catcher);
  key('file:save').click();
  document.body.removeEventListener('click', catcher);
  assert.ok(a, 'no download');
  return { name: a.download, data: JSON.parse(await resolveObjectURL(a.href).text()) };
}

/* A file picked in the chooser of "load", and the panel after it is read. */
async function pick(name, text) {
  const input = $('#drawerBody input[type=file]');
  key('file:load').click();
  input.files = [new File([text], name, { type: 'application/json' })];
  input.dispatchEvent(new Event('change'));
  await settle();
}

const msg = () => $('#drawerBody .set-msg');

test('the progress file: saved with the game\'s progress, loaded back into a fresh start', async () => {
  await panel();
  key('party:ash').click();
  key('route:west').click();
  app.S.seen['M1-B'] = true;
  const { name, data } = await savedFile();
  assert.match(name, /^story-tool-g-progress-\d{4}-\d\d-\d\d\.json$/);
  assert.equal(data.game, 'g');
  assert.equal(data.progress.route, 'west');
  assert.equal(said(msg()), 'Saved');
  // a fresh start, then the file
  await panel();
  assert.equal(app.S.route, '');
  await pick('mine.json', JSON.stringify(data));
  assert.equal(app.S.route, 'west');
  assert.equal(app.S.party.ash, true);
  assert.equal(app.S.seen['M1-B'], true);
  assert.equal(stored().route, 'west');
  // the panel is drawn anew with what was done, and a screen reader is told
  assert.equal(said(msg()), 'Loaded mine.json into Tale');
  assert.equal(key('route:west').getAttribute('aria-pressed'), 'true');
  // announced a moment later, so the same text is read again
  await new Promise(done => setTimeout(done, 60));
  assert.equal($('#announce').textContent, 'Loaded mine.json into Tale');
  assert.deepEqual(switched, []);
});

/* The small game in English and Russian, the panel open in English. */
async function panelInTwoLanguages() {
  await openTale({
    ...GAME,
    'g_ru/module.yaml': 'id: g_ru\nkind: lang\ngame: g\nlang: ru\n',
    'g_ru/campaign.yaml': 'title: "Сказка"\n',
  });
  I18N.load({ ru: { ...STRINGS, 'set.file.loaded': 'Загружен {0} в {1}' } });
  renderAll();
  toggleDrawer(true);
  switched.length = 0;
}

test('a progress file in the other language of the game: loaded, and the page goes over to that language', async t => {
  t.after(() => I18N.set('en'));
  await panelInTwoLanguages();
  assert.deepEqual(app.langs.sort(), ['en', 'ru']);
  const { data } = await savedFile();
  data.settings.lang = 'ru';
  data.progress.route = 'west';
  await pick('mine.json', JSON.stringify(data));
  assert.equal(app.S.lang, 'ru');
  assert.equal(app.S.route, 'west');
  assert.equal(I18N.lang, 'ru');
  assert.equal(stored().route, 'west');
  // the page is drawn again in Russian, with the message in it
  assert.deepEqual(switched, ['Загружен mine.json в Сказка']);
  await new Promise(done => setTimeout(done, 60));
  assert.equal($('#announce').textContent, 'Загружен mine.json в Сказка');
});

test('a progress file in a language the game is not in: loaded in the language being read', async () => {
  await panelInTwoLanguages();
  const { data } = await savedFile();
  data.settings.lang = 'de';
  data.progress.route = 'east';
  await pick('mine.json', JSON.stringify(data));
  assert.equal(app.S.route, 'east');
  assert.equal(app.S.lang, 'en');
  assert.equal(I18N.lang, 'en');
  assert.deepEqual(switched, []);
  assert.equal(said(msg()), 'Loaded mine.json into Tale');
});

test('progress another tab stored while a file was being chosen: a press in the panel after a failed pick is stored all the same', async () => {
  await panel();
  const input = $('#drawerBody input[type=file]');
  key('file:load').click();
  // another tab marks a scene watched meanwhile (main.js: takeStored, then the page and the panel drawn again)
  localStorage.setItem('story-tool-game:g', JSON.stringify({ ...stored(), seen: { 'M1-A': true } }));
  takeStored();
  renderAll();
  redrawDrawer();
  // the pick fails: the panel drawn before the other tab's progress stays
  input.files = [new File(['not json'], 'x.json', { type: 'application/json' })];
  input.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(said(msg()), 'Not loaded: not a progress file');
  key('party:ash').click();
  assert.equal(key('party:ash').getAttribute('aria-pressed'), 'true');
  assert.equal(app.S.party.ash, true);
  assert.equal(stored().party.ash, true);
  assert.equal(stored().seen['M1-A'], true);
});

test('a file that is not progress, or of another game, changes nothing and says why', async () => {
  await panel();
  key('route:east').click();
  await pick('notes.json', 'not json at all');
  assert.equal(said(msg()), 'Not loaded: not a progress file');
  assert.ok(msg().classList.contains('err'));
  const other = { app: 'story-tool', game: 'h', settings: {}, progress: { route: 'west' } };
  await pick('other.json', JSON.stringify(other));
  assert.equal(said(msg()), 'Not loaded: a file of the game h, which is not here');
  assert.equal(app.S.route, 'east');
  // the same file can be picked again
  assert.equal($('#drawerBody input[type=file]').value, '');
  // a save after an error is not shown as one
  await savedFile();
  assert.ok(!msg().classList.contains('err'));
});

test('display switches: a press turns one on and the page follows', async () => {
  await panel();
  const stats = key('display:showStats');
  assert.equal(stats.getAttribute('aria-checked'), 'false');
  stats.click();
  assert.equal(key('display:showStats').getAttribute('aria-checked'), 'true');
  assert.ok(document.body.classList.contains('stats'));
  assert.equal(JSON.parse(localStorage.getItem('story-tool-app')).showStats, true);
});
