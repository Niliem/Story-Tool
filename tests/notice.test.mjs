/* Messages in the page and what screen readers are told (js/notice.js), on a page in memory (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { $, $$, Event, page, said } from './dom.mjs';

const { notify, announce } = await import('../js/notice.js');

const INDEX = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const shown = () => $$('#notices .notice').map(n => said(n.querySelector('p')));

test('a message is shown as text with a close button, and goes when closed', () => {
  page(INDEX);
  const item = notify('<b>Saved</b> & done');
  assert.deepEqual(shown(), ['<b>Saved</b> & done']);
  assert.equal(item.querySelector('b'), null);
  const close = item.querySelector('button');
  assert.equal(close.getAttribute('aria-label'), 'Close the message');
  close.click();
  assert.deepEqual(shown(), []);
});

test('a message goes by itself after a while, but not while the mouse or the keyboard is on it', t => {
  page(INDEX);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = notify('first');
  t.mock.timers.tick(11000);
  assert.deepEqual(shown(), ['first']);
  a.dispatchEvent(new Event('mouseenter'));
  t.mock.timers.tick(20000);
  assert.deepEqual(shown(), ['first']);
  // the mouse leaves: the full time again
  a.dispatchEvent(new Event('mouseleave'));
  t.mock.timers.tick(11000);
  assert.deepEqual(shown(), ['first']);
  t.mock.timers.tick(1000);
  assert.deepEqual(shown(), []);
});

test('closing the message with the keyboard on it hands the keyboard to the next message, then back to the page', () => {
  page(INDEX);
  const search = $('#q');
  search.focus();
  const first = notify('first');
  const second = notify('second');
  first.querySelector('button').focus();
  first.querySelector('button').click();
  assert.deepEqual(shown(), ['second']);
  assert.equal(document.activeElement, second.querySelector('button'));
  second.querySelector('button').click();
  assert.deepEqual(shown(), []);
  // where the keyboard came from before the messages
  assert.equal(document.activeElement, search);
});

test('announce tells screen readers the text, the same text again too', t => {
  page(INDEX);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  announce('Module added');
  // emptied first: a live region read again only when its text changes
  assert.equal($('#announce').textContent, '');
  t.mock.timers.tick(50);
  assert.equal($('#announce').textContent, 'Module added');
  announce('Module added');
  assert.equal($('#announce').textContent, '');
  t.mock.timers.tick(50);
  assert.equal($('#announce').textContent, 'Module added');
  // nothing is shown
  assert.deepEqual(shown(), []);
});

test('announce: a newer text replaces one not yet read, so quick steps are not all read out', t => {
  page(INDEX);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  announce('Line 1');
  t.mock.timers.tick(30);
  announce('Line 2');
  t.mock.timers.tick(30);
  assert.equal($('#announce').textContent, '');
  t.mock.timers.tick(20);
  assert.equal($('#announce').textContent, 'Line 2');
});

test('announce while the player is open: the region inside it, as a modal dialog hides the page around it', t => {
  page(INDEX);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  $('#player').hidden = false;
  announce('Line 1');
  t.mock.timers.tick(50);
  assert.equal($('#pAnnounce').textContent, 'Line 1');
  assert.equal($('#announce').textContent, '');
});
