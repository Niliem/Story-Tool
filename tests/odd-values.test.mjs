/* Module files come from anyone: whatever a value is, the build and the check answer with a message, never with an
   exception. Every value of a sample game is replaced, one at a time, with odd ones (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { checkAll } from '../js/data/check.js';
import { build } from '../js/data/build.js';
import { sceneScript } from '../tools/scene.mjs';
import { sheet } from '../tools/voice-sheet.mjs';
import { memStore } from './helpers.mjs';

// a game that uses every kind of module file and nearly every key
const SAMPLE = {
  'story_core/module.yaml': { id: 'story_core', kind: 'core', universe: 'story', title: 'The Story' },
  'story_core/scene.yaml': { textbox: { width: 1500, font: { family: 'PT Serif' } }, transitions: { own: { insert: { in: { type: 'crossfade', sec: 0.4, sound: 'click' }, out: { type: 'none' } } } } },
  'story_core/style.yaml': { colors: { accent: '#aa3322' }, shape: { small: 4 }, headings: { rule: 'fade' }, app_logo: 'story_core/images/brand/app.png' },
  'story_core/effects/main.yaml': { effects: {
    ui: { click: { dir: 'story_core/sfx/ui/click' } }, story: { door: { synth: 'hit', level: 1 } },
    ambient: { breeze: { synth: 'wind', level: 1 } }, visual: { snow: { layer: 'over_characters', overlay: 'fog' } },
    moment: { flash: { color: '#ffffff', sec: 0.2, sound: 'click' } }, spaces: { room: { reverb: 0.3 } },
    weather: { snowing: { sfx: 'breeze', vfx: 'snow' } }, default_weather: 'snowing',
  } },
  'story_en/module.yaml': { id: 'story_en', kind: 'ui', lang: 'en' },
  'story_en/ui/en.json': { settings: 'Settings' },
  'g_core/module.yaml': { id: 'g_core', kind: 'game', universe: 'story', game: 'g', original: 'en', requires: ['story_core'], about: 'A game' },
  'g_core/campaign.yaml': {
    title: 'Game', mission_code: '(M\\d)', quest_code: '(M\\d)', start_mission: 'M1', scene_tags: { ENC: 'enc' }, tags: { enc: 'accent' },
    parts: { main: { prefix: 'M', color: '#112233', tag: 'enc' }, logs: { extra: true, route: 'west', card: 'figure' } },
    routes: { west: ['M1'] }, line_id: { pattern: '{scene}_{who}_{nn}', narrator: 'narr' },
  },
  'g_core/settings.yaml': { party: { heroes: ['mira'], companions: ['fen'], max: 2 }, hidden_names: ['fen'], fates: [{ id: 'red', letters: 'AB', fill: '#aa0000', text: '#ffffff' }] },
  'g_core/cast.yaml': { mira: { color: '#ffffff', sprite: 'mira', icon: { x: 0.5, y: 0.2, size: 0.3 }, side: 'left' }, fen: { color: '#cccccc', note: true } },
  'g_core/backgrounds.yaml': { yard: { space: 'room', sfx: ['breeze'], vfx: ['snow'] } },
  'g_core/conditions.yaml': { 'M1-ENC1': { needs: ['red-A'], any: ['red-B'], none: [], gives: ['red-A'], at: ['M1'] } },
  'g_core/style.yaml': { colors: { ink: '#000000' }, logo: 'g_core/images/brand/logo.png', title_logo: 'g_core/images/brand/title.png' },
  'g_core/scenes/main.yaml': { 'M1-ENC1': {
    kind: 'lore', opening: 'yard', outcome: 'yard', bgs: ['yard'], sfx: ['breeze', '-breeze'], vfx: { yard: ['snow'] },
    lines: [
      { id: 'm1-enc1_narr_01', bg: 'yard', weather: 'snowing', transition: 'insert', cues: ['door@0.5', 'flash'], figure: 'mira' },
      { route: { west: [{ id: 'm1-enc1_narr_02', bg: 'yard' }], other: [{ id: 'm1-enc1_narr_02' }] } },
      { id: 'm1-enc1_mira_01', offscreen: 'caption', alias: 'fen', reveals: ['fen'], known_on_route: 'west', note: true },
    ],
  } },
  'g_core/images/bg/yard.png': 'x',
  'g_core/images/characters/mira.png': 'x',
  'g_en/module.yaml': { id: 'g_en', kind: 'lang', game: 'g', lang: 'en', requires: ['g_core'] },
  'g_en/campaign.yaml': {
    title: 'Game', subtitle: 'scenes', tags: { enc: 'Fight' }, parts: { main: { name: 'Main', group: 'Story', chapter: 'Act — {title}' } },
    routes: { west: 'West' }, kinds: { ENC: { title: 'Fight {n}', when: 'When it starts' } }, quests: { M1: { title: 'One', when: 'First' } },
  },
  'g_en/settings.yaml': { routes: { title: 'Path', hint: 'Pick', none: 'None' }, fates: { names: { red: 'Red' }, token: { red: 'Red Fate' } } },
  'g_en/scenes.yaml': { 'M1-ENC1': { title: 'Act — One › Fight', name: 'Fight', when: 'Now', offscreen: { 'm1-enc1_mira_01': 'A Voice' } } },
  'g_en/cast.yaml': { mira: { name: 'Mira', plate: 'Mira', alias: '???' }, fen: { name: 'Fen' } },
  'g_en/phrases/all.yaml': { narrator: { 'm1-enc1_narr_01': 'Snow.', 'm1-enc1_narr_02': 'Wind.' }, mira: { 'm1-enc1_mira_01': 'Hello.' } },
};

// what a value is replaced with: a set with a key that breaks turning it into a text, and plainer odd values
const ODD = [{ toString: 3 }, { valueOf: 1, toString: [] }, [], [[1]], null, 5, true, '', { a: { b: null } }];

/* Every place of doc: [path]. */
function places(doc, path = []) {
  if (doc === null || typeof doc !== 'object') return [path];
  const out = path.length ? [path] : [];
  for (const [k, v] of Object.entries(doc)) out.push(...places(v, [...path, k]));
  return out;
}

function withValue(doc, path, value) {
  const copy = structuredClone(doc);
  let at = copy;
  for (const k of path.slice(0, -1)) at = at[k];
  at[path[path.length - 1]] = value;
  return copy;
}

const text = v => (typeof v === 'string' ? v : JSON.stringify(v));

/* Whatever is thrown, a DataError too: the odd values are written as YAML that reads, so every file can be read and
   nothing may be thrown at all. */
async function crashes() {
  const out = [];
  let runs = 0;
  for (const [file, doc] of Object.entries(SAMPLE)) {
    if (typeof doc === 'string') continue;
    for (const path of places(doc)) {
      for (const odd of ODD) {
        const files = Object.fromEntries(Object.entries(SAMPLE).map(([f, d]) => [f, text(f === file ? withValue(doc, path, odd) : d)]));
        runs++;
        try {
          checkAll(await load(memStore(files)));
        } catch (e) {
          out.push(`${file}: ${path.join('.')} = ${JSON.stringify(odd)}: ${e.constructor.name}: ${e.message}`);
        }
      }
    }
  }
  return { runs, out };
}

test('the build and the check take any value of any key: odd ones are named or left out, nothing is thrown', async () => {
  const sample = Object.fromEntries(Object.entries(SAMPLE).map(([f, d]) => [f, text(d)]));
  // the sample itself is a game the check can read to the end
  const whole = checkAll(await load(memStore(sample)));
  assert.equal(whole.games.g.built.scenes.length, 1);
  assert.deepEqual(whole.broken, []);
  const r = await crashes();
  assert.ok(r.runs > 1500, String(r.runs));
  assert.deepEqual(r.out, []);
});

/* The sample game with a change made to a copy of it, loaded. */
function sampleWith(change) {
  const s = structuredClone(SAMPLE);
  change(s);
  return load(memStore(Object.fromEntries(Object.entries(s).map(([f, d]) => [f, text(d)]))));
}

test('names an object has of its own (__proto__, toString, valueOf) are names like any other: a background, a line ID, an alias, a part of the line ID scheme', async () => {
  // a background called __proto__ keeps its sounds and effects
  const bg = await sampleWith(s => {
    s['g_core/images/bg/__proto__.png'] = 'x';
    Object.defineProperty(s['g_core/backgrounds.yaml'], '__proto__', { value: { sfx: ['breeze'], vfx: ['snow'] }, enumerable: true });
    const sc = s['g_core/scenes/main.yaml']['M1-ENC1'];
    sc.bgs = ['__proto__'];
    sc.lines[0].bg = '__proto__';
    delete sc.vfx;
  });
  const scene = build(bg, 'g').scenes[0];
  assert.ok(Object.hasOwn(scene.sfx, '__proto__') && Object.hasOwn(scene.vfx, '__proto__'), JSON.stringify(Object.keys(scene.sfx)));
  // a line called __proto__ with its caption in its own scene: nothing to say
  const id = await sampleWith(s => {
    s['g_core/scenes/main.yaml']['M1-ENC1'].lines[2].id = '__proto__';
    s['g_en/phrases/all.yaml'].mira = JSON.parse('{"__proto__": "Hello."}');
    s['g_en/scenes.yaml']['M1-ENC1'].offscreen = JSON.parse('{"__proto__": "A Voice"}');
  });
  assert.deepEqual(Object.values(checkAll(id).games.g.out).flat().filter(x => x.includes('caption')), []);
  // an alias toString that names no hidden name: the script shows the name, not a function
  const alias = await sampleWith(s => {
    const line = s['g_core/scenes/main.yaml']['M1-ENC1'].lines[2];
    line.alias = 'toString';
    delete line.offscreen;
  });
  const d = build(alias, 'g');
  assert.ok(!sceneScript(d, d.scenes[0], 'en').includes('function'));
  // a line ID scheme with valueOf between its parts still finds who speaks
  const scheme = structuredClone(SAMPLE);
  scheme['g_core/campaign.yaml'].line_id = { pattern: '{scene}valueOf{who}valueOf{nn}', narrator: 'narr' };
  scheme['g_core/scenes/main.yaml']['M1-ENC1'].lines.push({ id: 'm1-enc1valueOfzedvalueOf01' });
  const files = await load(memStore(Object.fromEntries(Object.entries(scheme).map(([f, v]) => [f, text(v)]))));
  const rows = await sheet('g', 'en', { files });
  assert.equal(rows.find(r => r.id === 'm1-enc1valueOfzedvalueOf01').speaker, 'zed');
});
