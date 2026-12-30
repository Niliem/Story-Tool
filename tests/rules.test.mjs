/* The rules of the modules: scene look, timings, effects and flashes, sounds and synths, spaces and weather
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { build, lineId } from '../js/data/build.js';
import { rules, lineSeconds, parseCue, isColor, dig, ambientSynth, SYNTHS, SHOTS, shotSynth, ruleFiles } from '../js/data/rules.js';
import { check } from '../js/data/check.js';
import { memStore, CORE_MODULE, gameFiles, allNotes } from './helpers.mjs';

test('odd timings in scene.yaml and effects/ give a finite scene length, and the check names each of them', async () => {
  const game = {
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/scenes/main.yaml': 'A-1:\n  outcome: a-end\n  lines: [{id: a-1_narr_01}, {id: a-1_anwen_01}]\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_en/phrases/all.yaml': 'narrator: {a-1_narr_01: The wind rises over the pass.}\nanwen: {a-1_anwen_01: We go on.}\n',
  };
  const odd = await load(memStore({
    ...game,
    'story_core/scene.yaml': 'text_reveal:\n  fallback_chars_per_sec: {narrator: 0, character: }\n  hold_after_line: soon\noutcome: {hold_sec: .inf}\n',
    'story_core/effects/main.yaml': "effects:\n  audio_fade: {lead_sec: '3', tail_sec: -1}\n",
  }));
  const plain = await load(memStore(game));
  const dur = build(odd, 'odd').scenes[0].dur;
  assert.match(dur.en, /^\d+:\d\d$/);
  // every odd value takes its default: the same length as without the two files
  assert.deepEqual(dur, build(plain, 'odd').scenes[0].dur);
  const notes = Object.values(check(odd, 'odd')).flat().join('\n');
  for (const s of [
    'story_core/scene.yaml: text_reveal.fallback_chars_per_sec.narrator must be a number from 0.1 to 1000',
    'story_core/scene.yaml: text_reveal.fallback_chars_per_sec.character is written empty: it sets nothing',
    'story_core/scene.yaml: text_reveal.hold_after_line must be a number from 0 to 60',
    'story_core/scene.yaml: outcome.hold_sec must be a number from 0 to 120',
    'story_core/effects/main.yaml: effects.audio_fade.lead_sec must be a number from 0 to 60',
    'story_core/effects/main.yaml: effects.audio_fade.tail_sec must be a number from 0 to 60',
  ]) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  // no notes about timings when they are not set
  assert.ok(!/must be a number/.test(Object.values(check(plain, 'odd')).flat().join('\n')));
});

test('timings, how long a line plays, and line IDs by the scheme of the game', () => {
  const tm = rules({});
  const { narratorSpeed, characterSpeed, holdAfterLine, lead, tail, outcomeHold } = tm;
  assert.deepEqual({ narratorSpeed, characterSpeed, holdAfterLine, lead, tail, outcomeHold }, { narratorSpeed: 12.2, characterSpeed: 13.5, holdAfterLine: 0.7, lead: 3, tail: 3, outcomeHold: 4 });
  assert.equal(lineSeconds('Hi.', true, 0, tm), 1.2);
  assert.equal(lineSeconds('x'.repeat(135), false, 0, tm), 10);
  assert.equal(lineSeconds('x'.repeat(122), true, 0, tm), 10);
  // a recording sets the length
  assert.equal(lineSeconds('anything', false, 3.25, tm), 3.25);
  // characters are counted, not UTF-16 units
  assert.equal(lineSeconds('\u{1F600}'.repeat(27), false, 0, tm), 2);
  assert.equal(lineId({ pattern: '{scene}_{who}_{nn}', narrator: 'narr' }, 'A1M01-ENC2', 'narrator', 2), 'a1m01-enc2_narr_02');
  assert.equal(lineId({ pattern: '{who}-{nn}' }, 'X', 'narrator', 12), 'narrator-12');
});

test('rules: keys the app does not read, effects and flashes it cannot draw are named by the check', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'frame: {fps: 30, camera: {scale_to: 1.1, type: push}}\n'
      + 'transitions: {same_place: {sec: 1, words: 0.5}}\n',
    'story_core/effects/main.yaml': 'effects:\n  ui: {boom: {dir: story_core/sfx/ui/boom}}\n  visual:\n    good: {overlay: fog}\n'
      + '    mist: {overlay: mist}\n    dots: {layer: under, particles: {count: 5, fall: [1, 2], drift: [0, 0], size: [1, 2], opacity: [0, 2], color: "#fff"}}\n'
      + '  moment:\n    flash: {color: "#ff0000", sec: 0.2, sound: boom}\n    blink: {type: flash_white, sec: 0.1, sound: bang}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/scene.yaml': 'nameplate: {side: speaker}\n',
  }));
  const d = build(f, 'odd');
  // only what can be drawn reaches the player
  assert.deepEqual(Object.keys(d.visual), ['good']);
  assert.deepEqual({ ...d.moments }, { flash: { color: '#ff0000', sec: 0.2, sound: 'boom' } });
  const notes = check(f, 'odd').typos.join('\n');
  for (const s of ['story_core/scene.yaml: unknown key "frame.fps": the app does not read it', 'unknown key "frame.camera.type"',
    'odd_core/scene.yaml: unknown key "nameplate.side"', 'unknown key "effects.moment.blink.type"',
    'transitions.same_place.words must be a whole number from 1 to 10', 'effects.visual.mist: overlay must be one of',
    'effects.visual.dots: layer must be one of', 'effects.visual.dots: particles.color must be a color #rrggbb',
    'effects.visual.dots: particles.opacity must be at most 1', 'effects.moment.blink: color must be a color #rrggbb',
    'effects.moment.blink: no sound "bang" in the catalog']) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  // what the app reads is not named
  assert.ok(!notes.includes('"frame.camera.scale_to"'), notes);
});

test('a one-shot fires at its fraction of the line, or where the line starts', () => {
  assert.deepEqual(parseCue('horn@0.25'), { name: 'horn', at: 0.25, ok: true });
  assert.deepEqual(parseCue('horn'), { name: 'horn', at: 0, ok: true });
  for (const o of ['horn@', 'horn@x', 'horn@1.5', 'horn@-1']) assert.deepEqual(parseCue(o), { name: 'horn', at: 0, ok: false }, o);
});

test('the volume of extra background layers is a number of dB, 0 or below', async () => {
  const layers = v => ({ effects: { audio_fade: { layers: { gain_per_extra_layer_db: v } } } });
  assert.equal(rules(layers(-3)).layerGainDb, -3);
  for (const v of ['-2 dB', 4, null, Infinity]) assert.equal(rules(layers(v)).layerGainDb, -2, String(v));
  assert.equal(rules({}).layerGainDb, -2);
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  audio_fade: {lead_sec: 0, layers: {gain_per_extra_layer_db: "-2 dB"}}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
  }));
  const notes = check(f, 'odd').typos.join('\n');
  assert.ok(notes.includes('story_core/effects/main.yaml: effects.audio_fade.layers.gain_per_extra_layer_db must be a number from -60 to 0, not -2 dB; -2 is used'), notes);
});

test('layout numbers: in their range, or the default, and the check names one that is not', async () => {
  const L = rules({ textbox: { width: '1680px', padding: [44, 30], font: { size: 400, family: 'Merriweather' }, max_lines: 2.5 } });
  assert.deepEqual([L.textWidth, L.padX, L.fontSize, L.fontFamily, L.maxLines], [1680, 30, 40, 'Merriweather', 3]);
  // a long sentence's page has at least the lines of a normal page
  assert.equal(rules({ textbox: { max_lines: 6, long_sentence: { max_lines: 2 } } }).longLines, 6);
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'textbox: {width: 1680px, padding: [44, x], max_lines: 2.5}\ntext_reveal: {soft_edge_chars: -3}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
  }));
  const notes = check(f, 'odd').typos.join('\n');
  for (const x of ['textbox.width must be a number from 200 to 1920, not 1680px; 1680 is used', 'textbox.padding[1] must be a number',
    'textbox.max_lines must be a whole number from 1 to 8', 'text_reveal.soft_edge_chars must be a whole number from 0 to 40']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
});

test('an effect color must be a text: a list of one color is not taken', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    dots: {particles: {count: 5, fall: [1, 2], drift: [0, 1], size: [1, 2], opacity: [0, 1], color: ["#ff0000"]}}\n'
      + '  moment:\n    flash: {color: ["#ffffff"], sec: 0.2}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
  }));
  const d = build(f, 'odd');
  assert.deepEqual([Object.keys(d.visual), Object.keys(d.moments)], [[], []]);
  const notes = check(f, 'odd').typos.join('\n');
  assert.ok(notes.includes('effects.visual.dots: particles.color must be a color #rrggbb'), notes);
  assert.ok(notes.includes('effects.moment.flash: color must be a color #rrggbb'), notes);
});

test('a layout key of another shape (padding: 40, font as a text) is named by the check', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'textbox: {padding: 40, font: PT Serif, pager: [1]}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
  }));
  const notes = check(f, 'odd').typos.join('\n');
  for (const x of ['textbox.padding must be a list, not 40', 'textbox.font must be a set of keys, not PT Serif', 'textbox.pager must be a set of keys, not a list']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
});

test('a rules file of another shape, or a key written empty, leaves the rules of story_core as they are', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    fog: {layer: back, overlay: mist}\n  ambient: {wind: {synth: wind}}\n',
    'story_core/scene.yaml': 'textbox: {width: 1500}\n',
    'g_core/scene.yaml': '- textbox\n',
    'g_core/effects/main.yaml': 'effects:\n__proto__: {polluted: true}\n',
  });
  const d = build(f, 'g');
  assert.equal(rules(d.rules).textWidth, 1500);
  assert.ok(d.rules.effects.ambient.wind);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(d.rules), Object.prototype);
  const notes = allNotes(f);
  assert.ok(notes.includes('g_core/scene.yaml must be a set of keys (a list is left out)'), notes);
  assert.ok(notes.includes('g_core/effects/main.yaml: effects is written empty: it sets nothing'), notes);
});

test('a catalog entry of the game replaces the one of story_core whole, one written empty keeps it; other rules still merge', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    snow: {overlay: fog}\n    mist: {overlay: mist}\n'
      + '  ambient:\n    breeze: {synth: wind, level: 1, gust: 0.5}\n  audio_fade: {lead_sec: 2, tail_sec: 3}\n'
      + 'transitions:\n  own:\n    flash: {in: 1, out: 2}\n',
    'g_core/effects/main.yaml': 'effects:\n  visual:\n    snow: {particles: {count: 5, fall: [1, 2], drift: [0, 1], size: [1, 2], opacity: [0, 1], color: ["#ffffff"]}}\n    mist:\n'
      + '  ambient:\n    breeze: {synth: drone}\n  audio_fade: {lead_sec: 1}\n'
      + 'transitions:\n  own:\n    flash: {in: 0.5}\n',
  });
  const d = build(f, 'g');
  assert.deepEqual(Object.keys(d.rules.effects.visual.snow), ['particles']);
  assert.deepEqual(d.rules.effects.visual.mist, { overlay: 'mist' });
  assert.deepEqual(d.rules.effects.ambient.breeze, { synth: 'drone' });
  assert.deepEqual(d.rules.effects.audio_fade, { lead_sec: 1, tail_sec: 3 });
  assert.deepEqual(d.rules.transitions.own.flash, { in: 0.5 });
  const notes = allNotes(f);
  assert.ok(!notes.includes('needs either particles or overlay'), notes);
  assert.ok(!notes.includes('not a setting of the synth drone'), notes);
});

test('colors: only the ones the browser takes', () => {
  for (const c of ['#fff', '#ffff', '#c9d1e3', '#c9d1e380', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)', 'rgb(10.5, 0, 0)']) assert.ok(isColor(c), c);
  for (const c of ['#12345', '#1234567', 'rgb(.,.,.)', 'rgb(1..2, 3, 4)', 'red', 'rgb(1, 2)']) assert.ok(!isColor(c), c);
});

test('a rules value is named in the file that gives it; a transition without its seconds; a missing art warned once', async () => {
  const f = await gameFiles({
    'story_core/scene.yaml': 'transitions:\n  own:\n    insert: {in: {type: crossfade, sec: 0.4}, out: {type: dip_to_black}}\n    cut: {in: {type: none}, out: {type: none}}\n',
    'g_core/effects/main.yaml': 'effects:\n  moment:\n    flash: {color: "#12345", sec: 0.2}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: s1_anwen_01, figure: ghost}\n    - {id: s1_anwen_02, figure: ghost}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "a", s1_anwen_02: "b"}\n',
  });
  const d = build(f, 'g');
  assert.equal(d.warnings.filter(w => w.includes('character art ghost: no image')).length, 1);
  const notes = allNotes(f);
  assert.ok(notes.includes('g_core/effects/main.yaml: effects.moment.flash: color must be'), notes);
  assert.ok(notes.includes('story_core/scene.yaml: transitions.own.insert.out: sec must be a number of seconds from 0 to 30'), notes);
  assert.ok(!notes.includes('insert.in: sec'), notes);
  assert.ok(!notes.includes('cut.in: sec'), notes);
});

test('an empty key inside a new section of a game rules file: left out, and named in its own file', async () => {
  const f = await gameFiles({
    'story_core/scene.yaml': 'textbox: {font: {size: 50}}\n',
    'g_core/scene.yaml': 'transitions:\n  own:\n    foo:\ntextbox: {font: {size: }}\n',
  });
  const d = build(f, 'g');
  assert.equal(rules(d.rules).fontSize, 50);
  assert.equal(dig(d.rules, 'transitions', 'own', 'foo'), null);
  const notes = allNotes(f);
  assert.ok(notes.includes('g_core/scene.yaml: transitions.own.foo is written empty'), notes);
  assert.ok(notes.includes('g_core/scene.yaml: textbox.font.size is written empty'), notes);
  assert.ok(!notes.includes('story_core/scene.yaml: transitions'), notes);
  assert.ok(!notes.includes('40 is used'), notes);
});

test('a transition ui and a flash sound must be sounds, not flashes; a line one-shot may be a flash', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  ui:\n    click: {dir: story_core/sfx/click}\n  moment:\n    blink: {color: "#ffffff", sec: 0.2}\n'
      + '    flash: {color: "#ffffff", sec: 0.2, sound: blink}\n',
    'story_core/scene.yaml': 'transitions:\n  own:\n    t1: {in: {type: none, sound: blink}, out: {type: none, sound: click}}\n',
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: s1_anwen_01, cues: blink}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi."}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('transitions.own.t1.in: no sound "blink"'), notes);
  assert.ok(notes.includes('effects.moment.flash: no sound "blink"'), notes);
  assert.ok(!notes.includes('t1.out: no sound'), notes);
  assert.ok(!notes.includes('no sound or flash "blink"'), notes);
});

test('a rules key such as constructor or toString written empty takes nothing inherited', async () => {
  const f = await gameFiles({
    'story_core/scene.yaml': 'textbox: {font: {size: 50}}\n',
    'g_core/scene.yaml': 'transitions:\n  own:\n    constructor:\ntextbox:\n  toString:\n',
  });
  const d = build(f, 'g');
  assert.equal(dig(d.rules, 'transitions', 'own', 'constructor'), null);
  assert.ok(!Object.hasOwn(d.rules.textbox, 'toString'));
  assert.doesNotThrow(() => structuredClone(d));
  assert.ok(!allNotes(f).includes('story_core/scene.yaml'), allNotes(f));
});

test('a rules list shorter than the rule needs: the missing item is named, and its default used', async () => {
  const f = await gameFiles({ 'g_core/scene.yaml': 'textbox: {padding: [40]}\n' });
  assert.equal(rules(build(f, 'g').rules).padX, 48);
  assert.ok(allNotes(f).includes('g_core/scene.yaml: textbox.padding[1] is missing: the list has 1 item; 48 is used'), allNotes(f));
});

test('a catalog of interface sounds without one the player plays itself is named; no catalog, no note', async () => {
  const game = {
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  };
  const some = await load(memStore({ ...game, 'story_core/effects/main.yaml': 'effects:\n  ui:\n    bg-change: {dir: g_core/sfx/a}\n' }));
  const named = check(some, 'g').typos.filter(x => x.includes('the player plays it by this name'));
  assert.equal(named.length, 5);
  assert.ok(named.includes('story_core/effects/main.yaml: effects.ui has no sound "scene-start": the player plays it by this name, that moment is silent'));
  assert.ok(!named.some(x => x.includes('"bg-change"')));
  const none = await load(memStore(game));
  assert.deepEqual(check(none, 'g').typos.filter(x => x.includes('the player plays it by this name')), []);
});

test('the note sheet and the subtitles take their sizes from the rules, or their defaults', () => {
  const def = rules({});
  assert.deepEqual([def.noteFontSize, def.notePad, def.subWidth], [38, 80, 1500]);
  const own = rules({ notes: { style: { font_size: 30, padding: 40 } }, lore_scenes: { subtitles: { width: 99999 } } });
  assert.deepEqual([own.noteFontSize, own.notePad, own.subWidth], [30, 40, 1500]);
});

test('a synth background sound needs no files, and a setting it cannot use takes the default', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  ambient:\n'
      + '    breeze: {synth: wind, level: 0.35, tone: 340, gust_sec: 3.2}\n'
      + '    gale: {synth: wind, level: loud, tone: 99999, hiss: 0.1}\n'
      + '    hum: {synth: organ}\n'
      + '    fire: {dir: g_core/sfx/fire}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/sfx/fire/a.mp3': 'x',
    'g_core/backgrounds.yaml': 'hall: {sfx: [breeze, fire]}\n',
    'g_core/images/bg/hall.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: hall}\n',
  }));
  const d = build(f, 'g');
  // given settings, the others by default; a synth is not a sound with files
  assert.deepEqual({ ...d.synths.breeze }, {
    synth: 'wind', level: 0.35, tone: 340, tone_range: 0.4, gust: 0.4, gust_sec: 3.2, howl: 0.1, howl_sharp: 8, howl_pitch: 600, howl_range: 0.4, hiss: 0.03, flap: 0, flap_tone: 400,
  });
  assert.deepEqual([d.synths.gale.level, d.synths.gale.tone, d.synths.gale.hiss], [0.4, 400, 0.1]);
  assert.deepEqual(Object.keys(d.synths).sort(), ['breeze', 'gale']);
  // a background sound is never played from files
  assert.deepEqual(Object.keys(d.sounds), []);
  const found = check(f, 'g');
  const notes = found.typos.filter(x => x.includes('effects.ambient'));
  for (const want of [
    'story_core/effects/main.yaml: effects.ambient.gale: level must be a number from 0 to 1, not loud; 0.4 is used',
    'story_core/effects/main.yaml: effects.ambient.gale: tone must be a number from 120 to 1800, not 99999; 400 is used',
    'story_core/effects/main.yaml: effects.ambient.fire must be a set of keys with synth',
    'story_core/effects/main.yaml: unknown key "effects.ambient.fire.dir": the app does not read it',
  ]) assert.ok(notes.includes(want), `${want}\n— not in —\n${notes.join('\n')}`);
  assert.ok(!notes.some(x => x.includes('breeze')), notes.join('\n'));
  // a synth is no missing sound
  assert.deepEqual(found['missing files'], []);
  const [none] = ambientSynth({ dir: 'x' });
  assert.equal(none, null);
});

test('the player makes every synth kind the rules describe, background and one-off; every default is in its range', async () => {
  const { SYNTH_KINDS, SHOT_KINDS } = await import('../js/player/synth.js');
  assert.deepEqual([...SYNTH_KINDS].sort(), Object.keys(SYNTHS).sort());
  assert.deepEqual([...SHOT_KINDS].sort(), Object.keys(SHOTS).sort());
  // every kind has level, and every default is in its range
  for (const [kind, settings] of Object.entries({ ...SYNTHS, ...SHOTS })) {
    assert.ok(settings.level, kind);
    for (const [k, [min, max, def]] of Object.entries(settings)) assert.ok(min <= def && def <= max, `${kind}.${k}`);
  }
});

test('spaces and weathers: the catalogs are checked, and so are the names backgrounds, scenes and lines give', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'transitions:\n  own:\n    insert: {in: {type: crossfade, sec: 0.4}}\n',
    'story_core/effects/main.yaml': 'effects:\n'
      + '  visual: {snowfall: {overlay: fog}}\n'
      + '  ambient: {breeze: {synth: wind}, fire: {synth: fire}}\n'
      + '  spaces: {room: {reverb: 0.2, walls: 0.3}, odd: {reverb: 5, echo: 1}}\n'
      + '  weather: {still: {}, snowing: {sfx: breeze, vfx: snowfall}, bad: {sfx: rain, vfx: [hail], wind: 1}}\n'
      + '  default_weather: sunny\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/backgrounds.yaml': 'inn: {space: room, sfx: fire}\nhut: {space: shed}\nyard: {}\n',
    'g_core/images/bg/inn.png': 'x',
    'g_core/images/bg/hut.png': 'x',
    'g_core/images/bg/yard.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  sfx: [-fire, breeze]\n  lines:\n    - {id: a-1_narr_01, bg: inn, weather: snowing}\n'
      + '    - {id: a-1_narr_02, bg: yard, transition: insert, weather: still}\n'
      + 'A-2:\n  weather: hail\n  sfx: [-rain]\n  lines:\n    - {id: a-2_narr_01, bg: hut, transition: wipe, weather: fog}\n',
  }));
  const typos = check(f, 'g').typos;
  for (const want of [
    'story_core/effects/main.yaml: effects.spaces.odd: reverb must be a number from 0 to 1, not 5; 0.3 is used',
    'story_core/effects/main.yaml: effects.spaces.odd: echo is not a setting of a space',
    'story_core/effects/main.yaml: effects.weather.bad: wind is not a key of a weather (only: sfx, vfx)',
    'story_core/effects/main.yaml: effects.weather.bad: no effect "rain" in the catalog (effects.ambient)',
    'story_core/effects/main.yaml: effects.weather.bad: no effect "hail" in the catalog (effects.visual)',
    'story_core/effects/main.yaml: effects.default_weather: no weather "sunny" in the catalog (effects.weather)',
    'g_core/backgrounds.yaml: hut: space: no space "shed" in the catalog (effects.spaces)',
    // weather goes on a line with a background, not on a whole scene
    'g_core/scenes/main.yaml: A-2: unknown key "weather"',
    'g_core/scenes/main.yaml: A-2: a-2_narr_01: weather: no weather "fog" in the catalog (effects.weather)',
    'g_core/scenes/main.yaml: A-2: a-2_narr_01: transition: no transition "wipe" (transitions.own describes only: insert)',
    'g_core/scenes/main.yaml: A-2 sfx: no effect "rain" in the catalog (effects.ambient)',
  ]) assert.ok(typos.includes(want), `${want}\n— not in —\n${typos.join('\n')}`);
  // the valid ones are not named: the room, snowing and still, insert, -fire and breeze of A-1
  assert.ok(!typos.some(x => /A-1|inn|yard|effects\.spaces\.room|weather\.(still|snowing)/.test(x)), typos.join('\n'));
});

test('a synth one-off sound needs no files; a setting it cannot use takes the default, and the check names it', async () => {
  // a background kind is not a one-off kind
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  ui:\n    scene-start: {synth: hit, pitch: 5, ring: 1}\n  story:\n    gale: {synth: wind}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  const built = build(f, 'g');
  assert.deepEqual({ ...built.shots['scene-start'] }, { synth: 'hit', level: 0.7, pitch: 70, drop: 0.6, ring: 1, thump: 0.5 });
  assert.deepEqual(Object.keys(built.shots), ['scene-start']);
  const notes = check(f, 'g').typos.filter(x => x.includes('effects.ui.scene-start') || x.includes('effects.story.gale'));
  assert.ok(notes.includes('story_core/effects/main.yaml: effects.ui.scene-start: pitch must be a number from 30 to 200, not 5; 70 is used'), notes.join('\n'));
  assert.ok(notes.some(x => x.startsWith('story_core/effects/main.yaml: effects.story.gale: synth must be one of: hit')), notes.join('\n'));
  const [none] = shotSynth({ dir: 'x' });
  assert.equal(none, null);
});

test('a scene plays the sounds of its places, the weather in the open air and the sounds of its situation', async () => {
  const game = {
    ...CORE_MODULE,
    'story_core/scene.yaml': 'transitions:\n  own:\n    insert: {in: {type: crossfade, sec: 0.4}, out: {type: crossfade, sec: 0.4}}\n',
    'story_core/effects/main.yaml': 'effects:\n'
      + '  visual: {snowfall: {overlay: fog}, smoke: {overlay: smoke}, glow: {overlay: glow}}\n'
      + '  ambient: {breeze: {synth: wind}, gale: {synth: wind}, fire: {synth: fire}, creaks: {synth: room}, groans: {synth: room}}\n'
      + '  spaces: {room: {}}\n'
      + '  weather: {snowing: {sfx: breeze, vfx: snowfall}, windy: {sfx: gale}}\n'
      + '  default_weather: snowing\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/backgrounds.yaml': 'yard: {sfx: fire, vfx: smoke}\ninn: {space: room, sfx: [creaks, fire]}\nmap: {vfx: glow}\ncellar: {space: room}\n',
    'g_core/campaign.yaml': 'routes: {r: []}\n',
    'g_core/images/bg/yard.png': 'x',
    'g_core/images/bg/inn.png': 'x',
    'g_core/images/bg/map.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: yard}\n    - {id: a-1_narr_02, bg: inn}\n'
      + '    - {id: a-1_narr_03, bg: map, transition: insert}\n'
      + 'A-2:\n  sfx: [groans, -creaks]\n  lines:\n    - {id: a-2_narr_01, bg: yard, weather: windy}\n'
      + '    - {id: a-2_narr_02, bg: inn}\n    - {id: a-2_narr_03, bg: map, transition: insert}\n    - {id: a-2_narr_04, bg: yard, weather: snowing}\n'
      + 'A-5:\n  lines:\n    - {id: a-5_narr_01, bg: yard, weather: windy}\n    - {id: a-5_narr_02, weather: snowing}\n'
      + 'A-3:\n  lines:\n    - {id: a-3_narr_01, bg: map, transition: insert}\n'
      + 'A-4:\n  kind: lore\n  lines:\n    - {id: a-4_narr_01, bg: map, transition: insert}\n'
      + 'A-6:\n  vfx: {yard: [glow]}\n  lines:\n    - {id: a-6_narr_01, bg: yard, weather: windy}\n'
      + '    - {id: a-6_narr_02, bg: map, transition: insert}\n    - {id: a-6_narr_03, bg: yard}\n'
      + '    - {id: a-6_narr_04, bg: inn}\n'
      + 'A-7:\n  lines:\n    - {id: a-7_narr_01, bg: inn}\n    - {id: a-7_narr_02, bg: map, transition: insert}\n'
      + '    - {id: a-7_narr_03}\n    - {id: a-7_narr_04, bg: field, transition: insert}\n'
      + 'A-8:\n  lines:\n    - {id: a-8_narr_01, bg: yard}\n    - {id: a-8_narr_02, bg: map, transition: insert}\n'
      + '    - {id: a-8_narr_03, bg: inn}\n    - {id: a-8_narr_04, bg: map, transition: insert}\n'
      + 'A-9:\n  lines:\n    - {id: a-9_narr_01, bg: yard}\n    - {id: a-9_narr_02, bg: inn}\n'
      + '    - {id: a-9_narr_03, weather: windy}\n    - {id: a-9_narr_04, bg: cellar}\n'
      + 'A-10:\n  lines:\n    - {id: a-10_narr_01, bg: yard}\n    - {id: a-10_narr_02, bg: map, transition: insert}\n'
      + '    - {id: a-10_narr_03, weather: windy}\n    - {id: a-10_narr_04, bg: inn}\n'
      + 'A-11:\n  lines:\n    - {id: a-11_narr_01, bg: map, transition: insert}\n    - {id: a-11_narr_02, bg: yard}\n    - {id: a-11_narr_03, bg: map}\n'
      + 'A-13:\n  lines:\n    - {id: a-13_narr_01, bg: yard}\n    - {id: a-13_narr_02, bg: inn, weather: windy}\n'
      + '    - {id: a-13_narr_03, bg: cellar}\n'
      + 'A-12:\n  lines:\n    - route: {r: [{id: a-12_narr_01, bg: inn}], other: [{id: a-12_narr_01, bg: yard}]}\n'
      + '    - route: {r: [{id: a-12_narr_02, bg: field, transition: insert}], other: [{id: a-12_narr_02, bg: map, transition: insert}]}\n',
    'g_core/images/bg/field.png': 'x',
    'g_core/images/bg/cellar.png': 'x',
  };
  const f = await load(memStore(game));
  const scenes = Object.fromEntries(build(f, 'g').scenes.map(s => [s.id, s]));
  const of = id => [{ ...scenes[id].sfx }, { ...scenes[id].vfx }];
  // outdoors the default weather is heard and seen, inside (a space) neither; an insert keeps the previous place (the
  // room) and shows only its own effects
  assert.deepEqual(of('A-1'), [
    { yard: ['breeze', 'fire'], inn: ['creaks', 'fire'], map: ['creaks', 'fire'] },
    { yard: ['smoke', 'snowfall'], inn: [], map: ['glow'] },
  ]);
  // a weather holds through every background until a mark changes it (back in the yard: a key of its own); the scene's
  // sounds apply everywhere: groans added, the room's creaks removed
  assert.deepEqual(of('A-2')[0], {
    yard: ['gale', 'fire', 'groans'], inn: ['fire', 'groans'], map: ['fire', 'groans'], 'yard@snowing': ['breeze', 'fire', 'groans'],
  });
  const inA2 = build(f, 'g').scenes.find(s => s.id === 'A-2');
  assert.deepEqual(inA2.bgs, ['yard', 'inn', 'map']);
  assert.deepEqual(inA2.lines.map(l => l.air || l.bg), ['yard', 'inn', 'map', 'yard@snowing']);
  // a mark on a line without its own background: the same picture, another air
  assert.deepEqual(of('A-5'), [{ yard: ['gale', 'fire'], 'yard@snowing': ['breeze', 'fire'] }, { yard: ['smoke'], 'yard@snowing': ['smoke', 'snowfall'] }]);
  assert.deepEqual(scenes['A-5'].lines.map(l => [l.bg, l.air]), [['yard', undefined], ['yard', 'yard@snowing']]);
  // an insert before any place is outdoors: only the weather is heard, and its effects are not drawn over it
  assert.deepEqual(of('A-3'), [{ map: ['breeze'] }, { map: ['glow'] }]);
  // in a lore scene every picture is a place with the weather in its air
  assert.deepEqual(of('A-4'), [{ map: ['breeze'] }, { map: ['glow', 'snowfall'] }]);
  // inside, the weather is heard through the walls of the space (an insert keeps the room)
  assert.deepEqual([{ ...scenes['A-1'].outside }, { ...scenes['A-1'].space }], [
    { yard: [], inn: ['breeze'], map: ['breeze'] }, { yard: null, inn: 'room', map: 'room' },
  ]);
  // back from an insert the place goes on, and the gale holds into the room; the scene's own effects on a background
  // replace those of backgrounds.yaml
  assert.deepEqual(of('A-6'), [
    { yard: ['gale', 'fire'], map: ['gale', 'fire'], inn: ['creaks', 'fire'] },
    { yard: ['glow'], map: ['glow'], inn: [] },
  ]);
  assert.deepEqual({ ...scenes['A-6'].outside }, { yard: [], map: [], inn: ['gale'] });
  // an insert held over a line without its own background is still an insert: the next one keeps the room
  assert.deepEqual([{ ...scenes['A-7'].sfx }, { ...scenes['A-7'].space }], [
    { inn: ['creaks', 'fire'], map: ['creaks', 'fire'], field: ['creaks', 'fire'] },
    { inn: 'room', map: 'room', field: 'room' },
  ]);
  // the same insert shown from another place has that place's sounds and space, a key of its own
  assert.deepEqual([{ ...scenes['A-8'].sfx }, { ...scenes['A-8'].space }, { ...scenes['A-8'].outside }], [
    { yard: ['breeze', 'fire'], map: ['breeze', 'fire'], inn: ['creaks', 'fire'], 'map+inn': ['creaks', 'fire'] },
    { yard: null, map: null, inn: 'room', 'map+inn': 'room' },
    { yard: [], map: [], inn: ['breeze'], 'map+inn': ['breeze'] },
  ]);
  assert.deepEqual(scenes['A-8'].lines.map(l => l.air || l.bg), ['yard', 'map', 'inn', 'map+inn']);
  // a mark holds from its line until another, inside or out, on a line with a background or without, over an insert
  assert.deepEqual({ ...scenes['A-9'].outside }, { yard: [], inn: ['breeze'], 'inn@windy': ['gale'], cellar: ['gale'] });
  assert.deepEqual({ ...scenes['A-13'].outside }, { yard: [], inn: ['gale'], cellar: ['gale'] });
  assert.equal(scenes['A-10'].outside.inn.join(), 'gale');
  // an insert before any place, then the same picture as a place: a key of its own, with the place's sounds
  assert.deepEqual(scenes['A-11'].lines.map(l => l.air || l.bg), ['map', 'yard', 'map+']);
  // a branch has its own places: its insert is shown from the branch's place (the inn), not from the main one (the yard)
  assert.deepEqual([scenes['A-12'].sfx.field, scenes['A-12'].space.field, scenes['A-12'].sfx.map], [['creaks', 'fire'], 'room', ['breeze', 'fire']]);
  assert.equal(scenes['A-1'].lines[2].transition, 'insert');
  assert.equal(scenes['A-2'].lines[0].weather, 'windy');
  assert.deepEqual(check(f, 'g').typos, []);
});

test('the rules of a module are in the files of effects/, the game\'s own on top', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects.yaml': 'effects:\n  audio_fade: {lead_sec: 7}\n',
    'story_core/effects/a-fade.yaml': 'effects:\n  audio_fade: {lead_sec: 1, tail_sec: 1}\n',
    'story_core/effects/ambient.yaml': 'effects:\n  audio_fade: {lead_sec: 2}\n  ambient:\n    breeze: {synth: wind}\n',
    'story_core/effects/visual.yaml': 'effects:\n  visual:\n    fog: {layer: over_characters, overlay: fog}\n  glitter: 1\n',
    'story_core/effects/notes.txt': 'not a rules file',
    'story_core/effects/deep/more.yaml': 'effects:\n  audio_fade: {lead_sec: 9}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/effects/own.yml': 'effects:\n  audio_fade: {tail_sec: 5}\n  ambient:\n    rain: {synth: water}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  const d = build(f, 'g');
  // later files override: effects/ files by name, then the game's; effects.yaml and deeper files are not rules files
  assert.deepEqual({ ...d.rules.effects.audio_fade }, { lead_sec: 2, tail_sec: 5 });
  assert.deepEqual(Object.keys(d.synths).sort(), ['breeze', 'rain']);
  assert.deepEqual(Object.keys(d.rules.effects.visual), ['fog']);
  // an unknown key is named in its own file
  const out = check(f, 'g');
  assert.ok(out.typos.includes('story_core/effects/visual.yaml: unknown key "effects.glitter": the app does not read it'), out.typos.join('\n'));
  assert.deepEqual(ruleFiles('story_core', 'g_core', d2 => f.names(d2)), ['story_core/scene.yaml', 'story_core/effects/a-fade.yaml', 'story_core/effects/ambient.yaml',
    'story_core/effects/visual.yaml', 'g_core/scene.yaml', 'g_core/effects/own.yml']);
});

test('weather without a default_weather, and a space the catalog does not have: one rule for what is seen and heard', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  ambient: {rain: {synth: water}}\n  spaces: {room: {}}\n  weather: {wet: {sfx: rain}}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/backgrounds.yaml': 'camp: {}\nhut: {space: nosuch}\n',
    'g_core/images/bg/camp.png': 'x',
    'g_core/images/bg/hut.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: camp}\n    - {id: a-1_narr_02, weather: wet}\n'
      + 'A-2:\n  lines:\n    - {id: a-2_narr_01, bg: camp, weather: wet}\n    - {id: a-2_narr_02, bg: hut}\n',
  }));
  const scenes = Object.fromEntries(build(f, 'g').scenes.map(s => [s.id, s]));
  // no default: the camp starts with no weather, and the mark still starts a weather of its own
  assert.deepEqual({ ...scenes['A-1'].sfx }, { camp: [], 'camp@wet': ['rain'] });
  assert.equal(scenes['A-1'].lines[1].air, 'camp@wet');
  // an unknown space is the open air: the rain holds there, heard as in the open
  assert.deepEqual([{ ...scenes['A-2'].sfx }, { ...scenes['A-2'].space }], [{ camp: ['rain'], hut: ['rain'] }, { camp: null, hut: null }]);
});

test('a name in a catalog is lowercase Latin letters, digits and hyphens, as an image name', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    snow_fall: {overlay: fog}\n    ok-fog: {overlay: fog}\n  weather:\n    Rain: {}\n',
    'story_core/scene.yaml': 'transitions:\n  own:\n    close_up: {in: {type: none}}\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  const named = check(f, 'g').typos.filter(x => x.includes('a name is lowercase'));
  assert.deepEqual(named.map(x => x.split(': ')[1]).sort(), ['effects.visual.snow_fall', 'effects.weather.Rain', 'transitions.own.close_up']);
});

test('only the insert transition shows no place: a picture with another one, or with an unknown one, is a place', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'transitions:\n  own:\n    insert: {in: {type: crossfade, sec: 0.4}, out: {type: crossfade, sec: 0.4}}\n'
      + '    vision: {in: {type: dip_to_black, sec: 1.5}, out: {type: crossfade, sec: 2}}\n',
    'story_core/effects/main.yaml': 'effects:\n  ambient: {breeze: {synth: wind}, gale: {synth: wind}}\n  visual: {snowfall: {overlay: fog}}\n'
      + '  weather: {snowing: {sfx: breeze}, windy: {sfx: gale, vfx: snowfall}}\n  default_weather: snowing\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: yard, weather: windy}\n'
      + '    - {id: a-1_narr_02, bg: map, transition: insert, weather: windy}\n'
      + '    - {id: a-1_narr_03, bg: peak, transition: vision, weather: windy}\n'
      + '    - {id: a-1_narr_04, bg: field, transition: insrt, weather: windy}\n',
  }));
  const scene = build(f, 'g').scenes[0];
  // the wind is heard everywhere; its snow is drawn over the places (the yard, the peak, the field), not over the map
  assert.deepEqual({ ...scene.sfx }, { yard: ['gale'], map: ['gale'], peak: ['gale'], field: ['gale'] });
  assert.deepEqual({ ...scene.vfx }, { yard: ['snowfall'], map: [], peak: ['snowfall'], field: ['snowfall'] });
});

test('a visual effect with an odd opacity is named, not thrown; a caption set written as a text is one problem', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    snow: {layer: over_characters, particles: {count: 5, fall: [1, 2], drift: [0, 1], size: [1, 2], opacity: [{toString: 1}, 1], color: "#ffffff"}}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_anwen_01}\n',
    'g_en/phrases/all.yaml': 'anwen: {a-1_anwen_01: "Hi"}\n',
    'g_en/scenes.yaml': 'A-1: {title: "One", offscreen: "abc"}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('effects.visual.snow: particles.opacity must be two numbers'), notes);
  assert.ok(notes.includes('g_en/scenes.yaml: A-1.offscreen must be a set of line ID: caption'), notes);
  assert.ok(!notes.includes('has an offscreen voice caption for'), notes);
});

test('a sound in effects.ui and effects.story is named whatever it is made of, and the story entry is the one played', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n'
      + '  ui:\n    knock: {synth: hit}\n    bell: {dir: story_core/sfx/ui/bell}\n    gong: {synth: hit}\n'
      + '  story:\n    knock: {synth: hit}\n    bell: {synth: hit}\n    gong: {dir: story_core/sfx/story/gong}\n',
    'story_core/sfx/story/gong/gong-1.mp3': 'x',
  });
  const notes = allNotes(f);
  for (const n of ['knock', 'bell', 'gong']) {
    assert.ok(notes.includes(`story_core/effects/main.yaml: sound "${n}" is in effects.ui too`), n + '\n---\n' + notes);
  }
  assert.ok(!notes.includes('sfx/ui/bell'), notes);
  const built = build(f, 'g');
  assert.deepEqual(Object.keys(built.shots).sort(), ['bell', 'knock']);
  assert.deepEqual({ ...built.sounds }, { gong: ['story_core/sfx/story/gong/gong-1.mp3'] });
});

test('a space of the wrong shape is the open air: the weather is heard; an odd key of a space or a weather is named once', async () => {
  const game = {
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  ambient: {breeze: {synth: wind}}\n  spaces: {odd: {echo: 1}, room: 5}\n'
      + '  weather: {snowing: {sfx: breeze, wind: 1}}\n  default_weather: snowing\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/backgrounds.yaml': 'inn: {space: room}\n',
    'g_core/images/bg/inn.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: inn}\n',
  };
  const f = await load(memStore(game));
  const s = build(f, 'g').scenes[0];
  assert.deepEqual([{ ...s.sfx }, { ...s.space }], [{ inn: ['breeze'] }, { inn: null }]);
  const typos = check(f, 'g').typos;
  assert.equal(typos.filter(x => x.includes('echo')).length, 1, typos.join('\n'));
  assert.equal(typos.filter(x => x.includes('wind')).length, 1, typos.join('\n'));
});
