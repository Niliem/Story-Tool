/* Module manager, in the settings panel and on the first screen. Module folders cannot be removed from the page.
   A change rebuilds the game in place (actions.rebuild), and the rebuild draws the report of what was added or
   refused. */
import { T, I18N, langName } from './i18n.js';
import { el, html, esc, focusIfFree, chooser } from './util.js';
import { busy, isBusy, whenIdle } from './layers.js';
import { examine, combine, RefusedError } from './data/sources.js';
import { openArchive } from './data/archive.js';
import { keep, forget, canKeep, NotInPlaceError } from './data/library.js';
import { readWithout } from './data/files.js';
import { status } from './data/status.js';
import { actions } from './actions.js';
import { notify, announce } from './notice.js';

// most notes shown for one module
const KEPT = 200;

/* The report of the changes made, until the rebuilds they started have drawn the manager.
     lines    what the changes did: [{file, id, replaced, warnings} | {file, refused} | {id, removed}]
     pending  rebuilds started by a change that have not drawn the manager yet
     focus    data-key of the control to focus once the change has redrawn the panel (the locked manager drops the
              keyboard) */
export const report = {
  lines: [],
  pending: 0,
  focus: '',

  /* A change made: its lines join those not shown yet (changes one after another add up), its rebuild shows them. */
  add(lines) {
    this.lines.push(...lines);
    this.pending++;
  },

  /* A rebuild is still to draw the report: a refused pick leaves its lines to that rebuild. */
  get waiting() {
    return this.pending > 0 && this.lines.length > 0;
  },

  /* The lines a drawing of the manager shows, or null. A rebuild a change started shows them, the last one once; any
     other drawing (a setting changed, the panel opened again) ends the report. */
  take() {
    if (this.pending === 0) {
      this.clear();
      return null;
    }
    this.pending--;
    const shown = [...this.lines];
    if (this.pending === 0) this.lines = [];
    return shown.length ? shown : null;
  },

  clear() {
    this.lines = [];
    this.pending = 0;
    this.focus = '';
  },
};

/* Focuses the control with this data-key (else the add button) once idle and after the panel is drawn (opening it
   focuses its close button); only if nothing has taken focus meanwhile. */
function focusLater(key) {
  whenIdle(() => setTimeout(() => focusIfFree(document, key, 'mod:add')));
}

/* Rebuilds the game (or opens one from the first screen); the rebuild shows the report with r. */
function reload(r) {
  report.add(r);
  actions.rebuild();
}

/* A rebuild ended with the settings panel closed: tell the report in a message now, not when the panel opens again,
   maybe much later. */
export function dropReport() {
  const lines = report.lines;
  report.clear();
  if (!lines.length) return;
  notify(spoken(reportBox(lines)));
}

const ICON = {
  trash: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 5.5h13M8 5.5V3.5h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5.5M11.5 8.5v5.5"/></svg>',
  folder: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5v10h15v-8h-8l-2-2z"/></svg>',
  file: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6.5l7-3.5 7 3.5v7l-7 3.5-7-3.5zM3 6.5l7 3.5 7-3.5M10 10v7"/></svg>',
};

function fileSize(n) {
  return n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB`;
}

/* Dependencies first: the core modules (universes), then the game modules, then the rest (languages, voices). */
const rank = a => {
  const kind = a && a.info ? a.info.kind : null;
  return kind === 'core' ? 0 : kind === 'game' ? 1 : 2;
};

/* Adds module files picked together. Each is examined with the rest of the pick, so its notes are about the set the
   user will have (not a game module without its texts). A file refused or not saved leaves the pick. Returns the
   report. */
export async function add(files, current, say) {
  // each file is opened once: {f, archive} or {f, error}
  const list = [];
  for (const f of files) {
    let archive = null;
    let error = null;
    try {
      archive = await openArchive(f);
    } catch (e) {
      error = e;
    }
    list.push({ f, archive, error });
  }
  try {
    return await addOpened(list, current, say);
  } finally {
    // whatever became of its file
    for (const x of list.filter(y => y.archive)) x.archive.close();
  }
}

/* The opened files of a pick with the same module picked twice left out: the last file of a module is added.
   Returns {kept: the files to go on with, in the order they are added; refused: the report lines of the others}. */
function oncePerModule(list) {
  const last = new Map(list.filter(x => x.archive).map(x => [x.archive.id, x]));
  const refused = list.filter(x => x.archive && last.get(x.archive.id) !== x).map(x => ({
    file: x.f.name, refused: `the same module ${x.archive.id} is picked twice; ${last.get(x.archive.id).f.name} is added`,
  }));
  const kept = list.filter(x => !x.archive || last.get(x.archive.id) === x);
  kept.sort((a, b) => rank(a.archive) - rank(b.archive));
  return { kept, refused };
}

/* The modules a file of the pick is tried against: the ones there are (current) without those lost meanwhile (gone)
   and those the rest of the pick replaces, and the rest of the pick itself (others). */
function sourcesFor(current, others, gone) {
  const stays = current.archives.filter(a => !gone.has(a.id));
  const used = [...stays.filter(a => !others.some(o => o.id === a.id)), ...others];
  // the kept files that cannot be opened go along: one of them may be what this file replaces
  const broken = (current.broken || []).filter(b => !gone.has(b.id));
  return { ...combine(current.folder, used), broken };
}

/* add() for the files as they were opened (list: [{f, archive, error}]); closing the archives is left to add(). */
async function addOpened(list, current, say) {
  const { kept, refused } = oncePerModule(list);
  const out = [...refused];
  // a module whose kept file was taken away while it was replaced: the storage changed, the game is built again
  let lost = false;
  const picked = kept.filter(x => x.archive).map(x => x.archive);
  // a note shared by several modules of the pick (a game that lacks something) is shown once, at the first of them
  const said = new Set();
  // the files read for the file before: the next one reads only what is new
  let earlier = null;
  // modules whose kept file was taken away while they were replaced: the files after them do not count on them
  const gone = new Set();
  for (const [i, { f, archive, error }] of kept.entries()) {
    // which file of the pick, when there are several
    const step = kept.length > 1 ? ' · ' + T('mod.of', i + 1, kept.length) : '';
    say(T.text('mod.checking', f.name) + step);
    const checking = part => say(T.text('mod.checking', f.name) + step, part);
    // the saving step as it is read out: without the percentage, which changes as the file is written
    const saving = T.text('mod.saving', f.name) + step;
    if (!archive) {
      out.push({ file: f.name, refused: error.message });
      continue;
    }
    const id = archive.id;
    const cur = sourcesFor(current, picked.filter(a => a.id !== id), gone);
    try {
      const r = await examine(archive, cur, { earlier, progress: checking });
      earlier = r.files;
      await keep(id, f, part => say(`${T.text('mod.saving', f.name)} ${Math.round(part * 100)}%${step}`, part, saving));
      const own = r.warnings.filter(x => !said.has(x));
      for (const x of own) said.add(x);
      out.push({
        file: f.name, id, replaced: !!r.replaces, needs: r.needs,
        warnings: own.slice(0, KEPT), more: Math.max(0, own.length - KEPT),
      });
    } catch (e) {
      if (!(e instanceof RefusedError)) console.error(e);
      out.push({ file: f.name, refused: e.message });
      if (e instanceof NotInPlaceError) {
        lost = true;
        gone.add(id);
      }
      // not added: the rest of the pick must not count on it
      picked.splice(picked.indexOf(archive), 1);
      // nor on what was read of it: the files of that module are read anew (the kept version, if there is one)
      if (earlier) earlier = readWithout(earlier, id);
    }
  }
  // rebuild if something was added or a module was lost while replaced (so the list shows what is kept); otherwise
  // renderModules shows the report in place
  if (lost || out.some(r => !r.refused)) reload(out);
  return out;
}

/* What an added module lacks, for the user; the check's notes for module authors are folded away. */
function notes(r) {
  const needs = (r.needs || []).map(x => `<p class="mod-need">${T('mod.needs', x)}</p>`).join('');
  const n = r.warnings.length + (r.more || 0);
  if (!n) return needs;
  const items = r.warnings.map(x => `<li>${esc(x)}</li>`);
  const more = r.more ? `<li>${T('mod.more', r.more)}</li>` : '';
  return `${needs}<details class="mod-details"><summary>${T('mod.details', n)}</summary><ul class="mod-notes">${items.join('')}${more}</ul></details>`;
}

/* Game title in the interface language, else in English, else any, else the game ID. */
function gameName(titles, g) {
  const t = titles[g] || {};
  return t[I18N.lang] || t.en || Object.values(t)[0] || g;
}

/* What works with the modules there are (data/status.js), in the interface language. */
function statusBox(current) {
  const lines = status(current.infos || {});
  if (!lines.length) return null;
  const titles = current.titles || {};
  const langs = list => list.map(langName).join(', ');
  const box = html('div', 'mod-status', `<p class="mod-status-h">${T('mod.s.title')}</p>`);
  for (const s of lines) {
    const args = (s.args || []).map(a => (Array.isArray(a) ? langs(a) : a));
    const text = s.game ? T(s.key, gameName(titles, s.game), ...args) : T(s.key, ...args);
    box.append(html('p', 'mod-s ' + s.level, text));
  }
  return box;
}

function reportBox(lines) {
  // read out by announce (notice.js) where it is put in: a live region made already filled is often not read
  const box = el('div', 'mod-report');
  for (const r of lines) {
    if (r.removed) {
      box.append(html('p', 'set-msg', T('mod.removed', r.id)));
    } else if (r.refused) {
      box.append(html('p', 'set-msg err', T('mod.refused', r.file, r.refused)));
    } else {
      const p = html('div', '', `<p class="set-msg">${T(r.replaced ? 'mod.replaced' : 'mod.added', r.id, r.file)}</p>${notes(r)}`);
      box.append(p);
    }
  }
  return box;
}

/* A report as a screen reader is told it: the shown lines, and of the folded notes only their summary. */
export function spoken(rep) {
  const parts = [...rep.querySelectorAll('.set-msg, .mod-need, summary')].map(x => x.textContent.trim()).filter(Boolean);
  // a line that ends with its own mark is not given a second one
  return parts.map(x => (/[.!?…:]$/.test(x) ? x : x + '.')).join(' ');
}

// order inside a group: the interface or the game first, then languages, then voices
const KIND_ORDER = { core: 0, game: 0, ui: 1, lang: 1, voices: 2 };

/* Every module the app knows: [{id, folder, about, note, removable, game, kind, lang}]. */
function rows(current) {
  const out = [];
  const infos = current.infos || {};
  // module.yaml may hold anything: only strings are used
  const text = v => (typeof v === 'string' ? v : '');
  const about = info => ({ about: text(info.about), game: text(info.game), kind: text(info.kind), lang: text(info.lang) });
  for (const id of current.folders) {
    if (infos[id] || (current.folder && current.folder.list.some(f => f.path === id + '/module.yaml'))) {
      out.push({ id, folder: true, ...about(infos[id] || {}), note: T('mod.folder') });
    }
  }
  for (const a of current.archives) {
    out.push({ id: a.id, ...about(infos[a.id] || a.info || {}), note: T('mod.file', fileSize(a.size)), removable: true });
  }
  for (const id of current.shadowed) out.push({ id, ...about(infos[id] || {}), note: T('mod.shadowed', id), warn: true, removable: true });
  // a module file that cannot be opened: nothing is known about it
  for (const b of current.broken) out.push({ id: b.id, game: null, kind: '', lang: '', note: T('mod.broken', b.message), warn: true, removable: true });
  return out;
}

/* Modules for all games, then each game by its name, then the ones that cannot be opened; KIND_ORDER inside a group. */
export function groups(current, list) {
  const titles = current.titles || {};
  const by = new Map();
  for (const m of list) {
    const key = m.game === null ? '~' : m.game;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(m);
  }
  const name = key => (key === '' ? T('mod.g.shared') : key === '~' ? T('mod.g.broken') : gameName(titles, key));
  const rankOf = key => (key === '' ? 0 : key === '~' ? 2 : 1);
  const order = m => KIND_ORDER[m.kind] ?? 3;
  return [...by.keys()]
    .sort((a, b) => rankOf(a) - rankOf(b) || name(a).localeCompare(name(b)))
    .map(key => ({
      name: name(key),
      items: by.get(key).sort((a, b) => order(a) - order(b) || a.lang.localeCompare(b.lang) || a.id.localeCompare(b.id)),
    }));
}

/* One module in the list; a module file has a bin button that removes it. */
function renderRow(list, current, m) {
  const about = m.about ? `<small>${esc(m.about)}</small>` : '';
  const r = html('div', 'row mod' + (m.warn ? ' warn' : ''), `<div class="who"><span class="mod-ic" title="${esc(m.folder ? T('mod.folder.t') : T('mod.file.t'))}">${ICON[m.folder ? 'folder' : 'file']}</span>`
    + `<div><b>${esc(m.id)}</b>${about}<small class="mod-note">${m.note}</small></div></div>`);
  if (m.removable) {
    const b = html('button', 'icon-btn mod-del', ICON.trash);
    b.dataset.key = 'mod:del:' + m.id;
    b.setAttribute('aria-label', T.text('mod.remove.aria', m.id));
    b.title = T.text('mod.remove.aria', m.id);
    // the modules there are that name this one in requires
    const needs = Object.values(current.infos || {}).filter(x => x.id !== m.id && (x.requires || []).includes(m.id)).map(x => x.id);
    b.onclick = async () => {
      // a rebuild or an add is running
      if (isBusy()) return;
      const ask = T.text('mod.remove.confirm', m.id) + (needs.length ? '\n' + T.text('mod.remove.needed', needs.sort().join(', ')) : '');
      if (!confirm(ask)) return;
      // the row goes away: the keyboard goes to the next bin button, or the one before, or the add button
      const bins = [...list.querySelectorAll('.mod-del')];
      const at = bins.indexOf(b);
      const near = bins[at + 1] || bins[at - 1];
      report.focus = near ? near.dataset.key : 'mod:add';
      b.disabled = true;
      busy(true);
      try {
        await forget(m.id);
      } catch (e) {
        // the file could not be taken away (another tab holds it, the storage refused): said, and the module stays
        console.error(e);
        notify(T.text('mod.remove.fail', m.id, e.message));
        b.disabled = false;
        report.focus = '';
        focusLater(b.dataset.key);
        return;
      } finally {
        busy(false);
      }
      reload([{ id: m.id, removed: true }]);
    };
    r.append(b);
  }
  list.append(r);
}

/* The manager inside a box (a settings panel section or the first screen); current: the modules there are
   (app.sources). */
export function renderModules(box, current) {
  const list = el('div', 'rowset mod-list');
  const all = current ? rows(current) : [];
  if (!all.length) list.append(html('p', 'hint', T('mod.none')));
  for (const g of all.length ? groups(current, all) : []) {
    list.append(el('p', 'mod-group', g.name));
    for (const m of g.items) renderRow(list, current, m);
  }
  const addBtn = html('button', 'ghost primary', T('mod.add'));
  addBtn.dataset.key = 'mod:add';
  const input = el('input');
  // not a live region: the manager is locked while it works (inert), and screen readers do not read what is locked.
  // What it says is read out by announce (notice.js), outside the lock
  const msg = el('p', 'set-msg');
  // while files are checked and saved: a line that moves (checking) or fills up (saving)
  const bar = el('progress', 'mod-progress');
  bar.hidden = true;
  input.type = 'file';
  input.accept = '.storymod,.zip';
  input.multiple = true;
  input.hidden = true;
  chooser(input);
  addBtn.onclick = () => input.click();
  input.onchange = async () => {
    // the color of an earlier failure does not stay on the progress of this pick
    msg.classList.remove('err');
    if (!input.files.length || isBusy()) {
      // so the same files can be picked again
      input.value = '';
      return;
    }
    addBtn.disabled = true;
    report.focus = 'mod:add';
    busy(true);
    // what was read out last: the same step with a new percentage is not read again
    let said = '';
    try {
      // heard: the step without the percentage the saving adds (a file name may hold " 10%" itself)
      const out = await add([...input.files], current, (text, part, heard = text) => {
        msg.textContent = text;
        if (heard !== said) announce(heard);
        said = heard;
        bar.hidden = false;
        if (part === undefined) bar.removeAttribute('value');
        else bar.value = part;
      });
      // every file was refused and no rebuild is pending: the report takes the place of the progress
      if (!out.some(r => !r.refused) && !report.waiting) {
        const old = box.querySelector('.mod-report');
        if (old) old.remove();
        const rep = reportBox(out);
        box.prepend(rep);
        announce(spoken(rep));
        msg.textContent = '';
        bar.hidden = true;
        addBtn.disabled = false;
        report.focus = '';
        focusLater('mod:add');
      }
    } catch (e) {
      console.error(e);
      msg.textContent = e.message;
      msg.classList.add('err');
      announce(e.message);
      bar.hidden = true;
      addBtn.disabled = false;
      report.focus = '';
      focusLater('mod:add');
    } finally {
      busy(false);
    }
    input.value = '';
  };
  if (!canKeep() || !current || current.stored === false) {
    addBtn.disabled = true;
    // browsers keep files only for secure pages: on plain http the browser is not the cause
    msg.textContent = T(globalThis.isSecureContext === false ? 'mod.nosecure' : 'mod.nostore');
    msg.classList.add('err');
  }
  const shown = report.take();
  if (shown) {
    const rep = reportBox(shown);
    box.append(rep);
    announce(spoken(rep));
  }
  // the keyboard back after the change, once
  if (shown && report.focus) {
    focusLater(report.focus);
    report.focus = '';
  }
  const st = current && statusBox(current);
  if (st) box.append(st);
  box.append(list, addBtn, input, bar, msg);
  if (shown) requestAnimationFrame(() => box.scrollIntoView({ block: 'start' }));
}
