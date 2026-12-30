/* Page layers (js/layers.js): the state, without a page (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpen, setLayer, busy, isBusy, whenIdle } from '../js/layers.js';
import { hush } from './helpers.mjs';

// lets idle callbacks run (they run a moment after the work ends)
const moment = () => new Promise(res => setTimeout(res, 5));

test('layers: open and closed, and a layer there is not', () => {
  assert.equal(isOpen('player'), false);
  setLayer('player', true);
  assert.equal(isOpen('player'), true);
  assert.equal(isOpen('drawer'), false);
  setLayer('player', 0);
  assert.equal(isOpen('player'), false);
  assert.throws(() => setLayer('popup', true), /no layer popup/);
});

test('layers: work comes in pairs, and one end too many does not count', () => {
  assert.equal(isBusy(), false);
  busy(true);
  busy(true);
  busy(false);
  assert.equal(isBusy(), true);
  busy(false);
  assert.equal(isBusy(), false);
  busy(false);
  busy(true);
  assert.equal(isBusy(), true);
  busy(false);
  assert.equal(isBusy(), false);
});

test('layers: what waits for the work runs once when it is over, at once when there is none', async () => {
  const ran = [];
  const first = () => ran.push('first');
  whenIdle(first);
  assert.deepEqual(ran, ['first']);
  busy(true);
  whenIdle(first);
  // the same one waits once
  whenIdle(first);
  whenIdle(() => ran.push('second'));
  assert.deepEqual(ran, ['first']);
  busy(false);
  await moment();
  assert.deepEqual(ran, ['first', 'first', 'second']);
  // nothing is left waiting for the next work
  busy(true);
  busy(false);
  await moment();
  assert.equal(ran.length, 3);
});

test('layers: new work that starts at once keeps the waiting, and one that fails does not stop the others', async t => {
  const ran = [];
  busy(true);
  whenIdle(() => {
    throw new Error('fails');
  });
  whenIdle(() => ran.push('after'));
  busy(false);
  // a rebuild right after a save
  busy(true);
  await moment();
  assert.deepEqual(ran, []);
  const said = hush(t, 'error');
  busy(false);
  await moment();
  assert.deepEqual(ran, ['after']);
  assert.equal(said.length, 1);
  assert.match(said[0], /fails/);
});
