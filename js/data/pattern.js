/* Module patterns (mission_code, quest_code; syntax in data/README.md), run by a Pike machine instead of RegExp:
   RegExp backtracks, so "(a|a)*b" can take minutes on a short text; here every way advances at once, so a text of
   n letters costs at most n passes over the program, whatever the pattern.
   Also refused, beyond the README list: a repetition of an anchor, of a repetition or of something that takes no
   letter (an empty group, a{0}); a program over PROGRAM_MAX steps (a repetition writes its item out again); and,
   since RegExp drops a round that matches nothing and this matcher cannot always follow it, a repetition of something
   that can be empty ((a*), (a|)) when it is optional or bounded, lazy, or has a lazy repetition inside.
   (a*)+, (a*)* and (a*){3} are run. */
import { has } from './values.js';

// the longest pattern a module may give
const PATTERN_MAX = 300;
// the largest bound of {n,m}: the item is written out that many times
const REPEAT_MAX = 1000;
// each letter of a text is tried against each step at most once
const PROGRAM_MAX = 5000;

class PatternError extends Error {}

// letters of \w and of a word, for \b
const isWord = c => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isDigit = c => c >= 48 && c <= 57;
// the white space of JavaScript patterns (\s)
const SPACES = new Set([9, 10, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isSpace = c => SPACES.has(c) || (c >= 0x2000 && c <= 0x200a);
// the line ends a dot does not take
const isLineEnd = c => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

// the escapes of a kind of letter: \d, \w, \s and their opposites
const CLASS_ESCAPES = {
  d: isDigit,
  D: c => !isDigit(c),
  w: isWord,
  W: c => !isWord(c),
  s: isSpace,
  S: c => !isSpace(c),
};
// the escapes of one letter
const LETTERS = { t: 9, n: 10, r: 13, f: 12, v: 11 };

/* The pattern read into a tree: {t: 'seq', items}, {t: 'alt', alts}, {t: 'group', n (its number, or 0 for (?: )), body},
   {t: 'rep', min, max, lazy, body}, {t: 'char', test}, {t: 'assert', kind}. Throws PatternError. */
class Reader {
  constructor(source) {
    this.s = source;
    this.i = 0;
    this.groups = 0;
  }

  read() {
    const tree = this.alt();
    if (this.i < this.s.length) throw new PatternError('a ) without its (');
    return tree;
  }

  alt() {
    const alts = [this.seq()];
    while (this.s[this.i] === '|') {
      this.i++;
      alts.push(this.seq());
    }
    return alts.length === 1 ? alts[0] : { t: 'alt', alts };
  }

  seq() {
    const items = [];
    while (this.i < this.s.length && this.s[this.i] !== '|' && this.s[this.i] !== ')') {
      const item = this.item();
      items.push(this.repeat(item));
    }
    return { t: 'seq', items };
  }

  // a repetition after the item, if any
  repeat(item) {
    const rest = this.s.slice(this.i);
    const m = /^(?:([*+?])|\{(\d+)(,(\d*))?\})/.exec(rest);
    if (!m) return item;
    if (item.t === 'assert') throw new PatternError('a repetition of an anchor');
    let min = 0;
    let max = Infinity;
    if (m[1] === '?') max = 1;
    else if (m[1] === '+') min = 1;
    else if (m[1] === undefined) {
      min = +m[2];
      max = m[3] === undefined ? min : m[4] === '' ? Infinity : +m[4];
      if (max < min) throw new PatternError(`{${m[2]},${m[4]}}, where the second number is smaller than the first`);
      if (min > REPEAT_MAX || (max !== Infinity && max > REPEAT_MAX)) throw new PatternError(`a repetition of more than ${REPEAT_MAX}`);
    }
    this.i += m[0].length;
    const lazy = this.s[this.i] === '?';
    if (lazy) this.i++;
    if (/^(?:[*+?]|\{\d+(?:,\d*)?\})/.test(this.s.slice(this.i))) throw new PatternError('a repetition of a repetition');
    // every copy must write a step, or nested copies would escape PROGRAM_MAX
    if (takesNothing(item)) throw new PatternError('a repetition of something that takes no letter');
    // RegExp drops an empty round past min; this matcher agrees only for a greedy unbounded repetition (the round
    // returns to a step already tried and stops there)
    if (canBeEmpty(item) && max > min && (max !== Infinity || lazy || hasLazy(item))) {
      throw new PatternError('an optional or lazy repetition of something that can match nothing');
    }
    return { t: 'rep', min, max, lazy, body: item };
  }

  item() {
    const c = this.s[this.i];
    if (c === '(') return this.group();
    if (c === '[') return this.cls();
    if (c === '\\') return this.escape(false);
    if (/^(?:[*+?]|\{\d+(?:,\d*)?\})/.test(this.s.slice(this.i))) throw new PatternError('a repetition of nothing');
    this.i++;
    if (c === '^') return { t: 'assert', kind: '^' };
    if (c === '$') return { t: 'assert', kind: '$' };
    if (c === '.') return { t: 'char', test: x => !isLineEnd(x) };
    const code = c.charCodeAt(0);
    return { t: 'char', test: x => x === code };
  }

  group() {
    this.i++;
    let n = 0;
    if (this.s[this.i] === '?') {
      if (this.s[this.i + 1] !== ':') throw new PatternError('a look-around or a named group: only ( ) and (?: ) groups');
      this.i += 2;
    } else {
      n = ++this.groups;
    }
    const body = this.alt();
    if (this.s[this.i] !== ')') throw new PatternError('a ( without its )');
    this.i++;
    return { t: 'group', n, body };
  }

  /* An escape: a kind of letter (\d), an anchor (\b) outside a class, or one letter. In a class it gives {test} or
     {code}. */
  escape(inClass) {
    const e = this.s[this.i + 1];
    if (e === undefined) throw new PatternError('a \\ at the end');
    this.i += 2;
    if (/[1-9]/.test(e) || (e === 'k' && this.s[this.i] === '<')) throw new PatternError('a back-reference (\\1, \\k<…>)');
    if (has(CLASS_ESCAPES, e)) return inClass ? { test: CLASS_ESCAPES[e] } : { t: 'char', test: CLASS_ESCAPES[e] };
    if (!inClass && (e === 'b' || e === 'B')) return { t: 'assert', kind: e };
    let code;
    if (has(LETTERS, e)) {
      code = LETTERS[e];
    } else if (e === '0' && !/[0-9]/.test(this.s[this.i] || '')) {
      code = 0;
    } else if (e === 'x' && /^[0-9a-fA-F]{2}/.test(this.s.slice(this.i))) {
      code = parseInt(this.s.slice(this.i, this.i + 2), 16);
      this.i += 2;
    } else if (e === 'u' && /^[0-9a-fA-F]{4}/.test(this.s.slice(this.i))) {
      code = parseInt(this.s.slice(this.i, this.i + 4), 16);
      this.i += 4;
    } else if (inClass && e === 'b') {
      // \b in a class is the backspace
      code = 8;
    } else if (/[A-Za-z0-9]/.test(e)) {
      throw new PatternError(`an escape it does not know (\\${e})`);
    } else {
      code = e.charCodeAt(0);
    }
    return inClass ? { code } : { t: 'char', test: x => x === code };
  }

  cls() {
    this.i++;
    const not = this.s[this.i] === '^';
    if (not) this.i++;
    if (this.s[this.i] === ']') throw new PatternError('an empty class [] or the class of any letter [^]');
    const tests = [];
    while (this.i < this.s.length && this.s[this.i] !== ']') {
      const from = this.classItem();
      // a - between two letters is a range; before the closing ] it is a letter
      if (from.code !== undefined && this.s[this.i] === '-' && this.i + 1 < this.s.length && this.s[this.i + 1] !== ']') {
        this.i++;
        const to = this.classItem();
        if (to.code === undefined) throw new PatternError('a range to a kind of letter ([a-\\d])');
        if (to.code < from.code) throw new PatternError('a range from a later letter to an earlier one');
        const a = from.code;
        const b = to.code;
        tests.push(x => x >= a && x <= b);
        continue;
      }
      if (from.test) {
        tests.push(from.test);
      } else {
        const code = from.code;
        tests.push(x => x === code);
      }
    }
    if (this.i >= this.s.length) throw new PatternError('a [ without its ]');
    this.i++;
    const any = x => tests.some(t => t(x));
    return { t: 'char', test: not ? x => !any(x) : any };
  }

  classItem() {
    if (this.s[this.i] === '\\') return this.escape(true);
    const code = this.s.charCodeAt(this.i);
    this.i++;
    return { code };
  }
}

// whether a tree can match without taking a letter
function canBeEmpty(node) {
  if (node.t === 'char') return false;
  if (node.t === 'seq') return node.items.every(canBeEmpty);
  if (node.t === 'alt') return node.alts.some(canBeEmpty);
  if (node.t === 'group') return canBeEmpty(node.body);
  if (node.t === 'rep') return node.min === 0 || canBeEmpty(node.body);
  return true;
}

// whether a tree never takes a letter, whatever the text (an empty group, an anchor, a{0})
function takesNothing(node) {
  if (node.t === 'char') return false;
  if (node.t === 'seq') return node.items.every(takesNothing);
  if (node.t === 'alt') return node.alts.every(takesNothing);
  if (node.t === 'group') return takesNothing(node.body);
  if (node.t === 'rep') return node.max === 0 || takesNothing(node.body);
  return true;
}

function hasLazy(node) {
  if (node.t === 'seq') return node.items.some(hasLazy);
  if (node.t === 'alt') return node.alts.some(hasLazy);
  if (node.t === 'group') return hasLazy(node.body);
  if (node.t === 'rep') return node.lazy || hasLazy(node.body);
  return false;
}

/* The program of a tree: a list of steps {op: 'char', test} (take one letter), {op: 'split', x, y} (go on at x, and
   less wanted at y), {op: 'jmp', x}, {op: 'save', n} (a group starts or ends here), {op: 'reset', slots} (the groups
   of a repeated item start again), {op: 'assert', kind}, {op: 'match'}. */
function compile(tree, groups) {
  const prog = [];
  const emit = step => {
    if (prog.length >= PROGRAM_MAX) throw new PatternError(`repetitions that write out more than ${PROGRAM_MAX} steps`);
    prog.push(step);
    return prog.length - 1;
  };
  const gen = node => {
    if (node.t === 'char') {
      emit({ op: 'char', test: node.test });
    } else if (node.t === 'assert') {
      emit({ op: 'assert', kind: node.kind });
    } else if (node.t === 'seq') {
      node.items.forEach(gen);
    } else if (node.t === 'alt') {
      const jumps = [];
      node.alts.forEach((a, k) => {
        if (k < node.alts.length - 1) {
          const split = emit({ op: 'split', x: 0, y: 0 });
          prog[split].x = prog.length;
          gen(a);
          jumps.push(emit({ op: 'jmp', x: 0 }));
          prog[split].y = prog.length;
        } else {
          gen(a);
        }
      });
      for (const j of jumps) prog[j].x = prog.length;
    } else if (node.t === 'group') {
      if (node.n) emit({ op: 'save', n: 2 * node.n });
      gen(node.body);
      if (node.n) emit({ op: 'save', n: 2 * node.n + 1 });
    } else if (node.t === 'rep') {
      // as in RegExp, each time round the groups inside start again with nothing
      const inner = groupsIn(node.body);
      const body = () => {
        if (inner.length) emit({ op: 'reset', slots: inner });
        gen(node.body);
      };
      for (let k = 0; k < node.min; k++) body();
      if (node.max === Infinity) {
        // L: split body, out; body; jmp L
        const split = emit({ op: 'split', x: 0, y: 0 });
        body();
        emit({ op: 'jmp', x: split });
        branch(prog[split], split + 1, prog.length, node.lazy);
      } else {
        // each optional copy: split body, out
        const splits = [];
        for (let k = node.min; k < node.max; k++) {
          const split = emit({ op: 'split', x: 0, y: 0 });
          splits.push(split);
          body();
        }
        for (const s of splits) branch(prog[s], s + 1, prog.length, node.lazy);
      }
    }
  };
  emit({ op: 'save', n: 0 });
  gen(tree);
  emit({ op: 'save', n: 1 });
  emit({ op: 'match' });
  return { prog, slots: 2 * (groups + 1) };
}

// the capture slots of the groups inside a tree, its own included
function groupsIn(node) {
  const out = [];
  const walk = x => {
    if (x.t === 'group' && x.n) out.push(2 * x.n, 2 * x.n + 1);
    if (x.body) walk(x.body);
    if (x.items) x.items.forEach(walk);
    if (x.alts) x.alts.forEach(walk);
  };
  walk(node);
  return out;
}

// x is the preferred way: into the item when greedy, past it when lazy
function branch(split, into, past, lazy) {
  split.x = lazy ? past : into;
  split.y = lazy ? into : past;
}

/* Run a program from the start of a text: [match, group 1…] as RegExp's exec gives, or null. Ways are kept in order
   of preference, so the match is the one RegExp would find. */
function run({ prog, slots }, text) {
  const seen = new Int32Array(prog.length).fill(-1);
  let gen = 0;
  let found = null;
  const at = (k, pos) => {
    if (k === '^') return pos === 0;
    if (k === '$') return pos === text.length;
    const word = (pos > 0 && isWord(text.charCodeAt(pos - 1))) !== (pos < text.length && isWord(text.charCodeAt(pos)));
    return k === 'b' ? word : !word;
  };
  // follow pc through jumps, splits and saves to the steps that take a letter (or match), in order of preference
  const add = (list, pc, caps, pos) => {
    const stack = [[pc, caps]];
    while (stack.length) {
      const [p, c] = stack.pop();
      if (seen[p] === gen) continue;
      seen[p] = gen;
      const step = prog[p];
      if (step.op === 'jmp') {
        stack.push([step.x, c]);
      } else if (step.op === 'split') {
        stack.push([step.y, c]);
        stack.push([step.x, c]);
      } else if (step.op === 'save') {
        const next = c.slice();
        next[step.n] = pos;
        stack.push([p + 1, next]);
      } else if (step.op === 'reset') {
        const next = c.slice();
        for (const n of step.slots) next[n] = -1;
        stack.push([p + 1, next]);
      } else if (step.op === 'assert') {
        if (at(step.kind, pos)) stack.push([p + 1, c]);
      } else {
        list.push([p, c]);
      }
    }
  };
  let now = [];
  add(now, 0, new Array(slots).fill(-1), 0);
  for (let pos = 0; now.length; pos++) {
    gen++;
    const next = [];
    const code = pos < text.length ? text.charCodeAt(pos) : -1;
    for (const [p, c] of now) {
      const step = prog[p];
      if (step.op === 'match') {
        // the remaining ways are less preferred
        found = c;
        break;
      }
      if (code >= 0 && step.test(code)) add(next, p + 1, c, pos + 1);
    }
    now = next;
  }
  if (!found) return null;
  const out = [];
  for (let k = 0; k < slots; k += 2) out.push(found[k] >= 0 && found[k + 1] >= 0 ? text.slice(found[k], found[k + 1]) : undefined);
  return out;
}

/* Why a module pattern cannot be run, or ''. */
export function patternProblem(source) {
  return compiled(source).problem;
}

function compiled(source, after = '') {
  if (typeof source !== 'string') return { problem: 'not a text' };
  if (source.length > PATTERN_MAX) return { problem: `more than ${PATTERN_MAX} characters` };
  try {
    const reader = new Reader(source);
    const tree = reader.read();
    const tail = [...after].map(ch => {
      const code = ch.charCodeAt(0);
      return { t: 'char', test: x => x === code };
    });
    const whole = tail.length ? { t: 'seq', items: [{ t: 'group', n: 0, body: tree }, ...tail] } : tree;
    return { problem: '', program: compile(whole, reader.groups) };
  } catch (e) {
    if (e instanceof PatternError) return { problem: e.message };
    throw e;
  }
}

/* A module pattern anchored at the start of a text and followed by the plain text after (quest_code: "-"):
   {exec(text)} behaves as RegExp's exec of '^(?:' + source + ')' + after. null when patternProblem says why. */
export function pattern(source, after = '') {
  const c = compiled(source, after);
  if (c.problem) return null;
  return { exec: text => run(c.program, String(text)) };
}
