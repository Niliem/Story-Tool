/* Entry point: opens a game and rebuilds it when the modules change, the first screen, theme, window events.
   Switching game or language redraws the page in place, without a reload. */
import { I18N, T, APP_NAME, APP_ICON, FRAMED } from './i18n.js';
import {
  $, el, html, esc, cssUrl, media, setMedia, focusedKey, focusIfFree, SITE, readableOn,
} from './util.js';
import { busy, isBusy, whenIdle, isOpen, sync as syncLayers, narrow } from './layers.js';
import { app, L, APP_KEY, readKey, localized, openGame, save, whenRefused, isProgressKey, takeStored, played } from './state.js';
import { renderAll, renderNow, renderGallery, hideTip, dropTip, closeGameList, toggleRail } from './gallery.js';
import { toggleDrawer, redrawDrawer } from './settings.js';
import { Player } from './player/index.js';
import { forgetPictures } from './player/stage.js';
import { load as loadFiles } from './data/files.js';
import { httpStore } from './data/http-store.js';
import { openModules } from './data/sources.js';
import { renderModules, dropReport } from './modules.js';
import { notify } from './notice.js';
import { connect } from './actions.js';
import { build } from './data/build.js';
import { Modules, defaultGame, wantedFor, gamesOf, notOpened } from './data/module-set.js';
import { isModuleYaml, truthy } from './data/values.js';

// game openings run one at a time, so a module change during a rebuild is not lost
let queue = Promise.resolve();

/* Game theme as style variables and a page class; whatever the theme leaves out keeps the app.css default. */
function applyTheme(st) {
  const root = document.documentElement.style;
  // drop the previous game's theme
  for (const k of [...root].filter(k => k.startsWith('--'))) root.removeProperty(k);
  for (const [k, v] of Object.entries(st.colors || {})) root.setProperty('--' + k, v);
  // text on the accent: white or the theme's ink, whichever reads better (a gold accent needs dark text), unless set
  const colors = st.colors || {};
  const css = getComputedStyle(document.documentElement);
  const ink = colors.ink || css.getPropertyValue('--ink').trim();
  if (!colors['on-accent']) {
    const accent = colors.accent || css.getPropertyValue('--accent').trim();
    root.setProperty('--on-accent', readableOn(accent, '#ffffff', ink));
  }
  // scroll bars, sliders and menus of the browser in the theme's light or dark: white text reads on a dark page
  root.colorScheme = readableOn(ink, '#ffffff', '#000000') === '#ffffff' ? 'dark' : 'light';
  const shape = st.shape || {};
  // a theme radius sets every radius variable of its group (app.css :root)
  const radii = {
    small: ['--r-s', '--r-tag', '--r-frame'], medium: ['--r-m', '--r-menu', '--r-now'], card: ['--r'],
    pill: ['--r-pill', '--r-gp'],
  };
  for (const [k, names] of Object.entries(radii)) {
    if (shape[k] == null) continue;
    for (const v of names) root.setProperty(v, shape[k] + 'px');
  }
  const hd = st.headings || {};
  if (hd.letter_spacing != null) root.setProperty('--head-ls', hd.letter_spacing + 'em');
  document.body.classList.toggle('rule-fade', hd.rule === 'fade');
}

/* Reads the modules anew and builds a game: {data, sources} or {fail, known, sources}. Only the files the game needs
   are read in full (wantedFor). */
async function load(asked) {
  // the site has no module folders
  const next = await openModules(SITE ? null : httpStore());
  for (const b of next.broken) console.warn(`module file ${b.id} cannot be opened: ${b.message}`);
  for (const id of next.shadowed) console.warn(`module file ${id} is not used: there is a module folder ${id}`);
  // known: a missing module, which the module manager explains to the user; the technical message is not shown
  const fail = (message, known = false) => ({ fail: message, known, sources: next });
  try {
    // every module.yaml first, to pick the game; then only the files that game needs
    const list = await next.store.list();
    const headFiles = await loadFiles(next.store, isModuleYaml, list);
    const heads = new Modules(headFiles);
    const games = heads.games();
    const last = (readKey(APP_KEY) || {}).game;
    const game = games[asked] ? asked : games[last] ? last : defaultGame(games);
    const files = await loadFiles(next.store, wantedFor(heads.modules(), game), list, headFiles);
    const mods = new Modules(files);
    // for the module manager
    next.infos = mods.modules();
    // the page icon of the game's universe; the first screen has the app's own
    try {
      next.appIcon = game ? mods.appIcon(games[game].universe) : null;
    } catch (e) {
      next.appIcon = null;
    }
    // for the module manager's messages, also when no game can be opened: every game, its universe there or not
    next.titles = {};
    for (const [g, info] of Object.entries(gamesOf(mods.modules()))) {
      try {
        next.titles[g] = mods.gameTitles(g, info);
      } catch (e) {
        next.titles[g] = {};
      }
    }
    try {
      // the strings of the modules there are now: a removed interface module takes its strings with it
      I18N.load(mods.ui(), true);
    } catch (e) {
      // a broken interface file: language codes are shown instead of names
    }
    if (!truthy(mods.universes())) {
      return fail('no core module (kind: core): no universe for the games (scene look and theme)', true);
    }
    // the asked game's modules are gone meanwhile: the last opened or the default game opens instead
    if (asked && !games[asked]) console.warn(notOpened(heads.modules(), asked));
    if (!game) return fail('no games: at least one <game>_core or <game>_<lang> module of an added universe is needed', true);
    return { data: build(files, game), sources: next };
  } catch (e) {
    // DataError names the file and the place
    console.error(e);
    return fail(e.message);
  }
}

// the shape of each logo ("width / height"), once its picture has loaded; '' while it loads
const logoShape = new Map();

/* The app logo drawn in the theme's text color (a CSS mask) in a box of the logo's own shape, or the untranslated
   name as text. Until the picture has loaded the box has the shape app.css gives it. */
function appTitle(logo) {
  if (!logo) return APP_NAME;
  const url = media(logo);
  if (!logoShape.has(url)) {
    logoShape.set(url, '');
    const img = new Image();
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      logoShape.set(url, `${img.naturalWidth} / ${img.naturalHeight}`);
      for (const e of document.querySelectorAll('.app-logo')) {
        if (e.dataset.logo === url) e.style.aspectRatio = logoShape.get(url);
      }
    };
    img.src = url;
  }
  const shape = logoShape.get(url);
  return `<span class="app-logo" role="img" aria-label="${APP_NAME}" data-logo="${esc(url)}" style="--logo:url('${cssUrl(url)}')${shape ? `;aspect-ratio:${shape}` : ''}"></span>`;
}

function closeArchives(sources) {
  for (const a of sources.archives) a.close();
}

/* The game did not open. With a game open: a message, and that game stays. Otherwise: the first screen. */
function showFailure(first, fail, next) {
  document.body.classList.remove('booting');
  if (!first) {
    if (next) closeArchives(next);
    notify(T.text('err.game', fail || T.text('err.console')));
    return;
  }
  showStart(fail, next);
}

/* The first screen (#start) over the hidden page: why no game opens (fail) and the module manager. next: the sources,
   or null when they could not be read. show() brings the page back without a reload. */
function showStart(fail, next) {
  const page = $('#start');
  // a game was open (the modules changed): close its scene and panels
  if (Player.isOpen()) Player.close();
  if (isOpen('drawer')) toggleDrawer(false);
  if (isOpen('rail')) toggleRail(false);
  dropTip();
  // no game: the window's keys and resizing leave the hidden gallery alone
  app.data = null;
  app.built = null;
  // the game may have gone with the modules: the next opening takes the last stored one
  app.game = null;
  document.title = APP_NAME;
  // the language may have gone with its interface module: the page then says it is in English
  I18N.set(I18N.has(I18N.lang) ? I18N.lang : 'en');
  page.innerHTML = '';
  if (!next) {
    page.append(html('p', '', T('err.nodata')));
  } else {
    if (app.sources && app.sources !== next) closeArchives(app.sources);
    app.sources = next;
    setMedia(next.url);
    // the first screen is the app's, of no universe
    setIcon(null);
    // no modules at all is not a failure: no reason is shown
    const any = next.folders.size || next.archives.length || next.broken.length || next.shadowed.length;
    page.append(html('h1', '', APP_NAME), html('p', '', T('start.h')));
    if (fail && any) page.append(html('p', 'start-why', `${T('start.why')}<br><code>${esc(fail)}</code>`));
    const box = el('section', 'set');
    box.append(html('h3', '', T('mod.title')));
    page.append(box);
    renderModules(box, next);
  }
  $('.shell').hidden = true;
  page.hidden = false;
  document.body.classList.add('start-page');
  syncLayers();
}

/* Opens a game. asked: which one (else the last one); first: the first page load; cached: already built data (language
   switch); keep: what to restore after the redraw (onScreen, msg, modules). Queued after the previous opening. */
function boot({ asked = null, first = false, cached = null, keep = null } = {}) {
  busy(true);
  const run = queue.then(() => bootNow(asked, first, cached, keep)).finally(() => busy(false));
  queue = run.catch(e => console.error(e));
  return run;
}

async function bootNow(asked, first, cached, keep) {
  // a module change: take the game, the panel and the search as they are when the work starts, not when it was asked
  if (keep && keep.modules) {
    asked = app.game ? app.game.id : asked;
    keep = { ...onScreen(), modules: true };
  }
  // games that could not be drawn in this opening
  const tried = new Set();
  for (;;) {
    let data = cached || null, fail = '', known = false, next = null;
    if (!data) {
      try {
        ({ data, fail = '', known = false, sources: next = null } = await load(asked));
      } catch (e) {
        console.error('Could not read game data', e);
      }
    }
    // after a module change no game may be left: the first screen, as on the first load
    if (!data) return showFailure(first || tried.size > 0 || !!(keep && keep.modules), known ? '' : fail, next);
    try {
      show(data, first, keep, next);
      return;
    } catch (e) {
      // a module brought data the page cannot draw
      console.error(e);
      const why = `the game cannot be shown: ${e.message}`;
      const id = data.game ? data.game.id : '';
      tried.add(id);
      // open another game, so one that cannot be drawn does not block the rest
      const games = Array.isArray(data.games) ? data.games : [];
      const other = cached || !id ? null : games.map(g => g.id).find(x => !tried.has(x));
      if (!other) {
        // no other game: the first screen, where the module can be removed
        showFailure(true, why, next || app.sources);
        return;
      }
      // free the failed game's module files unless the page took them: the next reading opens its own
      if (next && app.sources !== next) closeArchives(next);
      notify(T.text('err.game', `${id}: ${why}`));
      asked = other;
    }
  }
}

/* Hide the first screen and bring the page back. Returns whether the first screen was up (modules were added on it). */
function leaveStart() {
  const fromStart = document.body.classList.contains('start-page');
  if (!fromStart) return false;
  $('#start').hidden = true;
  $('#start').innerHTML = '';
  $('.shell').hidden = false;
  document.body.classList.remove('start-page');
  return true;
}

/* The page reads its module files from next from now on; those of the sources before are freed. */
function takeSources(next) {
  if (app.sources) closeArchives(app.sources);
  app.sources = next;
  setMedia(next.url);
  setIcon(next.appIcon);
  forgetPictures();
}

/* The page icon: the app_icon of the open game's universe, else the app's own. */
function setIcon(path) {
  $('#appIcon').href = path ? media(path) : APP_ICON;
}

/* The language of a built game: the open game's, else the stored one; English if the game lacks it. */
function pickLanguage(built) {
  const langs = built.game.langs || [];
  const wanted = (app.data && app.S.lang) || (readKey(APP_KEY) || {}).lang || 'en';
  I18N.set(langs.includes(wanted) ? wanted : langs.includes('en') ? 'en' : langs[0] || 'en');
}

/* The open game's name in the browser tab and at the top of the left column: its title logo, or without one the app
   logo above the title as text. */
function drawBrand(data) {
  const game = app.game;
  const title = L(game.title) || game.id;
  document.title = title + (L(game.subtitle) ? ' — ' + L(game.subtitle) : '');
  const titleLogo = (game.style || {}).title_logo;
  $('.brand b').textContent = title;
  $('.brand b').hidden = !!titleLogo;
  $('.brand .brand-app').innerHTML = titleLogo
    ? `<img class="brand-title" src="${esc(media(titleLogo))}" alt="${esc(title)}">`
    : data.app_logo ? appTitle(data.app_logo) : '';
}

/* After a redraw in place (language switch, module change): the settings panel as keep says it was. fromStart: the
   first screen was up before. */
function restorePanel(keep, fromStart) {
  // only if still open (Esc and the close button work while the panel is locked); after modules were added on the
  // first screen it opens to show what was done
  const drawer = (keep.drawer && isOpen('drawer')) || !!(keep.modules && fromStart);
  // a message of the panel is shown now or not at all: it is not kept for some later opening
  if (keep.msg) app.progressMsg = drawer ? keep.msg : '';
  if (drawer) toggleDrawer(true);
  // the panel was closed meanwhile: tell the module report now, not at the next opening
  if (keep.modules && !drawer) dropReport();
  // the locked panel cannot take the keyboard until the work is over; not if focus has gone elsewhere meanwhile
  if (drawer && keep.focus) whenIdle(() => focusIfFree($('#drawerBody'), keep.focus));
}

/* Draws a built game. next: the sources it was built from (null on a language switch). */
function show(built, first, keep, next) {
  if (!first && Player.isOpen()) Player.close();
  const fromStart = leaveStart();
  if (next) takeSources(next);
  if (!first && !keep) {
    toggleDrawer(false);
    toggleRail(false);
    $('#q').value = '';
  }
  dropTip();
  // replace, so the strings of a removed module are forgotten
  I18N.load(built.ui, true);
  pickLanguage(built);
  const data = localized(built);
  app.built = built;
  openGame(data);
  drawBrand(data);
  applyTheme(app.game.style || {});
  app.filter.q = (keep && keep.q) || '';
  Player.init(data, app.lineScene);
  renderAll();
  // saved only once drawn, so a game that cannot be drawn is not opened again on the next load
  save();
  document.body.classList.remove('booting');
  if (keep) restorePanel(keep, fromStart);
}

function markSeen(scene) {
  if (app.S.seen[scene.id]) return;
  app.S.seen[scene.id] = true;
  save();
  renderAll();
}

/* What a redraw keeps: the settings panel, its focused control and the search. No scene can be open then: a redraw
   starts from the panel or the first screen. */
function onScreen() {
  return { q: app.filter.q, drawer: isOpen('drawer'), focus: focusedKey($('#drawer')) };
}

/* The game is already built: only redrawn in the new language. */
function switchLang(msg) {
  boot({ asked: app.game.id, cached: app.built, keep: { ...onScreen(), msg } });
}

function openScene(scene) {
  // not while the game is being built again: the scene would be closed under the player
  if (isBusy()) return;
  // the lines of the party's branch; a scene with none there is not played
  const shown = played(scene);
  if (!shown.lines.length) return;
  hideTip();
  Player.open(shown, app.S);
}

/* Not while busy: the game list keeps showing the open game. */
function switchGame(id) {
  if (isBusy()) return;
  boot({ asked: id });
}

// connected before anything is drawn
connect({
  openScene,
  toggleDrawer,
  switchGame,
  switchLang,
  sceneEnded: markSeen,
  // the module manager changed the modules
  rebuild: () => boot({ asked: app.game && app.game.id, keep: { modules: true } }),
});

$('#q').oninput = e => {
  app.filter.q = e.target.value.trim().toLowerCase();
  renderNow();
  renderGallery();
};
$('#openSettings').onclick = () => toggleDrawer(true);
$('#closeSettings').onclick = () => toggleDrawer(false);
$('#scrim').onclick = () => {
  toggleDrawer(false);
  toggleRail(false);
};
$('#openRail').onclick = () => toggleRail(!isOpen('rail'));
addEventListener('scroll', hideTip, true);
addEventListener('click', e => {
  if (!e.target.closest('#gamePick')) closeGameList();
});
// another tab of the app stored the open game's progress: show the same here. A scene being played keeps its own
// settings (player/ctx.js S) and is marked as watched in the new ones
function takeOtherTab() {
  if (!app.data) return;
  takeStored();
  // the open game list would lose the keyboard when its items are made anew
  closeGameList();
  // a card or a part of the menu that had the keyboard gets it back: both are made anew
  const had = document.activeElement;
  const box = had && had.closest('#gallery, #now, #rail');
  const mark = box && ['id', 'part'].find(k => had.dataset[k]);
  renderAll();
  if (mark && !box.contains(document.activeElement)) {
    const again = [...box.querySelectorAll('[data-' + mark + ']')].find(x => x.dataset[mark] === had.dataset[mark]);
    // a card gone from "Now at the table" (the other tab moved on): the same scene in the list, else the search
    const next = again || (mark === 'id' && [...document.querySelectorAll('#gallery [data-id]')].find(x => x.dataset.id === had.dataset.id)) || $('#q');
    next.focus();
  }
  redrawDrawer();
}
addEventListener('storage', e => {
  if (e.storageArea !== localStorage || !app.data || !isProgressKey(e.key)) return;
  // while the game is being built again: once that is over (a build that fails leaves this tab's older progress)
  whenIdle(takeOtherTab);
});
whenRefused(() => notify(T('err.storage')));
// the screen got wide: the left menu is back in place (the first screen has none)
addEventListener('resize', () => {
  if (app.data && !narrow.matches) toggleRail(false);
});
// Esc in a text field belongs to the field; on a slider or a switch it closes the panel
const typing = 'input:not([type=range]):not([type=checkbox]):not([type=radio]),select,textarea';
addEventListener('keydown', e => {
  if (e.key === 'Escape' && app.data && !Player.isOpen()
    && !(e.target instanceof Element && e.target.matches(typing))) {
    toggleDrawer(false);
    toggleRail(false);
  }
});
// the closed panel and menu are out of the keyboard's reach from the start
syncLayers();

// Inside a frame of another page the app does not start: a press there could be led by what that page draws over it.
// The local server forbids frames by a header; a static host of the site sets none, so the page looks itself.
if (window.top !== window.self) {
  document.body.classList.remove('booting');
  document.body.textContent = FRAMED;
} else {
  // whatever happens on the first load, the page does not stay empty
  const shown = () => document.body.classList.remove('booting');
  // a failure is already logged by the queue
  boot({ first: true }).then(shown, shown);
}
