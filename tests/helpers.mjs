/* Shared test helpers; not matched by tests/*.test.mjs. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { pattern } from '../js/data/pattern.js';
import { load } from '../js/data/files.js';
import { check } from '../js/data/check.js';

export const enc = new TextEncoder();

/* pattern.js and RegExp, anchored at the start, give the same match and groups for the pattern p on text. */
export function sameAsRegExp(p, text, after = '') {
  const m = new RegExp('^(?:(?:' + p + ')' + after.replace(/[-]/g, '\\-') + ')').exec(text);
  assert.deepEqual(pattern(p, after).exec(text), m ? [...m] : null, `${p} on "${text}"`);
}

/* The width of a text for the tests of text pages: each character is 10 units wide. */
export const measure = text => text.length * 10;

/* Module files kept in memory, as a source the page reads ({list, read}): files {path: text or bytes}. */
export function memStore(files) {
  const bytes = Object.fromEntries(Object.entries(files).map(([p, v]) => [p, typeof v === 'string' ? enc.encode(v) : v]));
  return {
    async list() {
      return Object.entries(bytes).map(([p, b]) => ({ path: p, size: b.length }));
    },
    async read(p, start, end) {
      return start === undefined ? bytes[p] : bytes[p].subarray(start, end);
    },
  };
}

/* Module folders kept in memory, as the module manager gets them: {store, list}. */
export async function memFolders(files) {
  const store = memStore(files);
  return { store, list: await store.list() };
}

/* The module no game is built without, for a game made of files in memory:
   {...CORE_MODULE, 'g_core/module.yaml': …}. */
export const CORE_MODULE = { 'story_core/module.yaml': 'id: story_core\nkind: core\nuniverse: story\n' };

/* Writes text to the file rel in the folder dir, with the folders on the way. */
export function put(dir, rel, text) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

/* A temp folder removed when t ends (t may be test itself: then after all tests of the file).
   Not for folders with links or junctions inside: the removal follows them. */
export function tempDir(t, prefix = 'storytest-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  // tried again when Windows still holds a file (a scanner, a stream being closed)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/* A temp folder for a test that makes links or junctions at the relative paths links. When t ends the links
   themselves are removed first, and the folder only if none is left, so the removal never follows a link. */
export function linkedTemp(t, prefix, ...links) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const isLink = p => {
    try {
      return fs.lstatSync(p).isSymbolicLink();
    } catch (e) {
      // nothing there
      return false;
    }
  };
  t.after(() => {
    const paths = links.map(rel => path.join(dir, rel));
    for (const link of paths.filter(isLink)) {
      try {
        fs.unlinkSync(link);
      } catch (e) {
        fs.rmdirSync(link);
      }
    }
    if (!paths.some(isLink)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return dir;
}

/* Silences console[method] until t ends; returns the lines it would have printed. */
export function hush(t, method = 'log') {
  const said = [];
  const original = console[method];
  console[method] = (...args) => said.push(args.join(' '));
  t.after(() => {
    console[method] = original;
  });
  return said;
}

/* A small game without problems: module files {path: text}. */
export const TALE = {
  ...CORE_MODULE,
  'tale_core/module.yaml': 'id: tale_core\nkind: game\nuniverse: story\ngame: tale\n',
  'tale_core/campaign.yaml': 'parts: {one: {prefix: T1}}\nroutes: {north: [q1]}\n',
  'tale_core/cast.yaml': 'kai: {color: "#ffffff"}\n',
  'tale_core/backgrounds.yaml': 'hall: {}\n',
  'tale_core/images/bg/hall.png': '',
  'tale_core/scenes/one.yaml': 'T1-A:\n  lines:\n    - {id: a1, bg: hall}\n',
  'tale_en/module.yaml': 'id: tale_en\nkind: lang\ngame: tale\nlang: en\n',
  'tale_en/scenes.yaml': 'T1-A: {title: "The hall", when: "At the start"}\n',
  'tale_en/cast.yaml': 'kai: {name: "Kai"}\n',
  'tale_en/phrases/all.yaml': 'kai: {a1: "Who goes there?"}\n',
};

/* A small game g (story_core, g_core with original en, g_en) plus each test's files, loaded. */
export const gameFiles = extra => load(memStore({
  ...CORE_MODULE,
  'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\noriginal: en\n',
  'g_core/cast.yaml': 'anwen: {color: "#fff"}\n',
  'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
  ...extra,
}));

/* Every note of the check for the game g, one a line. */
export const allNotes = f => Object.values(check(f, 'g')).flat().join('\n');

/* The check's problems for the game tale, all categories in one list. */
export async function problems(files) {
  return Object.values(check(await load(memStore(files)), 'tale')).flat();
}
