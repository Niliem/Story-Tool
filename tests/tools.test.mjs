/* The command-line tools on module folders on disk: the --out guard, pack, schemas, the check, cli.mjs (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { hush, put, tempDir, linkedTemp, memStore, memFolders, TALE, CORE_MODULE } from './helpers.mjs';
import { pack, problemCount } from '../tools/pack.mjs';
import { run } from '../tools/check.mjs';
import { settingsText, staleSchemas, fileMap, SCHEMAS } from '../tools/schemas.mjs';
import { load } from '../js/data/files.js';
import { readZip } from '../js/data/zip.js';
import { openArchive } from '../js/data/archive.js';
import { combine } from '../js/data/sources.js';
import { check, checkGame, checkModules } from '../js/data/check.js';
import { build } from '../js/data/build.js';
import { coreRules, hasCore, fsStore } from '../tools/fs-store.mjs';
import { pick } from '../tools/scene.mjs';
import { soundsPage } from '../tools/sounds.mjs';
import { SYNTHS, SHOTS, SPACES } from '../js/data/rules.js';
import { options, APP, DATA as DATA_DIR, insideReal, outRefusal } from '../tools/cli.mjs';

/* The guard of the tools that take --out (pack, scene, text, voice-sheet; the site has its own, refusal()). */
test('a tool output is never written inside the app folder, also through a junction that leads there', t => {
  assert.match(outRefusal(path.join(APP, 'act1.md'), 'the script'), /the script cannot be written inside the app folder/);
  assert.match(outRefusal(path.join(APP, 'data', 'tale_en', 'scenes.yaml'), 'the script'), /inside the app folder/);
  // pack's output folder
  assert.match(outRefusal(path.join(APP, 'data'), 'the module files'), /the module files cannot be written inside the app folder/);
  // no folder inside the app takes tool output, nor does one beside the app whose name starts as the app's
  assert.match(outRefusal(path.join(APP, 'work', 'tale', 'act1.md'), 'the script'), /inside the app folder/);
  assert.equal(outRefusal(APP + '-out', 'the module files'), null);
  // linkedTemp, not tempDir: the removal must not follow the link into the app
  const dir = linkedTemp(t, 'story-out-', 'applink');
  const link = path.join(dir, 'applink');
  assert.equal(outRefusal(path.join(dir, 'act1.md'), 'the script'), null);
  // a junction (Windows) or link to the app: the real folder counts
  try {
    fs.symlinkSync(APP, link, 'junction');
  } catch (e) {
    t.skip(`no link made: ${e.code}`);
    return;
  }
  assert.equal(insideReal(path.join(link, 'data', 'new.md'), APP), true);
  assert.match(outRefusal(path.join(link, 'act1.md'), 'the script'), /inside the app folder/);
  assert.match(outRefusal(path.join(link, 'packed'), 'the module files'), /inside the app folder/);
});

test('a tool output never replaces a file named as a key or a password, anywhere', t => {
  const dir = tempDir(t, 'story-keys-');
  const refused = [
    'elevenlabs-key.txt', 'api_key.txt', 'apikey', 'secrets.md', 'token.txt', 'credentials.json', '.env', '.env.local', '.envrc',
    'my password.txt', 'voiceToken.txt', 'elevenlabs_api.txt', 'auth.json', 'id_rsa', 'id_ed25519.pub', 'server.pem', 'service-account.json',
  ];
  for (const name of refused) {
    assert.match(outRefusal(path.join(dir, name), 'the script'), /the name is one of a key or a password/, name);
  }
  const allowed = [
    'act1.md', 'keyword-list.md', 'monkeys.md', 'monkey.md', 'voice-ru.csv', 'environment.md', 'key-moments.md', 'act1-keys.md',
    'secrets-of-the-north.md', 'Keys.csv', 'authors.md', 'spoken.txt',
  ];
  for (const name of allowed) {
    assert.equal(outRefusal(path.join(dir, name), 'the script'), null, name);
  }
});


test('the same files make the same module file, whatever their dates and the time zone', async t => {
  const dir = tempDir(t, 'story-pack-');
  put(dir, 'tale_en/module.yaml', 'id: tale_en\nkind: lang\ngame: tale\nlang: en\n');
  put(dir, 'tale_en/cast.yaml', 'kai: {name: "Kai"}\n');
  hush(t);
  const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  await pack(['tale_en'], path.join(dir, 'a'), dir);
  // the same text saved again later
  fs.utimesSync(path.join(dir, 'tale_en/cast.yaml'), new Date(2031, 5, 7, 13, 45), new Date(2031, 5, 7, 13, 45));
  await pack(['tale_en'], path.join(dir, 'b'), dir, { force: true });
  assert.equal(hash(path.join(dir, 'a', 'tale_en.storymod')), hash(path.join(dir, 'b', 'tale_en.storymod')));
});

test('the packer leaves out a module with a wrong id or a broken file', async t => {
  const root = tempDir(t, 'storymod-');
  put(root, 'good_en/module.yaml', 'id: good_en\nkind: lang\ngame: good\nlang: en\n');
  put(root, 'good_en/Thumbs.db', 'junk');
  put(root, 'good_en/.git/config', 'junk');
  // what the app does not read is packed all the same: the whole folder goes
  put(root, 'good_en/notes.md', 'for the author');
  put(root, 'good_en/images/brand/logo.svg', '<svg/>');
  put(root, 'other_en/module.yaml', 'id: renamed_en\nkind: lang\n');
  put(root, 'broken_en/module.yaml', 'id: broken_en\nkind: lang\n');
  put(root, 'broken_en/cast.yaml', 'a: [\n');
  put(root, 'badui_ru/module.yaml', 'id: badui_ru\nkind: ui\nlang: ru\n');
  put(root, 'badui_ru/ui/ru.json', '{"a": 1,}');
  put(root, '_odd/module.yaml', 'id: _odd\nkind: ui\n');
  const out = path.join(root, 'out');
  // the packer's reasons are checked below
  const said = hush(t);
  assert.deepEqual(await pack(['good_en', 'other_en', 'broken_en', 'badui_ru', '_odd'], out, root), ['other_en', 'broken_en', 'badui_ru', '_odd']);
  assert.equal(said.filter(x => x.startsWith('not packed: ')).length, 4, said.join('\n'));
  assert.deepEqual(fs.readdirSync(out), ['good_en.storymod']);
  const a = await openArchive(new Blob([fs.readFileSync(path.join(out, 'good_en.storymod'))]));
  assert.deepEqual((await a.store.list()).map(f => f.path).sort(), ['good_en/images/brand/logo.svg', 'good_en/module.yaml', 'good_en/notes.md']);
  assert.equal(new TextDecoder().decode(await a.store.read('good_en/notes.md')), 'for the author');
  a.close();
});

test('a file that cannot be read while the packer compares it: that module is packed again, the next ones still are', async t => {
  const root = tempDir(t, 'storymod-');
  for (const id of ['a_en', 'b_en']) {
    put(root, `${id}/module.yaml`, `id: ${id}\nkind: lang\ngame: ${id[0]}\nlang: en\n`);
    put(root, `${id}/cast.yaml`, 'a: {name: A}\n');
  }
  const out = path.join(root, 'out');
  const said = hush(t);
  await pack(['a_en', 'b_en'], out, root);
  // the file is locked (an editor, a backup) only while the packer compares it with the module file
  const locked = path.join(root, 'a_en', 'cast.yaml');
  const statSync = fs.statSync;
  t.after(() => { fs.statSync = statSync; });
  fs.statSync = (p, ...rest) => {
    if (p === locked && new Error().stack.includes('sameFiles')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return statSync(p, ...rest);
  };
  said.length = 0;
  assert.deepEqual(await pack(['a_en', 'b_en'], out, root), []);
  assert.ok(said.some(x => x.startsWith('a_en.storymod: 2 files')), said.join('\n'));
  assert.ok(said.includes('b_en.storymod: up to date, 2 files'), said.join('\n'));
});

test('reads and writes that do less than asked (a network drive): the module file and a part of a file come out whole', async t => {
  const root = tempDir(t, 'storymod-');
  const text = 'a: {name: "' + 'x'.repeat(500) + '"}\n';
  put(root, 'good_en/module.yaml', 'id: good_en\nkind: lang\ngame: good\nlang: en\n');
  put(root, 'good_en/cast.yaml', text);
  const { readSync, writeSync } = fs;
  t.after(() => Object.assign(fs, { readSync, writeSync }));
  // at most 7 bytes a call
  fs.readSync = (fd, buf, off, len, pos) => readSync(fd, buf, off, Math.min(len, 7), pos);
  fs.writeSync = (fd, buf, off = 0) => writeSync(fd, buf, off, Math.min(buf.length - off, 7));
  const said = hush(t);
  const out = path.join(root, 'out');
  assert.deepEqual(await pack(['good_en'], out, root), []);
  // the module file just written is read back in parts to compare: up to date
  assert.deepEqual(await pack(['good_en'], out, root), []);
  assert.ok(said.includes('good_en.storymod: up to date, 2 files'), said.join('\n'));
  Object.assign(fs, { readSync, writeSync });
  const zip = await readZip(new Blob([fs.readFileSync(path.join(out, 'good_en.storymod'))]));
  assert.equal(zip.get('cast.yaml').size, text.length);
  fs.readSync = (fd, buf, off, len, pos) => readSync(fd, buf, off, Math.min(len, 7), pos);
  const part = await fsStore(root).read('good_en/cast.yaml', 3, 300);
  assert.equal(new TextDecoder().decode(part), text.slice(3, 300));
  // past the end of the file: what there is
  assert.equal((await fsStore(root).read('good_en/cast.yaml', text.length - 2, text.length + 50)).length, 2);
});

test('the packer packs again only the modules that changed', async t => {
  const root = tempDir(t, 'storymod-');
  put(root, 'good_en/module.yaml', 'id: good_en\nkind: lang\ngame: good\nlang: en\n');
  put(root, 'good_en/cast.yaml', 'a: {name: A}\n');
  const out = path.join(root, 'out');
  const file = path.join(out, 'good_en.storymod');
  // read a copy: a Blob of the file would keep it open on Windows and the packer could not replace it
  const packed = async () => readZip(new Blob([fs.readFileSync(file)]));
  const said = hush(t);
  await pack(['good_en'], out, root);
  const made = fs.statSync(file).mtimeMs;
  await pack(['good_en'], out, root);
  assert.ok(said.some(x => x === 'good_en.storymod: up to date, 2 files'), said.join('\n'));
  assert.equal(fs.statSync(file).mtimeMs, made);
  // a file changed, added or removed: packed again
  put(root, 'good_en/cast.yaml', 'a: {name: Anwen}\n');
  await pack(['good_en'], out, root);
  assert.deepEqual((await packed()).get('cast.yaml').size, 'a: {name: Anwen}\n'.length);
  put(root, 'good_en/phrases/a.yaml', 'a: {x: Y}\n');
  await pack(['good_en'], out, root);
  assert.equal((await packed()).size, 3);
  fs.rmSync(path.join(root, 'good_en/phrases'), { recursive: true });
  await pack(['good_en'], out, root);
  assert.equal((await packed()).size, 2);
  // --force: packed again although nothing changed
  said.length = 0;
  await pack(['good_en'], out, root, { force: true });
  assert.ok(said.some(x => x.startsWith('good_en.storymod: 2 files')), said.join('\n'));
});

test('the packer sees a file put back with an old time and the same size', async t => {
  const root = tempDir(t, 'storymod-');
  put(root, 'good_en/module.yaml', 'id: good_en\nkind: lang\ngame: good\nlang: en\n');
  put(root, 'good_en/cast.yaml', 'a: {name: Anna}\n');
  const out = path.join(root, 'out');
  const file = path.join(out, 'good_en.storymod');
  hush(t);
  await pack(['good_en'], out, root);
  // the same size, with a time long before the module file was written
  put(root, 'good_en/cast.yaml', 'a: {name: Emma}\n');
  const old = new Date(2020, 0, 1);
  fs.utimesSync(path.join(root, 'good_en/cast.yaml'), old, old);
  await pack(['good_en'], out, root);
  const a = await openArchive(new Blob([fs.readFileSync(file)]));
  assert.equal(new TextDecoder().decode(await a.store.read('good_en/cast.yaml')), 'a: {name: Emma}\n');
});

test('packed modules give the same game as their folders', async t => {
  const root = tempDir(t, 'storymod-');
  for (const [p, v] of Object.entries(TALE)) put(root, p, v);
  const out = path.join(root, 'out');
  hush(t);
  assert.deepEqual(await pack(['tale_en', 'tale_core'], out, root), []);
  const archives = [];
  for (const id of ['tale_en', 'tale_core']) {
    const a = await openArchive(new Blob([fs.readFileSync(path.join(out, id + '.storymod'))]));
    const own = Object.keys(TALE).filter(p => p.startsWith(id + '/')).sort();
    assert.deepEqual((await a.store.list()).map(f => f.path).sort(), own);
    archives.push(a);
  }
  // story_core stays a folder, the game comes from its two module files
  const both = combine(await memFolders(CORE_MODULE), archives);
  const fromArchives = build(await load(both.store), 'tale');
  const fromFolders = build(await load(memStore(TALE)), 'tale');
  assert.ok(fromFolders.scenes.length > 0);
  // only the build time differs
  assert.deepEqual({ ...fromArchives, built: '' }, { ...fromFolders, built: '' });
  for (const a of archives) a.close();
});

test('the editor settings: other settings are kept, a file with comments is not overwritten, schemas the code does not make are named', t => {
  const dir = tempDir(t, 'story-schemas-');
  const settings = path.join(dir, '.vscode', 'settings.json');
  put(dir, '.vscode/settings.json', JSON.stringify({ 'editor.tabSize': 2, 'yaml.schemas': { old: ['x'] } }));
  const made = JSON.parse(settingsText(settings));
  assert.equal(made['editor.tabSize'], 2);
  assert.deepEqual(made['yaml.schemas'], fileMap());
  put(dir, '.vscode/settings.json', '{\n  // mine\n  "editor.tabSize": 2\n}\n');
  assert.throws(() => settingsText(settings), /not plain JSON/);
  // no file yet: only the schemas
  assert.deepEqual(Object.keys(JSON.parse(settingsText(path.join(dir, 'none.json')))), ['yaml.schemas']);
  put(dir, '.vscode/settings.json', '{}');
  put(dir, `${SCHEMAS}/module.json`, '{}');
  put(dir, `${SCHEMAS}/unmade.json`, '{}');
  assert.deepEqual(staleSchemas(dir), [`${SCHEMAS}/unmade.json`]);
});

test('the check from the command line: 0 for a clean game, 1 for a problem, a build warning or a broken module.yaml', async t => {
  const said = hush(t);
  const code = async changes => {
    const dir = tempDir(t, 'story-check-');
    for (const [p, text] of Object.entries({ ...TALE, ...changes })) put(dir, p, text);
    said.length = 0;
    return run({ data: dir });
  };
  assert.equal(await code({}), 0, said.join('\n'));
  assert.ok(said.some(x => /build warnings: 0/.test(x)), said.join('\n'));
  // a scene whose first line has no weather mark is named, but is no failure
  assert.ok(said.some(x => x.includes('scenes whose first line has no weather mark (they start in default_weather): 1')), said.join('\n'));
  assert.ok(said.some(x => x.trim() === 'T1-A'), said.join('\n'));
  // a check problem: an unknown key
  assert.equal(await code({ 'tale_core/cast.yaml': 'kai: {color: "#ffffff", hat: 1}\n' }), 1);
  assert.ok(said.some(x => x.includes('unknown key "hat"')), said.join('\n'));
  // a build warning alone: a scene in the language's scenes.yaml that the game lacks
  assert.equal(await code({ 'tale_en/scenes.yaml': 'T1-A: {title: "The hall", when: "At the start"}\nT1-ZZ: {title: "Nowhere"}\n' }), 1);
  assert.ok(said.some(x => /build warnings: 1/.test(x)), said.join('\n'));
  assert.ok(said.some(x => x.includes('no scene T1-ZZ')), said.join('\n'));
  // an unreadable module.yaml: nothing is built
  assert.equal(await code({ 'tale_en/module.yaml': 'id: [tale_en\n' }), 1);
  assert.ok(said.some(x => x.startsWith('cannot read the modules: tale_en/module.yaml')), said.join('\n'));
});

test('the check lists every build warning with --all, and the first ones without it', async t => {
  const said = hush(t);
  const dir = tempDir(t, 'story-check-');
  const ghosts = Array.from({ length: 20 }, (x, i) => `T1-Z${i}: {title: "Nowhere"}\n`).join('');
  for (const [p, text] of Object.entries({ ...TALE, 'tale_en/scenes.yaml': TALE['tale_en/scenes.yaml'] + ghosts })) put(dir, p, text);
  const warned = () => said.filter(x => x.includes('no scene T1-Z')).length;
  assert.equal(await run({ data: dir }), 1);
  assert.equal(warned(), 15, said.join('\n'));
  assert.ok(said.some(x => x.includes('5 more')), said.join('\n'));
  said.length = 0;
  assert.equal(await run({ data: dir, all: true }), 1);
  assert.equal(warned(), 20, said.join('\n'));
});

test('what the games share is checked once: a typo in a module.yaml is said once, not under every game', async t => {
  // two games and an unknown key in one module.yaml
  const two = {
    ...TALE,
    'tale_en/module.yaml': 'id: tale_en\nkind: lang\ngame: tale\nlang: en\nhat: 1\n',
    'saga_core/module.yaml': 'id: saga_core\nkind: game\nuniverse: story\ngame: saga\n',
    'saga_en/module.yaml': 'id: saga_en\nkind: lang\ngame: saga\nlang: en\n',
  };
  const typo = 'tale_en/module.yaml: unknown key "hat"';
  const files = await load(memStore(two));
  assert.deepEqual(Object.values(checkModules(files)).flat(), [typo]);
  // a game checked with what the games share reports it; the game's own check does not
  assert.ok(check(files, 'saga').typos.includes(typo));
  for (const g of ['tale', 'saga']) assert.ok(!Object.values(checkGame(files, g)).flat().includes(typo), g);
  // the shared part plus the game's own part is the whole check
  const whole = Object.values(check(files, 'tale')).flat().sort();
  const parts = [...Object.values(checkModules(files)).flat(), ...Object.values(checkGame(files, 'tale')).flat()].sort();
  assert.deepEqual(parts, whole);
  // the command line says it once, before the games
  const said = hush(t);
  const dir = tempDir(t, 'story-check-');
  for (const [p, text] of Object.entries(two)) put(dir, p, text);
  assert.equal(await run({ data: dir }), 1);
  assert.equal(said.filter(x => x.includes(typo)).length, 1, said.join('\n'));
  assert.ok(said.indexOf('modules (what the games share):') < said.findIndex(x => x.startsWith('saga: ')), said.join('\n'));
  // nothing shared is wrong: only the games are listed
  said.length = 0;
  const clean = tempDir(t, 'story-check-');
  for (const [p, text] of Object.entries(TALE)) put(clean, p, text);
  assert.equal(await run({ data: clean }), 0, said.join('\n'));
  assert.ok(!said.some(x => x.startsWith('modules (')), said.join('\n'));
});

test('a tool started through a junction to the app folder runs, it does not end without a word', t => {
  const link = path.join(linkedTemp(t, 'story-main-', 'applink'), 'applink');
  try {
    fs.symlinkSync(APP, link, 'junction');
  } catch (e) {
    t.skip(`no link made: ${e.code}`);
    return;
  }
  // an unknown option is answered at once, without reading the modules
  const r = spawnSync(process.execPath, [path.join(link, 'tools', 'check.mjs'), '--bogus'], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /unknown argument --bogus/);
});

test('a module.yaml that cannot be read is one problem for the packer, not a crash', async t => {
  const root = tempDir(t, 'story-count-');
  put(root, 'story_core/module.yaml', 'id: story_core\nkind: core\nuniverse: story\n');
  put(root, 'tale_en/module.yaml', 'id: [tale_en\n');
  // one: the broken file, not also "no game" that follows from it
  assert.equal(await problemCount(root), 1);
  // without the broken file: nothing to show is the one problem
  fs.rmSync(path.join(root, 'tale_en'), { recursive: true });
  assert.equal(await problemCount(root), 1);
  put(root, 'tale_core/module.yaml', 'id: tale_core\nkind: game\nuniverse: story\ngame: tale\n');
  put(root, 'tale_core/scenes/one.yaml', 'T-1:\n  lines:\n    - {id: a1}\n');
  const withGame = await problemCount(root);
  put(root, 'tale_core/scenes/two.yaml', 'T-2: [\n');
  assert.equal(await problemCount(root), 1, String(withGame));
});

test('the schema tool names as stale only the schema files the code does not make, not notes or folders beside them; effects/*.yml gets the rules schema', t => {
  const dir = tempDir(t, 'story-stale-');
  put(dir, '.vscode/settings.json', '{}');
  put(dir, `${SCHEMAS}/unmade.json`, '{}');
  put(dir, `${SCHEMAS}/README.md`, 'notes');
  put(dir, `${SCHEMAS}/drafts/mine.json`, '{}');
  assert.deepEqual(staleSchemas(dir), [`${SCHEMAS}/unmade.json`]);
  assert.ok(fileMap()[`${SCHEMAS}/rules.json`].includes('data/*/effects/*.yml'));
});

test('the catalogs of story_core for the tools: a broken rules file is named; without the module nothing is made', t => {
  const root = tempDir(t, 'story-rules-');
  assert.equal(hasCore(root), false);
  assert.deepEqual(coreRules(root), {});
  put(root, 'story_core/module.yaml', 'id: story_core\nkind: core\nuniverse: story\n');
  put(root, 'story_core/effects/own.yaml', 'effects:\n  ui: {click: [\n');
  assert.equal(hasCore(root), true);
  assert.throws(() => coreRules(root), /^Error: story_core\/effects\/own\.yaml: /);
});

test('--help and -h print how a tool is used and end without an error; an unknown option is one', () => {
  const tool = (name, ...args) => spawnSync(process.execPath, [path.join(APP, name), ...args], { encoding: 'utf8' });
  for (const name of ['tools/pack.mjs', 'tools/check.mjs', 'tools/scene.mjs', 'tools/text.mjs', 'tools/voice-sheet.mjs', 'tools/schemas.mjs', 'tools/site.mjs', 'tools/sounds.mjs', 'server.mjs']) {
    for (const help of ['--help', '-h']) {
      const r = tool(name, help);
      assert.deepEqual([r.status, r.stderr], [0, ''], name);
      assert.ok(r.stdout.startsWith('node ' + name) && r.stdout.trim().split('\n').length === 1, name + ': ' + r.stdout);
    }
  }
  // asked together with something else: still only the usage, nothing is done
  assert.equal(tool('tools/pack.mjs', 'nosuch', '--help').status, 0);
  const wrong = tool('tools/pack.mjs', '--bogus');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout, /^unknown argument --bogus\. node tools\/pack\.mjs/);
});

test('the command-line arguments', () => {
  const usage = { code: 'USAGE' };
  const r = options(['--check', 'a', '--out', 'f', 'b'], { flags: ['--check', '--all'], out: true });
  assert.deepEqual([[...r.flags], r.out, r.rest], [['--check'], 'f', ['a', 'b']]);
  assert.equal(options(['--out=x/y'], { out: true }).out, 'x/y');
  assert.deepEqual(options([]), { flags: new Set(), out: null, values: {}, rest: [] });
  // an option with a value of its own (voice-sheet --voices)
  assert.deepEqual(options(['--voices', 'v.yaml', 'g'], { values: ['--voices'] }).values, { '--voices': 'v.yaml' });
  assert.deepEqual(options(['--voices=v.yaml'], { values: ['--voices'] }).values, { '--voices': 'v.yaml' });
  assert.throws(() => options(['--voices'], { values: ['--voices'] }), { ...usage, message: /--voices needs a file/ });
  assert.throws(() => options(['--voices', 'a', '--voices', 'b'], { values: ['--voices'] }), { ...usage, message: /--voices is given twice/ });
  // an unknown option, and --out where it is not taken
  assert.throws(() => options(['--bogus'], { flags: ['--check'] }), { ...usage, message: /unknown argument --bogus/ });
  assert.throws(() => options(['--out', 'f']), { ...usage, message: /unknown argument --out/ });
  // --out twice, or without a folder
  assert.throws(() => options(['--out', 'a', '--out=b'], { out: true }), { ...usage, message: /twice/ });
  for (const args of [['--out'], ['--out='], ['--out', '--check']]) {
    assert.throws(() => options(args, { flags: ['--check'], out: true }), { ...usage, message: /needs a folder/ }, args.join(' '));
  }
});

test('a link or junction in a module folder is named: the check and the packer skip it with a line each', async t => {
  const dir = linkedTemp(t, 'story-links-', 'tale_core/linked');
  for (const [p, text] of Object.entries(TALE)) put(dir, p, text);
  const outside = tempDir(t, 'story-outside-');
  put(outside, 'notes.yaml', 'a: 1\n');
  try {
    fs.symlinkSync(outside, path.join(dir, 'tale_core', 'linked'), 'junction');
  } catch (e) {
    t.skip(`no link made: ${e.code}`);
    return;
  }
  const said = hush(t);
  assert.equal(await run({ data: dir }), 0, said.join('\n'));
  assert.ok(said.includes('skipped, a link or junction: tale_core/linked (neither checked nor packed)'), said.join('\n'));
  said.length = 0;
  const out = tempDir(t, 'story-packed-');
  assert.deepEqual(await pack(['tale_core'], out, dir), []);
  assert.ok(said.includes('not packed, a link or junction: tale_core/linked'), said.join('\n'));
  const zip = await readZip(new Blob([fs.readFileSync(path.join(out, 'tale_core.storymod'))]));
  assert.ok(![...zip.keys()].some(k => k.startsWith('linked')));
});

test('scene: an ID of several games asks for the game, and <game>:<ID> names it', async () => {
  const saga = Object.fromEntries(Object.entries(TALE).filter(([p]) => p.startsWith('tale_')).map(([p, text]) => [p.replace('tale_', 'saga_'), text.replaceAll('tale', 'saga')]));
  const files = await load(memStore({ ...TALE, ...saga }));
  assert.throws(() => pick(files, ['T1-A']), { name: 'Error', message: 'T1-A is a part or scene ID in several games (saga, tale): name the game with it, as in saga:T1-A' });
  assert.throws(() => pick(files, ['one']), /one is a part or scene ID in several games \(saga, tale\)/);
  const named = pick(files, ['tale:T1-A']);
  assert.deepEqual([named.d.game.id, named.scenes.map(s => s.id)], ['tale', ['T1-A']]);
  assert.equal(pick(files, ['SAGA:one']).d.game.id, 'saga');
  // a game asked for already settles it
  assert.equal(pick(files, ['saga', 'T1-A']).d.game.id, 'saga');
  assert.throws(() => pick(files, ['epic:T1-A']), /^Error: no game epic \(in epic:T1-A\)$/);
  assert.throws(() => pick(files, ['tale:T9']), /^Error: the game tale has no part or scene t9$/);
});

test('voice-sheet: the game and language are those of the modules before any folder is made of them', t => {
  // a voices.yaml that cannot be parsed, reached from data/ by steps up: never read
  const dir = tempDir(t, 'story-voices-');
  put(dir, 'voice/ru/voices.yaml', 'a: [\n');
  const game = path.relative(DATA_DIR, dir);
  const out = path.join(tempDir(t), 'x.csv');
  const r = spawnSync(process.execPath, [path.join(APP, 'tools', 'voice-sheet.mjs'), game, 'ru', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^no game "/);
  assert.doesNotMatch(r.stdout, /could not be read/);
  assert.equal(fs.existsSync(out), false);
});

/* The catalog data the sounds page plays from, as written into the page. */
function soundsPageData(page) {
  const m = /^const DATA = (.*);$/m.exec(page);
  assert.ok(m, 'the page holds its data');
  return JSON.parse(m[1]);
}

test('the sounds page offers every synthesized sound and space of the catalogs, with every setting and its range', t => {
  const dir = tempDir(t, 'story-sounds-');
  put(dir, 'story_core/module.yaml', 'id: story_core\nkind: core\nuniverse: story\n');
  const ambient = Object.keys(SYNTHS).map(kind => `    amb-${kind}: {synth: ${kind}}`);
  const shots = Object.keys(SHOTS).map(kind => `    shot-${kind}: {synth: ${kind}}`);
  put(dir, 'story_core/effects/ambient.yaml', ['effects:', '  ambient:', ...ambient, '    rain-rec: {dir: story_core/sfx/rain/}', ''].join('\n'));
  put(dir, 'story_core/effects/sounds.yaml', ['effects:', '  ui:', '    click: {dir: story_core/sfx/ui/click/}', '  story:', ...shots, ''].join('\n'));
  put(dir, 'story_core/effects/spaces.yaml', 'effects:\n  spaces:\n    tent: {reverb: 0.1}\n    cave: {reverb: 0.9, hum: 0.2}\n');
  const page = soundsPage(dir);
  const got = soundsPageData(page);
  // background sounds first, then the one-off sounds; recordings are not offered
  assert.deepEqual(Object.keys(got.sounds), [...Object.keys(SYNTHS).map(k => `amb-${k}`), ...Object.keys(SHOTS).map(k => `shot-${k}`)]);
  for (const [name, s] of Object.entries(got.sounds)) assert.equal(s.synth, name.replace(/^(?:amb|shot)-/, ''), name);
  assert.deepEqual(got.SHOT_KINDS, Object.keys(SHOTS));
  assert.deepEqual(got.SYNTHS, { ...SYNTHS, ...SHOTS });
  assert.deepEqual(Object.keys(got.spaces), ['tent', 'cave']);
  // a setting the catalog leaves out has its default
  assert.equal(got.spaces.tent.reverb, 0.1);
  assert.equal(got.spaces.tent.hum, SPACES.hum[2]);
  assert.deepEqual(got.SPACES, SPACES);
  // every setting has a name on the page
  for (const k of new Set(Object.values({ ...SYNTHS, ...SHOTS }).flatMap(s => Object.keys(s)))) assert.ok(got.NAMES[k], k);
  for (const k of Object.keys(SPACES)) assert.ok(got.SPACE_NAMES[k], k);
  // the synth code itself, so the page plays as the player does
  assert.ok(page.includes('function makeSynth('));
});

test('the catalogs of several universes for the tools: an entry two of them give is the later one whole', t => {
  const dir = tempDir(t, 'story-cores-');
  put(dir, 'a_core/module.yaml', 'id: a_core\nkind: core\nuniverse: a\n');
  put(dir, 'a_core/effects/ambient.yaml', 'effects:\n  ambient:\n    rain: {synth: rain, level: 0.3}\n    calm: {synth: wind}\n');
  put(dir, 'b_core/module.yaml', 'id: b_core\nkind: core\nuniverse: b\n');
  put(dir, 'b_core/effects/ambient.yaml', 'effects:\n  ambient:\n    rain: {synth: wind}\n');
  // not a universe the app takes: no module ID as its universe
  put(dir, 'c_core/module.yaml', 'id: c_core\nkind: core\nuniverse: Big\n');
  put(dir, 'c_core/effects/ambient.yaml', 'effects:\n  ambient:\n    storm: {synth: wind}\n');
  const ambient = coreRules(dir).effects.ambient;
  assert.deepEqual(Object.keys(ambient).sort(), ['calm', 'rain']);
  assert.deepEqual({ ...ambient.rain }, { synth: 'wind' });
});
