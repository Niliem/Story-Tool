/* Module files behind one interface, whatever the source (folder on disk, local server, module file).
   A store has:
     list()                    → [{path, size}], paths from data/: "<game>_core/cast.yaml"
     read(path, start, end)    → Uint8Array (the whole file without start/end)
   and may keep recording lengths between loads: known(file) → seconds or undefined, remember(file, seconds),
   save(list) (http-store.js).
   load() reads up front what the build needs (YAML, interface JSON, voice lengths), so the build never waits.
   Files are parsed only when asked for: a broken file of a game not opened does not stop the others. */
import {
  load as yamlLoad, CORE_SCHEMA, parseEvents, EVENT_DOCUMENT, EVENT_MAPPING, EVENT_SEQUENCE, EVENT_SCALAR, EVENT_ALIAS, EVENT_POP,
  SCALAR_STYLE,
} from '../vendor/js-yaml.js';
import { audioSeconds } from './audio.js';

import { truthy, SOUND_EXT, isYaml, endsWithAny } from './values.js';

/* A data file cannot be read: the message gives the place, path the file. */
export class DataError extends Error {
  constructor(message, path = null) {
    super(message);
    this.name = 'DataError';
    this.path = path;
  }
}

/* Where JSON.parse stopped in text and why, from its message: {at (offset, null when the message does not say), reason
   (without the place)}. An unexpected token of V8 comes without a position: it is the last letter of the shortest
   start of text that fails on it. Other browsers word their messages otherwise: those keep their own place. */
function jsonError(text, message) {
  const pos = /^(.*?) (?:in|after) JSON at position (\d+)/.exec(message);
  if (pos) return { at: +pos[2], reason: pos[1] };
  if (/^Unexpected end of JSON input/.test(message)) return { at: text.length, reason: text.trim() ? 'the text ends too soon' : 'the file is empty' };
  const token = /^(Unexpected token '.*?'),/.exec(message);
  if (!token) return { at: null, reason: message };
  const fails = n => {
    try {
      JSON.parse(text.slice(0, n));
      return false;
    } catch (e) {
      return /^Unexpected token '/.test(e.message);
    }
  };
  let lo = 1;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fails(mid)) hi = mid;
    else lo = mid + 1;
  }
  return { at: lo - 1, reason: token[1] };
}

function where(path, line, column) {
  return line === undefined ? path : `${path}, line ${line}, column ${column}`;
}

/* YAML 1.2 core rules (yes/no/on/off stay texts, no dates, no 1:30 numbers) and no aliases: a file of aliases can
   stand for far more data than it holds. */
export const YAML_OPTIONS = { schema: CORE_SCHEMA, maxAliases: 0 };

export function yamlReason(e) {
  const reason = e.reason || e.message;
  return /maxAliases/.test(reason) ? 'aliases (*name) are not used in module files' : reason;
}

/* Unquoted values (not keys) of a YAML text: [{line, column, text}]. The check wants language texts quoted, since
   unquoted "0x10" is the number 16 and "He said # nothing" ends at the #. */
export function plainValues(source) {
  const out = [];
  // the open containers: a map knows whether its next scalar is a key
  const open = [];
  // a value takes the place after a key in the map around it
  const take = () => {
    const top = open[open.length - 1];
    if (top && top.map) top.key = !top.key;
  };
  for (const e of parseEvents(source)) {
    if (e.type === EVENT_DOCUMENT) {
      open.push({ map: false });
    } else if (e.type === EVENT_MAPPING || e.type === EVENT_SEQUENCE) {
      take();
      open.push({ map: e.type === EVENT_MAPPING, key: true });
    } else if (e.type === EVENT_POP) {
      open.pop();
    } else if (e.type === EVENT_ALIAS) {
      take();
    } else if (e.type === EVENT_SCALAR) {
      const top = open[open.length - 1];
      const isKey = !!(top && top.map && top.key);
      take();
      // an empty value (key: with nothing after it) is not a text
      if (isKey || e.style !== SCALAR_STYLE.PLAIN || e.valueEnd <= e.valueStart) continue;
      const before = source.slice(0, e.valueStart).split('\n');
      out.push({ line: before.length, column: before[before.length - 1].length + 1, text: source.slice(e.valueStart, e.valueEnd) });
    }
  }
  return out;
}

const isText = p => isYaml(p) || /^[^/]+\/ui\/[^/]+\.json$/i.test(p);
const isVoice = p => /^[^/]+\/voices\//.test(p) && endsWithAny(p, SOUND_EXT);

class Files {
  constructor(sizes, bytes, seconds, wanted) {
    // {path: size} of every file
    this.sizes = sizes;
    // {path: Uint8Array} of the text files
    this.bytes = bytes;
    // {path: seconds} of the voice recordings
    this.seconds = seconds;
    // picks the files that were read
    this.wanted = wanted;
    this.parsed = new Map();
  }

  has(path) {
    return this.sizes.has(path);
  }

  /* Names of the files directly in a folder, sorted. */
  names(dir) {
    const p = dir.replace(/\/$/, '') + '/';
    const out = [];
    for (const k of this.sizes.keys()) {
      if (k.startsWith(p) && !k.slice(p.length).includes('/')) out.push(k.slice(p.length));
    }
    return out.sort();
  }

  /* Paths of every file under a folder, sorted. */
  walk(dir) {
    const p = dir.replace(/\/$/, '') + '/';
    return [...this.sizes.keys()].filter(k => k.startsWith(p)).sort();
  }

  text(path) {
    const b = this.bytes.get(path);
    if (!b) {
      // a file left out by wanted fails loudly instead of looking missing
      if (this.sizes.has(path) && isText(path) && !this.wanted(path)) throw new Error(`${path}: the file was not read`);
      return null;
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch (e) {
      throw new DataError(`${where(path)}: the file is not in UTF-8 encoding; save it as UTF-8`, path);
    }
  }

  /* A YAML file, or def if the file is missing or empty. */
  yaml(path, def = null) {
    if (!this.parsed.has(path)) {
      const t = this.text(path);
      let v = null;
      if (t !== null) {
        try {
          v = yamlLoad(t, YAML_OPTIONS);
        } catch (e) {
          // a file with only comments or spaces is empty, not broken
          if (!/input is empty/.test(e.reason || '')) {
            const m = e.mark;
            const place = m ? where(path, m.line + 1, m.column + 1) : where(path);
            throw new DataError(`${place}: ${yamlReason(e)}`, path);
          }
        }
      }
      this.parsed.set(path, v);
    }
    const v = this.parsed.get(path);
    return truthy(v) ? v : def;
  }

  /* A JSON file; a broken or missing one raises DataError with the place. */
  json(path) {
    const t = this.text(path);
    if (t === null) throw new DataError(`${where(path)}: the file is not there`, path);
    try {
      return JSON.parse(t);
    } catch (e) {
      const { at, reason } = jsonError(t, e.message);
      if (at === null) throw new DataError(`${where(path)}: ${reason}`, path);
      const before = t.slice(0, at).split('\n');
      throw new DataError(`${where(path, before.length, before[before.length - 1].length + 1)}: ${reason}`, path);
    }
  }

  /* The length of a recording in seconds; 0 when it has none or was not read. */
  duration(path) {
    const s = this.seconds.get(path);
    return s > 0 ? s : 0;
  }
}

/* What files has read, minus module id's files: earlier for load() when that module is to be read anew. */
export function readWithout(files, id) {
  const own = p => p.startsWith(id + '/');
  return {
    bytes: new Map([...files.bytes].filter(([p]) => !own(p))),
    seconds: new Map([...files.seconds].filter(([p]) => !own(p))),
  };
}

/* Parse every YAML and interface JSON among paths, also those no game reads: a broken one raises DataError.
   The module manager and the packer refuse a module with such a file. */
export function readTexts(files, paths) {
  for (const p of paths) {
    if (isYaml(p)) files.yaml(p);
    else if (isText(p)) files.json(p);
  }
}

// files read at the same time: a voices module has thousands, and all at once overwhelm the browser and Node
const READS = 32;

/* fn(item) for every item, at most n (at least 1) running at a time; rejects with the first error, and no item is
   started after it. */
export async function inTurns(items, n, fn) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, n), items.length) }, worker));
}

/* Read what the build needs from a store. wanted(path) picks the files (the page reads only the open game); list is
   store.list() if already known; earlier (a Files or {bytes, seconds}) is reused for paths still in the list. */
export async function load(store, wanted = () => true, list = null, earlier = null) {
  list ??= await store.list();
  const sizes = new Map(list.map(f => [f.path, f.size]));
  const kept = map => [...(earlier ? earlier[map] : [])].filter(([p]) => sizes.has(p));
  const bytes = new Map(kept('bytes'));
  // a recording whose length could not be read (0) is read again
  const seconds = new Map(kept('seconds').filter(([, s]) => s > 0));
  await inTurns(list.filter(f => wanted(f.path) && !bytes.has(f.path) && !seconds.has(f.path)), READS, async f => {
    if (isText(f.path)) {
      bytes.set(f.path, await store.read(f.path));
    } else if (isVoice(f.path)) {
      const known = store.known ? store.known(f) : undefined;
      const s = known !== undefined ? known : await audioSeconds(f.path, f.size, (a, b) => store.read(f.path, a, b));
      // an unreadable file (null) is not remembered, so it is tried again at the next load
      if (known === undefined && s !== null && store.remember) store.remember(f, s);
      seconds.set(f.path, s ?? 0);
    }
  });
  if (store.save) store.save(list.filter(f => isVoice(f.path)));
  return new Files(sizes, bytes, seconds, wanted);
}
