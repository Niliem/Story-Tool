/* The build and the check of a game's own files in memory: scenes, lines and their marks, cast, parts, routes,
   conditions, theme and art (node --test). Also by topic: strings, files, voice-tags, rules, module-set (.test.mjs);
   the real modules are tested by the studio (its tests/), the pattern matcher in pattern.test.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from '../js/data/files.js';
import { build } from '../js/data/build.js';
import { Modules } from '../js/data/module-set.js';
import { check, checkAll, checkGame } from '../js/data/check.js';
import { memStore, CORE_MODULE, TALE, enc, problems, gameFiles, allNotes } from './helpers.mjs';

test('values of the wrong shape do not break the build, and the check names each of them', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\nrequires: story_core\n',
    'odd_core/campaign.yaml': 'mission_code: "(unclosed"\nparts: one part\nroutes: [a, b]\n',
    'odd_core/settings.yaml': 'party: {heroes: anwen}\nhidden_names: anwen\nfates: [{letters: AB}, 5]\n',
    'odd_core/cast.yaml': 'anwen: {color: "#fff"}\n',
    'odd_core/scenes/main.yaml': 'EMPTY-1: {}\nLIST-1: [1, 2]\nGOOD-1:\n  lines: [{id: good-1_anwen_01}, 7, good-1_anwen_02]\nBLOCK-1:\n  lines:\n    - id: block-1_anwen_01\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\nrequires: {a: 1}\n',
    'odd_en/campaign.yaml': 'title: Odd\nparts: {one: {name: "One", chapter: "Act I"}}\n',
    'odd_en/phrases/anwen.yaml': 'anwen: {good-1_anwen_01: Hello}\n',
  }));
  const d = build(f, 'odd');
  // a block-mapping line still builds; only the check asks for {id: …}
  assert.deepEqual(d.scenes.map(s => s.id), ['GOOD-1', 'BLOCK-1']);
  assert.deepEqual(d.scenes[0].lines.map(l => l.id), ['good-1_anwen_01']);
  assert.deepEqual(d.party, { heroes: [], companions: [] });
  assert.deepEqual(d.game.fates.groups, []);
  // a single requires value is a list of one; a map counts as none
  assert.deepEqual(new Modules(f).modules().odd_core.requires, ['story_core']);
  assert.deepEqual(new Modules(f).modules().odd_en.requires, []);
  const notes = Object.values(check(f, 'odd')).flat().join('\n');
  // a single module ID in requires is fine
  assert.ok(!notes.includes('odd_core/module.yaml: requires'), notes);
  // "(unclosed" is refused before it is compiled
  for (const s of ['odd_en/module.yaml: requires must be', 'mission_code must be a pattern pattern.js can run; this one has a ( without its )',
    'parts must be a set of part ID: its keys, in order', 'routes must be', 'party.heroes must be', 'hidden_names must be', 'fates[1] must be', 'fates[2] must be', 'parts.one.chapter must be a text with {title} where the title of a chapter goes',
    'EMPTY-1: the scene has no lines', 'LIST-1 must be a set of keys', 'GOOD-1: lines must be sets of keys with an id: {id: good-1_anwen_02}',
    'odd_core/scenes/main.yaml, line 7: write the scene line as {id: …, <marks>}']) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
});

test('more odd values: single names, unquoted texts, a scene twice, two modules for one language', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  ambient: {wind: {}, rain: {synth: water}}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/cast.yaml': 'anwen: {color: "#fff"}\nconstructor: {}\n',
    'odd_core/settings.yaml': 'hidden_names: [constructor]\n',
    'odd_core/campaign.yaml': 'routes: {constructor: [toString]}\n',
    'odd_core/scenes/main.yaml': 'GOOD-1:\n  bgs: camp\n  lines:\n    - {id: good-1_anwen_01, reveals: 5, cues: thunder}\n    - {id: good-1_anwen_02, reveals: constructor}\n',
    'odd_core/scenes/zz.yaml': 'GOOD-1:\n  lines: [{id: good-1_anwen_09}]\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_en/scenes.yaml': 'GOOD-1: {title: true}\n',
    'odd_en/phrases/anwen.yaml': 'anwen: {good-1_anwen_01: false, good-1_anwen_02: 1917}\n',
    'odd_a_en/module.yaml': 'id: odd_a_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_no/module.yaml': 'id: odd_no\nkind: lang\ngame: odd\nlang: true\n',
    'wrong_core/module.yaml': 'id: wrong_core\nkind: game\nuniverse: story\ngame: North\n',
  }));
  const mods = new Modules(f);
  // a module without a valid game ID or language code belongs to no game: no game or language "null"
  assert.deepEqual(Object.keys(mods.games()), ['odd']);
  assert.deepEqual(Object.keys(mods.games().odd.langs), ['en']);
  const d = build(f, 'odd');
  // the scene of the first file is used
  assert.deepEqual(d.scenes.map(s => s.lines.map(l => l.id)), [['good-1_anwen_01', 'good-1_anwen_02']]);
  const [a, b] = d.scenes[0].lines;
  assert.deepEqual(d.scenes[0].bgs, ['camp']);
  assert.deepEqual(a.cues, ['thunder']);
  assert.equal(a.reveals, undefined);
  assert.deepEqual(b.reveals, ['constructor']);
  // false without quotes is not a text; a number is
  assert.deepEqual(a.text, {});
  assert.deepEqual(b.text, { en: '1917' });
  assert.deepEqual(d.scenes[0].title, {});
  assert.deepEqual(d.hidden_names.map(k => k.revealed_by), [['good-1_anwen_02']]);
  assert.ok(d.warnings.some(w => w.includes('scene GOOD-1 is in')));
  const notes = Object.values(check(f, 'odd')).flat().join('\n');
  for (const s of ['scene GOOD-1 is in odd_core/scenes/main.yaml and in odd_core/scenes/zz.yaml', 'reveals must be',
    'odd_no/module.yaml: lang must be a language code', 'wrong_core/module.yaml: game must be',
    'language en of game odd is given by 2 modules (odd_a_en, odd_en)', 'effects.ambient.wind must be',
    'good-1_anwen_01: write the text in quotes (it is read as no)', 'GOOD-1.title: write the text in quotes (it is read as yes)',
    'no sound or flash "thunder"']) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
});

test('empty or odd texts of a language module are left out, and the check names the odd ones', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/campaign.yaml': 'quest_code: Q\d\nscene_tags: {ENC: enc}\nparts: {main: {}}\nroutes: {left: []}\n',
    'odd_core/settings.yaml': 'fates: [{id: red}]\n',
    'odd_core/scenes/main.yaml': [
      'Q1-A:\n  lines: [{id: q1-a_narr_01, offscreen: caption}]',
      'B-ENC:\n  lines: [{id: b-enc_narr_01}]',
      'C-1:\n  lines: [{id: c-1_narr_01}]',
      '',
    ].join('\n'),
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_en/campaign.yaml': 'title: Odd\nsubtitle: [a, b]\nparts: {main: {name: {x: 1}, group: true}}\nroutes: {left: [l]}\nkinds: {enc: [fight]}\nquests: {Q1: ""}\n',
    'odd_en/settings.yaml': 'routes: {title: true, hint: ""}\nfates: {names: {red: false}}\n',
    'odd_en/scenes.yaml': 'Q1-A: {offscreen: {q1-a_narr_01: true}}\nC-1: {when: [a, b]}\n',
    'odd_en/phrases/narr.yaml': 'narrator: {q1-a_narr_01: One, b-enc_narr_01: Two, c-1_narr_01: Three}\n',
  }));
  const d = build(f, 'odd');
  // no "null", "true" or joined lists on screen: the texts are absent
  assert.deepEqual(d.scenes.map(s => s.cond), [{}, {}, {}]);
  for (const id of ['Q1-A', 'B-ENC', 'C-1']) assert.ok(d.warnings.includes('no play condition for scene ' + id), id);
  assert.deepEqual(d.scenes[0].lines[0].caption, {});
  assert.deepEqual(d.game.subtitle, {});
  assert.deepEqual([d.game.parts[0].name, d.game.parts[0].group], [{}, {}]);
  assert.deepEqual([d.game.routes.title, d.game.routes.hint, d.game.routes.list[0].name], [{}, {}, {}]);
  assert.deepEqual(d.game.fates.groups[0].name, {});
  const notes = Object.values(check(f, 'odd')).flat().join('\n');
  for (const s of [
    'odd_en/campaign.yaml: subtitle: write the text in quotes', 'odd_en/campaign.yaml: parts.main.name: write the text in quotes',
    'odd_en/campaign.yaml: parts.main.group: write the text in quotes (it is read as yes)', 'odd_en/campaign.yaml: kinds.enc: write the text in quotes',
    'odd_en/settings.yaml: routes.title: write the text in quotes', 'odd_en/campaign.yaml: routes.left: write the text in quotes',
    'odd_en/settings.yaml: fates.names.red: write the text in quotes (it is read as no)',
    'odd_en/scenes.yaml: C-1.when: write the text in quotes', 'odd_en/scenes.yaml: Q1-A.offscreen.q1-a_narr_01: write the text in quotes',
  ]) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
});

test('the party size and the mission list come from the game data', async () => {
  const files = settings => memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': "mission_code: 'M\\d'\nparts:\n  one: {prefix: M}\n",
    'g_core/settings.yaml': settings,
    'g_core/cast.yaml': 'a: {color: "#fff"}\n',
    'g_core/scenes/one.yaml': 'M1-A:\n  lines: [{id: m1-a_narr_01}]\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/campaign.yaml': 'parts: {one: {name: Act I, chapter: "Act I — {title}"}}\n',
    'g_en/scenes.yaml': 'M1-A: {title: "Act I — The Gate › Start", when: Always.}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {m1-a_narr_01: Hi.}\n',
  });
  const f = await load(files('party: {heroes: [a], max: 3}\n'));
  const d = build(f, 'g');
  assert.equal(d.party.max, 3);
  assert.deepEqual(d.missions, [{ id: 'M1', name: { en: 'Act I — The Gate' }, heading: { en: 'The Gate' }, part: 'one' }]);
  // a size that is not a whole number above 0 is no limit, and the check names it
  const odd = await load(files('party: {heroes: [a], max: four, size: 3}\n'));
  assert.equal(build(odd, 'g').party.max, undefined);
  const notes = Object.values(check(odd, 'g')).flat().join('\n');
  assert.ok(notes.includes('party.max must be a whole number above 0'), notes);
  assert.ok(notes.includes('party: unknown key "size"'), notes);
});

test('values of another shape are left out of the game, and the check names each of them', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/scene.yaml': 'textbox: {narrator_text_color: "red; background: url(x)", font: {family: "x\\" y"}}\n',
    'story_core/effects/main.yaml': 'effects:\n  story: {horn: {dir: story_core/sfx/story/horn}}\n',
    'odd_core/module.yaml': 'id: odd_core\nkind: game\nuniverse: story\ngame: odd\n',
    'odd_core/cast.yaml': 'a: {color: blue, side: middle, icon: {x: 0.5, y: 2}}\n',
    'odd_core/scenes/main.yaml': 'S-1:\n  kind: dream\n  opening: 5\n  lines:\n    - {id: s-1_a_01, bg: 7, figure: {x: 1}, cues: [horn@later, horn]}\n    - {route: [a]}\n',
    'odd_en/module.yaml': 'id: odd_en\nkind: lang\ngame: odd\nlang: en\n',
    'odd_en/phrases/a.yaml': 'a: {s-1_a_01: Hi.}\n',
  }));
  const d = build(f, 'odd');
  const s = d.scenes[0], l = s.lines[0];
  assert.deepEqual([s.kind, l.bg, l.figure, s.lines.length], [null, '', undefined, 1]);
  assert.deepEqual([d.speakers.a.side, d.speakers.a.icon], [null, null]);
  // looked up by names from modules: nothing inherited
  assert.equal(d.speakers.constructor, undefined);
  assert.equal(d.bg.toString, undefined);
  const notes = Object.values(check(f, 'odd')).flat().join('\n');
  for (const x of ['narrator_text_color must be a color', 'textbox.font.family must be a font name', 'S-1: kind must be one of: lore',
    'S-1: opening must be a background', 's-1_a_01: bg must be a background', 's-1_a_01: figure must be a character art name',
    'S-1: route must be a set of branch','cue "horn@later": after @ comes the fraction of the line', 'cast.yaml: a: icon must be',
    'cast.yaml: a: side must be one of: left, right', 'cast.yaml: a: color must be a color']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
});

test('scene tags: color and name come from the game; extras and flat parts give no mission', async () => {
  const f = await gameFiles({
    'story_core/style.yaml': 'colors: {ok: "#57b89a"}\n',
    'g_core/campaign.yaml': "mission_code: '(M\\d|P)'\nscene_tags: {ENC: enc}\n"
      + 'tags: {enc: ok, start: "#123456", gone: "#fff", odd: nocolor}\n'
      + 'parts:\n  main: {prefix: M, tag: start}\n  path: {prefix: P, flat: true}\n  logs: {extra: true}\n',
    'g_core/scenes/main.yaml': 'M1-ENC: {lines: [{id: m1-enc_anwen_01}]}\nM1-A: {lines: [{id: m1-a_anwen_01}]}\n',
    'g_core/scenes/path.yaml': 'P-1: {lines: [{id: p-1_anwen_01}]}\n',
    'g_core/scenes/logs.yaml': 'J-1: {lines: [{id: j-1_anwen_01}]}\n',
    'g_en/campaign.yaml': 'tags: {enc: "Encounter", nope: "No"}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {m1-enc_anwen_01: "a", m1-a_anwen_01: "b", p-1_anwen_01: "c", j-1_anwen_01: "d"}\n',
  });
  const d = build(f, 'g');
  const tag = Object.fromEntries(d.scenes.map(s => [s.id, s.tag]));
  assert.deepEqual(tag, { 'M1-ENC': 'enc', 'M1-A': 'start', 'P-1': null, 'J-1': null });
  // a theme color name gives the theme's color
  assert.deepEqual(d.game.tags.enc, { color: '#57b89a', name: { en: 'Encounter' } });
  assert.deepEqual(d.game.tags.start, { color: '#123456', name: {} });
  assert.deepEqual(d.missions.map(m => m.id), ['M1']);
  assert.deepEqual(d.scenes.map(s => s.mission), ['M1', 'M1', null, null]);
  const notes = allNotes(f);
  for (const x of ['tags.gone: no scene has this tag', 'tags.odd must be a color', 'tags.nope: no scene has this tag', 'tags: no name for the scene tag start']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
});

test('sound folders and files are named like images: lowercase letters, digits and hyphens', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  story:\n    door: {dir: story_core/sfx/story/door-slam}\n    horn: {dir: story_core/sfx/story/war_horn}\n',
    'story_core/sfx/story/door-slam/f01-heavy-door.mp3': 'x',
    'story_core/sfx/story/door-slam/F02_Heavy_Door.mp3': 'x',
    'story_core/sfx/story/war_horn/horn.mp3': 'x',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('sound file story_core/sfx/story/door-slam/F02_Heavy_Door.mp3: name must be'), notes);
  assert.ok(notes.includes('sound "horn": folder story_core/sfx/story/war_horn: name must be'), notes);
  assert.ok(!notes.includes('f01-heavy-door.mp3: name'), notes);
});

test('scene effects as a list instead of background: effects, and backgrounds.yaml effects of another shape, are named', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  visual:\n    fog: {layer: back, overlay: mist}\n',
    'g_core/backgrounds.yaml': 'b1: {vfx: {fog: 1}}\n',
    'g_core/scenes/main.yaml': 'S1:\n  vfx: [fog]\n  lines: [{id: s1_anwen_01, bg: b1}]\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi."}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('S1: vfx must be a set of background: effect or list of effects'), notes);
  assert.ok(notes.includes('g_core/backgrounds.yaml: b1: vfx must be an effect or a list of effects'), notes);
  assert.ok(!notes.includes('no effect "fog"'), notes);
});

test('a cast sprite without its picture is named once, not again among the build warnings', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'anwen: {color: "#fff", sprite: anwen-art}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines: [{id: l1, figure: anwen-art}]\n',
    'g_en/phrases/anwen.yaml': 'anwen: {l1: "Hi."}\n',
  });
  const r = checkAll(f).games.g;
  assert.ok(r.out['missing files'].includes('g_core/cast.yaml: anwen: no art anwen-art in images/characters'), JSON.stringify(r.out));
  assert.ok(!r.warnings.some(w => w.includes('anwen-art')), JSON.stringify(r.warnings));
});

test('a character of a phrases file that cast.yaml lacks is named; the narrator needs no entry', async () => {
  const f = await gameFiles({
    'g_core/scenes/main.yaml': 'S1:\n  lines: [{id: l1}, {id: l2}, {id: l3}]\n',
    'g_en/phrases/all.yaml': 'anwen: {l1: "Hi."}\nmirra: {l2: "Hello."}\nnarrator: {l3: "Snow fell."}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('g_en/phrases/all.yaml: character mirra is not in g_core/cast.yaml'), notes);
  assert.ok(!notes.includes('character anwen is not in'), notes);
  assert.ok(!notes.includes('character narrator is not in'), notes);
});

test('a line ID under two characters keeps the first, and the check names it', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'anwen: {}\nhero: {}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines: [{id: s1_anwen_01}, {id: l2}]\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi.", l2: "Mine."}\n',
    'g_en/phrases/hero.yaml': 'hero: {l2: "No, mine."}\n',
  });
  const d = build(f, 'g');
  assert.equal(d.scenes[0].lines[1].who, 'anwen');
  assert.equal(d.scenes[0].lines[1].text.en, 'Mine.');
  assert.ok(allNotes(f).includes('g_en/phrases: line l2 is in anwen.yaml: anwen and in hero.yaml: hero: the one in anwen.yaml: anwen is used'));
});

test('line marks: offscreen is caption or name, note true, alias and known_on_route names; others are left out and named', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'anwen: {}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: s1_anwen_01, offscreen: true}\n    - {id: s1_anwen_02, offscreen: name}\n'
      + '    - {id: s1_anwen_03, offscreen: caption}\n    - {id: s1_anwen_04, known_on_route: [a], note: 1, alias: anwen}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "a", s1_anwen_02: "b", s1_anwen_03: "c", s1_anwen_04: "d"}\n',
    'g_en/scenes.yaml': 'S1: {offscreen: {s1_anwen_01: "Voice", s1_anwen_03: "Voice"}}\n',
  });
  const [a, b, c, x] = build(f, 'g').scenes[0].lines;
  assert.equal(a.offscreen, undefined);
  assert.equal(b.offscreen, 'name');
  assert.equal(b.caption, undefined);
  assert.deepEqual(c.caption, { en: 'Voice' });
  assert.deepEqual([x.known_on_route, x.note, x.alias], [undefined, undefined, 'anwen']);
  const notes = allNotes(f);
  for (const s of ['s1_anwen_01: offscreen must be caption or name', 's1_anwen_04: known_on_route must be a branch', 's1_anwen_04: note must be true',
    'has an offscreen voice caption for s1_anwen_01, but the line has no offscreen: caption']) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
});

test('a scene twice: the message names the file the build uses; a scene of only odd lines is left out', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': 'parts: {a1: {}, a2: {}}\n',
    'g_core/scenes/a1.yaml': 'S2: {lines: []}\nS3: {lines: [5, {bg: x}]}\n',
    'g_core/scenes/a2.yaml': 'S2: {lines: [{id: s2_anwen_01}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s2_anwen_01: "Hi."}\n',
  });
  const d = build(f, 'g');
  assert.deepEqual(d.scenes.map(s => s.id), ['S2']);
  const notes = allNotes(f);
  assert.ok(notes.includes('g_core/scenes/a1.yaml: S2: the scene has no lines'), notes);
  assert.ok(notes.includes('g_core/scenes/a1.yaml: S3: the scene has no lines'), notes);
  assert.ok(!notes.includes('scene S2 is in'), notes);
});

test('.yml scene and phrases files are read like .yaml ones; a file of no part comes after the parts', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': 'parts: {b: {}}\n',
    'g_core/scenes/a.yml': 'S1: {lines: [{id: s1_anwen_01}]}\n',
    'g_core/scenes/b.yaml': 'S2: {lines: [{id: s2_anwen_01}]}\n',
    'g_en/phrases/anwen.yml': 'anwen: {s1_anwen_01: "One.", s2_anwen_01: "Two."}\n',
  });
  const d = build(f, 'g');
  assert.deepEqual(d.scenes.map(s => [s.id, s.lines[0].text.en]), [['S2', 'Two.'], ['S1', 'One.']]);
});

test('a quest_code without a group finds the quest by the whole match', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': String.raw`quest_code: 'Q\d\d'` + '\nroutes: {r1: [Q01]}\n',
    'g_core/scenes/main.yaml': 'Q01-ENC: {lines: [{id: q01-enc_anwen_01}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {q01-enc_anwen_01: "Hi."}\n',
  });
  assert.deepEqual(build(f, 'g').scenes[0].routes, ['r1']);
});

test('opening, sprite and tags of another shape are left out, and the check names them', async () => {
  const f = await gameFiles({
    'g_core/images/bg/b2.png': 'x',
    'g_core/cast.yaml': 'anwen: {sprite: [anwen]}\n',
    'g_core/campaign.yaml': 'scene_tags: {ENC: \'x y"><b\'}\nparts: {main: {tag: "a b"}}\n',
    'g_core/scenes/main.yaml': 'S1-ENC: {opening: [b2], lines: [{id: s1-enc_anwen_01, bg: b2}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1-enc_anwen_01: "Hi."}\n',
  });
  const d = build(f, 'g');
  const s = d.scenes[0];
  assert.equal(s.opening, null);
  // no tag of its own: no tag, not one the code makes up
  assert.equal(s.tag, null);
  assert.equal(d.speakers.anwen.sprite, null);
  const notes = allNotes(f);
  for (const x of ['S1-ENC: opening must be a background', 'scene_tags.ENC must be a tag', 'part main: tag must be a tag']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
  assert.ok(!notes.includes('background b2: no image'), notes);
});

test('a line under another character in a translation, a character nothing uses and a phrases file without lines are named', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'anwen: {}\nmira: {}\nghost: {}\n',
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: s1_anwen_01}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi."}\n',
    'g_en/phrases/ghost.yaml': '# nothing yet\n',
    'g_ru/module.yaml': 'id: g_ru\nkind: lang\ngame: g\nlang: ru\n',
    'g_ru/phrases/mira.yaml': 'mira: {s1_anwen_01: "Hi."}\n',
  });
  const notes = allNotes(f);
  for (const x of ['g_ru/phrases: line s1_anwen_01 is under mira, but under anwen in en', 'g_core/cast.yaml: character ghost has no line',
    'g_core/cast.yaml: character mira has no line', 'g_en/phrases/ghost.yaml: no lines']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
  assert.ok(!notes.includes('character anwen has no line'), notes);
});

test('a mission_code that matches nothing at the start of a code gives no mission, not one with no ID', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': String.raw`mission_code: '(A\d\d)?'` + '\n',
    'g_core/scenes/main.yaml': 'S-1: {lines: [{id: s-1_narr_01}]}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {s-1_narr_01: "Hi."}\n',
  });
  const d = build(f, 'g');
  assert.deepEqual(d.missions, []);
  assert.equal(d.scenes[0].mission, null);
});

test('a quest_code with choices and no group: the "-" follows the whole pattern', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': "quest_code: 'Q[0-9]+|S[0-9]+'\nroutes: {r1: [Q12]}\n",
    'g_core/scenes/main.yaml': 'Q12-A: {lines: [{id: q12-a_narr_01}]}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {q12-a_narr_01: "Hi."}\n',
  });
  assert.deepEqual(build(f, 'g').scenes[0].routes, ['r1']);
});

test('a line under another character: the language it is taken from is named; without languages no cast notes', async () => {
  const f = await gameFiles({
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: l1}]}\n',
    'g_en/phrases/bob.yaml': 'bob: {l1: "Hi."}\n',
    'g_ru/module.yaml': 'id: g_ru\nkind: lang\ngame: g\nlang: ru\n',
    'g_ru/phrases/ann.yaml': 'ann: {l1: "Hi."}\n',
  });
  assert.ok(allNotes(f).includes('g_ru/phrases: line l1 is under ann, but under bob in en'), allNotes(f));
  const bare = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/cast.yaml': 'bob: {}\n',
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: bob_01}]}\n',
  }));
  assert.ok(!allNotes(bare).includes('character bob has no line'), allNotes(bare));
});

test('a line called __proto__ is a line; an empty figure is no figure, and the check names it', async () => {
  const f = await gameFiles({
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: __proto__}, {id: s1_anwen_01, figure: ""}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {__proto__: "Hi.", s1_anwen_01: "Yes."}\n',
  });
  const d = build(f, 'g');
  assert.equal(d.scenes[0].lines[0].who, 'anwen');
  assert.equal(d.scenes[0].lines[1].figure, undefined);
  assert.ok(!d.warnings.some(w => w.includes('phrases file') || w.includes('character art')), d.warnings.join('\n'));
  assert.ok(allNotes(f).includes('s1_anwen_01: figure must be a character art name, or none'), allNotes(f));
});

test('a route block: each branch it names plays its own lines, the others play other, or nothing of the block', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': 'routes: {r1: [], r2: [], r3: []}\n',
    'g_core/backgrounds.yaml': 'camp: {vfx: [fog], sfx: [wind]}\ncave: {vfx: [dust], sfx: [drip]}\n',
    'g_core/images/bg/cave.png': 'x',
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: s1_narr_01, bg: camp}\n'
      + '    - route:\n        r1: [{id: s1_anwen_01, bg: cave}]\n        r2: [{id: s1_anwen_01}, {id: s1_narr_02}]\n'
      + '        other: [{id: s1_narr_03}]\n'
      + '    - {id: s1_narr_04}\n'
      + '    - route: {r1: [{id: s1_narr_05}]}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi."}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {s1_narr_01: "1", s1_narr_02: "2", s1_narr_03: "3", s1_narr_04: "4", s1_narr_05: "5"}\n',
  });
  const s = build(f, 'g').scenes[0];
  const ids = lines => lines.map(l => l.id);
  // no branch, or one the blocks do not name (r3): other, and nothing of a block without other
  assert.deepEqual(ids(s.lines), ['s1_narr_01', 's1_narr_03', 's1_narr_04']);
  assert.deepEqual(Object.keys(s.route_lines), ['r1', 'r2']);
  assert.deepEqual(ids(s.route_lines.r1), ['s1_narr_01', 's1_anwen_01', 's1_narr_04', 's1_narr_05']);
  assert.deepEqual(ids(s.route_lines.r2), ['s1_narr_01', 's1_anwen_01', 's1_narr_02', 's1_narr_04']);
  // a background holds from its line, through the block and after it, on each branch
  assert.deepEqual(s.route_lines.r1.map(l => l.bg), ['camp', 'cave', 'cave', 'cave']);
  assert.deepEqual(s.route_lines.r2.map(l => l.bg), ['camp', 'camp', 'camp', 'camp']);
  // every branch's pictures, effects and sounds are the scene's; the length is each branch's own
  assert.deepEqual(s.bgs, ['camp', 'cave']);
  assert.deepEqual([s.vfx.cave, s.sfx.cave], [['dust'], ['drip']]);
  assert.deepEqual(Object.keys(s.route_dur), ['r1', 'r2']);
  // the lines are checked as written: a line of two branches is no repeat, the scheme numbers all branches together
  const notes = allNotes(f);
  assert.ok(!notes.includes('repeated'), notes);
  assert.ok(!notes.includes('naming scheme'), notes);
});

test('a route block of another shape, or naming no branch of routes, is named by the check', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': 'routes: {r1: []}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: a1, bg: camp}\n    - {route: {r9: [{id: a2}], r1: {id: a3}}, bg: camp}\n'
      + '    - route: {r1: [{id: a1}, {id: a1}, {x: 1}, 5]}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {a1: "One.", a2: "Two.", a3: "Three."}\n',
  });
  const notes = allNotes(f);
  for (const x of ['S1: route: no branch "r9" in routes', 'S1: route: r1 must be a list of lines', 'S1: route: bg: a route block has only route',
    'S1: route: r1 must be sets of keys with an id', 'ID a1 is repeated']) {
    assert.ok(notes.includes(x), x + '\n---\n' + notes);
  }
  assert.ok(!notes.includes('[object Object]'), notes);
});

test('route blocks: messages once, repeats as written, reveals, card and outcome by branch', async () => {
  const f = await gameFiles({
    'g_core/campaign.yaml': 'routes: {r1: [], r2: []}\n',
    'g_core/settings.yaml': 'hidden_names: [bob]\n',
    'g_core/cast.yaml': 'bob: {}\n',
    'story_core/effects/main.yaml': 'effects:\n  ambient: {breeze: {synth: wind}}\n  weather: {snowing: {sfx: breeze}, clear: {}}\n  default_weather: clear\n',
    'g_core/images/bg/cave.png': 'x',
    'g_core/images/bg/end.png': 'x',
    'g_core/scenes/main.yaml': 'S1:\n  outcome: end\n  lines:\n'
      + '    - route:\n        r1: [{id: s1_narr_01, bg: cave, weather: snowing, cues: [nope], reveals: bob}]\n'
      + '        r2: [{id: s1_narr_01, bg: camp, weather: snowing, cues: [nope]}]\n'
      + 'S2:\n  lines:\n    - {id: s2_narr_01, bg: camp}\n    - {id: s2_narr_02}\n    - {id: s2_narr_02}\n'
      + '    - route: {r1: [{id: s2_narr_03}], r2: [{id: s2_narr_03}]}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {s1_narr_01: "1", s2_narr_01: "1", s2_narr_02: "2", s2_narr_03: "3"}\n',
  });
  const d = build(f, 'g');
  const [s1] = d.scenes;
  // the same bad cue on two branches is said once; a line written twice is repeated twice, whatever the branches
  const notes = allNotes(f);
  assert.equal(notes.split('\n').filter(x => x.includes('"nope"')).length, 1, notes);
  assert.ok(notes.includes('ID s2_narr_02 is repeated 2 times'), notes);
  // the outcome frame is in the weather each list ends in: clear without a branch (no lines), snowing on both branches
  assert.deepEqual(s1.lines, []);
  assert.deepEqual([s1.outcome_air, { ...s1.route_outcome_air }], ['end', { r1: 'end@snowing', r2: 'end@snowing' }]);
  assert.deepEqual([s1.sfx.end, s1.sfx['end@snowing']], [[], ['breeze']]);
  // a branch that opens on its own picture shows it on its card (camp has no image: r2 shows none of its own)
  assert.deepEqual(Object.keys(s1.route_thumb), ['r1']);
  assert.ok(s1.route_thumb.r1.endsWith('cave.png'), s1.route_thumb.r1);
  // a branch written empty is not named: it plays other; a caption on one branch only is no unused caption
  const g = await gameFiles({
    'g_core/campaign.yaml': 'routes: {r1: [], r2: []}\n',
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: s1_narr_01, bg: camp}\n'
      + '    - route:\n        r1:\n        r2: [{id: s1_anwen_01, offscreen: caption}]\n        other: [{id: s1_anwen_01}]\n',
    'g_en/phrases/narrator.yaml': 'narrator: {s1_narr_01: "1"}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s1_anwen_01: "Hi."}\n',
    'g_en/scenes.yaml': 'S1: {title: "One", offscreen: {s1_anwen_01: "A voice"}}\n',
  });
  const gs = build(g, 'g').scenes[0];
  assert.deepEqual(Object.keys(gs.route_lines), ['r2']);
  assert.deepEqual(gs.lines.map(l => l.id), ['s1_narr_01', 's1_anwen_01']);
  assert.deepEqual(gs.route_lines.r2[1].caption, { en: 'A voice' });
  assert.ok(!allNotes(g).includes('offscreen'), allNotes(g));
  // a name said on one branch is known on that branch only
  const k = d.hidden_names[0];
  assert.deepEqual([k.revealed_by, k.revealed_route.r1, k.revealed_route.r2], [[], ['s1_narr_01'], []]);
});

test('an empty background name is no background, and the check names it', async () => {
  const f = await gameFiles({
    'g_core/scenes/main.yaml': 'S1:\n  lines:\n    - {id: a1, bg: camp}\n    - {id: a2, bg: ""}\n',
    'g_en/phrases/narrator.yaml': 'narrator: {a1: "One.", a2: "Two."}\n',
  });
  assert.deepEqual(build(f, 'g').scenes[0].bgs, ['camp']);
  const notes = allNotes(f);
  assert.ok(notes.includes('a2: bg'), notes);
});

test('a scenes file that is a list, and a language scenes.yaml that is a list, are named', async () => {
  const f = await gameFiles({
    'g_core/scenes/main.yaml': '- {lines: [{id: a1}]}\n',
    'g_en/scenes.yaml': '- {title: "One"}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('g_core/scenes/main.yaml must be a set of scenes'), notes);
  assert.ok(notes.includes('g_en/scenes.yaml must be a set of scenes'), notes);
});

test('a chapter of any length loses what its part puts around it', async () => {
  const long = 'Act I — ' + 'x'.repeat(500);
  const f = await gameFiles({
    'g_core/scenes/main.yaml': 'S1: {lines: [{id: a1}]}\n',
    'g_en/campaign.yaml': 'parts: {main: {chapter: "Act I — {title}"}}\n',
    'g_en/scenes.yaml': `S1: {title: "${long} › One"}\n`,
    'g_en/phrases/narrator.yaml': 'narrator: {a1: "One."}\n',
  });
  assert.equal(build(f, 'g').scenes[0].heading.en, 'x'.repeat(500));
});

test('game files of another shape are named once, and give the game nothing', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'ab\n',
    'g_core/backgrounds.yaml': '[camp]\n',
    'g_core/campaign.yaml': 'just text\n',
    'g_core/scenes/main.yaml': 'just text\n',
    'g_en/cast.yaml': 'ab\n',
    'g_en/scenes.yaml': 'abc\n',
  });
  const d = build(f, 'g');
  assert.deepEqual(d.warnings.filter(w => w.includes('scenes.yaml')), []);
  const notes = allNotes(f);
  for (const p of ['g_core/cast.yaml', 'g_core/backgrounds.yaml', 'g_core/campaign.yaml', 'g_en/cast.yaml']) {
    assert.ok(notes.includes(`${p} must be a set of keys`), p + '\n' + notes);
  }
  // one message per file, not one per letter
  assert.ok(!/: [0-9]+: /.test(notes), notes);
  assert.ok(!notes.includes('character 0'), notes);
});

test('shared art comes from story_core: the game\'s own picture first, and what the game does not show is a reserve', async () => {
  const game = {
    ...CORE_MODULE,
    // only story_core's art is shared
    'other_art/module.yaml': 'id: other_art\nkind: game\nuniverse: story\ngame: other\n',
    'other_art/images/bg/old.png': 'x',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\nrequires: [story_core]\n',
    'g_core/cast.yaml': 'hero: {sprite: knight}\n',
    'g_core/settings.yaml': 'party: {heroes: [hero]}\n',
    'g_core/images/bg/hall.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_narr_01, bg: hall}\n    - {id: a-1_narr_02, bg: map}\n    - {id: a-1_narr_03, bg: old}\n',
  };
  const art = {
    'story_core/images/bg/hall.png': 'x',
    'story_core/images/bg/map.jpg': 'x',
    'story_core/images/characters/knight.png': 'x',
    'story_core/images/characters/spare.png': 'x',
    'story_core/images/magic/Fire Sign.png': 'x',
  };
  const whole = await load(memStore({ ...game, ...art }));
  const d = build(whole, 'g');
  assert.deepEqual({ ...d.bg }, { hall: 'g_core/images/bg/hall.png', map: 'story_core/images/bg/map.jpg' });
  assert.equal(d.speakers.hero.sprite, 'story_core/images/characters/knight.png');
  const found = check(whole, 'g');
  assert.deepEqual(found['missing files'], ['background old: no image in images/bg']);
  // shared art the game does not show is a reserve, not an unused file; its names follow the same rule
  assert.deepEqual(found.unused, []);
  assert.ok(found.typos.some(x => x.startsWith('image story_core/images/magic/Fire Sign.png: name must be')), found.typos.join('\n'));
  // without the shared art the game keeps its own pictures
  const lone = build(await load(memStore(game)), 'g');
  assert.deepEqual({ ...lone.bg }, { hall: 'g_core/images/bg/hall.png' });
  assert.equal(lone.speakers.hero.sprite, null);
});

test('a theme: a key the app does not read and a value the build leaves out are named by the check', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'story_core/style.yaml': 'colours: {ink: "#000"}\ncolors: {ink: "#0d1016", Paper: "#fff", accent: red}\nshape: {small: 99, huge: 2}\n',
    'story_xx/module.yaml': 'id: story_xx\nkind: ui\nlang: xx\n',
    'story_xx/style.yaml': 'fonts: {sample: 5, size: 3}\ncolors: {ink: "#000"}\napp_icon: story_xx/i.png\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/style.yaml': 'headings: {letter_spacing: 2, rule: dots}\nlogo: ""\napp_logo: "g_core/a.png"\napp_icon: "g_core/i.png"\nfonts: {sample: "abc"}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  const typos = check(f, 'g').typos.filter(x => x.includes('style.yaml'));
  for (const want of [
    'story_core/style.yaml: unknown key "colours"',
    'story_core/style.yaml: colors.Paper must be named with a-z, 0-9 and -',
    'story_core/style.yaml: colors.accent must be a color (#rrggbb or rgb(…))',
    'story_core/style.yaml: shape.small must be a number of px from 0 to 40',
    'story_core/style.yaml: shape: unknown key "huge"',
    'story_xx/style.yaml: fonts: unknown key "size"',
    'story_xx/style.yaml: fonts.sample must be a text: letters of the language',
    'g_core/style.yaml: headings.letter_spacing must be a number from 0 to 0.3',
    'g_core/style.yaml: headings.rule must be one of: line, fade',
    'g_core/style.yaml: logo must be the path of the logo file',
    'g_core/style.yaml: app_logo is read only from the style.yaml of a core module (kind: core)',
    'g_core/style.yaml: app_icon is read only from the style.yaml of a core module (kind: core)',
    // a key in a file that does not give it
    'story_xx/style.yaml: colors is not read from an interface module: the theme is the style.yaml of the core module of the universe and <game>_core/style.yaml',
    'g_core/style.yaml: fonts is read only from the style.yaml of an interface module (kind: ui)',
  ]) assert.ok(typos.includes(want), `${want}\n— not in —\n${typos.join('\n')}`);
  // a key of story_core in an interface module: one message, not two
  assert.deepEqual(typos.filter(x => x.startsWith('story_xx') && x.includes('app_icon')), ['story_xx/style.yaml: app_icon is read only from the style.yaml of a core module (kind: core)']);
  // the build keeps only what it can use
  assert.deepEqual(build(f, 'g').game.style, { colors: { ink: '#0d1016' }, shape: {}, headings: {} });
});

test('a scene title is made of the titles of its quest and its kind; a scene\'s own name or whole title comes first', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': 'quest_code: \'(Q\\d\\d)\'\nscene_tags: {START: start, ENC: enc}\n',
    'g_core/scenes/main.yaml': ['Q01-START', 'Q01-ENC2', 'Q01-ENC3', 'Q01-X', 'Q02-START', 'Q03-START', 'SIDE-1'].map(id => id + ':\n  lines: [{id: x}]\n').join(''),
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/campaign.yaml': 'kinds:\n  START: {title: "Start", when: "At the start."}\n  ENC: {title: "Fight {n}", when: "On token {n}."}\n'
      + 'quests:\n  Q01: {title: "Act I — The Raid", when: "First."}\n  Q02: "Second."\n  Q03: {title: "Act I — The Hill", when: [late]}\n',
    'g_en/scenes.yaml': 'Q01-ENC3: {name: "Fight 3 — A Choice"}\nQ02-START: {title: "Whole › Title"}\nSIDE-1: {name: "Alone"}\n',
  }));
  const d = build(f, 'g');
  const by = Object.fromEntries(d.scenes.map(s => [s.id, s]));
  const title = id => by[id].title.en;
  assert.equal(title('Q01-START'), 'Act I — The Raid › Start');
  assert.equal(title('Q01-ENC2'), 'Act I — The Raid › Fight 2');
  assert.equal(title('Q01-ENC3'), 'Act I — The Raid › Fight 3 — A Choice');
  // a scene without a kind has its quest's title; a scene's whole title is taken as is
  assert.equal(title('Q01-X'), 'Act I — The Raid');
  assert.equal(title('Q02-START'), 'Whole › Title');
  // chapter and scene split as in a whole title
  assert.deepEqual([by['Q01-ENC2'].chapter.en, by['Q01-ENC2'].scene.en], ['Act I — The Raid', 'Fight 2']);
  // a scene without a quest gets no title from a name alone
  assert.equal(title('SIDE-1'), undefined);
  // play condition: a plain text is the quest's "when"; both forms give the same
  assert.equal(by['Q01-ENC2'].cond.en, 'First. On token 2.');
  assert.equal(by['Q02-START'].cond.en, 'Second. At the start.');
  // a list is not a text; an unknown key is named by the check
  assert.equal(by['Q03-START'].cond.en, 'At the start.');
  const g = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_en/module.yaml': 'id: g_en\nkind: lang\ngame: g\nlang: en\n',
    'g_en/campaign.yaml': 'quests:\n  Q01: {title: "A", wen: "B"}\n',
  }));
  const typos = check(g, 'g').typos;
  assert.ok(typos.includes('g_en/campaign.yaml: quests.Q01: unknown key "wen"'), typos.join('\n'));
});

test('conditions.yaml: the tokens a scene needs and gives and the mission it is played in; the check names what the game has not', async () => {
  const game = conditions => memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': "mission_code: 'M\\d'\nparts:\n  main: {prefix: M}\n  logs: {extra: true}\n",
    'g_core/settings.yaml': 'fates:\n  - {id: red, letters: AB}\n  - {id: dark_blue, letters: Z}\n',
    'g_core/scenes/main.yaml': 'M1-A:\n  lines: [{id: x, bg: yard}]\n',
    'g_core/scenes/logs.yaml': 'J-1:\n  lines: [{id: y, bg: yard}]\nJ-2:\n  lines: [{id: z, bg: yard}]\n',
    'g_core/images/bg/yard.png': 'x',
    'g_core/conditions.yaml': conditions,
  });
  const f = await load(game('J-1: {at: M1, needs: red-A, none: [dark_blue-Z], gives: [red-B]}\nJ-2: {any: [red-A, red-B]}\n'));
  const by = Object.fromEntries(build(f, 'g').scenes.map(s => [s.id, s]));
  // a token is stored as color:letter
  assert.deepEqual([by['J-1'].at, { ...by['J-1'].tokens }], [['M1'], { needs: ['red:A'], any: [], none: ['dark_blue:Z'], gives: ['red:B'] }]);
  assert.deepEqual({ ...by['J-2'].tokens }, { needs: [], any: ['red:A', 'red:B'], none: [], gives: [] });
  // a scene not in the file needs nothing
  assert.deepEqual([by['M1-A'].at, { ...by['M1-A'].tokens }], [[], { needs: [], any: [], none: [], gives: [] }]);
  assert.deepEqual(Object.values(check(f, 'g')).flat(), []);
  const odd = await load(game('J-1: {at: M9, needs: [red-C, blue], gives: {a: 1}, when: x}\nJ-9: {needs: red-A}\nJ-2: [red-A]\n'));
  const notes = Object.values(check(odd, 'g')).flat();
  for (const s of ['g_core/conditions.yaml: J-1: at: no mission "M9"', 'g_core/conditions.yaml: J-1: needs: no fate token "red-C"',
    'g_core/conditions.yaml: J-1: needs: no fate token "blue"', 'g_core/conditions.yaml: J-1: gives must be a fate token or a list of them',
    'g_core/conditions.yaml: J-1: unknown key "when"', 'g_core/conditions.yaml: no scene J-9', 'g_core/conditions.yaml: J-2: expected a set of keys']) {
    assert.ok(notes.some(x => x.startsWith(s)), s + '\n---\n' + notes.join('\n'));
  }
  // a malformed token is left out
  assert.deepEqual(build(odd, 'g').scenes.find(s => s.id === 'J-1').tokens.needs, ['red:C']);
});

test('a scene belongs to the part with the longest prefix its code starts with, whatever the order of the parts', async () => {
  for (const parts of ['{act1: {prefix: A1}, act10: {prefix: A10}}', '{act10: {prefix: A10}, act1: {prefix: A1}}']) {
    const f = await gameFiles({
      'g_core/campaign.yaml': `parts: ${parts}\n`,
      'g_core/scenes/act10.yaml': 'A10M01: {lines: [{id: a10m01_narr_01}]}\nA1M01: {lines: [{id: a1m01_narr_01}]}\n',
      'g_en/phrases/narrator.yaml': 'narrator: {a10m01_narr_01: "Hi.", a1m01_narr_01: "Hi."}\n',
    });
    assert.deepEqual(build(f, 'g').scenes.map(s => [s.id, s.part]), [['A10M01', 'act10'], ['A1M01', 'act1']], parts);
  }
});

test('a picture file called __proto__ or constructor is a picture like any other', async () => {
  const f = await gameFiles({
    'g_core/images/bg/__proto__.jpg': 'x',
    'g_core/images/bg/constructor.jpg': 'x',
    'g_core/images/characters/__proto__.png': 'x',
    'g_core/cast.yaml': 'anwen: {color: "#fff", sprite: __proto__}\n',
    'g_core/scenes/main.yaml': 'S-1:\n  lines:\n    - {id: s-1_anwen_01, bg: __proto__}\n    - {id: s-1_anwen_02, bg: constructor}\n',
    'g_en/phrases/anwen.yaml': 'anwen: {s-1_anwen_01: "Hi.", s-1_anwen_02: "Ho."}\n',
  });
  const d = build(f, 'g');
  assert.equal(d.bg.__proto__, 'g_core/images/bg/__proto__.jpg');
  assert.equal(d.bg.constructor, 'g_core/images/bg/constructor.jpg');
  assert.equal(d.scenes[0].drawn, 2);
  assert.equal(d.scenes[0].thumb, 'g_core/images/bg/__proto__.jpg');
  assert.equal(d.speakers.anwen.sprite, 'g_core/images/characters/__proto__.png');
});

test('a fate group has a name for the group and one for a single token, per language', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/settings.yaml': 'fates:\n  - {id: red, letters: AB}\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: x}]\n',
    'g_ru/module.yaml': 'id: g_ru\nkind: lang\ngame: g\nlang: ru\n',
    'g_ru/settings.yaml': 'fates:\n  names: {red: "Красные"}\n  token: {red: "Красная"}\n',
  }));
  const [red] = build(f, 'g').game.fates.groups;
  assert.deepEqual([red.name, red.token], [{ ru: 'Красные' }, { ru: 'Красная' }]);
  assert.ok(!Object.values(check(f, 'g')).flat().some(x => x.includes('fates')));
});

test('the keys of a part of another shape are left out of the game, and the check names each of them', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/campaign.yaml': 'routes: {east: [Q1]}\nparts:\n'
      + '  one: {prefix: 12, route: west, flat: yes, extra: 1, color: blue, card: art}\n'
      + '  two: {prefix: B, route: east, flat: true, color: "#123456"}\n',
    'g_core/scenes/one.yaml': 'B-1:\n  lines: [{id: b-1_narr_01}]\n',
  }));
  const [one, two] = build(f, 'g').game.parts;
  assert.deepEqual([one.id, one.route, one.flat, one.extra, one.color], ['one', undefined, undefined, undefined, undefined]);
  assert.deepEqual([two.route, two.flat, two.color], ['east', true, '#123456']);
  const found = check(f, 'g');
  for (const want of [
    'g_core/campaign.yaml: part one: prefix must be a text: the start of the codes of its scenes',
    'g_core/campaign.yaml: part one: color must be a color (#rrggbb or rgb(…))',
    'g_core/campaign.yaml: part one: card must be figure',
    'g_core/campaign.yaml: part one: flat must be true or false',
    'g_core/campaign.yaml: part one: extra must be true or false',
  ]) assert.ok(found.typos.includes(want), `${want}\n— not in —\n${found.typos.join('\n')}`);
  assert.ok(found['IDs and links'].includes('g_core/campaign.yaml: part one: route: no branch "west" in routes'));
});

test('a scene key or a line mark written empty counts as not written: the check says nothing of it', async () => {
  const f = await load(memStore({
    ...CORE_MODULE,
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/backgrounds.yaml': 'hall: {}\n',
    'g_core/images/bg/hall.png': 'x',
    'g_core/scenes/main.yaml': 'A-1:\n  bgs:\n  lines:\n    - {id: a-1_narr_01, bg: hall}\n    - {id: a-1_narr_02, bg: , figure: , cues: , reveals: }\n',
  }));
  const d = build(f, 'g');
  assert.deepEqual(d.scenes[0].lines.map(l => l.bg), ['hall', 'hall']);
  assert.deepEqual(check(f, 'g').typos, []);
});

test('cast: note is true or false, sprite a name; a token group has colors and an id of its own', async () => {
  const f = await gameFiles({
    'g_core/cast.yaml': 'anwen: {color: "#fff", note: "no", sprite: [a]}\nletter: {note: true}\n',
    'g_core/settings.yaml': 'fates:\n  - {id: red, letters: AB, fill: crimson, text: "#ffffff"}\n  - {id: red, letters: C}\n  - 5\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines:\n    - {id: a-1_anwen_01}\n    - {id: a-1_letter_01}\n',
    'g_en/phrases/all.yaml': 'anwen: {a-1_anwen_01: "Hi"}\nletter: {a-1_letter_01: "Dear friend"}\n',
  });
  const d = build(f, 'g');
  assert.equal(d.speakers.anwen.note, false);
  assert.equal(d.speakers.letter.note, true);
  const notes = allNotes(f);
  for (const s of [
    'g_core/cast.yaml: anwen: note must be true or false',
    'g_core/cast.yaml: anwen: sprite must be a character art name',
    'g_core/settings.yaml: fates[1]: fill must be a color',
    'g_core/settings.yaml: fates[2]: id "red" is given to a group above too',
    'g_core/settings.yaml: fates[3] must be a token group with an id and letters',
  ]) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  assert.ok(!notes.includes('fates[1]: text'), notes);
});

test('a key written empty counts as missing; a catalog that is not a set of names is named once', async () => {
  const f = await gameFiles({
    'story_core/effects/main.yaml': 'effects:\n  moment: flash\n',
    'story_core/scene.yaml': 'transitions:\n  own: abc\n',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\noriginal: eng1\n',
    'g_core/campaign.yaml': 'mission_code:\nscene_tags:\ntags:\nline_id:\nroutes:\n',
    'g_core/settings.yaml': 'party:\nhidden_names:\nfates:\n',
    'g_core/cast.yaml': 'anwen: {color: "#fff", icon: , side: }\n',
  });
  const notes = allNotes(f);
  assert.ok(!/(campaign|settings|cast)\.yaml: .*must be/.test(notes), notes);
  assert.ok(notes.includes('story_core/effects/main.yaml: effects.moment must be a set of name: its keys'), notes);
  assert.ok(notes.includes('story_core/scene.yaml: transitions.own must be a set of name: its keys'), notes);
  assert.ok(!/effects\.moment\.\d|transitions\.own\.\d/.test(notes), notes);
  assert.ok(notes.includes('g_core/module.yaml: original must be a language code'), notes);
});

test('texts for what the game lacks, a second recording, an odd character ID, a scene that starts without a background', async () => {
  const f = await gameFiles({
    'ui_a/module.yaml': 'id: ui_a\nkind: ui\nlang: en\n',
    'ui_b/module.yaml': 'id: ui_b\nkind: ui\nlang: en\n',
    'g_core/campaign.yaml': "quest_code: '(Q\\d)'\nscene_tags: {ENC: enc}\nparts: {one: {}}\nroutes: {west: [Q7]}\n",
    'g_core/cast.yaml': 'anwen: {color: "#fff"}\nOld_Man2: {color: "#fff"}\n',
    'g_core/settings.yaml': 'fates:\n  - {id: red, letters: A}\n',
    'g_core/scenes/one.yaml': 'Q1-A:\n  lines:\n    - {id: q1-a_anwen_01}\n    - {id: q1-a_anwen_02, bg: yard}\n'
      + 'Q2-A:\n  lines:\n    - {id: q2-a_anwen_01, bg: yard}\n',
    'g_core/images/bg/yard.png': 'x',
    'g_en/phrases/all.yaml': 'anwen: {q1-a_anwen_01: "One", q1-a_anwen_02: "Two", q2-a_anwen_01: "Three"}\nOld_Man2: {}\n',
    'g_en/campaign.yaml': 'parts: {one: {name: "One"}, two: {name: "Two"}}\nkinds: {ENC: "Fight", BOSS: "Boss"}\n'
      + 'quests: {Q1: "First", Q7: "On the west road", Q9: "Lost"}\n',
    'g_en/settings.yaml': 'fates: {names: {red: "Red", blue: "Blue"}}\n',
    'g_en_voices/module.yaml': 'id: g_en_voices\nkind: voices\ngame: g\nlang: en\n',
    'g_en_voices/voices/q1-a_anwen_01.mp3': 'x',
    'g_en_voices/voices/takes/q1-a_anwen_01.wav': 'x',
    'g_en/voices/q2-a_anwen_01.mp3': 'x',
  });
  const notes = allNotes(f);
  for (const s of [
    'the interface in en is given by 2 modules (ui_a, ui_b): only one is used',
    'g_en/campaign.yaml: parts.two: no part two',
    'g_en/campaign.yaml: kinds.BOSS: no ending BOSS in scene_tags',
    'g_en/campaign.yaml: quests.Q9: no scene of this quest',
    'g_en/settings.yaml: fates.names.blue: no token group blue',
    'g_core/cast.yaml: Old_Man2: a character ID is lowercase Latin letters and hyphens',
    'Q1-A: line q1-a_anwen_01 shows no background',
    'line q1-a_anwen_01 has another recording',
    'g_en/voices: 1 recording not read: recordings go into the module g_en_voices',
  ]) {
    assert.ok(notes.includes(s), s + '\n---\n' + notes);
  }
  // what the game has is not named: the part, the ending, the quest of a scene and the quest of a branch, the group
  for (const s of ['parts.one', 'kinds.ENC', 'quests.Q1', 'quests.Q7', 'names.red', 'Q2-A: line']) assert.ok(!notes.includes(s), s + '\n---\n' + notes);
});

test('start_mission: the mission a new party starts at; one the game lacks is named and not used', async () => {
  const game = start => gameFiles({
    'g_core/campaign.yaml': `mission_code: '(M\\d)'\n${start}`,
    'g_core/scenes/main.yaml': 'M1-A:\n  lines:\n    - {id: m1-a_narr_01}\nM2-A:\n  lines:\n    - {id: m2-a_narr_01}\n',
  });
  assert.equal(build(await game('start_mission: M2\n'), 'g').game.start_mission, 'M2');
  assert.equal(build(await game(''), 'g').game.start_mission, null);
  const odd = await game('start_mission: M9\n');
  assert.equal(build(odd, 'g').game.start_mission, null);
  assert.ok(allNotes(odd).includes('g_core/campaign.yaml: start_mission: no mission M9'), allNotes(odd));
  assert.ok(allNotes(await game('start_mission: [M1]\n')).includes('g_core/campaign.yaml: start_mission must be a mission code'));
});

test('a theme color cannot take a name the page uses for a font, a size or a radius', async () => {
  const f = await gameFiles({ 'g_core/style.yaml': 'colors: {accent: "#aa3322", rail: "#ffffff", serif: "#000000", r-pill: "#123456", mine: "#445566"}\n' });
  assert.deepEqual(Object.keys(build(f, 'g').game.style.colors).sort(), ['accent', 'mine']);
  const notes = allNotes(f);
  for (const k of ['rail', 'serif', 'r-pill']) assert.ok(notes.includes(`g_core/style.yaml: colors.${k}: the page uses this name`), k + '\n' + notes);
  assert.ok(!notes.includes('colors.mine') && !notes.includes('colors.accent'), notes);
});

const WITH_FOG = { ...TALE, 'story_core/effects/main.yaml': 'effects:\n  visual:\n    fog: {overlay: fog}\n' };

test('the check names an effect on a background the scene does not show, and a branch the game does not have', async () => {
  const found = await problems({
    ...WITH_FOG,
    'tale_core/scenes/one.yaml': 'T1-A:\n  vfx: {hal: [fog]}\n  lines:\n    - {id: a1, bg: hall, known_on_route: nroth}\n',
  });
  assert.deepEqual(found, [
    'tale_core/scenes/one.yaml: T1-A vfx: "hal" is not a background of the scene (it shows: hall)',
    'tale_core/scenes/one.yaml: T1-A: a1: known_on_route: no branch "nroth" in routes',
  ]);
  // a background of the scene and a known branch are fine
  assert.deepEqual(await problems({
    ...WITH_FOG,
    'tale_core/scenes/one.yaml': 'T1-A:\n  vfx: {hall: [fog]}\n  lines:\n    - {id: a1, bg: hall, known_on_route: north}\n',
  }), []);
});

test('the check follows the logos of the theme as the build merges it: those story_core names too', async () => {
  const style = 'title_logo: story_core/images/brand/title.png\nlogo: story_core/images/brand/logo.png\n';
  // named in story_core/style.yaml, files missing
  assert.deepEqual(await problems({ ...TALE, 'story_core/style.yaml': style }), [
    'story_core/style.yaml: no title logo file story_core/images/brand/title.png',
    'story_core/style.yaml: no logo file story_core/images/brand/logo.png',
  ]);
  // files present: used, so not reported as unshown images
  const files = await load(memStore({
    ...TALE,
    'story_core/style.yaml': style,
    'story_core/images/brand/title.png': '',
    'story_core/images/brand/logo.png': '',
    'story_core/images/brand/spare.png': '',
  }));
  assert.deepEqual(Object.values(checkGame(files, 'tale')).flat(), []);
  // the logos are used; a picture beside them that nothing names is kept for later, not a problem
  assert.deepEqual(checkAll(files).reserve, ['story_core/images/brand/spare.png']);
  // the game's own style.yaml overrides the title logo and is named in the problem
  assert.deepEqual(await problems({ ...TALE, 'story_core/style.yaml': style, 'tale_core/style.yaml': 'title_logo: tale_core/images/brand/t.png\n' }), [
    'tale_core/style.yaml: no title logo file tale_core/images/brand/t.png',
    'story_core/style.yaml: no logo file story_core/images/brand/logo.png',
  ]);
});

test('a sound whose folder is not there is named with the folder', async () => {
  const files = await load(memStore({
    ...CORE_MODULE,
    'story_core/effects/main.yaml': 'effects:\n  story:\n    door: {dir: story_core/sfx/door}\n    bell: {dir: story_core/sfx/bell}\n',
    'story_core/sfx/bell/a.mp3': 'x',
    'g_core/module.yaml': 'id: g_core\nkind: game\nuniverse: story\ngame: g\n',
    'g_core/scenes/main.yaml': 'A-1:\n  lines: [{id: a-1_narr_01}]\n',
  }));
  assert.deepEqual(check(files, 'g')['missing files'], ['story_core/effects/main.yaml: sound "door": folder story_core/sfx/door is empty or missing']);
});

test('a scene belongs to the part of its code prefix, whatever file holds it', async () => {
  const two = await load(memStore({
    ...TALE,
    'tale_core/campaign.yaml': "mission_code: 'T.'\nparts: {one: {prefix: T1}, side: {prefix: S, flat: true, tag: start}}\n",
    'tale_core/scenes/one.yaml': 'T1-A:\n  lines: [{id: t1-a_narr_01, bg: hall}]\nS-A:\n  lines: [{id: s-a_narr_01, bg: hall}]\n',
  }));
  const g = build(two, 'tale');
  const side = g.scenes.find(s => s.id === 'S-A');
  // a flat part's scene is in no mission and takes that part's tag
  assert.deepEqual([side.part, side.mission, side.tag], ['side', null, 'start']);
  assert.equal(g.scenes.find(s => s.id === 'T1-A').mission, 'T1');
});

test('a scene whose first line sets no background is named, also in a game that shows no background at all', async () => {
  const f = await gameFiles({
    'g_core/scenes/one.yaml': 'A-1:\n  lines:\n    - {id: a-1_anwen_01}\n',
    'g_en/phrases/all.yaml': 'anwen: {a-1_anwen_01: "One"}\n',
  });
  assert.ok(allNotes(f).includes('A-1: line a-1_anwen_01 shows no background: the first line of a scene sets one (bg)'), allNotes(f));
});

test('an image file without an ending in images/bg or images/characters is named like one of another type', async () => {
  const f = await gameFiles({
    'g_core/scenes/one.yaml': 'A-1:\n  lines:\n    - {id: a-1_anwen_01, bg: yard}\n',
    'g_core/images/bg/yard.png': 'x',
    'g_core/images/bg/gate': 'x',
    'g_core/images/characters/anwen': 'x',
    'g_en/phrases/all.yaml': 'anwen: {a-1_anwen_01: "One"}\n',
  });
  const notes = allNotes(f);
  assert.ok(notes.includes('image g_core/images/bg/gate: the app shows only .png'), notes);
  assert.ok(notes.includes('image g_core/images/characters/anwen: the app shows only .png'), notes);
});

test('corner_radius written as one number out of range is one problem, named as written', async () => {
  const f = await gameFiles({ 'g_core/scene.yaml': 'textbox:\n  background:\n    corner_radius: 500\n' });
  const notes = allNotes(f).split('\n').filter(x => x.includes('corner_radius'));
  assert.deepEqual(notes, ['g_core/scene.yaml: textbox.background.corner_radius must be a number from 0 to 200, not 500; the defaults are used']);
});
