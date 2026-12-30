/* The pattern matcher of module patterns (js/data/pattern.js): what it runs, what it refuses, and that it finds what
   RegExp finds (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { pattern, patternProblem } from '../js/data/pattern.js';
import { check } from '../js/data/check.js';
import { memStore, CORE_MODULE, sameAsRegExp } from './helpers.mjs';

test('patterns from modules: what pattern.js cannot run is refused, and the check says why', async () => {
  for (const p of [String.raw`(PRO-[A-Z]+|PATH|A1M\d\d)`, String.raw`(A3M\d\d(?:P\d)?)`, '^(?:Act [IV]+(?:, [^x]+)?) - ', 'x{2,}', '[)(|*+]+', '(a|a)*b', '(a+)+b']) {
    assert.equal(patternProblem(p), '', p);
  }
  for (const p of [String.raw`(a)\1`, String.raw`\k<n>`, '(?=a)', '(?!a)', '(?<=a)b', '(?<n>a)', 'x'.repeat(301), String.raw`\q`, 'a{1001}']) {
    assert.ok(patternProblem(p), p);
  }
  // a mission code with a back-reference matches nothing, and the check says why
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': "mission_code: '(a)\\1'\n",
    'g_core/scenes/main.yaml': 'aab:\n  lines: [{id: x_narr_01}]\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/phrases/narrator.yaml': 'narrator: {x_narr_01: Hi.}\n',
  }));
  assert.deepEqual(build(f, 'g').missions, []);
  assert.ok(Object.values(check(f, 'g')).flat().some(x => x.includes('mission_code must be a pattern pattern.js can run; this one has a back-reference')));
});

test('patterns: those of the kind a game writes run, and a long scene code still finds its mission', async () => {
  // the patterns of the real games are run by the tests of the studio
  for (const p of [String.raw`(PRO-[A-Z]+|A1M\d\d|B2M\d\d|C3M\d\d)`, String.raw`(A1M\d\d|B2M\d\d|C3M\d\d(?:P\d)?)`,
    '^(?:Prologue|Act [IV]+(?:, [^x]+)?) - ', String.raw`([A-Z0-9]+-[A-Z]+|[A-Z]+\d\d)`]) {
    assert.equal(patternProblem(p), '', p);
  }
  for (const p of ['*a', '^*', 'a**', '[]', '[^]', 'a{3,2}']) assert.ok(patternProblem(p), p);
  // a 299-character pattern works in the build too
  const code = '(M\\d\\d\\d|' + 'Z'.repeat(299 - 10) + ')';
  assert.equal(code.length, 299);
  const files = sceneId => memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': `mission_code: '${code}'\n`,
    'g_core/scenes/main.yaml': `${sceneId}:\n  lines: [{id: x_narr_01}]\n`,
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/campaign.yaml': 'parts: {main: {chapter: "Act I — {title}"}}\n',
    'g_en/scenes.yaml': `${sceneId}: {title: "Act I — The Gate › Start"}\n`,
    'g_en/phrases/narrator.yaml': 'narrator: {x_narr_01: "Hi."}\n',
  });
  const f = await load(files('M051-START'));
  assert.deepEqual(build(f, 'g').missions.map(m => [m.id, m.heading.en]), [['M051', 'The Gate']]);
  assert.ok(!Object.values(check(f, 'g')).flat().some(x => x.includes('mission_code')));
  const long = await load(files('M051' + '1'.repeat(100)));
  assert.deepEqual(build(long, 'g').missions.map(m => m.id), ['M051']);
  assert.ok(!Object.values(check(long, 'g')).flat().some(x => x.includes('mission_code')));
});

test('patterns: repeated groups are run, as RegExp runs them, and quickly', () => {
  for (const p of ['(?:a*){20}b', '(?:a|a){24}b', '(?:a?){25}a{25}', '(a){2}', '(?:ab)+', String.raw`A1M\d{2}`, '[A-Z]{3}-x', '(AB)?C']) {
    assert.equal(patternProblem(p), '', p);
  }
  // an unbalanced ) must not close the group the app wraps around a pattern
  for (const p of ['x)|(?:a*a*a*b', '(a', 'a)']) assert.ok(patternProblem(p), p);
});

test('patterns: pattern.js finds what RegExp finds, groups included', () => {
  const cases = [
    ['(a|ab)(c|bcd)(d*)', ['abcd', 'abcdd', 'x']],
    ['(a+?)(a*)', ['aaa']],
    ['(a{2,3})(a?)', ['aaaa', 'a']],
    ['((a)|b)+', ['ab', 'ba', 'bb']],
    [String.raw`[\d,.-]+`, ['1,2.3-4x']],
    [String.raw`\bfoo\b`, ['foo bar', 'foobar']],
    ['(x)?y', ['y', 'xy']],
    ['.{3}', ['a\nbc', 'abc']],
    ['[^a-c]+', ['xyzab']],
    ['(?:ab)*c', ['ababc', 'abac']],
    ['a|b|', ['c', 'b']],
    [String.raw`\u0041\x42\t`, ['AB\t']],
    ['[a-]+', ['-a-']],
    [String.raw`\s+\S\W\D`, ['  x!a']],
    ['a{,5}', ['a{,5}']],
    ['(a*)+b', ['aab']],
    ['(a|b)*?c', ['abc']],
    [String.raw`[\]a]+`, [']a]']],
    ['^(?:\u041f\u0440\u043e\u043b\u043e\u0433|\u0410\u043a\u0442 [IV]+(?:, [^—]+)?) — ', ['\u0410\u043a\u0442 I, \u0413\u043e\u0440\u0430 — \u041f\u0435\u0440\u0435\u0432\u0430\u043b', '\u041f\u0440\u043e\u043b\u043e\u0433 — \u041b\u0430\u0433\u0435\u0440\u044c', '\u0410\u043a\u0442']],
    ['x$', ['x', 'xy']],
  ];
  for (const [p, texts] of cases) for (const text of texts) sameAsRegExp(p, text);
  // the quest code is followed by "-"
  sameAsRegExp(String.raw`Q\d+|S\d+`, 'Q12-A', '-');
  sameAsRegExp(String.raw`(A3M\d\d(?:P\d)?)`, 'A3M02P1-X', '-');
});

test('patterns: the slow ones for RegExp take pattern.js a moment on scene codes and titles', () => {
  const slow = ['(a|a)*b', '(?:a*){20}b', '.?'.repeat(19) + '.{150}!', '.*.*.*.?.?.?(?:a|.)(?:a|.)(?:a|.)(?:a|.)!',
    '[a-z]*[a-z]*[a-z]*[a-z]{0,2}[a-z]{0,2}[a-z]{0,2}(?:a|[a-z])(?:a|[a-z])(?:a|[a-z])(?:a|[a-z])!', '(a|a)'.repeat(22) + 'b',
    String.raw`(\d\d?)+-`, 'a*a*a*a*a*$', '(a+)+b', '(.?.)*$'];
  for (const p of slow) {
    const m = pattern(p);
    assert.ok(m, p);
    for (const n of [64, 200]) {
      for (const ch of ['a', ' ', '1', 'a b']) {
        const text = ch.repeat(n).slice(0, n);
        const t0 = performance.now();
        m.exec(text);
        assert.ok(performance.now() - t0 < 500, `${p}: ${performance.now() - t0} ms on ${n} letters`);
      }
    }
  }
  // a repetition past the size limit is refused, not run
  assert.ok(patternProblem('(?:a{1000}){10}'));
});

test('patterns: a repetition that takes no letter is refused at once, however deep', () => {
  for (const p of ['(?:){3}', '(?:(?:(?:(?:){1000}){1000}){1000}){1000}', '(?:(?:a{0}){1000}){1000}', '(?:^)+', '(?:|)*', String.raw`(?:\b)?`]) {
    const t0 = performance.now();
    assert.ok(patternProblem(p), p);
    assert.equal(pattern(p), null, p);
    assert.ok(performance.now() - t0 < 200, `${p}: ${performance.now() - t0} ms`);
  }
});

test('patterns: a round that can take nothing is refused where RegExp would drop it and pattern.js cannot', () => {
  // optional or bounded, lazy, or with a lazy repetition inside
  for (const p of ['(a*)?', '(a|){1,2}', '((a|b)??){1,2}', '(a*?)*', '(.*?)*', '(a*)*?', '(a*)+?', '((a|b)*)?', '(a*?|)*', '(?:a?){2,3}']) {
    assert.ok(patternProblem(p), p);
  }
  // unbounded greedy rounds and rounds that are all required run as in RegExp
  const run = [['(a*)*', ['', 'aab', 'b']], ['(a*)+', ['', 'aa', 'b']], ['(a|b*)*', ['', 'ba', 'abab-']], ['((a)|b*)+', ['ab', 'bba', '']],
    ['(?:a*){3}', ['', 'aaaa']], ['(a?){2}', ['', 'a', 'aaa']], ['(a?b*)*', ['abba', '']], ['(a*){2,}', ['', 'aaa']]];
  for (const [p, texts] of run) {
    assert.equal(patternProblem(p), '', p);
    for (const text of texts) sameAsRegExp(p, text);
  }
});
