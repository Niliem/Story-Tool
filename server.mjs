/* Local server (no packages). It serves the page and its code, the list of module files (api/files), the files of
   the module folders and the sounds page (/sounds, made at each request); --site serves the built site instead. It
   listens only on this computer, at fixed ports (CONTRIBUTING.md says why), refuses requests from other sites, and gives a
   file of a module folder or of the site only by its exact real name. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream';
import { createHash } from 'node:crypto';
import { APP, DATA, SITE_DIR, isMain, command, stop } from './tools/cli.mjs';
import { MODULE_ID, DATA_FILE, MEDIA_TYPES } from './js/data/values.js';
import { soundsPage, SOUNDS_PATH } from './tools/sounds.mjs';

const PORT = 8765;
// the site (--site): another address, so its module files and progress are kept apart from the app's
const SITE_PORT = 8766;
// the answer header that tells this server from another program on the same port
const MARK_HEADER = 'x-story-tool-server';
/* The value of MARK_HEADER for the app in the folder real (its real path): a copy of the app in another folder is told
   apart. Windows names a folder in any letter case, so there the case does not count. */
export function markOf(real, platform = process.platform) {
  const key = platform === 'win32' ? real.toLowerCase() : real;
  return 'story-tool ' + createHash('sha256').update(key).digest('hex').slice(0, 12);
}
export const MARK = markOf(fs.realpathSync.native(APP));
// on every answer: the type as given (nosniff); no other site may frame the page or use its files
const SAFE = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  [MARK_HEADER]: MARK,
};
// the page's own files, and the pictures and sound of modules (values.js MEDIA_TYPES)
const TYPES = {
  '.woff2': 'font/woff2', '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.yaml': 'text/yaml',
  '.yml': 'text/yaml', '.json': 'application/json', '.txt': 'text/plain', ...MEDIA_TYPES,
};
const CODE = /^(?:app\.css|js\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.js)$/;
const FONTS = /^fonts\/[\w.-]+\.(?:css|woff2)$/;
const TEXT = 'text/plain; charset=utf-8';
// the options the server knows; --all goes on to the check
const OPTIONS = ['--check', '--all', '--no-browser', '--site'];
// the exit code of wrong arguments: start-app.bat tells them from a check that did not pass (1)
export const USAGE_EXIT = 2;
// the folders that could not be read, each said once in the console
const unreadable = new Set();

const type = full => TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';

/* The entries of dir sorted by name, or [] when it cannot be read (said once in the console). */
function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch (e) {
    if (!unreadable.has(dir)) {
      unreadable.add(dir);
      console.log(`cannot read the folder ${dir}: ${e.code || e.message}; it is skipped`);
    }
    return [];
  }
}

/* [{path, size, mtime}] of the files the page may read in the module folders of data; mtime (ms) tells the page a file
   has not changed. Hidden entries (.git) and links are left out, unreadable ones skipped. */
export function dataFiles(data = DATA) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of entries(dir)) {
      if (e.name.startsWith('.')) continue;
      const r = rel + e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, r + '/');
      } else if (e.isSymbolicLink()) {
        // not listed, wherever it leads: folderFile refuses links, so the page never asks for a file it cannot have
        // (a linked folder is not a directory entry, so the walk never enters one)
        continue;
      } else if (DATA_FILE.test(r)) {
        let st;
        try {
          st = fs.statSync(full);
        } catch (err) {
          // gone or locked since the folder was read: not listed
          continue;
        }
        out.push({ path: r, size: st.size, mtime: Math.floor(st.mtimeMs) });
      }
    }
  };
  for (const e of entries(data).filter(x => isModuleFolder(data, x))) walk(path.join(data, e.name), e.name + '/');
  return out;
}

/* A folder named by a module ID with module.yaml: one rule for the list of module files and for the files served. */
function isModuleFolder(data, e) {
  return e.isDirectory() && MODULE_ID.test(e.name) && fs.existsSync(path.join(data, e.name, 'module.yaml'));
}

function send(res, code, body, ctype) {
  const b = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  res.writeHead(code, { ...SAFE, 'Content-Type': ctype, 'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(b);
}

function notFound(res) {
  send(res, 404, 'not found', TEXT);
}

/* The sounds page (tools/sounds.mjs), made from the code and the catalogs as they are now. */
function sounds(res, data) {
  let page;
  try {
    page = soundsPage(data);
  } catch (e) {
    // no catalog to play (no core module), or a rules file that cannot be read; anything else is a mistake in the
    // code and gets the answer of one (500)
    if (!['NO_SOUNDS', 'RULES_FILE'].includes(e.code)) throw e;
    return send(res, 404, `no sounds page: ${e.message}`, TEXT);
  }
  send(res, 200, page, 'text/html; charset=utf-8');
}

/* The page and its code: always read anew (no-store). */
function file(res, full) {
  const ctype = type(full) + (/\.(?:html|css|js)$/.test(full) ? '; charset=utf-8' : '');
  send(res, 200, fs.readFileSync(full), ctype);
}

/* Whether the If-None-Match header names the file's tag: a list of tags, weak ones (W/"...") count too; * is any. */
function sameTag(header, tag) {
  return header.split(',').some(t => {
    const one = t.trim().replace(/^W\//, '');
    return one === '*' || one === tag;
  });
}

/* Module files, fonts and every file of the site (text: add the charset). Cached but revalidated on every request, so
   a replaced file shows up at once. Range is supported: without it the browser cannot seek or loop a recording. */
function media(req, res, full, text = false) {
  // the length and the bytes come from one open file: a file replaced while it is sent cannot give the length of one
  // and the bytes of another
  const fd = fs.openSync(full, 'r');
  let given = false;
  try {
    given = answer(req, res, fd, full, text);
  } finally {
    if (!given) fs.closeSync(fd);
  }
}

/* media() on the open file fd; true when a stream took fd over and closes it. */
function answer(req, res, fd, full, text) {
  const st = fs.fstatSync(fd, { bigint: true });
  const size = Number(st.size);
  const tag = `"${st.mtimeNs.toString(16)}-${st.size.toString(16)}"`;
  const ctype = type(full) + (text && /\.(?:html|css|js|txt)$/.test(full) ? '; charset=utf-8' : '');
  const head = { ...SAFE, 'Content-Type': ctype, ETag: tag, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
  // the browser has this file already: "not changed", even when it asks for a part
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && sameTag(ifNoneMatch, tag)) {
    res.writeHead(304, { ...SAFE, ETag: tag, 'Cache-Control': 'no-cache' });
    res.end();
    return false;
  }
  // a part asked for "if the file is still this one" (If-Range): the file has changed, so the whole new file is sent
  const ifRange = req.headers['if-range'];
  const range = ifRange && ifRange !== tag ? '' : req.headers.range || '';
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  // a part that ends before it starts (bytes=5-2) is not a valid Range: the whole file is sent
  const backwards = m && m[1] && m[2] && Number(m[2]) < Number(m[1]);
  if (m && (m[1] || m[2]) && !backwards) {
    const a = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const b = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    // a part past the end of the file, or the last 0 bytes (bytes=-0), cannot be given
    if (a >= size) {
      res.writeHead(416, { ...SAFE, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
      res.end();
      return false;
    }
    res.writeHead(206, { ...head, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${size}` });
    return stream(req, res, fd, { start: a, end: b });
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  return stream(req, res, fd, {});
}

/* The browser often drops a sound download half-way (it reads the start, then seeks): pipeline closes the file then
   (on Windows an open file cannot be replaced), and a read error closes the connection instead of stopping the server.
   True when the stream took the open file fd over. */
function stream(req, res, fd, part) {
  if (req.method === 'HEAD') {
    res.end();
    return false;
  }
  pipeline(fs.createReadStream(null, { fd, autoClose: true, ...part }), res, () => {});
  return true;
}

/* A request not from this page, answered 403: a foreign Host (DNS rebinding), a foreign Origin, or a file another site
   asks for (Sec-Fetch-Site: cross-site, as its <img> or <audio> sends it; following a link to the page is allowed). */
function foreign(req, hosts) {
  const navigate = req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
  // same-site is another program on this computer (another port): its page may link here, but not read the files
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) && !navigate) return true;
  const origin = req.headers.origin;
  let originHost = null;
  try {
    originHost = origin === undefined ? null : new URL(origin).host.toLowerCase();
  } catch (e) {
    originHost = '';
  }
  return !hosts.has((req.headers.host || '').toLowerCase()) || (origin !== undefined && !hosts.has(originHost));
}

/* The path the request asks for, decoded and without the leading slashes; null when it cannot be decoded. */
function requestPath(req) {
  try {
    // a whole address (as a proxy sends it) is read as it is; otherwise the base goes in front, so //js/main.js stays
    // a path and is not read as the host js
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(req.url) ? new URL(req.url) : new URL('http://x' + req.url);
    return decodeURIComponent(url.pathname).replace(/^\/+/, '');
  } catch (e) {
    return null;
  }
}

/* GET and HEAD of the app; p is the decoded path. */
function get(req, res, data, p) {
  if (p === null) return notFound(res);
  // no walking up the folders, even inside the app
  if (p.replace(/\\/g, '/').split('/').includes('..')) return notFound(res);
  if (p === '' || p === 'index.html') return file(res, path.join(APP, 'index.html'));
  // the icon comes from a module (index.html); a browser that asks for favicon.ico all the same gets no error
  if (p === 'favicon.ico') {
    res.writeHead(204, SAFE);
    res.end();
    return;
  }
  if (CODE.test(p) || FONTS.test(p)) {
    const full = path.join(APP, ...p.split('/'));
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return p.endsWith('.woff2') ? media(req, res, full) : file(res, full);
  }
  if (p === 'api/files') return send(res, 200, JSON.stringify(dataFiles(data)), 'application/json');
  if (p === SOUNDS_PATH) return sounds(res, data);
  if (p.startsWith('data/') && DATA_FILE.test(p.slice(5)) && isModule(data, p.slice(5, p.indexOf('/', 5)))) {
    // as in the list: only module folders, nothing hidden, nothing outside data, whatever name leads there
    const full = folderFile(data, p.slice(5));
    if (full) return media(req, res, full);
  }
  notFound(res);
}

/* Whether name is a module folder of data, written exactly as the folder's (on Windows TALE_RU leads to the
   same folder). */
function isModule(data, name) {
  if (!MODULE_ID.test(name)) return false;
  return entries(data).some(e => e.name === name && isModuleFolder(data, e));
}

/* The file of dir that the path asks for, or null for hidden files (.nojekyll, the build's list, .git) and anything
   outside dir. The real path is checked: on Windows GIT~1 is another name of .git, and a link may lead out of dir. */
export function folderFile(dir, p) {
  const parts = p.replace(/\\/g, '/').split('/');
  if (parts.some(x => x === '..' || x.startsWith('.'))) return null;
  const full = path.join(dir, ...(p === '' ? ['index.html'] : parts));
  let real;
  let root;
  try {
    real = fs.realpathSync.native(full);
    root = fs.realpathSync.native(dir);
  } catch (e) {
    // no such file
    return null;
  }
  const rel = path.relative(root, real);
  if (!rel || path.isAbsolute(rel) || rel.split(path.sep).some(x => x === '..' || x.startsWith('.'))) return null;
  // only by its own name: a short name (SECRET~1.YML), other letter case or a link would get past the name checks
  const wanted = p === '' ? 'index.html' : parts.join('/');
  if (rel.split(path.sep).join('/') !== wanted) return null;
  return fs.statSync(real).isFile() ? real : null;
}

/* GET and HEAD of the site (--site): its files as they are, the page at / (folderFile says which). */
function getSite(req, res, dir, p) {
  if (p === null) return notFound(res);
  const full = folderFile(dir, p);
  if (full) return media(req, res, full, true);
  notFound(res);
}

/* answer(req, res, path) runs only for requests from this page. */
function handler(hosts, answer) {
  return (req, res) => {
    try {
      if (foreign(req, hosts())) return send(res, 403, 'forbidden', TEXT);
      const p = requestPath(req);
      if (req.method === 'GET' || req.method === 'HEAD') return answer(req, res, p);
      res.setHeader('Allow', 'GET, HEAD');
      send(res, 405, 'method not allowed', TEXT);
    } catch (e) {
      // a file unreadable or removed meanwhile does not stop the server: 500, or close a half-sent answer. The reason
      // (it may name a folder of this computer) goes to the server's window, not to the page
      console.log(`${req.method} ${req.url}: ${e.message}`);
      if (!res.headersSent) send(res, 500, 'error', TEXT);
      else res.destroy();
    }
  };
}

/* The server of the site built by tools/site.mjs, in the folder dir. */
export function createSiteServer(hosts, dir = SITE_DIR) {
  return http.createServer(handler(hosts, (req, res, p) => getSite(req, res, dir, p)));
}

/* hosts(): the addresses the page is served at; data: the folder of module folders, served at /data/. */
export function createServer(hosts, data = DATA) {
  return http.createServer(handler(hosts, (req, res, p) => get(req, res, data, p)));
}

/* The Host values of the page at the port: the addresses it listens at (serve), and localhost. */
export const hostsFor = port => new Set([`127.0.0.1:${port}`, `[::1]:${port}`, `localhost:${port}`]);

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' }).unref();
}

/* Who answers at the port: 'ours' (this app, from this folder: another window runs it), 'copy' (this app from
   another folder), 'other' (another program) or 'none' (no answer within a second). */
export function whoIsAt(port) {
  return new Promise(done => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1000 }, res => {
      res.resume();
      const mark = String(res.headers[MARK_HEADER] || '');
      done(mark === MARK ? 'ours' : mark.startsWith('story-tool') ? 'copy' : 'other');
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done('none'));
  });
}

/* Why the server could not listen at the port, for the console; who: whoIsAt for a busy port. */
export function listenMessage(code, port, who = 'other') {
  const keep = 'the port stays the same, since the browser keeps the progress and the added modules for this address.';
  if (code === 'EADDRINUSE' && who === 'copy') {
    return `Port ${port} is taken by the app started from another folder. Close that window and start this one again: ${keep}`;
  }
  if (code === 'EADDRINUSE') return `Port ${port} is taken by another program. Close that program and start this one again: ${keep}`;
  if (code === 'EACCES') {
    return `Port ${port} may not be used on this computer (Windows keeps some ports for itself, or a security program forbids it). `
      + 'Restarting the computer often frees it.';
  }
  return `The server could not listen at 127.0.0.1:${port}: ${code || 'unknown error'}.`;
}

/* Runs make(hosts) at the port on 127.0.0.1 and ::1 and returns both servers; what: what it serves; exit: for tests.
   When this app already runs there (another window), the browser is sent to it. */
export function serve(openIt, port, make, what, exit = process.exit) {
  const hosts = hostsFor(port);
  const url = `http://127.0.0.1:${port}/`;
  const srv = make(() => hosts);
  srv.on('error', async e => {
    const who = e.code === 'EADDRINUSE' ? await whoIsAt(port) : 'none';
    if (who === 'ours') {
      console.log(`It is already running in another window: ${url}`);
      if (openIt) openBrowser(url);
      return exit(0);
    }
    console.log(listenMessage(e.code, port, who));
    exit(1);
  });
  // the same port on ::1 too: for localhost the browser tries it first
  const six = make(() => hosts);
  six.on('error', e => {
    // no IPv6 on this computer: 127.0.0.1 is enough. Another program on [::1] would get the localhost address
    if (e.code === 'EADDRINUSE') console.log(`Another program uses port ${port} on [::1]: open ${url}, not localhost.`);
    else if (e.code !== 'EADDRNOTAVAIL' && e.code !== 'EAFNOSUPPORT') console.log(`Port ${port} on [::1] cannot be used (${e.code}): open ${url}, not localhost.`);
  });
  srv.listen(port, '127.0.0.1', () => {
    console.log('Story Tool:', url, '(Ctrl+C to stop)');
    console.log(what);
    if (openIt) openBrowser(url);
    // only once 127.0.0.1 is ours: when it is busy, [::1] is busy for the same reason (the app in another window)
    six.listen(port, '::1');
  });
  return [srv, six];
}

if (isMain(import.meta.url)) {
  const how = 'node server.mjs [--no-browser] [--site] | --check [--all]';
  const given = command(how, { flags: OPTIONS, usageCode: USAGE_EXIT });
  const has = x => given.flags.has(x);
  // --all belongs to the check; the check runs alone, without a server
  if (has('--all') && !has('--check')) stop(`--all goes with --check: ${how}`, USAGE_EXIT);
  if (has('--check') && (has('--site') || has('--no-browser'))) stop(`--check runs the module check alone, without a server: ${how}`, USAGE_EXIT);
  if (has('--check')) {
    const { run } = await import('./tools/check.mjs');
    process.exit(await run({ all: has('--all') }));
  } else if (has('--site')) {
    if (!fs.existsSync(path.join(SITE_DIR, 'index.html'))) stop(`No site in ${SITE_DIR}: build it first with node tools/site.mjs`);
    serve(!has('--no-browser'), SITE_PORT, hosts => createSiteServer(hosts), `the site: ${SITE_DIR} (module files are added in the page)`);
  } else {
    serve(!has('--no-browser'), PORT, hosts => createServer(hosts, DATA), `module folders: ${DATA}`);
  }
}
