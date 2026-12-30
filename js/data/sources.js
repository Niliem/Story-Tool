/* Module folders (from the local server) and module files (kept in the browser) as one store for the build.
   Each picture and recording gets one address: data/<path> for a folder, an archive slice for a module file. */
import { load, DataError, readTexts, readWithout } from './files.js';
import { Modules } from './module-set.js';
import { isMap, nameList } from './values.js';
import { checkAll } from './check.js';
import { openArchive } from './archive.js';
import { ZipError } from './zip.js';
import { keptFiles } from './library.js';
import { folderUrl } from './http-store.js';

/* The module of a path: its first folder, or '' for a path outside any module folder. */
const topOf = path => path.slice(0, Math.max(0, path.indexOf('/')));

export class RefusedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RefusedError';
  }
}

/* One source from module folders (folder: {store, list} or null) and opened module files: {store, url(path), folder,
   archives (the ones used), folders (Set of folder IDs), shadowed (module file IDs hidden by a folder)}. */
export function combine(folder, archives) {
  // a file in no folder belongs to no module
  const folders = new Set((folder ? folder.list : []).map(f => topOf(f.path)).filter(Boolean));
  const used = archives.filter(a => !folders.has(a.id));
  const byId = new Map(used.map(a => [a.id, a]));
  const owner = path => byId.get(topOf(path));
  return {
    folder,
    folders,
    archives: used,
    shadowed: archives.filter(a => folders.has(a.id)).map(a => a.id),
    store: {
      async list() {
        const own = [];
        for (const a of used) own.push(...await a.store.list());
        return [...(folder ? folder.list : []), ...own];
      },
      async read(path, start, end) {
        const a = owner(path);
        return a ? a.store.read(path, start, end) : folder.store.read(path, start, end);
      },
      // only module folders remember recording lengths; a module file is local and quick to read
      known(f) {
        return !owner(f.path) && folder && folder.store.known ? folder.store.known(f) : undefined;
      },
      remember(f, seconds) {
        if (!owner(f.path) && folder && folder.store.remember) folder.store.remember(f, seconds);
      },
      save(list) {
        if (folder && folder.store.save) folder.store.save(list.filter(f => !owner(f.path)));
      },
    },
    url(path) {
      const a = owner(path);
      return a ? a.url(path) : folderUrl(path);
    },
  };
}

/* Module folders from folderStore (null on the site) and every kept module file; one that cannot be opened is listed
   in broken: {id, message}. */
export async function openModules(folderStore) {
  let folder = null;
  if (folderStore) {
    try {
      folder = { store: folderStore, list: await folderStore.list() };
    } catch (e) {
      // the server stopped or failed: go on with module files only
      console.warn('the module folders cannot be read from the local server:', e.message);
    }
  }
  const archives = [];
  const broken = [];
  // the browser may refuse its storage (a private window): the module folders still work, adding is not possible
  let kept = [];
  let stored = true;
  try {
    kept = await keptFiles();
  } catch (e) {
    console.warn('module files cannot be kept in this browser:', e.message);
    stored = false;
  }
  for (const k of kept) {
    // the stored file itself could not be read
    if (k.message) {
      broken.push({ id: k.id, message: k.message });
      continue;
    }
    try {
      archives.push(await openArchive(k.file));
    } catch (e) {
      broken.push({ id: k.id, message: e.message });
    }
  }
  return { ...combine(folder, archives), broken, stored };
}

/* Problems of the games a module touches (its game, or every game for core and ui modules) and of what the games
   share: {found: Set of "game: kind: problem" and "modules: kind: problem", broken: DataErrors}. */
function problems(files, id) {
  const mods = new Modules(files);
  let m;
  let all;
  try {
    m = mods.modules()[id];
    all = mods.games();
  } catch (e) {
    // a module.yaml that cannot be read: no game can be told from the modules
    if (!(e instanceof DataError)) throw e;
    return { found: new Set(), broken: [e] };
  }
  const games = m && ['game', 'lang', 'voices'].includes(m.kind) && m.game ? [m.game] : Object.keys(all);
  const found = new Set();
  const r = checkAll(files, games.filter(x => x in all));
  const add = (who, kinds) => {
    for (const [kind, items] of Object.entries(kinds)) {
      for (const x of items) found.add(`${who}: ${kind}: ${x}`);
    }
  };
  // what the games share, once and not once per game
  add('modules', r.modules || {});
  for (const [g, v] of Object.entries(r.games)) {
    // what the build left out and no check names too, as node tools/check.mjs lists it
    if (!v.error) add(g, { ...v.out, 'build warnings': v.warnings });
  }
  return { found, broken: r.broken };
}

/* Try an opened module file before adding it, against current (from openModules). A damaged file, an unreadable file
   of the module or a module folder of the same ID raise RefusedError. Otherwise {archive, replaces (its ID if a module
   file of that ID is there, else null), needs (required modules missing), warnings (new problems in the games, for
   authors), files (pass as earlier to the next call, to skip rereading)}. The caller closes the archive. */
export async function examine(archive, current, { earlier = null, progress = () => {} } = {}) {
  const id = archive.id;
  if (current.folders.has(id)) {
    throw new RefusedError(`module ${id} is already a folder in data/; a module folder cannot be replaced from the page`);
  }
  // a download cut short or a bad disk: refused before it is kept
  try {
    await archive.verify(progress);
  } catch (e) {
    if (!(e instanceof ZipError)) throw e;
    throw new RefusedError(e.message);
  }
  const others = current.archives.filter(a => a.id !== id);
  // earlier may hold another file of the same module
  const before = await load(combine(current.folder, others).store, () => true, null, earlier && readWithout(earlier, id));
  const after = await load(combine(current.folder, [...others, archive]).store, () => true, null, readWithout(before, id));
  const mods = new Modules(after);
  // its own module.yaml, read by itself: a broken module.yaml of another module is not this module's doing
  let own;
  try {
    own = after.yaml(`${id}/module.yaml`, {});
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    throw new RefusedError(e.message);
  }
  if (!isMap(own) || typeof own.kind !== 'string' || !own.kind) {
    throw new RefusedError(`${id}/module.yaml has no kind: the app does not know what the module is`);
  }
  // as the packer asks: every text of the module must parse, also those no game reads
  try {
    readTexts(after, after.walk(id));
  } catch (e) {
    if (!(e instanceof DataError)) throw e;
    throw new RefusedError(e.message);
  }
  const was = problems(before, id);
  const old = was.found;
  // unreadable before too: not this module's doing
  const oldBroken = new Set(was.broken.map(e => e.message));
  const now = problems(after, id);
  const mine = now.broken.find(e => e.path && e.path.startsWith(id + '/'));
  if (mine) throw new RefusedError(mine.message);
  const warnings = [...now.broken.map(e => e.message).filter(x => !oldBroken.has(x)), ...[...now.found].filter(x => !old.has(x))];
  // told to the user, apart from the warnings for authors
  let needs;
  try {
    needs = mods.missingRequires([id]).map(([, r]) => r);
  } catch (e) {
    // another module's module.yaml cannot be read: the required modules are looked for by their folders
    if (!(e instanceof DataError)) throw e;
    needs = nameList(own.requires).filter(r => !after.has(`${r}/module.yaml`));
  }
  const replaces = current.archives.some(a => a.id === id) || (current.broken || []).some(b => b.id === id);
  return { archive, replaces: replaces ? id : null, needs, warnings, files: after };
}
