/* The scene frame (js/player/stage.js) on a page in memory: the look rules as CSS variables, characters on their
   slots, the figure and the picture layers, a page of text and its letters shown as it is typed (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { $, $$, page, said } from './dom.mjs';

const { applyRules, setSprites, setFig, setBg, showPage, reveal, typedLength } = await import('../js/player/stage.js');
const { ctx, sceneState } = await import('../js/player/ctx.js');
const { rules } = await import('../js/data/rules.js');

const INDEX = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/* The page and a scene open with the look rules R; the frame has not started (no sounds). */
function stage(R = {}) {
  page(INDEX);
  ctx.R = R;
  ctx.data = {
    speakers: {
      kai: { name: 'Kai', color: '#ff0000', sprite: 'g_core/images/kai.png' },
      wren: { name: 'Wren', color: '#00ff00', sprite: null },
      ash: { name: 'Ash', color: '#0000ff', sprite: 'g_core/images/ash.png' },
    },
  };
  ctx.P = sceneState({ id: 'S1' });
  return ctx.P;
}

const css = k => $('#stage').style.getPropertyValue(k);
// a size in layout units, as U() writes it
const units = v => Number(/^calc\(var\(--u\)\*(-?[\d.e-]+)\)$/.exec(v)[1]);

test('the look rules reach the page as CSS variables, the defaults for what scene.yaml leaves out or gets wrong', () => {
  stage();
  applyRules();
  assert.equal(css('--tb-font'), '40');
  assert.equal(css('--tb-side'), String((1920 - 1680) / 2));
  // the box color takes its opacity
  assert.equal(css('--tb-bg'), 'rgba(11,18,32,0.8)');
  assert.equal(css('--sp-exit'), '0.25s');
  assert.equal(css('--sp-glow-pct'), '90%');
  stage({ textbox: { font: { size: 50 }, width: 1000, background: { color: '#ff0000', opacity: 0.5 } }, sprites: { exit: { sec: 'slow' } } });
  applyRules();
  assert.equal(css('--tb-font'), '50');
  assert.equal(css('--tb-line'), String(50 * rules(ctx.R).lineHeight));
  assert.equal(css('--tb-side'), '460');
  assert.equal(css('--tb-bg'), 'rgba(255,0,0,0.5)');
  // not a number: the default
  assert.equal(css('--sp-exit'), '0.25s');
  // a color written another way is passed as it is, without the opacity
  stage({ textbox: { background: { color: 'rgb(1, 2, 3)' } } });
  applyRules();
  assert.equal(css('--tb-bg'), 'rgb(1, 2, 3)');
});

/* The characters on the stage: {who: {classes, center, art}}. */
function onStage() {
  return Object.fromEntries($$('#sSprites .sprite').map(d => {
    const left = units(d.style.left);
    const width = units(d.style.width);
    const img = d.querySelector('img');
    return [d.dataset.who, {
      on: d.classList.contains('on'),
      flip: d.classList.contains('flip'),
      out: d.classList.contains('out'),
      placeholder: d.classList.contains('ph'),
      center: Math.round(left + width / 2),
      art: img ? img.src : null,
    }];
  }));
}

test('characters stand on their slots, the speaker lit, those on the right facing left; one without art is a shape', async () => {
  const P = stage();
  const rr = rules(ctx.R);
  const it = { i: 0, left: ['kai'], right: ['wren'], active: 'wren' };
  P.item = it;
  await setSprites(it);
  assert.deepEqual(onStage(), {
    kai: { on: false, flip: false, out: false, placeholder: false, center: rr.slotLeft, art: 'data/g_core/images/kai.png' },
    wren: { on: true, flip: true, out: false, placeholder: true, center: rr.slotRight, art: null },
  });
  // the color of each, for its glow
  assert.equal($('#sSprites .sprite[data-who="kai"]').style.getPropertyValue('--c'), '#ff0000');
});

test('two on a side take the outer and inner slots; one who is gone from the line leaves the stage', async () => {
  const P = stage();
  const rr = rules(ctx.R);
  const first = { i: 0, left: ['kai'], right: ['wren'], active: 'kai' };
  P.item = first;
  await setSprites(first);
  const next = { i: 1, left: ['kai', 'ash'], right: [], active: 'ash' };
  P.item = next;
  await setSprites(next);
  const now = onStage();
  assert.deepEqual([now.kai.center, now.ash.center], [rr.slotLeftOuter, rr.slotLeftInner]);
  assert.deepEqual([now.kai.on, now.ash.on], [false, true]);
  assert.equal(now.wren.out, true);
  // gone once its exit is over
  await new Promise(done => setTimeout(done, rr.exitSec * 1000 + 20));
  assert.deepEqual(Object.keys(onStage()).sort(), ['ash', 'kai']);
});

test('a line already left when the art comes in puts no character on the stage', async () => {
  const P = stage();
  const it = { i: 0, left: ['kai'], right: [], active: 'kai' };
  P.item = it;
  const placing = setSprites(it);
  P.item = { i: 1, left: [], right: [], active: null };
  await placing;
  assert.deepEqual(onStage(), {});
});

test('the figure fades in over the picture after its delay, and out when the line has none', () => {
  const P = stage();
  setFig('g_core/images/fig.png');
  const shown = $('#sFig' + P.figTop);
  assert.equal(shown.style.backgroundImage, 'url("data/g_core/images/fig.png")');
  assert.equal(shown.style.opacity, '1');
  assert.match(shown.style.transition, /^opacity 1s 1s/);
  setFig('g_core/images/other.png');
  const other = $('#sFig' + P.figTop);
  assert.notEqual(other, shown);
  // crossfade: the old layer goes as the new one comes
  assert.equal(shown.style.opacity, '0');
  assert.equal(other.style.opacity, '1');
  setFig(null);
  assert.equal($('#sFigA').style.opacity, '0');
  assert.equal($('#sFigB').style.opacity, '0');
});

test('a new picture is drawn on the other layer, which comes up while the old one goes', () => {
  const P = stage();
  P.prep = { lore: false };
  setBg({ key: 'k1', bg: 'hall', src: 'g_core/images/bg/hall.png' }, { type: 'none' });
  const first = $('#sBg' + P.bgTop);
  assert.equal(first.style.backgroundImage, 'url("data/g_core/images/bg/hall.png")');
  assert.equal(first.style.opacity, '1');
  setBg({ key: 'k2', bg: 'road', src: 'g_core/images/bg/road.png' }, { type: 'crossfade', sec: 2 });
  const second = $('#sBg' + P.bgTop);
  assert.notEqual(second, first);
  assert.equal(second.style.opacity, '1');
  assert.equal(first.style.opacity, '0');
  assert.match(second.style.transition, /^opacity 2s/);
  // a place with no picture: a plain backdrop, the name of the missing background kept for the page
  setBg({ key: 'k3', bg: 'cellar', src: null }, { type: 'none' });
  const plain = $('#sBg' + P.bgTop);
  assert.ok(plain.classList.contains('ph'));
  assert.match(plain.dataset.id, /^cellar/);
});

/* The text a viewer sees in a line of the page: the letters not hidden in <i>. */
const visible = span => span.childNodes.filter(n => n.localName !== 'i').map(n => n.textContent).join('');

test('a page of text: its lines in the box, the page counter, the letters shown as they are typed', () => {
  stage();
  const it = { i: 0, note: false, lore: false, pages: [{ lines: ['Hello there,', 'my friend.'] }, { lines: ['Again.'] }] };
  showPage(it, 0);
  const spans = $$('#sText .ln');
  assert.deepEqual(spans.map(said), ['Hello there,', 'my friend.']);
  assert.equal(said($('#sPager')), '1/2');
  // nothing typed: the lines keep their place, every letter hidden
  reveal(0);
  assert.deepEqual(spans.map(visible), ['', '']);
  assert.deepEqual(spans.map(said), ['Hello there,', 'my friend.']);
  // halfway through the first line: the letters before the soft edge are plain, those in it fade in
  reveal(8);
  const edge = spans[0].querySelectorAll('b');
  assert.ok(edge.length > 0);
  assert.ok(visible(spans[0]).startsWith('He'));
  assert.ok(Number(/opacity:([\d.]+)/.exec(edge[0].getAttribute('style'))[1]) > Number(/opacity:([\d.]+)/.exec(edge[edge.length - 1].getAttribute('style'))[1]));
  assert.equal(visible(spans[1]), '');
  // all typed: both lines whole, nothing hidden
  reveal(200);
  assert.deepEqual(spans.map(visible), ['Hello there,', 'my friend.']);
  assert.equal($$('#sText i').length + $$('#sText b').length, 0);
  // the last page: no counter left to read on a note or a single page
  showPage({ ...it, pages: [it.pages[1]] }, 0);
  assert.equal(said($('#sPager')), '');
});

test('typing never splits a character outside the basic plane (an emoji) into its two halves', () => {
  stage();
  const text = 'Ha \u{1F600}\u{1F600} ha';
  showPage({ i: 0, note: false, lore: false, pages: [{ lines: [text] }] }, 0);
  const span = $$('#sText .ln')[0];
  const half = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  for (let pos = 0; pos <= text.length + 2; pos += 0.125) {
    reveal(pos);
    for (const n of span.childNodes) assert.ok(!half.test(n.textContent), 'at ' + pos + ': ' + JSON.stringify(n.textContent));
  }
  assert.equal(visible(span), text);
});

test('a word broken over lines is typed to its end: the typed length counts the lines, not the text', () => {
  stage();
  // one word of 30 letters over three lines: the page text has no space where it breaks
  const lines = ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(10)];
  showPage({ i: 0, note: false, lore: false, pages: [{ text: 'x'.repeat(30), lines }] }, 0);
  reveal(typedLength(lines) + rules({}).softEdge);
  assert.deepEqual($$('#sText .ln').map(visible), lines);
  assert.equal($$('#sText i').length + $$('#sText b').length, 0);
  assert.equal(typedLength([]), 0);
});

test('a note is written on the sheet, its page counter at the foot; the box keeps nothing of it', () => {
  stage();
  const it = { i: 0, note: true, lore: false, pages: [{ lines: ['Dear friend,'] }, { lines: ['Yours.'] }] };
  showPage(it, 1);
  assert.deepEqual($$('#sNoteText .ln').map(said), ['Yours.']);
  assert.equal(said($('#sNotePager')), '2/2');
  assert.equal(said($('#sPager')), '');
  assert.deepEqual($$('#sText .ln'), []);
});
