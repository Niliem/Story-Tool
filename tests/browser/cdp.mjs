/* An installed Chrome, Edge or Chromium driven over the DevTools protocol with Node's own WebSocket: no npm, no
   downloaded browser. findBrowser() says where one is (STORY_BROWSER, else the usual places), launch() starts it
   headless with a page to drive. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

/* The browser program: STORY_BROWSER if set, else the first of the usual places that is there; null if none. */
export function findBrowser(env = process.env, platform = process.platform) {
  if (env.STORY_BROWSER) return env.STORY_BROWSER;
  const win = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(root => [
    path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(root, 'Chromium', 'Application', 'chrome.exe'),
  ]);
  const mac = ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const dirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  const unix = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap(n => dirs.map(d => path.join(d, n)));
  const places = platform === 'win32' ? win : platform === 'darwin' ? mac : unix;
  return places.find(p => fs.existsSync(p)) || null;
}

/* A DevTools connection: send(method, params, session) answers with the result; on(method, fn) hears events. */
class Connection {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.waiting = new Map();
    this.hearers = new Map();
    ws.addEventListener('message', ev => this.heard(JSON.parse(ev.data)));
  }

  heard(m) {
    if (m.id && this.waiting.has(m.id)) {
      const { resolve, reject, method } = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) reject(new Error(`${method}: ${m.error.message}`));
      else resolve(m.result);
      return;
    }
    for (const fn of this.hearers.get(m.method) || []) fn(m.params, m.sessionId);
  }

  send(method, params = {}, sessionId) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method, fn) {
    if (!this.hearers.has(method)) this.hearers.set(method, []);
    this.hearers.get(method).push(fn);
  }
}

/* A page of the browser: run(command, params) in it, value(expression) of the page, until(expression) is true. */
class Page {
  constructor(cdp, session) {
    this.cdp = cdp;
    this.session = session;
  }

  run(method, params) {
    return this.cdp.send(method, params, this.session);
  }

  async value(expression) {
    const r = await this.run('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  }

  async until(expression, what, ms = 10000) {
    const end = Date.now() + ms;
    for (;;) {
      if (await this.value(expression)) return;
      if (Date.now() > end) throw new Error(`waited ${ms / 1000} s: ${what}`);
      await new Promise(r => setTimeout(r, 100));
    }
  }

  async key(key, code = key, keyCode = 0) {
    for (const type of ['keyDown', 'keyUp']) {
      await this.run('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, text: type === 'keyDown' && key === ' ' ? ' ' : undefined });
    }
  }
}

/* Start the browser headless with an empty profile in a temporary folder: {page, problems, close}. problems: the
   page's uncaught errors and console errors, as they come. */
export async function launch(program) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'story-browser-'));
  // a CI machine (CI is set there) may not allow the browser's sandbox; the page is the test's own, served locally
  const ci = process.env.CI ? ['--no-sandbox'] : [];
  const proc = spawn(program, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    // a CI machine has no sound card: without this the audio stream of the first sound can wait for one and stall
    '--disable-audio-output', ...ci, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let said = '';
    const timer = setTimeout(() => reject(new Error(`the browser did not start: ${said.slice(-500)}`)), 20000);
    proc.stderr.on('data', b => {
      said += b;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', code => reject(new Error(`the browser ended (${code}): ${said.slice(-500)}`)));
    // no such program (STORY_BROWSER names one that is not there): said, not thrown past the test
    proc.on('error', e => reject(new Error(`the browser ${program} cannot be started: ${e.message}`)));
  });
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error(`no DevTools connection at ${url}`)));
  });
  const cdp = new Connection(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new Page(cdp, sessionId);
  const problems = [];
  cdp.on('Runtime.exceptionThrown', p => problems.push(`uncaught: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  cdp.on('Runtime.consoleAPICalled', p => {
    if (p.type === 'error') problems.push(`console: ${p.args.map(a => a.value ?? a.description).join(' ')}`);
  });
  cdp.on('Log.entryAdded', p => {
    if (p.entry.level === 'error') problems.push(`browser: ${p.entry.text} ${p.entry.url || ''}`.trim());
  });
  await page.run('Runtime.enable');
  await page.run('Log.enable');
  await page.run('Page.enable');
  const close = async () => {
    ws.close();
    proc.kill();
    await new Promise(r => (proc.exitCode === null ? proc.once('exit', r) : r()));
    // a helper process of the browser that outlives it holds the pipe open: the test run must not wait for it
    proc.stderr.destroy();
    // the browser may hold its profile a moment after it ends
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  return { page, problems, close };
}
