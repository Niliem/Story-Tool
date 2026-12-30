/* Interface strings from modules: the markup they may keep, and a broken ui/<lang>.json (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, DataError, readTexts } from '../js/data/files.js';
import { check, checkAll } from '../js/data/check.js';
import { clean } from '../js/i18n.js';
import { memStore, CORE_MODULE } from './helpers.mjs';

test('interface strings from modules keep only <b>, <i>, <code> and <br>', () => {
  assert.equal(clean('<b>{0}</b> scenes<br>voiced <i>x</i> <code>a</code> <br/>'), '<b>{0}</b> scenes<br>voiced <i>x</i> <code>a</code> <br/>');
  assert.equal(clean('<img src=x onerror=alert(1)>'), '‹img src=x onerror=alert(1)›');
  assert.equal(clean('<script>alert(1)</script>'), '‹script›alert(1)‹/script›');
  assert.equal(clean('" onmouseover="x'), '” onmouseover=”x');
  assert.equal(clean('<b class="x">'), '‹b class=”x”›');
  assert.equal(clean('a < b > c'), 'a ‹ b › c');
  assert.deepEqual(clean({ one: '<b>1</b>', other: '<u>n</u>' }), { one: '<b>1</b>', other: '‹u›n‹/u›' });
  // forms are texts: anything deeper is left out, however deep it goes
  let deep = 'x';
  for (let i = 0; i < 200000; i++) deep = { a: deep };
  assert.deepEqual(clean({ one: 'a', more: deep }), { one: 'a' });
  assert.equal(clean(deep), '');
  // a list, a number or forms without a text reach the page as nothing, never as raw markup
  assert.equal(clean(['<img src=x onerror=alert(1)>']), '');
  assert.equal(clean(12), '');
  assert.equal(clean({ one: 1 }), '');
});

test('markup an interface string loses is named by the check; <b>, <i>, <br>, <code> and quotes are not', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_en/module.yaml': 'id: story_en\nkind: ui\nlang: en\n',
    'story_en/ui/en.json': JSON.stringify({ a: '<b>ok</b><br>"q"', b: 'see <u>this</u>', c: { one: '<i>1</i>', other: '<span>n</span>' } }),
  }));
  const notes = Object.values(checkAll(f).modules).flat().join('\n');
  assert.ok(notes.includes('story_en/ui/en.json: b: <u> </u> is shown as text'), notes);
  assert.ok(notes.includes('story_en/ui/en.json: c: <span> </span> is shown as text'), notes);
  assert.ok(!notes.includes('en.json: a:'), notes);
});

test('a broken interface JSON file: the line and column where reading stopped, with the reason only once', async () => {
  const cases = {
    '{"a":}': 'line 1, column 6: Unexpected token \'}\'',
    '': 'line 1, column 1: the file is empty',
    '{"a":1,}': 'line 1, column 8: Expected double-quoted property name',
    '{"a":1\n,"b":tru}': 'line 2, column 9: Unexpected token \'}\'',
    '{"a": "x': 'line 1, column 9: Unterminated string',
    '{"a":1}}': 'line 1, column 8: Unexpected non-whitespace character',
  };
  for (const [text, want] of Object.entries(cases)) {
    const f = await load(memStore({ 'm/ui/en.json': text }));
    assert.throws(() => readTexts(f, ['m/ui/en.json']), e => e instanceof DataError && e.message === `m/ui/en.json, ${want}`, JSON.stringify(text));
  }
  const none = await load(memStore({}));
  assert.throws(() => none.json('m/ui/en.json'), DataError);
});
