/* The gallery as the user sees it (js/gallery.js) on a page in memory: parts, chapters, cards, "Now at the table",
   scenes of another branch or not allowed by the fate tokens, the parts menu, the search, the game list
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { $, $$, press, said } from './dom.mjs';
import { openTale } from './page-game.mjs';

const { renderAll, toggleRail } = await import('../js/gallery.js');
const { app } = await import('../js/state.js');
const { connect } = await import('../js/actions.js');

const asked = [];
connect({
  openScene: s => asked.push(['open', s.id]),
  switchGame: id => asked.push(['game', id]),
  toggleDrawer: on => asked.push(['drawer', on]),
});

/* The game opened afresh and drawn. */
async function drawn(change = () => {}) {
  await openTale();
  asked.length = 0;
  change();
  renderAll();
}

const cards = box => $$(box + ' .card').map(c => c.dataset.id);
const card = id => $(`#gallery .card[data-id="${id}"]`);

test('every part with scenes is a section of cards under its chapters; the chapter of the mission at the table is marked', async () => {
  await drawn();
  assert.deepEqual($$('#gallery section.group').map(s => s.id), ['part-main', 'part-west', 'part-logs']);
  assert.deepEqual(cards('#part-main'), ['M1-A', 'M1-B', 'M2-A']);
  const chapters = $$('#part-main .chapter-h').map(h => [said(h.querySelector('b')), !!h.querySelector('.cur')]);
  assert.deepEqual(chapters, [['The Gate', true], ['The Road', false]]);
  // a scene of a mission part is named within its chapter, one of an extra part by its whole title
  assert.equal(said(card('M1-A').querySelector('.card-title')), 'Arrival');
  assert.equal(said(card('J-1').querySelector('.card-title')), 'A log');
  assert.equal($('#empty').hidden, true);
});

test('"Now at the table" shows the mission\'s scenes and those played in it; the next and previous links move the party', async () => {
  await drawn();
  assert.deepEqual(cards('#now'), ['M1-A', 'M1-B', 'J-1']);
  assert.equal(said($('#now h1')), 'Act — The Gate');
  // the first mission: no way back, said to the keyboard as well
  assert.equal($('#prevM').getAttribute('aria-disabled'), 'true');
  $('#nextM').click();
  assert.equal(app.S.mission, 'M2');
  assert.deepEqual(cards('#now'), ['M2-A']);
  assert.equal($('#nextM').getAttribute('aria-disabled'), 'true');
  // the choice is kept for the next visit
  assert.equal(JSON.parse(localStorage.getItem('story-tool-game:g')).mission, 'M2');
  $('#pickM').click();
  assert.deepEqual(asked, [['drawer', true]]);
});

test('a card opens its scene and says whether it was watched', async () => {
  await drawn(() => {
    app.S.seen['M1-B'] = true;
  });
  card('M1-A').click();
  assert.deepEqual(asked, [['open', 'M1-A']]);
  assert.equal(card('M1-A').querySelector('.seen'), null);
  assert.ok(card('M1-B').querySelector('.seen'));
  assert.match(card('M1-B').getAttribute('aria-label'), /card\.seen\.aria$/);
  // the "when" text is told to a screen reader
  assert.equal(card('M1-A').getAttribute('aria-description'), 'card.when.aria' + 'At the start');
});

test('on another branch, its scenes are dimmed, its part marked and its menu item greyed; hidden when asked', async () => {
  await drawn(() => {
    app.S.route = 'east';
  });
  assert.ok(card('Q1-A').classList.contains('locked'));
  // screen readers hear why: the branches it plays on
  assert.match(card('Q1-A').getAttribute('aria-description'), /tip.routes/);
  assert.ok(!card('M1-A').classList.contains('locked'));
  assert.equal(said($('#part-west .note')), 'g.offroute');
  const item = part => $(`#rail .rail-item[data-part="${part}"]`);
  assert.ok(item('west').classList.contains('off'));
  assert.equal(item('west').disabled, false);
  // the west branch: nothing dimmed
  app.S.route = 'west';
  renderAll();
  assert.ok(!card('Q1-A').classList.contains('locked'));
  assert.equal($('#part-west .note'), null);
  // hidden: the part has no cards, and its menu item nowhere to scroll to
  app.S.route = 'east';
  app.S.hideLocked = true;
  renderAll();
  assert.equal(card('Q1-A'), null);
  assert.equal($('#part-west'), null);
  assert.equal(item('west').disabled, true);
});

test('a scene the fate tokens do not allow is dimmed until the party holds the token', async () => {
  await drawn();
  assert.ok(card('J-1').classList.contains('unmet'));
  assert.match(card('J-1').getAttribute('aria-description'), /tip.unmet$/);
  app.S.fates['red:A'] = true;
  renderAll();
  assert.ok(!card('J-1').classList.contains('unmet'));
});

test('the parts menu: a button a part, the part at the table marked, a press scrolls to the part', async () => {
  await drawn();
  const items = $$('#rail .rail-item');
  assert.deepEqual(items.map(b => b.dataset.part), ['main', 'west', 'logs']);
  assert.deepEqual(items.map(b => said(b.querySelector('.n'))), ['3', '1', '1']);
  assert.deepEqual(items.filter(b => b.getAttribute('aria-current') === 'true').map(b => b.dataset.part), ['main']);
  items[1].click();
  assert.equal($('#part-west').scrolled, 1);
});

test('the scenes at the table with a part the game does not know: the first part is marked, where their cards are', async () => {
  await drawn(() => {
    for (const s of app.data.scenes) if (s.mission === 'M1') s.part = 'gone';
  });
  assert.deepEqual(cards('#part-main'), ['M1-A', 'M1-B', 'M2-A']);
  assert.deepEqual($$('#rail .rail-item[aria-current=true]').map(b => b.dataset.part), ['main']);
});

test('the search keeps the scenes with the text in a code, a title or a line; none found says so', async () => {
  await drawn(() => {
    app.filter.q = 'four';
  });
  assert.deepEqual(cards('#gallery'), ['Q1-A']);
  // "Now at the table" steps aside while searching
  assert.equal($('#now').hidden, true);
  app.filter.q = 'm2-a';
  renderAll();
  assert.deepEqual(cards('#gallery'), ['M2-A']);
  app.filter.q = 'nothing like it';
  renderAll();
  assert.deepEqual(cards('#gallery'), []);
  assert.equal($('#empty').hidden, false);
  assert.equal(said($('#empty')), 'g.empty');
});

test('the game list by keyboard: up from no item is the last game, down the first; Enter picks, Esc closes', async () => {
  await drawn(() => {
    app.data.games = ['g', 'h', 'k'].map(id => ({ id, title: { en: id.toUpperCase() } }));
  });
  const gb = $('#gameBtn');
  const gl = $('#gameList');
  const focused = () => document.activeElement.dataset.id;
  assert.equal(gb.disabled, false);
  assert.equal(gb.getAttribute('aria-label'), 'games.label: G');
  gb.click();
  assert.equal(gl.hidden, false);
  // opened on the game being played
  assert.equal(focused(), 'g');
  press('ArrowUp');
  assert.equal(focused(), 'k');
  press('ArrowDown');
  assert.equal(focused(), 'g');
  // no item has the keyboard (the button has it)
  gb.focus();
  press('ArrowUp', gl);
  assert.equal(focused(), 'k');
  gb.focus();
  press('ArrowDown', gl);
  assert.equal(focused(), 'g');
  press('ArrowDown');
  press('Enter');
  assert.deepEqual(asked, [['game', 'h']]);
  assert.equal(gl.hidden, true);
  assert.equal(document.activeElement, gb);
  gb.click();
  press('Escape');
  assert.equal(gl.hidden, true);
  assert.equal(document.activeElement, gb);
  // one game: nothing to pick
  app.data.games = app.data.games.slice(0, 1);
  renderAll();
  assert.equal(gb.disabled, true);
});

test('the parts menu slid out takes the keyboard to the part at the table, and gives it back when closed', async () => {
  await drawn();
  toggleRail(true);
  assert.equal(document.activeElement.dataset.part, 'main');
  toggleRail(false);
  assert.equal(document.activeElement, $('#openRail'));
});

test('the game list of several universes: a group a universe under its name, the keys go over the games only', async () => {
  await drawn(() => {
    const first = { id: 'one', title: 'First World' };
    const second = { id: 'two', title: 'Second World' };
    app.data.games = [
      { id: 'g', title: { en: 'G' }, universe: first }, { id: 'h', title: { en: 'H' }, universe: first },
      { id: 'k', title: { en: 'K' }, universe: second },
    ];
  });
  const gl = $('#gameList');
  const groups = [...gl.querySelectorAll('li[role="group"]')];
  assert.deepEqual(groups.map(g => g.getAttribute('aria-label')), ['First World', 'Second World']);
  assert.deepEqual(groups.map(g => [...g.querySelectorAll('li[role="option"]')].map(li => li.dataset.id)), [['g', 'h'], ['k']]);
  $('#gameBtn').click();
  assert.equal(document.activeElement.dataset.id, 'g');
  press('ArrowUp');
  assert.equal(document.activeElement.dataset.id, 'k');
  // a click on the name of a universe picks no game
  gl.querySelector('.gp-universe').click();
  assert.deepEqual(asked, []);
  press('Escape');
});

test('the game list of one universe has no group: the games only', async () => {
  await drawn(() => {
    const only = { id: 'one', title: 'First World' };
    app.data.games = ['g', 'h'].map(id => ({ id, title: { en: id.toUpperCase() }, universe: only }));
  });
  const gl = $('#gameList');
  assert.equal(gl.querySelectorAll('li[role="group"]').length, 0);
  assert.deepEqual([...gl.querySelectorAll('li[role="option"]')].map(li => li.dataset.id), ['g', 'h']);
});
