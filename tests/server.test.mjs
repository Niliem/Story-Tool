/* server.mjs on a free port, serving small module folders in a temp folder, so no real modules are needed
   (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer, createSiteServer, dataFiles, whoIsAt, folderFile, serve, listenMessage, MARK, markOf, hostsFor, USAGE_EXIT } from '../server.mjs';
import { fsStore } from '../tools/fs-store.mjs';
import { APP } from '../tools/cli.mjs';
import { hush, put, tempDir } from './helpers.mjs';

// served at /data/
const data = tempDir(test, 'story-data-');
// the server never looks inside media, so any bytes do; each byte's value tells its offset
const VOICE = '/data/tale_ru_voices/voices/a1-start_narr_01.mp3';
const VOICE_BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
const VOICE_SIZE = VOICE_BYTES.length;
put(data, 'README.md', '# not a module file\n');
put(data, 'story_core/module.yaml', 'id: story_core\nkind: core\nuniverse: story\n');
put(data, 'story_en/module.yaml', 'id: story_en\nkind: ui\nlang: en\n');
put(data, 'story_en/ui/en.json', '{"app.title": "Tales"}\n');
put(data, 'story_core/images/factions/crest.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
put(data, 'story_core/sfx/story/gust/gust.mp3', VOICE_BYTES);
put(data, 'tale_core/module.yaml', 'id: tale_core\nkind: game\nuniverse: story\ngame: tale\n');
put(data, 'tale_core/cast.yaml', 'anwen: {color: "#fff"}\n');
put(data, 'tale_core/scenes/act1.yaml', 'A1-START:\n  lines: [{id: a1-start_narr_01}]\n');
put(data, 'tale_core/images/bg/camp.jpg', VOICE_BYTES);
put(data, 'tale_core/tools/make.sh', 'print(1)\n');
put(data, 'tale_ru_voices/module.yaml', 'id: tale_ru_voices\nkind: voices\ngame: tale\nlang: ru\n');
put(data, 'tale_ru_voices/voices/a1-start_narr_01.mp3', VOICE_BYTES);

let port = 0;
const srv = createServer(() => new Set([`127.0.0.1:${port}`, `localhost:${port}`]), data);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
port = srv.address().port;
test.after(() => srv.close());

// an app file served with ranges and an ETag
const FONT = '/fonts/PTSans-400-latin.woff2';

/* A request to this server: {status, type, headers, body}. */
function req(p, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, ...headers }, agent: false }, res => {
      const parts = [];
      res.on('data', c => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', headers: res.headers, body: Buffer.concat(parts) }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

/* A hand-written request on a socket: the whole answer as bytes. */
function raw(text) {
  return new Promise((resolve, reject) => {
    const parts = [];
    const s = net.connect(port, '127.0.0.1', () => s.end(text));
    s.on('data', c => parts.push(c));
    s.on('end', () => resolve(Buffer.concat(parts)));
    s.on('error', reject);
  });
}

test('the page and its code', async () => {
  for (const p of ['/', '/js/main.js', '//js/main.js', `http://127.0.0.1:${port}/js/main.js`, '/js/player/index.js', '/app.css', '/fonts/fonts.css']) {
    assert.equal((await req(p)).status, 200, p);
  }
});

test('the list of module files', async () => {
  const r = await req('/api/files');
  assert.equal(r.status, 200);
  assert.match(r.type, /application\/json/);
  const files = Object.fromEntries(JSON.parse(r.body).map(f => [f.path, f]));
  // no README, SVG or script
  assert.deepEqual(Object.keys(files).sort(), [
    'story_core/module.yaml', 'story_core/sfx/story/gust/gust.mp3', 'story_en/module.yaml', 'story_en/ui/en.json',
    'tale_core/cast.yaml', 'tale_core/images/bg/camp.jpg', 'tale_core/module.yaml', 'tale_core/scenes/act1.yaml',
    'tale_ru_voices/module.yaml', 'tale_ru_voices/voices/a1-start_narr_01.mp3',
  ]);
  const voice = files['tale_ru_voices/voices/a1-start_narr_01.mp3'];
  assert.equal(voice.size, VOICE_SIZE);
  assert.ok(voice.mtime > 0);
});

test('module files, pictures and sound', async () => {
  const scenes = await req('/data/tale_core/scenes/act1.yaml');
  assert.deepEqual([scenes.status, scenes.type], [200, 'text/yaml']);
  assert.ok(scenes.body.includes('A1-START'));
  const ui = await req('/data/story_en/ui/en.json');
  assert.deepEqual([ui.status, ui.type], [200, 'application/json']);
  assert.equal((await req('/data/tale_core/images/bg/camp.jpg')).type, 'image/jpeg');
  const voice = await req(VOICE);
  assert.deepEqual([voice.status, voice.type], [200, 'audio/mpeg']);
  assert.deepEqual(voice.body, VOICE_BYTES);
});

test('parts of a file', async t => {
  await t.test('a part from the start', async () => {
    const part = await req(VOICE, { headers: { Range: 'bytes=0-99' } });
    assert.equal(part.status, 206);
    assert.deepEqual(part.body, VOICE_BYTES.subarray(0, 100));
    assert.equal(part.headers['content-range'], `bytes 0-99/${VOICE_SIZE}`);
  });
  await t.test('the last bytes', async () => {
    const last = await req(VOICE, { headers: { Range: 'bytes=-10' } });
    assert.equal(last.status, 206);
    assert.deepEqual(last.body, VOICE_BYTES.subarray(VOICE_SIZE - 10));
  });
  await t.test('a part past the end, or the last 0 bytes, cannot be given', async () => {
    assert.equal((await req(VOICE, { headers: { Range: `bytes=${VOICE_SIZE}-` } })).status, 416);
    assert.equal((await req(VOICE, { headers: { Range: 'bytes=-0' } })).status, 416);
  });
  await t.test('a part that ends before it starts is not a valid Range: the whole file', async () => {
    const backwards = await req(VOICE, { headers: { Range: 'bytes=5-2' } });
    assert.deepEqual([backwards.status, backwards.body.length], [200, VOICE_SIZE]);
  });
});

test('"not changed" and a part "if the file is still this one"', async t => {
  const tag = (await req(VOICE)).headers.etag;
  assert.ok(tag);
  await t.test('the same tag: not changed', async () => {
    assert.equal((await req(VOICE, { headers: { 'If-None-Match': tag } })).status, 304);
  });
  await t.test('"not changed" wins over a part', async () => {
    assert.equal((await req(VOICE, { headers: { 'If-None-Match': tag, Range: 'bytes=0-99' } })).status, 304);
  });
  await t.test('a list of tags, a weak tag, any tag', async () => {
    assert.equal((await req(VOICE, { headers: { 'If-None-Match': `"old", ${tag}` } })).status, 304);
    assert.equal((await req(VOICE, { headers: { 'If-None-Match': `W/${tag}` } })).status, 304);
    assert.equal((await req(VOICE, { headers: { 'If-None-Match': '*' } })).status, 304);
  });
  await t.test('other tags: the whole file', async () => {
    const other = await req(VOICE, { headers: { 'If-None-Match': '"old", W/"older"' } });
    assert.deepEqual([other.status, other.body.length], [200, VOICE_SIZE]);
  });
  await t.test('the same file gives the part', async () => {
    assert.equal((await req(VOICE, { headers: { Range: 'bytes=0-99', 'If-Range': tag } })).status, 206);
  });
  await t.test('a changed file gives the whole file', async () => {
    const whole = await req(VOICE, { headers: { Range: 'bytes=0-99', 'If-Range': '"old"' } });
    assert.deepEqual([whole.status, whole.body.length], [200, VOICE_SIZE]);
  });
});

test('HEAD gives the headers only', async () => {
  for (const p of [FONT, VOICE, '/']) {
    const answer = await raw(`HEAD ${p} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    const end = answer.indexOf('\r\n\r\n');
    assert.ok(end > 0, p);
    const head = answer.subarray(0, end).toString('latin1');
    assert.match(head, /^HTTP\/1\.1 200 /, p);
    assert.ok(Number(/content-length: (\d+)/i.exec(head)[1]) > 0, p);
    // nothing after the headers
    assert.equal(answer.length, end + 4, p);
  }
});

test('other files and paths outside the folder are not served', async () => {
  for (const p of ['/data/README.md', '/data/../server.mjs', '/js/../server.mjs', '/tests/server.test.mjs',
    '/tools/check.mjs', '/tools/site.mjs', '/data/tale_core/images/bg/..%2F..%2Fcast.yaml', '/data/tale_core/tools/make.sh',
    '/data/story_core/sfx/story/gust/', '/data/story_core/images/factions/crest.svg', '/nope', '/%E0%A4%A']) {
    assert.equal((await req(p)).status, 404, p);
  }
});

test('encoded steps up out of the data folder are not served', async t => {
  // encoded steps up the URL parser leaves alone (%5C is \), to a YAML file outside the data folder; both folders are
  // in the temp folder, so a relative path between them exists
  const target = path.join(tempDir(t, 'story-outside-'), 'module.yaml');
  fs.writeFileSync(target, 'id: outside\n');
  // the steps from story_core to that file
  const steps = path.relative(path.join(data, 'story_core'), target).split(path.sep);
  assert.ok(steps.includes('..'));
  for (const [sep, dots] of [['%5C', '%2e%2e'], ['%5C', '..'], ['%2F', '%2e%2e']]) {
    const p = '/data/story_core/' + steps.map(s => (s === '..' ? dots : encodeURIComponent(s))).join(sep);
    assert.equal((await req(p)).status, 404, p);
  }
});

test('a foreign host or origin is refused', async () => {
  assert.equal((await req('/api/files', { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await req('/api/files', { headers: { Origin: 'http://evil.example' } })).status, 403);
});

test('an origin that is not an address is refused: null (a sandboxed frame, a file page) or junk', async () => {
  for (const origin of ['null', 'not an address', '']) {
    assert.equal((await req('/api/files', { headers: { Origin: origin } })).status, 403, origin);
  }
  // the page's own origin is allowed
  assert.equal((await req('/api/files', { headers: { Origin: `http://127.0.0.1:${port}` } })).status, 200);
});

test('a file that cannot be read while it is answered: 500 without the reason, which the server window gets; the server goes on', async t => {
  const said = hush(t);
  // the page exists but reading it fails (locked, or removed after it was found)
  const failing = t.mock.method(fs, 'readFileSync', () => {
    throw new Error('the file is locked');
  });
  const r = await req('/');
  failing.mock.restore();
  // the reason may name a folder of the computer: it is not sent to the page
  assert.deepEqual([r.status, r.type, r.body.toString()], [500, 'text/plain; charset=utf-8', 'error']);
  assert.deepEqual(said, ['GET /: the file is locked']);
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal((await req('/')).status, 200);
});

test('the list of module files reads only module folders', t => {
  const dir = tempDir(t, 'story-files-');
  put(dir, 'mod_a/module.yaml', 'id: mod_a\n');
  put(dir, 'mod_a/ui/en.json', '{}');
  put(dir, 'mod_a/.hidden/x.json', '{}');
  // JSON other than ui/<lang>.json: not listed, so neither served nor packed
  put(dir, 'mod_a/sfx/_manifest.json', '{}');
  put(dir, 'mod_a/ui/more/x.json', '{}');
  put(dir, 'mod_a/notes.json', '{}');
  // not module folders: hidden, a name that is not a module ID, no module.yaml
  put(dir, '.git/x.json', '{}');
  put(dir, 'Notes/a.json', '{}');
  put(dir, 'node-modules/module.yaml', 'id: x\n');
  put(dir, 'nomod/a.json', '{}');
  assert.deepEqual(dataFiles(dir).map(f => f.path), ['mod_a/module.yaml', 'mod_a/ui/en.json']);
  // a missing data folder gives no files, not an error, and one console line
  const said = hush(t);
  assert.deepEqual(dataFiles(path.join(dir, 'gone')), []);
  assert.equal(said.length, 1);
  assert.match(said[0], /^cannot read the folder .*gone: ENOENT/);
});

test('the server and every tool refuse unknown arguments: the server with its own exit code for them', () => {
  const given = [['server.mjs', '--bogus'], ['server.mjs', 'word'], ['tools/check.mjs', '--bogus'],
    ['tools/site.mjs', '--bogus'], ['tools/pack.mjs', '--bogus'], ['tools/scene.mjs', '--bogus'], ['tools/text.mjs', '--bogus'], ['tools/schemas.mjs', '--bogus'],
    ['tools/sounds.mjs', '--bogus'], ['tools/voice-sheet.mjs', '--bogus']];
  for (const [script, arg] of given) {
    const r = spawnSync(process.execPath, [path.join(APP, script), arg], { encoding: 'utf8' });
    assert.equal(r.status, script === 'server.mjs' ? USAGE_EXIT : 1, `${script} ${arg}`);
    assert.match(r.stdout, /unknown argument/, `${script} ${arg}`);
    // refused before any work: the site build writes nothing
    assert.doesNotMatch(r.stdout, /^site:/m, `${script} ${arg}`);
  }
});

test('only GET and HEAD are served: a POST from the page itself is refused too', async () => {
  for (const p of ['/', '/api/files', '/api/upload']) {
    const r = await req(p, { method: 'POST', headers: { Origin: `http://127.0.0.1:${port}` }, body: 'x' });
    assert.equal(r.status, 405, p);
  }
  assert.equal((await req('/')).status, 200);
});

/* A server made by make(hosts) on a free port, closed when the test t ends: its port. */
async function running(t, make) {
  const hosts = new Set();
  const s = make(() => hosts);
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  hosts.add(`127.0.0.1:${p}`);
  t.after(() => s.close());
  return p;
}

/* GET of the path at the port: {status, type, mark, body}. */
function getAt(p, where) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: p, path: where }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => {
        body += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], mark: res.headers['x-story-tool-server'], body }));
    }).on('error', reject);
  });
}

test('the site (--site): its page and code as they are, nothing hidden and nothing outside its folder', async t => {
  // the site in a folder of the temporary one: the file beside it, which must not be given, stays inside it too
  const dir = path.join(tempDir(t, 'story-tool-site-'), 'site');
  put(dir, 'index.html', '<!doctype html><title>site</title>');
  put(dir, 'js/main.js', 'export const a = 1;');
  put(dir, 'fonts/OFL.txt', 'license');
  put(dir, '.story-tool-site.json', '{"files": []}');
  put(path.dirname(dir), 'secret.txt', 'not for the page');
  const p = await running(t, hosts => createSiteServer(hosts, dir));
  const page = await getAt(p, '/');
  assert.deepEqual([page.status, page.type, page.mark], [200, 'text/html; charset=utf-8', MARK]);
  assert.match(page.body, /<title>site<\/title>/);
  assert.equal((await getAt(p, '/js/main.js?v=123')).type, 'text/javascript; charset=utf-8');
  assert.equal((await getAt(p, '/fonts/OFL.txt')).status, 200);
  // hidden files (the build's list too), steps up, the app's own paths
  for (const where of ['/.story-tool-site.json', '/%2e%2e/secret.txt', '/js/%2e%2e/%2e%2e/secret.txt', '/api/files', '/data/x/module.yaml']) {
    assert.equal((await getAt(p, where)).status, 404, where);
  }
});

test('a busy port: this server already running there is told from another program', async t => {
  const mine = await running(t, hosts => createServer(hosts, data));
  assert.equal(await whoIsAt(mine), 'ours');
  const other = await running(t, () => http.createServer((q, r) => r.end('another program')));
  assert.equal(await whoIsAt(other), 'other');
  // a closed port
  const gone = http.createServer();
  await new Promise(r => gone.listen(0, '127.0.0.1', r));
  const free = gone.address().port;
  await new Promise(r => gone.close(r));
  assert.equal(await whoIsAt(free), 'none');
});

test('the server takes --all only with --check, and --check alone', () => {
  for (const args of [['--all'], ['--check', '--site'], ['--check', '--no-browser']]) {
    const r = spawnSync(process.execPath, [path.join(APP, 'server.mjs'), ...args], { encoding: 'utf8' });
    assert.equal(r.status, USAGE_EXIT, args.join(' '));
    assert.match(r.stdout, /--all goes with --check|--check runs the module check alone/, args.join(' '));
  }
});

test('a hidden file is not given by another name of it either', t => {
  const dir = tempDir(t, 'story-tool-site-');
  put(dir, 'index.html', 'page');
  put(dir, '.git/config', 'secret');
  put(dir, '.story-tool-site.json', '{}');
  assert.equal(path.basename(folderFile(dir, '')), 'index.html');
  // GIT~1 and STORY-~1.JSO: Windows short names of the hidden ones (where the disk keeps short names)
  for (const p of ['.git/config', 'GIT~1/config', 'STORY-~1.JSO', 'nothing.html', '../index.html']) assert.equal(folderFile(dir, p), null, p);
});

test('the folder store of the tools leaves out hidden and system files, as the list of the server does', async t => {
  const dir = tempDir(t, 'story-data-');
  put(dir, 'tale_core/module.yaml', 'id: tale_core\nkind: game\nuniverse: story\ngame: tale\n');
  put(dir, 'tale_core/images/bg/a.jpg', 'jpg');
  put(dir, 'tale_core/images/bg/._a.jpg', 'macOS');
  put(dir, 'tale_core/images/bg/Thumbs.db', 'windows');
  put(dir, 'tale_core/.git/config', 'git');
  const listed = (await fsStore(dir).list()).map(f => f.path).sort();
  assert.deepEqual(listed, ['tale_core/images/bg/a.jpg', 'tale_core/module.yaml']);
  assert.deepEqual(dataFiles(dir).map(f => f.path).sort(), listed);
});

test('only module folders are served: not a folder without module.yaml, not a module name in other letters', async t => {
  put(data, 'old_backup/notes.yaml', 'a: 1\n');
  t.after(() => fs.rmSync(path.join(data, 'old_backup'), { recursive: true, force: true }));
  assert.ok(!dataFiles(data).some(f => f.path.startsWith('old_backup/')));
  assert.equal((await req('/data/old_backup/notes.yaml')).status, 404);
  assert.equal((await req('/data/tale_core/cast.yaml')).status, 200);
  // on Windows TALE_CORE is the same folder, but the list names it tale_core
  assert.equal((await req('/data/TALE_CORE/cast.yaml')).status, 404);
});

test('a junction inside a module folder that leads out of the data folder is neither listed nor served', async t => {
  const outside = tempDir(t, 'story-outside-');
  put(outside, 'secret.yaml', 'secret: 1\n');
  const link = path.join(data, 'tale_core', 'linked');
  try {
    fs.symlinkSync(outside, link, 'junction');
  } catch (e) {
    t.skip(`no link made: ${e.code}`);
    return;
  }
  t.after(() => fs.rmSync(link, { force: true }));
  assert.ok(!dataFiles(data).some(f => f.path.includes('secret')));
  assert.equal((await req('/data/tale_core/linked/secret.yaml')).status, 404);
});

test('a junction inside a module folder that leads to another folder of the data folder is not served', async t => {
  put(data, 'no_module/notes.yaml', 'secret: 1\n');
  t.after(() => fs.rmSync(path.join(data, 'no_module'), { recursive: true, force: true }));
  const link = path.join(data, 'tale_core', 'lnk');
  try {
    fs.symlinkSync(path.join(data, 'no_module'), link, 'junction');
  } catch (e) {
    t.skip(`no link made: ${e.code}`);
    return;
  }
  t.after(() => fs.rmSync(link, { force: true }));
  assert.ok(!dataFiles(data).some(f => f.path.includes('notes')));
  assert.equal((await req('/data/tale_core/lnk/notes.yaml')).status, 404);
});

test('a file is given only by its own name: not by other letter case or by its short name', async t => {
  put(data, 'tale_core/secretnotes.ymlx', 'secret: 1\n');
  t.after(() => fs.rmSync(path.join(data, 'tale_core', 'secretnotes.ymlx'), { force: true }));
  assert.equal((await req('/data/tale_core/MODULE.YAML')).status, 404);
  assert.equal((await req('/data/tale_core/module.yaml')).status, 200);
  if (process.platform !== 'win32') return;
  // the file's Windows short name (SECRET~1.YML), where the disk keeps short names
  const full = path.join(data, 'tale_core', 'secretnotes.ymlx');
  const r = spawnSync('cmd', ['/d', '/c', `for %I in ("${full}") do @echo %~snxI`], { encoding: 'utf8', windowsVerbatimArguments: true });
  const short = (r.stdout || '').trim();
  if (!short || short.toLowerCase() === 'secretnotes.ymlx') {
    t.skip('this disk keeps no short names');
    return;
  }
  assert.equal(folderFile(path.join(data, 'tale_core'), short), null, short);
  assert.equal((await req('/data/tale_core/' + short)).status, 404, short);
});

test('every answer says how it may be used: its type as given, never in a frame of another site', async () => {
  for (const [p, headers] of [['/', {}], ['/data/tale_core/cast.yaml', {}], [VOICE, { Range: 'bytes=0-9' }], ['/nothing', {}]]) {
    const r = await req(p, { headers });
    assert.equal(r.headers['x-content-type-options'], 'nosniff', p);
    assert.equal(r.headers['x-frame-options'], 'DENY', p);
    assert.equal(r.headers['content-security-policy'], "frame-ancestors 'none'", p);
    assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
    assert.equal(r.headers['x-story-tool-server'], MARK, p);
  }
});

test('another site cannot use the files (Sec-Fetch-Site: cross-site), but a link from it opens the page', async () => {
  assert.equal((await req(VOICE, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'audio', 'Sec-Fetch-Mode': 'no-cors' } })).status, 403);
  assert.equal((await req('/api/files', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' } })).status, 403);
  assert.equal((await req('/', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } })).status, 200);
  assert.equal((await req(VOICE, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
  // another program on this computer (another port) is the same site, not the same page: no files for it either
  assert.equal((await req(VOICE, { headers: { 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Dest': 'audio', 'Sec-Fetch-Mode': 'no-cors' } })).status, 403);
  assert.equal((await req('/', { headers: { 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } })).status, 200);
  // a page opened by hand sends none of these headers, or "none"
  assert.equal((await req(VOICE, { headers: { 'Sec-Fetch-Site': 'none' } })).status, 200);
});

test('the sounds page is made at every request from the catalog as it is now; without sounds to play it says so', async t => {
  const none = await req('/sounds');
  assert.equal(none.status, 404);
  assert.match(none.body.toString(), /^no sounds page: no synthesized sound/);
  put(data, 'story_core/effects/sounds.yaml', 'effects:\n  ambient:\n    breeze: {synth: wind}\n');
  t.after(() => fs.rmSync(path.join(data, 'story_core', 'effects'), { recursive: true }));
  const page = await req('/sounds');
  assert.deepEqual([page.status, page.type], [200, 'text/html; charset=utf-8']);
  const text = page.body.toString();
  assert.ok(text.includes('"breeze"') && text.includes('function makeSynth('));
  // the catalog changed: the next request shows it
  put(data, 'story_core/effects/sounds.yaml', 'effects:\n  ambient:\n    gale: {synth: wind}\n');
  assert.ok((await req('/sounds')).body.toString().includes('"gale"'));
  // a method the server does not take names those it does
  const posted = await req('/sounds', { method: 'POST' });
  assert.deepEqual([posted.status, posted.headers.allow], [405, 'GET, HEAD']);
});

test('a busy port: the app from another folder and another program are told apart; any other error is a message', async t => {
  const copy = await running(t, () => http.createServer((q, r) => {
    r.setHeader('x-story-tool-server', 'story-tool 000000000000');
    r.end('a copy');
  }));
  assert.equal(await whoIsAt(copy), 'copy');
  assert.match(listenMessage('EADDRINUSE', copy, 'copy'), /the app started from another folder/);
  assert.match(listenMessage('EADDRINUSE', 1, 'other'), /another program/);
  assert.match(listenMessage('EACCES', 1), /may not be used on this computer/);
  assert.match(listenMessage('EADDRNOTAVAIL', 1), /could not listen at 127\.0\.0\.1:1: EADDRNOTAVAIL/);
  // serve() at a port another program holds: the message, and exit code 1
  const other = await running(t, () => http.createServer((q, r) => r.end('another program')));
  const said = hush(t);
  const code = await new Promise(done => {
    const servers = serve(false, other, hosts => createServer(hosts, data), 'test', done);
    t.after(() => servers.forEach(s => s.close()));
  });
  assert.equal(code, 1);
  assert.match(said.join('\n'), /Port \d+ is taken by another program/);
});

test('the app started a second time: sent to the first one, with no word of another program on [::1]', async t => {
  const port = await freePort();
  const said = hush(t);
  const make = hosts => createServer(hosts, data);
  // the port may be taken between the probe and here: then the test fails with that, it does not hang
  let first = [];
  t.after(() => first.forEach(s => s.close()));
  await new Promise((done, fail) => {
    first = serve(false, port, make, 'test', code => fail(new Error(`the first one must run, it ended with ${code}`)));
    first[0].once('listening', done);
  });
  const code = await new Promise(done => {
    const second = serve(false, port, make, 'test', done);
    t.after(() => second.forEach(s => s.close()));
  });
  assert.equal(code, 0);
  // an error on [::1] would come right after
  await new Promise(done => setTimeout(done, 100));
  assert.match(said.join('\n'), /already running in another window/);
  assert.doesNotMatch(said.join('\n'), /\[::1\]/);
});

/* A port no program listens at on 127.0.0.1 just now. */
async function freePort() {
  const probe = http.createServer();
  await new Promise(done => probe.listen(0, '127.0.0.1', done));
  const free = probe.address().port;
  await new Promise(done => probe.close(done));
  return free;
}

test('the page is served at [::1] too, where the server listens', async t => {
  const at = await freePort();
  assert.ok(hostsFor(at).has(`[::1]:${at}`));
  hush(t);
  let servers = [];
  t.after(() => servers.forEach(s => s.close()));
  await new Promise((done, fail) => {
    servers = serve(false, at, hosts => createServer(hosts, data), 'test', code => fail(new Error(`the server ended with ${code}`)));
    servers[1].once('listening', done);
    // no IPv6 on this computer
    servers[1].once('error', done);
  });
  if (!servers[1].listening) {
    t.skip('no [::1] on this computer');
    return;
  }
  const status = await new Promise((done, fail) => {
    http.get({ host: '::1', port: at, path: '/api/files', headers: { Host: `[::1]:${at}` } }, res => {
      res.resume();
      done(res.statusCode);
    }).on('error', fail);
  });
  assert.equal(status, 200);
});

test('the mark of the app folder: letter case counts except on Windows', () => {
  assert.notEqual(markOf('/home/a/App', 'linux'), markOf('/home/a/app', 'linux'));
  assert.equal(markOf('C:\\Work\\App', 'win32'), markOf('c:\\work\\app', 'win32'));
  assert.match(markOf('/home/a/app', 'linux'), /^story-tool [0-9a-f]{12}$/);
});

test('server.mjs --check runs the module check alone: its output and exit code are those of tools/check.mjs', () => {
  for (const extra of [[], ['--all']]) {
    const server = spawnSync(process.execPath, [path.join(APP, 'server.mjs'), '--check', ...extra], { encoding: 'utf8' });
    const check = spawnSync(process.execPath, [path.join(APP, 'tools', 'check.mjs'), ...extra], { encoding: 'utf8' });
    assert.ok([0, 1].includes(server.status), server.stderr);
    assert.equal(server.status, check.status, extra.join(' '));
    assert.equal(server.stdout, check.stdout, extra.join(' '));
    assert.equal(server.stderr, '');
    // no server was started
    assert.doesNotMatch(server.stdout, /Ctrl\+C to stop/);
  }
});

test('start-app.bat tells wrong arguments from a check that did not pass', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const bat = path.join(APP, 'start-app.bat');
  for (const args of ['--check --site', '--all', '--bogus']) {
    // pause reads the line given
    const r = spawnSync('cmd', ['/d', '/c', `"${bat}" ${args}`], { input: '\n', encoding: 'utf8', windowsVerbatimArguments: true });
    assert.equal(r.status, 1, args);
    assert.match(r.stdout, /The arguments were not right/, args);
    assert.doesNotMatch(r.stdout, /The check did not pass|The app is not running/, args);
  }
});
