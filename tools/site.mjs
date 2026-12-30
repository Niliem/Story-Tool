/* Builds the site: the page, its code, fonts and the license, no modules. The list of written files (MANIFEST) goes
   in before any file, so a build that stops halfway leaves a folder the next build takes again. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { APP, SITE_DIR, isMain, command, stop, inside, insideReal, realPath } from './cli.mjs';
import { junkName } from './fs-store.mjs';

// what the site is made of, at the top of the site folder
export const PARTS = ['index.html', 'app.css', 'js', 'fonts', 'LICENSE'];
// the list of the files the build wrote, in the site folder
export const MANIFEST = '.story-tool-site.json';

function walk(rel) {
  const full = path.join(APP, rel);
  // a link or junction may lead anywhere on the disk: never into a public site
  if (fs.lstatSync(full).isSymbolicLink()) {
    console.log(`not in the site, a link or junction: ${rel}`);
    return [];
  }
  if (fs.statSync(full).isFile()) return [rel];
  // hidden and system files (Thumbs.db, .DS_Store) are not part of the site, nor of its code version
  return fs.readdirSync(full).filter(n => !junkName(n)).sort().flatMap(n => walk(`${rel}/${n}`));
}

/* Add ?v=<version> to the code addresses: imports in the code, the page's script and styles, the fonts. */
function versioned(rel, text, v) {
  const tag = u => (/^(?:[a-z]+:|\/\/|#)/i.test(u) ? u : `${u}?v=${v}`);
  if (rel.endsWith('.js')) {
    return text
      .replace(/(\bfrom\s*['"])(\.{1,2}\/[^'"]+\.js)(['"])/g, (m, a, u, b) => a + tag(u) + b)
      .replace(/(\bimport\(\s*['"])(\.{1,2}\/[^'"]+\.js)(['"]\s*\))/g, (m, a, u, b) => a + tag(u) + b);
  }
  if (rel.endsWith('.html')) {
    return text
      .replace(/(\b(?:src|href)=")((?:js|fonts)\/[^"]+|app\.css)(")/g, (m, a, u, b) => a + tag(u) + b)
      .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="story-tool-site" content="1">');
  }
  if (rel.endsWith('.css')) return text.replace(/url\(([^)'"]+\.woff2)\)/g, (m, u) => `url(${tag(u)})`);
  return text;
}

/* Why out cannot take the site, or null. A rebuild removes files there, so never a drive root, the app, a folder
   inside it or holding it, or a non-empty folder that is not an earlier site. */
export function refusal(out) {
  out = path.resolve(out);
  const app = path.resolve(APP);
  if (out === path.parse(out).root) return `the site folder cannot be the root of a drive: ${out}`;
  // real folders: a link or a junction that leads into the app is the app; and the site folder never holds the app
  // either, as a rebuild removes files in it
  if (insideReal(out, app) || insideReal(app, out)) {
    return 'the site folder cannot be inside the app folder or hold it: choose a folder outside it';
  }
  if (!fs.existsSync(out)) return null;
  if (!fs.statSync(out).isDirectory()) return `the site folder is a file: ${out}`;
  if (fs.readdirSync(out).length === 0) return null;
  // a site built earlier is built again: it has the list of the files the build wrote
  const list = path.join(out, MANIFEST);
  if (fs.existsSync(list) && fs.statSync(list).isFile()) return null;
  return `the folder ${out} has other files in it: choose an empty folder or a site built earlier`;
}

/* The files the earlier build in out wrote, as its list names them; [] without a list or with one that cannot be
   read: nothing is removed then. */
function earlierFiles(out) {
  try {
    const earlier = JSON.parse(fs.readFileSync(path.join(out, MANIFEST), 'utf8')).files;
    return Array.isArray(earlier) ? earlier.filter(rel => typeof rel === 'string') : [];
  } catch (e) {
    return [];
  }
}

function writeList(out, files) {
  fs.writeFileSync(path.join(out, MANIFEST), JSON.stringify({ files }, null, 1) + '\n');
}

/* Removes the files of the earlier build's list and the folders they leave empty. Only plain files really inside
   out: a path that leads elsewhere or to a folder is skipped, and so is one through a link or junction out of it. */
function removeEarlier(out, earlier) {
  const realOut = fs.realpathSync(out);
  const folders = new Set();
  for (const rel of earlier) {
    const full = path.resolve(out, rel);
    if (full === out || !inside(full, out)) continue;
    if (!fs.existsSync(full) || !fs.lstatSync(full).isFile()) continue;
    // the path text is inside out, but a folder on the way may be a link or junction to another place
    if (!inside(fs.realpathSync(path.dirname(full)), realOut)) {
      console.log(`not removed: ${rel} leads outside the site folder through a link`);
      continue;
    }
    fs.rmSync(full);
    // the folders up to the site folder, to remove those left empty
    for (let dir = path.dirname(full); dir !== out && inside(dir, out); dir = path.dirname(dir)) folders.add(dir);
  }
  // the deepest folders first: a folder that held only an empty folder becomes empty too
  for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  }
}

export function buildSite(out) {
  out = path.resolve(out);
  // files are removed below: the folder is checked first
  const why = refusal(out);
  if (why) {
    const e = new Error(why);
    e.code = 'SITE_FOLDER';
    throw e;
  }
  const files = PARTS.flatMap(walk);
  // the version is the code itself: the same code gives the same addresses
  const hash = crypto.createHash('sha256');
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(APP, f)));
  const v = hash.digest('hex').slice(0, 10);
  // every file goes where it really lands inside the site folder: a link or junction in it (js -> another folder) would
  // send the files elsewhere, into the app too. Checked for all of them before anything is removed or written
  const realOut = realPath(out);
  for (const f of [...files, '.nojekyll', MANIFEST]) {
    const lands = realPath(path.join(out, f));
    if (!inside(lands, realOut) || insideReal(lands, APP)) {
      const e = new Error(`the site folder has a link or junction that leads outside it: ${f} would be written to ${lands}`);
      e.code = 'SITE_FOLDER';
      throw e;
    }
  }
  const written = [...files, '.nojekyll'];
  try {
    fs.mkdirSync(out, { recursive: true });
    const earlier = earlierFiles(out);
    // the list first, with the files of the earlier build and of this one: if a file below cannot be removed or
    // written, the folder is still a site built earlier, and the next build removes what this one left
    writeList(out, [...new Set([...earlier, ...written])]);
    removeEarlier(out, earlier);
    for (const f of files) {
      const dst = path.join(out, f);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (/\.(?:js|html|css)$/.test(f)) {
        fs.writeFileSync(dst, versioned(f, fs.readFileSync(path.join(APP, f), 'utf8'), v));
      } else {
        fs.copyFileSync(path.join(APP, f), dst);
      }
    }
    // GitHub Pages: serve the files as they are
    fs.writeFileSync(path.join(out, '.nojekyll'), '');
    // the list of what this build wrote: the next build removes these files and nothing else
    writeList(out, written);
  } catch (e) {
    // only what the file system refused (it names the call that failed); a mistake in the code keeps its stack
    if (!e.syscall) throw e;
    // a file that is locked, a folder in place of a file, a full disk: one line for the user, not a stack
    const failed = new Error(`the site could not be written to ${out}: ${e.code || e.message}${e.path ? ` (${e.path})` : ''}; free the file and build again`);
    failed.code = 'SITE_WRITE';
    throw failed;
  }
  return { version: v, files: files.length };
}

if (isMain(import.meta.url)) {
  const given = command('node tools/site.mjs [--out <folder>]', { out: true });
  const out = given.out !== null ? path.resolve(given.out) : SITE_DIR;
  // buildSite refuses a folder it must not write into, and says which file it could not write
  try {
    const r = buildSite(out);
    console.log(`site: ${r.files} files, code version ${r.version}, in ${out}`);
  } catch (e) {
    if (e.code !== 'SITE_FOLDER' && e.code !== 'SITE_WRITE') throw e;
    stop(e.message);
  }
}
