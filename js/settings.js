/* Settings panel: party position, route, roster, known names, fate tokens, watched scenes, progress file, reset;
   shared by all games: language, sound, display, module manager (modules.js). */
import { I18N, T, langName } from './i18n.js';
import { media, $, el, html, cssUrl, keepFocus, chooser } from './util.js';
import { isBusy, isOpen, setLayer } from './layers.js';
import { app, L, save, resetGame, forgetSeen, who, shortName, exportProgress, importProgress } from './state.js';
import { announce } from './notice.js';
import { renderAll, toggleRail } from './gallery.js';
import { revealedBy } from './player/prepare.js';
import { renderModules } from './modules.js';
import { actions } from './actions.js';

/* Hero portrait for the party buttons: the head cropped on the fly from the full-length art by its `icon` (no separate
   images). */
function face(node, id) {
  const sprite = who(id).sprite, icon = who(id).icon, size = 64;
  const letter = () => {
    node.classList.add('noart');
    node.textContent = shortName(id).slice(0, 1);
  };
  if (!sprite || !icon) {
    letter();
    return;
  }
  const img = new Image();
  // art that does not load: the letter, as without art
  img.onerror = letter;
  img.onload = () => {
    const side = icon.size * img.naturalHeight, k = size / side;
    node.style.backgroundImage = `url('${cssUrl(media(sprite))}')`;
    node.style.backgroundSize = `${img.naturalWidth * k}px auto`;
    const x = -(icon.x * img.naturalWidth - side / 2) * k;
    const y = -(icon.y * img.naturalHeight - side / 2) * k;
    node.style.backgroundPosition = `${x}px ${y}px`;
  };
  img.src = media(sprite);
}

/* Pick one of several. key names the buttons (key:value), so the keyboard stays on the pressed one when the panel is
   drawn again; label names the group for screen readers (the section heading). */
function seg(options, value, onPick, key, label) {
  const d = el('div', 'seg');
  d.setAttribute('role', 'group');
  d.setAttribute('aria-label', label);
  // the names come from modules (routes, languages): shown as text, never as markup
  for (const [v, text] of options) {
    const b = el('button', '');
    b.textContent = text;
    b.dataset.key = key + ':' + v;
    b.setAttribute('aria-pressed', String(v === value));
    b.onclick = () => onPick(v);
    d.append(b);
  }
  return d;
}

/* A 'yes / no' switch; key as in seg(). */
function toggle(value, onChange, label, key) {
  const b = el('button', 'switch');
  b.dataset.key = key;
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', String(!!value));
  b.setAttribute('aria-label', plain(label));
  b.onclick = () => onChange(!value);
  return b;
}

let body = null;

/* An interface string as plain text, without the markup it may hold: for a label or for what a screen reader is
   told. */
const plain = text => String(text).replace(/<[^<>]*>/g, '');

/* A section of the panel: heading and hint are interface strings (T(), markup allowed); no hint, no hint line. */
function section(title, hint) {
  return place(html('h3', '', title), hint ? html('p', 'hint', hint) : null);
}

/* A section whose heading and hint come from a module: shown as text. */
function textSection(title, hint) {
  return place(el('h3', '', title), hint ? el('p', 'hint', hint) : null);
}

function place(head, hint) {
  const s = el('section', 'set');
  s.append(head);
  if (hint) s.append(hint);
  body.append(s);
  return s;
}

/* A heading above several sections (this game, all games): shown as text. */
function group(title, hint) {
  const g = el('div', 'set-group');
  g.append(el('b', '', title), el('span', '', hint));
  body.append(g);
}

function redo() {
  save();
  renderDrawer();
  renderAll();
}

function whereWeAre() {
  const missions = app.missions;
  if (!app.data.scenes.length) section(T('set.noscenes'), T('set.noscenes.h', app.game.id));
  if (!missions.length) return;
  const s = section(T('set.where'), T('set.where.h'));
  const sel = el('select', 'field');
  sel.dataset.key = 'mission';
  // the heading is not a <label>: name the list by it
  sel.setAttribute('aria-label', plain(T('set.where')));
  let current = null, og = null;
  // missions grouped by part, each by its heading inside the part
  const byId = Object.fromEntries(app.data.missions.map(x => [x.id, x]));
  for (const m of missions) {
    const mission = byId[m] || {}, part = app.part[mission.part] || app.parts[0];
    if (part !== current) {
      og = el('optgroup');
      og.label = part.name;
      sel.append(og);
      current = part;
    }
    // a mission without a title in this language is shown by its code
    const o = el('option', '', mission.heading || app.missionName[m] || String(m));
    o.value = m;
    o.selected = m === app.S.mission;
    og.append(o);
  }
  sel.onchange = () => {
    app.S.mission = sel.value;
    redo();
  };
  s.append(sel);
}

function route() {
  if (!app.routes.length) return;
  const R = app.game.routes;
  const heading = L(R.title) || T('set.route');
  const s = textSection(heading, L(R.hint));
  const options = [['', L(R.none) || T('set.route.none')], ...app.routes.map(r => [r.id, r.name])];
  s.append(seg(options, app.S.route, v => {
    app.S.route = v;
    redo();
  }, 'route', heading));
}

function party() {
  if (!app.party.length) return;
  const s = section(T('set.party'), T('set.party.h'));
  const grid = el('div', 'party'), note = el('div', 'note-box');
  const max = app.data.party.max;
  const count = () => {
    const n = app.party.filter(x => app.S.party[x]).length;
    const over = !!max && n > max;
    note.className = 'note-box' + (over ? ' warn' : '');
    note.textContent = (max ? T('set.party.n', n, max) : T('set.party.count', n)) + (over ? T('set.party.max', max) : '');
  };
  for (const c of app.party) {
    const companion = app.data.party.companions.includes(c);
    const b = el('button', 'pc');
    b.dataset.key = 'party:' + c;
    b.append(el('span', 'pc-face'), el('span', '', shortName(c)));
    b.style.setProperty('--c', who(c).color);
    b.title = shortName(c) + (companion ? T('set.party.comp') : '');
    // aria-pressed says whether the character is in the party
    b.setAttribute('aria-label', b.title);
    const sync = () => {
      b.setAttribute('aria-pressed', String(!!app.S.party[c]));
    };
    face(b.firstChild, c);
    sync();
    b.onclick = () => {
      app.S.party[c] = !app.S.party[c];
      save();
      sync();
      count();
    };
    grid.append(b);
  }
  count();
  s.append(grid, note);
}

function knownNames() {
  const list = app.data.hidden_names;
  if (!list.length) return;
  const s = section(T('set.names'), T('set.names.h')), rows = el('div', 'rowset');
  for (const k of list) {
    const c = k.speaker, by = revealedBy(app.data, app.lineScene, c, app.S, '');
    const hint = by ? T('set.names.by', by) : T('set.names.alias', k.alias);
    const r = el('div', 'row'), box = el('div', 'who'), dot = el('i'), names = el('div');
    dot.style.setProperty('--c', who(c).color);
    names.append(el('b', '', shortName(c)), html('small', '', hint));
    box.append(dot, names);
    r.append(box);
    const change = v => {
      app.S.known_names[c] = v;
      redo();
    };
    const b = toggle(app.S.known_names[c] || !!by, change, T.text('set.names.aria', shortName(c)), 'names:' + c);
    if (by) {
      b.disabled = true;
      b.title = T.text('set.names.lock', by);
    }
    r.append(b);
    rows.append(r);
  }
  s.append(rows);
}

function fates() {
  if (!app.fates.length) return;
  const s = section(T('set.fates'), T('set.fates.h'));
  for (const g of app.fates) {
    const row = el('div', 'fates'), colors = node => {
      if (g.text) node.style.setProperty('--fc', g.text);
      if (g.fill) node.style.setProperty('--fb', g.fill);
      return node;
    };
    for (const x of g.letters) {
      const k = g.id + ':' + x, b = colors(el('button', 'fate', x));
      b.dataset.key = 'fate:' + k;
      b.setAttribute('aria-pressed', String(!!app.S.fates[k]));
      b.setAttribute('aria-label', T.text('set.fates.aria', x, g.token));
      b.onclick = () => {
        if (app.S.fates[k]) delete app.S.fates[k];
        else app.S.fates[k] = true;
        save();
        b.setAttribute('aria-pressed', String(!!app.S.fates[k]));
        // the scenes that need or forbid the token change their look
        renderAll();
      };
      row.append(b);
    }
    s.append(colors(el('div', 'fate-h', g.name)), row);
  }
}

function seen() {
  const S = app.S, n = Object.keys(S.seen).length, s = section(T('set.seen'), T('set.seen.h'));
  const b = html('button', 'ghost', T('set.seen.reset'));
  b.dataset.key = 'seen';
  b.disabled = !n;
  b.onclick = () => {
    if (!confirm(T('set.seen.confirm', n))) return;
    // also the marks of scenes the game does not have
    forgetSeen();
    redo();
  };
  s.append(html('p', 'hint', T('set.seen.n', n, app.data.scenes.length)), b);
}

function progressFile() {
  const s = section(T('set.file'), T('set.file.h', L(app.game.title)));
  const row = el('div', 'btn-row'), saveBtn = html('button', 'ghost', T('set.file.save'));
  const loadBtn = html('button', 'ghost', T('set.file.load'));
  saveBtn.dataset.key = 'file:save';
  loadBtn.dataset.key = 'file:load';
  const input = el('input');
  // the message is an interface string with the file name and game title escaped in it
  const msg = html('p', 'set-msg', app.progressMsg);
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  msg.setAttribute('role', 'status');
  app.progressMsg = '';
  saveBtn.onclick = () => {
    exportProgress();
    // drop the color of an earlier error
    msg.classList.remove('err');
    msg.textContent = T('set.file.saved');
  };
  chooser(input);
  loadBtn.onclick = () => input.click();
  input.onchange = async () => {
    const f = input.files[0];
    if (!f || isBusy()) {
      // so the same file can be picked again
      input.value = '';
      return;
    }
    try {
      let data;
      try {
        data = JSON.parse(await f.text());
      } catch (e) {
        throw new Error(T('file.bad'));
      }
      // modules may have started changing while the file was read
      if (isBusy()) {
        input.value = '';
        return;
      }
      const lang = I18N.lang;
      importProgress(data);
      const relang = app.S.lang !== lang && app.langs.includes(app.S.lang);
      // so the message is in the file's language
      if (relang) I18N.set(app.S.lang);
      app.progressMsg = T('set.file.loaded', f.name, L(app.game.title));
      // a screen reader may pass by a message drawn with the panel: announce it too
      announce(plain(T.text('set.file.loaded', f.name, L(app.game.title))));
      if (relang) {
        save();
        actions.switchLang(app.progressMsg);
      } else {
        redo();
      }
    } catch (e) {
      msg.textContent = T.text('set.file.fail', e.message);
      msg.classList.add('err');
    }
    input.value = '';
  };
  row.append(saveBtn, loadBtn, input);
  s.append(row, msg);
}

function reset() {
  const s = section(T('set.reset'), T('set.reset.h', L(app.game.title)));
  const b = html('button', 'ghost', T('set.reset.btn'));
  b.dataset.key = 'reset';
  b.onclick = () => {
    if (!confirm(T.text('set.reset.confirm', L(app.game.title)))) return;
    resetGame();
    redo();
  };
  s.append(b);
}

function language() {
  // the interface, lines and voice-over
  const s = section(T('lang.label'), T('set.lang.h'));
  const options = app.langs.map(l => [l, langName(l)]);
  s.append(seg(options, I18N.lang, v => {
    // not while the game is being built again: the language would be drawn over the old data
    if (v === I18N.lang || isBusy()) return;
    app.S.lang = v;
    save();
    actions.switchLang();
  }, 'lang', T('lang.label')));
}

function sound() {
  const s = section(T('set.sound'), T('set.sound.h')), rows = el('div', 'rowset');
  for (const [k, label] of [['volVoice', T('set.vol.voice')], ['volFx', T('set.vol.fx')]]) {
    const r = html('label', 'row', `<div class="who"><b>${label}</b></div>`), input = el('input');
    input.type = 'range';
    input.min = 0;
    input.max = 100;
    input.value = app.S[k];
    input.className = 'range';
    // so the keyboard stays on the slider when the panel is drawn again
    input.dataset.key = 'vol:' + k;
    input.oninput = () => {
      app.S[k] = +input.value;
      save();
    };
    r.append(input);
    rows.append(r);
  }
  s.append(rows);
}

function display() {
  const s = section(T('set.show')), rows = el('div', 'rowset');
  for (const k of ['hideLocked', 'autoplay', 'showStats']) {
    const label = T('set.' + k);
    const hint = T('set.' + k + '.h');
    const r = html('div', 'row', `<div class="who"><div><b>${label}</b><small id="hint-${k}">${hint}</small></div></div>`);
    const change = v => {
      app.S[k] = v;
      redo();
    };
    const sw = toggle(app.S[k], change, label, 'display:' + k);
    // the hint under the label is read with the switch
    sw.setAttribute('aria-describedby', 'hint-' + k);
    r.append(sw);
    rows.append(r);
  }
  s.append(rows);
}

function modules() {
  renderModules(section(T('mod.title'), T('mod.h')), app.sources);
}

function renderDrawer() {
  // a setting changed by keyboard keeps the keyboard on it
  keepFocus($('#drawerBody'), drawDrawer);
}

function drawDrawer() {
  body = $('#drawerBody');
  body.innerHTML = '';
  const campaign = () => group(T.text('set.campaign', L(app.game.title)), T('set.campaign.sub'));
  const general = () => group(T('set.general'), T('set.general.sub'));
  // a section that cannot be drawn (odd data in a module) leaves the others, the module manager above all
  for (const part of [campaign, whereWeAre, route, party, knownNames, fates, seen, progressFile, reset, general, language, sound, display, modules]) {
    try {
      part();
    } catch (e) {
      console.error(e);
    }
  }
}

// the panel was not drawn again while a file was being chosen; its buttons read app.S when pressed, not when drawn,
// so a press on a panel left from before (another tab's progress taken meanwhile) still lands in the stored progress
let stale = false;
// the chooser closed without a pick: nothing else draws the panel (cancel does not bubble: caught on its way down)
document.addEventListener('cancel', e => {
  if (stale && e.target.matches && e.target.matches('input[type=file]')) redrawDrawer();
}, true);

/* Draw the open panel again: its values changed elsewhere (another tab stored the progress). */
export function redrawDrawer() {
  if (!isOpen('drawer')) return;
  const box = $('#drawerBody'), held = document.activeElement;
  // a file is being chosen: the panel is left for the pick to land in, and drawn once the chooser is closed
  if (box.querySelector('input[data-choosing]')) {
    stale = true;
    return;
  }
  stale = false;
  // what the panel was telling stays told: the module report and the messages under the buttons
  const report = box.querySelector('.mod-report');
  const place = report ? [...report.parentNode.children].indexOf(report) : -1;
  const messages = () => [...box.querySelectorAll('.set-msg')].filter(x => !x.closest('.mod-report'));
  const told = messages().map(x => ({ markup: x.innerHTML, cls: x.className }));
  // the keyboard on the report (its details) has no data-key to come back by
  const onReport = !!report && report.contains(held);
  renderDrawer();
  const list = box.querySelector('.mod-list');
  if (report && list) list.parentNode.insertBefore(report, list.parentNode.children[place] || null);
  if (onReport && report.isConnected) held.focus({ preventScroll: true });
  for (const [k, x] of messages().entries()) {
    if (!told[k] || !told[k].markup || x.innerHTML) continue;
    x.innerHTML = told[k].markup;
    x.className = told[k].cls;
  }
}

export function toggleDrawer(open) {
  if (open) toggleRail(false);
  const was = isOpen('drawer');
  setLayer('drawer', open);
  if (open) {
    renderDrawer();
    $('#closeSettings').focus();
  } else if (was) {
    $('#openSettings').focus();
  }
}
