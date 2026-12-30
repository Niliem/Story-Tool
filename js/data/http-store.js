/* Module folders read through the local server: api/files lists them (path, size, mtime), data/<path> serves a file,
   a part of it with Range. Voice lengths are remembered in localStorage by size and mtime, so a load reads only new
   or changed recordings. */

/* data/<path> with each segment encoded (a space, #, ?): the one rule for these addresses, media included. */
export const folderUrl = path => 'data/' + path.split('/').map(encodeURIComponent).join('/');
const DURATIONS = 'story-tool.durations';
// {path: [size, mtime, seconds]}
let durations = null;

function remembered() {
  if (!durations) {
    try {
      durations = tidyDurations(JSON.parse(localStorage.getItem(DURATIONS) || '{}'));
    } catch (e) {
      durations = {};
    }
  }
  return durations;
}

/* Only entries of the shape written here ([size, mtime, seconds]) are kept, so a bad stored value cannot stop loading. */
export function tidyDurations(v) {
  const out = Object.create(null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [path, x] of Object.entries(v)) {
    if (Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) out[path] = x;
  }
  return out;
}

export function httpStore() {
  return {
    async list() {
      const res = await fetch('api/files', { cache: 'no-store' });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    async read(path, start, end) {
      // a Range ending before it starts would bring the whole file
      if (start !== undefined && end <= start) return new Uint8Array(0);
      const headers = start === undefined ? {} : { Range: `bytes=${start}-${end - 1}` };
      // revalidate by ETag: an unchanged file is not sent again
      const res = await fetch(folderUrl(path), { cache: 'no-cache', headers });
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    known(f) {
      const v = remembered()[f.path];
      return v && f.mtime && v[0] === f.size && v[1] === f.mtime ? v[2] : undefined;
    },
    remember(f, seconds) {
      if (f.mtime) remembered()[f.path] = [f.size, f.mtime, seconds];
    },
    /* Keep the lengths of the recordings in list, forget the rest. */
    save(list) {
      const all = remembered();
      const now = Object.fromEntries(list.filter(f => all[f.path]).map(f => [f.path, all[f.path]]));
      durations = now;
      try {
        localStorage.setItem(DURATIONS, JSON.stringify(now));
      } catch (e) {
        // no storage: the lengths are read again next time
      }
    },
  };
}
