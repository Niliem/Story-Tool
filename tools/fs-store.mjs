/* Module files from a folder on disk, for the tools and the tests. Lists every file but those named as hidden or system
   ones (junkName), more than server.mjs dataFiles gives the page, so the check also sees unread files. */
import { load as yamlLoad } from '../js/vendor/js-yaml.js';
import { YAML_OPTIONS } from '../js/data/files.js';
import { mergedRules, universesOf, merge, isCatalogEntry } from '../js/data/module-set.js';
import { MODULE_ID } from '../js/data/values.js';
import fs from 'node:fs';
import path from 'node:path';

// files that are not part of a module, by name: hidden files and folders (.git, ._name of macOS), the system files of
// Windows; the hidden attribute of Windows is not read
const JUNK = /^(?:\..*|thumbs\.db|desktop\.ini)$/i;

/* Bytes [start, end) of the open file fd, fewer only where the file ends. readSync may read less than asked before
   the end: it reads on until the part is full. */
export function readPart(fd, start, end) {
  const buf = Buffer.alloc(Math.max(0, end - start));
  let n = 0;
  while (n < buf.length) {
    const got = fs.readSync(fd, buf, n, buf.length - n, start + n);
    if (!got) break;
    n += got;
  }
  return buf.subarray(0, n);
}

/* Not listed by fsStore, so neither checked nor packed. */
export const junkName = name => JUNK.test(name);

/* The IDs of the core modules (kind core, the universes) in root, as the app takes them (module-set.js
   universesOf). A module.yaml that cannot be read is passed over: the check names it. */
function coresIn(root) {
  if (!fs.existsSync(root)) return [];
  const found = Object.create(null);
  // only what the app takes as a module (Modules.modules): a module ID for the folder and the universe, a kind
  for (const id of fs.readdirSync(root).filter(n => !junkName(n) && MODULE_ID.test(n)).sort()) {
    const file = path.join(root, id, 'module.yaml');
    if (!fs.existsSync(file)) continue;
    try {
      const m = yamlLoad(fs.readFileSync(file, 'utf8'), YAML_OPTIONS);
      if (!m || typeof m !== 'object' || typeof m.kind !== 'string') continue;
      found[id] = { ...m, universe: MODULE_ID.test(typeof m.universe === 'string' ? m.universe : '') ? m.universe : null };
    } catch (e) {
      continue;
    }
  }
  return Object.values(universesOf(found));
}

/* The rules files of every core module in root (scene look, effects) merged, by ID, or {}: for tools that need the
   catalogs of all universes without building a game. */
export function coreRules(root) {
  const names = dir => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)).filter(n => !junkName(n)).sort() : []);
  const read = p => {
    const file = path.join(root, p);
    if (!fs.existsSync(file)) return null;
    try {
      return yamlLoad(fs.readFileSync(file, 'utf8'), YAML_OPTIONS);
    } catch (e) {
      // an empty file or one of comments only sets nothing, as for the app (files.js yaml)
      if (/input is empty/.test(e.reason || '')) return null;
      // say which file: the parser names only the line
      const broken = new Error(`${p}: ${e.message}`);
      broken.code = 'RULES_FILE';
      throw broken;
    }
  };
  let out = {};
  // an entry two universes give is the later one whole, as within one universe
  for (const base of coresIn(root)) out = merge(out, mergedRules(base, null, names, read), isCatalogEntry);
  return out;
}

/* The catalogs of a core module are there to be read: the editor schemas list their names, so tools/schemas.mjs
   writes nothing without one, as modules are not part of the repository. */
export const hasCore = root => coresIn(root).length > 0;

/* The store of the folder root. Links and junctions are neither followed nor listed: list() puts their paths in links. */
export function fsStore(root) {
  const links = [];
  const rel = full => path.relative(root, full).split(path.sep).join('/');
  return {
    links,
    async list() {
      const out = [];
      links.length = 0;
      const walk = dir => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (junkName(e.name)) continue;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            walk(full);
          } else if (e.isFile()) {
            out.push({ path: rel(full), size: fs.statSync(full).size });
          } else if (e.isSymbolicLink()) {
            links.push(rel(full));
          }
        }
      };
      walk(root);
      return out;
    },
    async read(rel, start, end) {
      const full = path.join(root, rel);
      if (start === undefined) return new Uint8Array(fs.readFileSync(full));
      const fd = fs.openSync(full, 'r');
      try {
        return new Uint8Array(readPart(fd, start, end));
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}
