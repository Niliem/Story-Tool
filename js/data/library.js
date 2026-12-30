/* Module files the user added, kept in this site's OPFS (folder "modules") as <id>.storymod, one per module ID.
   Where the browser can move files, a file is written as .part and moved into place when whole; elsewhere in place.
   An interrupted write may leave a .part or an empty .storymod: neither is listed, and a stale .part is removed. */
const DIR = 'modules';
const EXT = '.storymod';
const PART_EXT = '.part';
// a .part untouched this long is a leftover
const STALE_MS = 60 * 60 * 1000;

// Safari 18 and older keeps files but cannot write them from the page
export const canKeep = () => !!(globalThis.navigator && navigator.storage && navigator.storage.getDirectory
  && globalThis.FileSystemFileHandle && 'createWritable' in FileSystemFileHandle.prototype);

// Chrome, Firefox: the old file stays until the new one is whole
const canMove = () => 'move' in FileSystemFileHandle.prototype;

async function folder() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create: true });
}

const exists = (dir, name) => dir.getFileHandle(name).then(() => true, () => false);

/* [{id, file}] of every kept module file, {id, message} for one that cannot be read. One removed meanwhile by
   another tab is left out. */
export async function keptFiles() {
  if (!canKeep()) return [];
  const out = [];
  const dir = await folder();
  const stale = [];
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'file') continue;
    // another tab may be writing it: only a stale one is removed, one without a time stays; so is an empty .storymod
    // (written in place where the browser cannot move files), below
    if (name.endsWith(EXT + PART_EXT)) {
      const part = await h.getFile().catch(() => null);
      const time = part ? part.lastModified : NaN;
      if (Number.isFinite(time) && time > 0 && Date.now() - time > STALE_MS) stale.push(name);
      continue;
    }
    if (!name.endsWith(EXT)) continue;
    const id = name.slice(0, -EXT.length);
    let file;
    try {
      file = await h.getFile();
    } catch (e) {
      if (e.name !== 'NotFoundError') out.push({ id, message: e.message || String(e) });
      continue;
    }
    // empty: a write that never finished, removed once it is stale
    if (file.size > 0) out.push({ id, file });
    else if (Number.isFinite(file.lastModified) && file.lastModified > 0 && Date.now() - file.lastModified > STALE_MS) stale.push(name);
  }
  // not while the folder is being listed
  for (const name of stale) await dir.removeEntry(name).catch(() => {});
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// written in parts, to show progress
const PART = 8 * 1024 * 1024;

/* Keep a module file under its ID, replacing one of that ID; progress(fraction). */
export async function keep(id, blob, progress = () => {}) {
  if (!canKeep()) throw new Error('this browser cannot keep module files');
  // not awaited: Firefox asks the user, and saving must not hang on an unanswered prompt
  if (navigator.storage.persist) navigator.storage.persist().catch(() => false);
  const dir = await folder();
  const name = id + EXT;
  const moves = canMove();
  const target = moves ? name + PART_EXT : name;
  // on failure an existing file is kept as it was, a new one removed
  const existed = !moves && await exists(dir, name);
  const h = await dir.getFileHandle(target, { create: true });
  let w;
  try {
    w = await h.createWritable();
    for (let at = 0; at < blob.size; at += PART) {
      await w.write(blob.slice(at, at + PART));
      progress(Math.min(1, (at + PART) / blob.size));
    }
    await w.close();
    w = null;
    if (moves) await moveInto(dir, h, name);
  } catch (e) {
    if (w) await w.abort().catch(() => {});
    // the old file is gone and moveInto has already taken away what it wrote
    if (e instanceof NotInPlaceError) throw e;
    if (moves || !existed) await dir.removeEntry(target).catch(() => {});
    throw e;
  }
}

/* The old module file was removed but the new one could not take its place: the module is not kept, so the
   module list must be read again. */
export class NotInPlaceError extends Error {}

/* Move the written file over the module file; if the browser will not overwrite, remove the old one first, and if the
   move still fails, copy the bytes instead. */
async function moveInto(dir, h, name) {
  try {
    await h.move(dir, name);
  } catch (e) {
    if (!await exists(dir, name)) throw e;
    await dir.removeEntry(name);
    try {
      await h.move(dir, name);
    } catch (e2) {
      await copyInto(dir, h, name, e2);
    }
  }
}

/* Copy the .part into the module file and remove the .part. On failure the old version is already gone: both are
   removed and NotInPlaceError raised. */
async function copyInto(dir, h, name, cause) {
  let w = null;
  try {
    const file = await h.getFile();
    const to = await dir.getFileHandle(name, { create: true });
    w = await to.createWritable();
    for (let at = 0; at < file.size; at += PART) await w.write(file.slice(at, at + PART));
    await w.close();
    w = null;
  } catch (e) {
    if (w) await w.abort().catch(() => {});
    await dir.removeEntry(name).catch(() => {});
    await dir.removeEntry(name + PART_EXT).catch(() => {});
    throw new NotInPlaceError(`the module file ${name} could not be put in place, and its old version was removed: ${cause.message}`, { cause });
  }
  await dir.removeEntry(name + PART_EXT).catch(() => {});
}

/* Remove a kept module file and any .part left of it. */
export async function forget(id) {
  if (!canKeep()) return;
  const dir = await folder();
  for (const name of [id + EXT, id + EXT + PART_EXT]) {
    await dir.removeEntry(name).catch(e => {
      if (e.name !== 'NotFoundError') throw e;
    });
  }
}
