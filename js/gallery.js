/* Gallery: parts menu, 'Now at the table', scene cards, the 'when to show' hint, search, game list. */
import { I18N, T } from './i18n.js';
import { media, $, el, html, esc, cssUrl, keepFocus } from './util.js';
import { isOpen, setLayer } from './layers.js';
import { app, L, save, partOf, locked, unmet, played } from './state.js';
import { actions } from './actions.js';
import { everyLine } from './data/values.js';

const HILLS = '<svg class="hills" viewBox="0 0 320 110" preserveAspectRatio="none" aria-hidden="true">'
  + '<path d="M0 110V70l40-34 34 26 46-52 44 46 30-22 50 44 36-26 40 30v68z"/>'
  + '<path d="M0 110V92l60-30 50 28 62-40 58 36 40-18 50 26v16z"/></svg>';

/* Card picture: the scene's figure or its first background. A <span>, as everything in the card: a button may hold
   only phrasing content (app.css shows them as blocks). */
function thumb(s, p) {
  const figure = s.card;
  const img = s.thumb;
  if (figure) {
    const owner = Object.values(app.data.speakers).find(x => x.sprite === figure);
    const t = el('span', 'thumb figure');
    t.style.setProperty('--c', owner ? owner.color : p.c);
    whenNear(t, () => t.style.setProperty('--figure', `url('${cssUrl(media(figure))}')`));
    return t;
  }
  if (img) {
    const t = el('span', 'thumb');
    whenNear(t, () => {
      t.style.backgroundImage = `url('${cssUrl(media(img))}')`;
    });
    return t;
  }
  return html('span', 'thumb ph', HILLS);
}

// about two rows of cards ahead
const NEAR = '600px';
// card picture → its show(), until shown
const waiting = new WeakMap();
let watcher = null;

/* Runs show() once t comes near the screen. Cards show the full background files (no derived thumbnails): hundreds of
   them at once would be about a hundred megabytes read when the game opens. */
function whenNear(t, show) {
  if (typeof IntersectionObserver === 'undefined') {
    show();
    return;
  }
  watcher ??= new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      watcher.unobserve(e.target);
      const fn = waiting.get(e.target);
      waiting.delete(e.target);
      if (fn) fn();
    }
    // the cards scroll inside the main column: "near" is measured from it
  }, { root: document.getElementById('main'), rootMargin: NEAR });
  waiting.set(t, show);
  watcher.observe(t);
}

/* Before the cards in box are drawn anew. */
function unwatch(box) {
  if (!watcher) return;
  for (const t of box.querySelectorAll('.thumb')) watcher.unobserve(t);
}

function card(s, big) {
  const S = app.S, p = partOf(s);
  // the card says what the party's branch plays
  s = played(s);
  const total = s.lines.length;
  const b = el('button', 'card' + (big ? ' big' : '') + (locked(s) ? ' locked' : unmet(s) ? ' unmet' : ''));
  // a scene of a mission part is named within its chapter; extras and flat parts show the whole title
  const title = big || (!p.extra && !p.flat) ? s.scene : s.title;
  b.style.setProperty('--c', p.c);
  b.dataset.id = s.id;
  // over the picture: the scene kind, its code, the watched mark, the play sign
  const pic = thumb(s, p);
  // the scene tag of campaign.yaml: its name in the language, otherwise its ID
  if (s.tag) {
    const tags = app.game.tags || {};
    const tag = Object.hasOwn(tags, s.tag) ? tags[s.tag] : {};
    const badge = el('span', 'tag', L(tag.name) || s.tag);
    if (tag.color) badge.style.setProperty('--t', tag.color);
    pic.append(badge);
  }
  pic.append(el('span', 'code', s.id));
  if (S.seen[s.id]) {
    const seen = el('span', 'seen', '✓');
    seen.title = T('card.seen');
    pic.append(seen);
  }
  const play = el('span', 'play', '▶');
  play.setAttribute('aria-hidden', 'true');
  pic.append(play);
  // under the picture: title, length, lines, voiced count (shown only with statistics on)
  const voice = s.voiced === 0 ? '' : s.voiced === total ? ' all' : ' some';
  const voicedText = s.voiced ? s.voiced + '/' + total : T('card.novoice');
  const voiced = html('span', 'voice' + voice, '<i></i>' + voicedText);
  voiced.title = T('card.voiced', s.voiced, total);
  const meta = el('span', 'card-meta');
  meta.append(el('span', '', s.dur), html('span', '', T('card.lines', total)), voiced);
  const body = el('span', 'card-body');
  body.append(el('span', 'card-title', title), meta);
  b.append(pic, body);
  // a scene without a length has no part for it: no empty ". ." in the label
  b.setAttribute('aria-label', [s.id, s.title, s.dur].filter(Boolean).join('. ') + (S.seen[s.id] ? T('card.seen.aria') : ''));
  // what the tooltip says to the eye: when to play, and why a dimmed card is dimmed
  const why = [
    s.cond ? T('card.when.aria') + s.cond : '',
    locked(s) && s.routes ? T('tip.routes') + s.routes.map(x => app.routeName[x] || x).join(', ') : '',
    locked(s) && !s.lines.length ? T('tip.nolines') : '',
    !locked(s) && unmet(s) ? T('tip.unmet') : '',
  ].filter(Boolean);
  // the parts are sentences: a full stop between them, not doubled after one already written
  if (why.length) b.setAttribute('aria-description', why.map((x, i) => (i < why.length - 1 && !/[.!?…]$/.test(x) ? x + '.' : x)).join(' '));
  b.onclick = () => actions.openScene(s);
  b.onmouseenter = () => showTip(s, b);
  b.onmouseleave = hideTip;
  b.onfocus = () => showTip(s, b);
  b.onblur = hideTip;
  // a touch screen has no hover: a long press shows the hint instead of the browser's menu (so does a right click)
  b.oncontextmenu = e => {
    e.preventDefault();
    showTip(s, b);
  };
  return b;
}

/* Fate tokens for the hint: each a letter in its group's color, filled when the party holds it. */
function tokenRow(label, keys) {
  const row = el('div', 'tip-tokens', T(label));
  for (const k of keys) {
    const [color, letter] = k.split(':');
    const g = app.fates.find(x => x.id === color);
    const tok = el('span', 'tok' + (app.S.fates[k] ? ' on' : ''), letter);
    if (g && g.text) tok.style.setProperty('--tok', g.text);
    if (g && g.fill) tok.style.setProperty('--tok-fill', g.fill);
    tok.title = g ? T.text('set.fates.aria', letter, g.token) : color;
    row.append(tok);
  }
  return row;
}

let tip = null, tipTimer = 0;

/* Whether the scene has anything for the hint: a "when" text, branches, tokens, or a reason it is dimmed. A scene
   without a "when" text in this language still shows the rest. */
const hasTip = s => !!s.cond || (Array.isArray(s.routes) && s.routes.length > 0) || !played(s).lines.length
  || (!!s.tokens && ['needs', 'any', 'none', 'gives'].some(k => s.tokens[k].length > 0)) || unmet(s);

function showTip(s, b) {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    if (!hasTip(s) || !b.isConnected) return;
    if (!tip) {
      tip = el('div', 'tip');
      tip.setAttribute('role', 'tooltip');
      document.body.append(tip);
    }
    const routes = Array.isArray(s.routes) && s.routes.length
      ? '<div class="tip-routes">' + T('tip.routes') + s.routes.map(x => esc(app.routeName[x] || x)).join(', ') + '</div>'
      : '';
    const seen = app.S.seen[s.id] ? `<div class="tip-seen">${T('tip.seen')}</div>` : '';
    const when = s.cond ? `<b>${T('tip.when')}</b><p>${esc(s.cond)}</p>` : '';
    tip.innerHTML = `${when}${routes}${seen}`;
    for (const k of ['needs', 'any', 'none', 'gives']) {
      if (s.tokens && s.tokens[k].length) tip.append(tokenRow('tip.' + k, s.tokens[k]));
    }
    if (unmet(s)) tip.append(el('div', 'tip-unmet', T('tip.unmet')));
    if (!played(s).lines.length) tip.append(el('div', 'tip-unmet', T('tip.nolines')));
    // measure from the left edge: otherwise the width depends on the previous position
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.hidden = false;
    const k = b.getBoundingClientRect(), t = tip.getBoundingClientRect(), pad = 8;
    let top = k.top - t.height - pad;
    if (top < pad) top = Math.min(innerHeight - t.height - pad, k.bottom + pad);
    const left = Math.max(pad, Math.min(innerWidth - t.width - pad, k.left + (k.width - t.width) / 2));
    tip.style.top = top + 'px';
    tip.style.left = left + 'px';
  }, 250);
}

export function hideTip() {
  clearTimeout(tipTimer);
  if (tip) tip.hidden = true;
}

/* Drops the previous game's hint. */
export function dropTip() {
  hideTip();
  if (tip) tip.remove();
  tip = null;
}

// search: code, title, a word from a line, in all of the game's languages
const words = o => Object.values(o || {}).join(' ');

/* Text as the search compares it: lowercase, and the Cyrillic yo (U+0451) as ye (U+0435), since Russian texts write
   either one. */
export const searchable = text => String(text).toLowerCase().replaceAll('\u0451', '\u0435');

// scene → searchable text, made on first search: texts do not change while the game is open, a new build gives new
// scenes
const searchText = new WeakMap();

export function sceneText(s) {
  let text = searchText.get(s);
  if (text === undefined) {
    text = searchable(s.id + ' ' + words(s._all.title) + ' ' + everyLine(s).map(l => words(l._all.text)).join(' '));
    searchText.set(s, text);
  }
  return text;
}

/* q: the search as searchable() gives it, made once for all the scenes. */
function matches(s, q) {
  if (app.S.hideLocked && locked(s)) return false;
  if (!q) return true;
  return sceneText(s).includes(q);
}

function setMission(m) {
  app.S.mission = m;
  save();
  renderAll();
}

export function renderNow() {
  // the previous or next mission chosen by keyboard: the keyboard stays on that link
  keepFocus($('#now'), drawNow);
}

function drawNow() {
  const box = $('#now'), missions = app.missions, S = app.S;
  // the card the hint stands over is about to go
  hideTip();
  unwatch(box);
  if (!missions.length) {
    box.innerHTML = '';
    box.hidden = true;
    return;
  }
  // the mission's scenes, then the scenes of no mission played in it (`at`: logs, events)
  const list = app.data.scenes.filter(s => s.mission === S.mission || (!s.mission && (s.at || []).includes(S.mission)));
  const i = missions.indexOf(S.mission);
  // off at the first and the last mission; aria-disabled, not disabled, so the keyboard stays on the link
  const link = (id, key, off = false) => `<button class="link-btn" id="${id}" data-key="${key}"`
    + `${off ? ' aria-disabled="true"' : ''}>${T(key)}</button>`;
  box.innerHTML = `<div class="now-head"><div><div class="eyebrow">${T('now.eyebrow')}</div>`
    + `<h1>${esc(app.missionName[S.mission])}</h1></div>
    <div class="now-meta">${T('now.meta', i + 1, missions.length)} · ${link('prevM', 'now.prev', i <= 0)}`
    + ` · ${link('nextM', 'now.next', i >= missions.length - 1)} · ${link('pickM', 'now.pick')}</div></div>`;
  const row = el('div', 'now-row');
  list.forEach(s => row.append(card(s, true)));
  box.append(row);
  $('#prevM').onclick = () => i > 0 && setMission(missions[i - 1]);
  $('#nextM').onclick = () => i < missions.length - 1 && setMission(missions[i + 1]);
  $('#pickM').onclick = () => actions.toggleDrawer(true);
  box.hidden = !!app.filter.q;
}

export function renderGallery() {
  const g = $('#gallery'), S = app.S, scenes = app.data.scenes;
  // the card the hint stands over is about to go
  hideTip();
  unwatch(g);
  g.innerHTML = '';
  let total = 0;
  const q = searchable(app.filter.q);
  for (const p of app.parts) {
    const list = scenes.filter(s => partOf(s) === p && matches(s, q));
    if (!list.length) continue;
    total += list.length;
    const sec = el('section', 'group');
    sec.id = 'part-' + p.id;
    sec.style.setProperty('--c', p.c);
    // a part of another route whose scenes are all locked
    const off = p.route && S.route && p.route !== S.route && list.every(locked);
    const head = el('div', 'group-h');
    head.append(el('h2', '', p.name), el('span', 'n', String(list.length)));
    if (off) head.append(html('span', 'note', T('g.offroute')));
    sec.append(head);
    const byChapter = new Map();
    for (const s of list) {
      // the bare chapter title, without the part's chapter frame
      const k = p.extra || p.flat ? '' : s.heading;
      if (!byChapter.has(k)) byChapter.set(k, []);
      byChapter.get(k).push(s);
    }
    for (const [chapter, ss] of byChapter) {
      const c = el('div', 'chapter');
      if (chapter) {
        const head = el('div', 'chapter-h');
        head.append(el('b', '', chapter));
        if (ss[0].mission === S.mission) head.append(html('span', 'cur', T('g.cur')));
        c.append(head);
      }
      const grid = el('div', 'grid');
      ss.forEach(s => grid.append(card(s)));
      c.append(grid);
      sec.append(c);
    }
    g.append(sec);
  }
  $('#empty').hidden = total > 0;
  $('#empty').textContent = scenes.length ? T('g.empty') : T.text('g.noscenes', app.game.id);
  syncRail();
}

/* A part with no cards shown has nowhere to scroll to: its menu button is disabled, so no press goes unanswered. */
function syncRail() {
  for (const b of document.querySelectorAll('#rail .rail-item')) {
    b.disabled = !document.getElementById('part-' + b.dataset.part);
  }
}

/* Gaps in the current language: lines (of every branch, state.js localized), titles, names. */
function gapsNow() {
  const data = app.data, lg = I18N.lang;
  return {
    lines: data.scenes.reduce((a, s) => a + everyLine(s).filter(l => l.fb).length, 0),
    titles: data.scenes.filter(x => !(x._all.title || {})[lg]).length,
    names: Object.values(data.speakers).filter(p => !(p._all.name || {})[lg]).length,
  };
}

function renderRail() {
  const r = $('#rail'), S = app.S, data = app.data;
  r.innerHTML = '';
  const heads = new Set();
  // the part with the current mission is highlighted
  const atTable = data.scenes.find(s => s.mission === S.mission);
  const curPart = atTable ? partOf(atTable) : null;
  for (const p of app.parts) {
    // the group heading appears once, at its first part
    if (p.group && !heads.has(p.group)) {
      r.append(el('div', 'rail-h', p.group));
      heads.add(p.group);
    }
    const n = data.scenes.filter(s => partOf(s) === p).length;
    const off = p.route && S.route && p.route !== S.route;
    const b = el('button', 'rail-item' + (p.sub ? ' sub' : '') + (off ? ' off' : ''));
    if (p === curPart) b.setAttribute('aria-current', 'true');
    b.style.setProperty('--c', p.c);
    // which part the button scrolls to (syncRail)
    b.dataset.part = p.id;
    b.append(el('span', 'dot'), el('span', '', p.name), el('span', 'n', String(n)));
    b.onclick = () => {
      const t = document.getElementById('part-' + p.id);
      if (t) t.scrollIntoView({ block: 'start' });
      toggleRail(false);
    };
    r.append(b);
  }
  const foot = $('#railFoot'), warn = data.warnings.length;
  const hi = s => '<span style="color:var(--highlight)">' + s + '</span>';
  foot.hidden = !S.showStats && !warn;
  if (!S.showStats) {
    foot.innerHTML = warn ? hi(T('rail.warn', warn)) : '';
    return;
  }
  const lines = data.scenes.reduce((a, s) => a + everyLine(s).length, 0);
  const voiced = data.scenes.reduce((a, s) => a + everyLine(s).filter(l => l.voice).length, 0);
  const g = gapsNow();
  foot.innerHTML = T('rail.stats', data.scenes.length, lines, voiced, Object.keys(data.bg).length, data.built)
    + (g.lines || g.titles || g.names ? '<br>' + hi(T('rail.gaps', g.lines, g.titles, g.names)) : '')
    + (warn ? '<br>' + hi(T('rail.warn2', warn)) : '');
}

// set by renderPickers
let closeGames = () => {};

function renderPickers() {
  const gb = $('#gameBtn'), gl = $('#gameList'), data = app.data, current = app.game.id;
  const name = g => L(g.title) || Object.values(g.title || {})[0] || g.id;
  const face = g => (g.logo
    ? `<img src="${esc(media(g.logo))}" alt="${esc(name(g))}">`
    : `<span>${esc(name(g))}</span>`);
  const cur = data.games.find(g => g.id === current) || { id: current, title: app.game.title };
  gb.innerHTML = face(cur);
  gb.title = name(cur);
  // the label replaces the content for a screen reader: it names the open game too, not only what the button is
  gb.setAttribute('aria-label', `${T('games.label')}: ${name(cur)}`);
  gb.disabled = data.games.length < 2;
  const item = g => `<li role="option" tabindex="-1" data-id="${esc(g.id)}" aria-selected="${g.id === current}"`
    + ` title="${esc(name(g))}">${face(g)}</li>`;
  // the games come by universe (build.js); with more than one universe each is a group under its name
  const groups = [];
  for (const g of data.games) {
    const u = g.universe || { id: '', title: '' };
    if (!groups.length || groups[groups.length - 1].u.id !== u.id) groups.push({ u, games: [] });
    groups[groups.length - 1].games.push(g);
  }
  const group = x => `<li role="group" class="gp-group" aria-label="${esc(x.u.title)}">`
    + `<span class="gp-universe" aria-hidden="true">${esc(x.u.title)}</span>`
    + `<ul role="none" class="gp-sub">${x.games.map(item).join('')}</ul></li>`;
  gl.innerHTML = groups.length > 1 ? groups.map(group).join('') : data.games.map(item).join('');
  const items = () => [...gl.querySelectorAll('li[role="option"]')];
  const show = open => {
    gl.hidden = !open;
    gb.setAttribute('aria-expanded', String(open));
    if (open) (items().find(x => x.dataset.id === current) || items()[0]).focus();
  };
  const choose = id => {
    show(false);
    gb.focus();
    if (id !== current) actions.switchGame(id);
  };
  gb.onclick = () => show(gl.hidden);
  gb.onkeydown = e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    show(true);
  };
  gl.onclick = e => {
    const li = e.target.closest('li[role="option"]');
    if (li) choose(li.dataset.id);
  };
  gl.onkeydown = e => {
    const xs = items(), i = xs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const down = e.key === 'ArrowDown';
      // from no item: the first one down, the last one up
      const from = i < 0 ? (down ? -1 : 0) : i;
      xs[(from + (down ? 1 : xs.length - 1)) % xs.length].focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (i >= 0) choose(xs[i].dataset.id);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      show(false);
      if (e.key === 'Escape') {
        e.stopPropagation();
        gb.focus();
      }
    }
  };
  closeGames = () => {
    // the keyboard does not stay on a hidden item
    const inside = gl.contains(document.activeElement);
    show(false);
    if (inside) gb.focus();
  };
}

export const closeGameList = () => closeGames();

export function renderAll() {
  document.body.classList.toggle('stats', !!app.S.showStats);
  renderPickers();
  renderRail();
  renderNow();
  renderGallery();
}

/* On a narrow screen the left menu slides out over the page. */
export function toggleRail(open) {
  const was = isOpen('rail');
  setLayer('rail', open);
  if (open && !was) {
    // focus the current part, or the first one; a disabled part cannot take the keyboard
    const item = $('.rail-item[aria-current=true]:not(:disabled)') || $('.rail-item:not(:disabled)');
    if (item) item.focus({ preventScroll: true });
  } else if (!open && was) {
    // the page stays where a part scrolled it
    $('#openRail').focus({ preventScroll: true });
  }
}
