/* A module file (.storymod) opened as a module store: its files are <id>/<path> (id from module.yaml), as in a module
   folder. Pictures and sound are served as slices of the archive, never copied, which is why they must be stored. */
import { load as yamlLoad } from '../vendor/js-yaml.js';
import { YAML_OPTIONS, yamlReason } from './files.js';
import { readZip, readEntry, verify, ZipError } from './zip.js';
import { MODULE_ID, MODULE_ID_RULE, MEDIA_TYPES } from './values.js';

// a YAML or JSON file is read whole; real ones are well under 1 MB
const MAX_TEXT = 16 * 1024 * 1024;
// all YAML and JSON files together, so a small archive of many deflated texts cannot fill memory
const MAX_TEXTS = 64 * 1024 * 1024;

const ext = p => p.slice(p.lastIndexOf('.')).toLowerCase();
const isTextEntry = rel => /\.(?:ya?ml|json)$/i.test(rel);

/* Files that are no part of a module, as the packer leaves them out (fs-store.mjs junkName): hidden files and folders
   (.git, .DS_Store, ._name of macOS), the system files of Windows, and the __MACOSX/ folder the Finder adds. */
function finderJunk(name) {
  return name.startsWith('__MACOSX/') || /(?:^|\/)(?:\.[^/]*|thumbs\.db|desktop\.ini)(?:\/|$)/i.test(name);
}

/* Where module.yaml is: '' at the top, 'folder/' in the one folder at the top. */
function rootOf(zip) {
  if (zip.has('module.yaml')) return '';
  const names = [...zip.keys()].filter(n => !finderJunk(n));
  const tops = new Set(names.map(n => (n.includes('/') ? n.slice(0, n.indexOf('/') + 1) : '')));
  const [top] = tops;
  if (tops.size === 1 && top && zip.has(top + 'module.yaml')) return top;
  throw new ZipError('no module.yaml at the top of the archive: pack the module folder');
}

/* Open a module file: {id, info (module.yaml), size, store (see files.js), url(path), verify(progress), close()}.
   A file that is not a module raises ZipError with the reason. */
export async function openArchive(blob) {
  const zip = await readZip(blob);
  const root = rootOf(zip);
  const head = zip.get(root + 'module.yaml');
  if (head.size > MAX_TEXT) throw new ZipError(`module.yaml: a text file over ${MAX_TEXT / 1048576} MB is not a module file`);
  // read outside the try: an unpacking error is reported as such, not as a broken module.yaml
  const raw = await readEntry(blob, head);
  let info;
  try {
    info = yamlLoad(new TextDecoder('utf-8', { fatal: true }).decode(raw), YAML_OPTIONS);
  } catch (e) {
    const m = e.mark;
    throw new ZipError(`module.yaml${m ? `, line ${m.line + 1}, column ${m.column + 1}` : ''}: ${e.reason ? yamlReason(e) : 'not in UTF-8 encoding'}`);
  }
  const id = info && typeof info === 'object' ? info.id : null;
  if (typeof id !== 'string' || !MODULE_ID.test(id)) {
    throw new ZipError(`module.yaml has no usable id: ${MODULE_ID_RULE}`);
  }
  const entries = new Map();
  let texts = 0;
  for (const [name, e] of zip) {
    if (finderJunk(name)) continue;
    const rel = name.slice(root.length);
    if (MEDIA_TYPES[ext(rel)] && e.method !== 0) {
      throw new ZipError(`${rel}: pictures and sound must be stored in the archive as they are (ZIP method 0, no compression); Windows Compress-Archive compresses every file even with NoCompression, so pack the module with node tools/pack.mjs`);
    }
    if (isTextEntry(rel) && e.size > MAX_TEXT) {
      throw new ZipError(`${rel}: a text file over ${MAX_TEXT / 1048576} MB is not a module file`);
    }
    if (isTextEntry(rel)) texts += e.size;
    if (texts > MAX_TEXTS) throw new ZipError(`the text files of the module are over ${MAX_TEXTS / 1048576} MB together: not a module file`);
    entries.set(`${id}/${rel}`, e);
  }
  const urls = new Map();
  const entry = path => {
    const e = entries.get(path);
    if (!e) throw new Error(`${path}: no such file in the module file`);
    return e;
  };
  return {
    id,
    info,
    size: blob.size,
    store: {
      async list() {
        return [...entries].map(([path, e]) => ({ path, size: e.size }));
      },
      async read(path, start, end) {
        return readEntry(blob, entry(path), start, end);
      },
    },
    url(path) {
      if (!urls.has(path)) {
        const e = entry(path);
        if (e.method !== 0) throw new Error(`${path}: packed with compression, it cannot be shown`);
        urls.set(path, URL.createObjectURL(blob.slice(e.start, e.start + e.size, MEDIA_TYPES[ext(path)] || '')));
      }
      return urls.get(path);
    },
    // reads the whole archive: done once, when the module is added
    verify(progress) {
      return verify(blob, zip, progress);
    },
    close() {
      for (const u of urls.values()) URL.revokeObjectURL(u);
      urls.clear();
    },
  };
}
