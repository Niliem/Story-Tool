/* tools/site.mjs: what the site holds, which folders it refuses, what a rebuild removes, and what a failed build
   leaves (node --test). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildSite, refusal, MANIFEST } from '../tools/site.mjs';
import { APP } from '../tools/cli.mjs';
import { hush, tempDir, linkedTemp } from './helpers.mjs';

const files = dir => fs.readdirSync(dir, { recursive: true }).map(f => f.split(path.sep).join('/'));

test('the site has the page and its code, no modules, and versioned code addresses', t => {
  const out = tempDir(t, 'storysite-');
  const { version } = buildSite(out);
  const all = files(out);
  assert.ok(all.includes('index.html') && all.includes('LICENSE') && all.includes('js/main.js') && all.includes('js/vendor/js-yaml.LICENSE.txt'));
  assert.deepEqual(all.filter(f => /^(data|tools|tests|packed|site)(\/|$)|\.(py|bat|md|storymod|mp3|png|jpg)$/i.test(f)), []);
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(html, /<meta name="story-tool-site" content="1">/);
  assert.ok(html.includes(`src="js/main.js?v=${version}"`));
  assert.ok(html.includes(`href="app.css?v=${version}"`));
  assert.ok(html.includes(`href="fonts/fonts.css?v=${version}"`));
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'self'/);
  // every font URL in fonts.css carries the version
  const fonts = fs.readFileSync(path.join(out, 'fonts', 'fonts.css'), 'utf8');
  const urls = fonts.match(/url\([^)]*\)/g) || [];
  assert.ok(urls.length > 0);
  assert.deepEqual(urls.filter(u => !/^url\([\w.-]+\.woff2\?v=[0-9a-f]+\)$/.test(u) || !u.endsWith(`?v=${version})`)), []);
  for (const f of all.filter(x => x.endsWith('.js'))) {
    const text = fs.readFileSync(path.join(out, f), 'utf8');
    const plain = text.match(/(?:from\s*|import\(\s*)['"]\.{1,2}\/[^'"?]+\.js['"]/g) || [];
    assert.deepEqual(plain, [], f);
  }
});

test('the site folder is never a drive root, the app, a folder in it or holding it', () => {
  // refusal() only: with a wrong check buildSite would write into these folders
  const app = path.resolve(APP);
  assert.ok(refusal(path.parse(app).root));
  assert.ok(refusal(app));
  assert.ok(refusal(path.join(app, 'js')));
  assert.ok(refusal(path.join(app, 'data', 'new')));
  assert.ok(refusal(path.dirname(app)));
  if (process.platform === 'win32') {
    assert.ok(refusal(app.toUpperCase()));
    assert.ok(refusal(app.toLowerCase()));
    assert.ok(refusal(path.join(app.toUpperCase(), 'site')));
  }
  // a new folder next to the app is fine
  assert.equal(refusal(path.join(path.dirname(app), 'no-such-folder-' + Date.now())), null);
});

test('the site goes only into a folder that is empty or a site built earlier, and a rebuild keeps other files', t => {
  const tmp = tempDir(t, 'storysite-');
  // a folder with other files: refused, and nothing in it is removed
  const other = path.join(tmp, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'keep.txt'), 'mine');
  assert.throws(() => buildSite(other), { code: 'SITE_FOLDER' });
  assert.equal(fs.readFileSync(path.join(other, 'keep.txt'), 'utf8'), 'mine');
  // only the file list marks an earlier site, not a page with the site mark
  fs.writeFileSync(path.join(other, 'index.html'), '<html><meta name="story-tool-site" content="1"></html>');
  assert.throws(() => buildSite(other), { code: 'SITE_FOLDER' });
  assert.ok(fs.existsSync(path.join(other, 'keep.txt')));
  // a file in place of the folder
  const file = path.join(tmp, 'file');
  fs.writeFileSync(file, 'x');
  assert.throws(() => buildSite(file), { code: 'SITE_FOLDER' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'x');
  // a rebuild removes the earlier build's files the new one lacks and keeps all other files
  const site = path.join(tmp, 'site');
  buildSite(site);
  fs.writeFileSync(path.join(site, 'CNAME'), 'scenes.example.org');
  fs.mkdirSync(path.join(site, '.git'));
  fs.writeFileSync(path.join(site, '.git', 'config'), '[core]');
  fs.writeFileSync(path.join(site, 'notes.txt'), 'mine');
  fs.writeFileSync(path.join(tmp, 'outside.txt'), 'mine');
  // a file the earlier build wrote in a folder of its own, and a list entry that leads out of the site folder
  fs.mkdirSync(path.join(site, 'js', 'gone'));
  fs.writeFileSync(path.join(site, 'js', 'gone', 'old.js'), 'old');
  const list = path.join(site, MANIFEST);
  const earlier = JSON.parse(fs.readFileSync(list, 'utf8'));
  earlier.files.push('js/gone/old.js', '../outside.txt');
  fs.writeFileSync(list, JSON.stringify(earlier));
  buildSite(site);
  assert.ok(fs.existsSync(path.join(site, 'index.html')));
  assert.equal(fs.readFileSync(path.join(site, 'CNAME'), 'utf8'), 'scenes.example.org');
  assert.equal(fs.readFileSync(path.join(site, '.git', 'config'), 'utf8'), '[core]');
  assert.equal(fs.readFileSync(path.join(site, 'notes.txt'), 'utf8'), 'mine');
  assert.equal(fs.readFileSync(path.join(tmp, 'outside.txt'), 'utf8'), 'mine');
  assert.ok(!fs.existsSync(path.join(site, 'js', 'gone')));
  assert.ok(JSON.parse(fs.readFileSync(list, 'utf8')).files.includes('index.html'));
  // the file list alone makes it a site, even without its page
  fs.rmSync(path.join(site, 'index.html'));
  assert.equal(refusal(site), null);
});

test('a build that cannot write a file says so in one line and leaves a folder the next build takes', t => {
  const site = path.join(tempDir(t, 'storysite-'), 'site');
  buildSite(site);
  const list = path.join(site, MANIFEST);
  // a file only the earlier build had
  fs.writeFileSync(path.join(site, 'old.js'), 'old');
  const earlier = JSON.parse(fs.readFileSync(list, 'utf8'));
  earlier.files.push('old.js');
  fs.writeFileSync(list, JSON.stringify(earlier));
  // a folder in place of a file of the site: the file cannot be written
  const css = path.join(site, 'app.css');
  fs.rmSync(css);
  fs.mkdirSync(css);
  fs.writeFileSync(path.join(css, 'mine.txt'), 'mine');
  assert.throws(() => buildSite(site), e => e.code === 'SITE_WRITE' && /^the site could not be written to .+: E[A-Z]+ \(.*app\.css\)/.test(e.message));
  // the list keeps the files of both builds, so the folder is still a site
  assert.equal(refusal(site), null);
  const left = JSON.parse(fs.readFileSync(list, 'utf8')).files;
  assert.ok(left.includes('old.js') && left.includes('index.html') && left.includes('js/main.js'));
  // with the path free the build goes through and lists only its own files
  fs.rmSync(css, { recursive: true });
  buildSite(site);
  assert.ok(fs.statSync(css).isFile());
  assert.ok(!fs.existsSync(path.join(site, 'old.js')));
  assert.ok(!JSON.parse(fs.readFileSync(list, 'utf8')).files.includes('old.js'));
});

test('a build writes nothing through a link inside the site folder: a junction in place of js makes it refuse', t => {
  hush(t);
  // the link target has its own temp folder: removing one never reaches the other
  const site = path.join(linkedTemp(t, 'storysite-', 'site/js'), 'site');
  const elsewhere = tempDir(t, 'storysite-target-');
  const link = path.join(site, 'js');
  buildSite(site);
  fs.rmSync(link, { recursive: true });
  try {
    fs.symlinkSync(elsewhere, link, 'junction');
  } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    t.skip(`no link made: ${e.code}`);
    return;
  }
  assert.throws(() => buildSite(site), e => e.code === 'SITE_FOLDER' && /link or junction/.test(e.message));
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('a rebuild removes nothing through a link inside the site folder', t => {
  // what the build says is checked below
  const said = hush(t);
  // the link target has its own temp folder: removing one never reaches the other
  const site = path.join(linkedTemp(t, 'storysite-', 'site/sub'), 'site');
  const elsewhere = tempDir(t, 'storysite-target-');
  fs.writeFileSync(path.join(elsewhere, 'x.txt'), 'mine');
  buildSite(site);
  // a junction on Windows needs no admin rights
  fs.symlinkSync(elsewhere, path.join(site, 'sub'), 'junction');
  const list = path.join(site, MANIFEST);
  const earlier = JSON.parse(fs.readFileSync(list, 'utf8'));
  earlier.files.push('sub/x.txt');
  fs.writeFileSync(list, JSON.stringify(earlier));
  buildSite(site);
  assert.equal(fs.readFileSync(path.join(elsewhere, 'x.txt'), 'utf8'), 'mine');
  assert.ok(said.some(x => x.startsWith('not removed: sub/x.txt')), said.join('\n'));
});
