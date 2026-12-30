/* Scene player: open, close, time, buttons and keys. Anything missing (voice, picture, art) becomes silence or a
   placeholder. */
import { T, I18N } from '../i18n.js';
import { media, $, cachedEl, html, clamp } from '../util.js';
import { isOpen, setLayer } from '../layers.js';
import { ctx, sceneState } from './ctx.js';
import { canvasMeasure } from './text.js';
import { parseCue, rules, UI_SOUNDS } from '../data/rules.js';
import { prepare, isNarr, transition } from './prepare.js';
import { timeline, lineAt, jumpTarget, seekTarget } from './timeline.js';
import {
  playSound, buildAmbient, updateAmbient, preloadVoices, startVoice, clearVoice, keepAwake, closeAudio, silence,
  silenceShots, wakeAudio,
} from './sound.js';
import { buildVfx, updateVfx, drawVfx } from './fx.js';
import {
  bgBars, setBg, setFig, setSprites, showItem, showPage, reveal, typedLength, resetStage, size, applyRules,
} from './stage.js';
import { actions } from '../actions.js';
import { notify, announce } from '../notice.js';

let measure = null;
// what had focus before the player was shown
let opener = null, openerHome = null;

// longest time step per frame: a stalled page does not jump the scene ahead
const FRAME_STEP_MAX = 0.5;
// a background tab's timer is throttled to a second or more; a bigger step keeps the scene up with its voices
const TICK_STEP_MAX = 5;
// longest wait per line for a recording that is still loading
const VOICE_WAIT_MAX = 3;
// HTMLMediaElement.HAVE_FUTURE_DATA: enough is loaded to play on
const CAN_PLAY = 3;

/* The line's recording was started and is still loading: the scene waits for it, so the text does not run ahead of
   the voice and the next line does not cut it. A recording that never loads stops the scene for VOICE_WAIT_MAX. */
export function voiceWaits(P, dt) {
  const a = P.voice;
  if (!a || a.ended || a.error || !(a.readyState < CAN_PLAY) || P.waited >= VOICE_WAIT_MAX) return false;
  P.waited += dt;
  return true;
}

/* Time going from one moment to another reaches the end of line it: where manual mode waits for a click. The last
   line too; past its end (the outro, after the click) nothing is waited for. */
export const lineEnds = (it, from, to) => from < it.end && to >= it.end;

function frame(now, cap = FRAME_STEP_MAX) {
  const P = ctx.P;
  if (!P) return;
  const dt = Math.min(cap, (now - P.last) / 1000);
  P.last = now;
  if (dt <= 0) return;
  if (P.playing && !voiceWaits(P, dt)) {
    let t = P.t + dt;
    const it = P.item;
    // manual mode: wait for a click
    const parked = !ctx.S.autoplay && it && lineEnds(it, P.t, t);
    if (parked) t = it.end - 0.001;
    // how long time has stood at the end of the line: a flash goes on fading meanwhile
    P.stood = parked ? P.stood + dt : 0;
    P.t = Math.min(t, P.prep.total);
  }
  render();
  // the air stays alive on pause: snow and sparks go on, only time, voice and recorded sounds stop (a synthesized
  // one-off, a second or two long, rings out)
  drawVfx(dt);
}

function loop(now) {
  if (!ctx.P) return;
  try {
    frame(now);
  } catch (e) {
    broken(e);
    return;
  }
  ctx.P.raf = requestAnimationFrame(loop);
}

/* A line that cannot be drawn (odd module data): close and show why. Closing stops the frames, so this runs once. */
function broken(e) {
  console.error(e);
  if (!ctx.P) return;
  close();
  notify(T.text('err.scene', e.message));
}

/* Enter or leave the outro frame. P.outro is kept because the outro picture may also be a line's picture. */
function outro(p, it, t) {
  const P = ctx.P, on = t >= p.speechEnd;
  if (on === P.outro) return;
  P.outro = on;
  if (on) {
    // the same place dissolves, another goes through black, as between lines
    if (P.picKey !== p.outcome.key) setBg(p.outcome, transition(ctx.R, it.bg, p.outcome.bg, p.own));
    setFig(null);
    setSprites({ left: [], right: [] });
  } else if (!P.onOpening) {
    // (left for the title card: showItem has drawn that frame already)
    if (P.picKey !== it.pic.key) setBg(it.pic, { type: 'none' });
    setFig(it.pic.fig);
    setSprites(it);
  }
}

/* Start the line's voice when playing and inside its recording, also mid-line (after a seek or resume). */
function syncVoice() {
  const P = ctx.P, it = P.item;
  if (!P.playing || P.voice || !it || !it.l.voice) return;
  const at = P.t - it.start;
  if (at < 0) return;
  // a recording of unknown length is started while its line lasts, and no later than a background tab's step
  const inside = it.voiceDur ? at < it.voiceDur : P.t < it.end && at < TICK_STEP_MAX;
  if (inside) startVoice(it, at);
}

// a cue is due inside its line, also with no hold after it: at the very end the next line would already be on
const CUE_BEFORE_END = 0.002;

/* When a one-off of line it is due: name@pos of the line's time without its hold. */
function cueAt(p, it, o) {
  const { name, at: pos } = parseCue(o);
  return { name, at: Math.min(it.start + pos * (it.end - p.hold - it.start), it.end - CUE_BEFORE_END) };
}

// worked out once for a line: they are asked for every frame
const cueTimes = new WeakMap();

/* The cues of line it with their times: [{name, at}], in the order written. */
function cuesOf(p, it) {
  if (!cueTimes.has(it)) cueTimes.set(it, (it.l.cues || []).map(o => cueAt(p, it, o)));
  return cueTimes.get(it);
}

/* The cues that have not sounded when line it is entered by time: a long step (a background tab) went over the rest
   of the line being left, and maybe over whole lines after it. Those a jump passed stay silent. Exported for the
   tests. */
export function lateCues(it) {
  const P = ctx.P, old = P.item, moments = ctx.data.moments || {};
  if (!old || old.i >= it.i) return;
  for (const line of P.items.slice(old.i, it.i)) {
    for (const [k, { name, at }] of cuesOf(P.prep, line).entries()) {
      const sounded = line === old && P.fired.has(k);
      if (!sounded && at >= P.jumped) playSound(moments[name] ? moments[name].sound : name);
    }
  }
}

/* The line's cues (one-off sounds and flashes); returns the brightest flash now and its color. A flash of the line
   before goes on fading into this one. Exported for the tests. */
export function lineCues(p, it, t) {
  const P = ctx.P, moments = ctx.data.moments || {};
  let flash = 0, color = null;
  const prev = P.items[it.i - 1];
  for (const line of prev ? [prev, it] : [it]) {
    for (const { name, at } of cuesOf(p, line)) {
      // what a jump passed is not shown either: no tail of a flash from the line before
      if (at < P.jumped) continue;
      const m = moments[name];
      const dt = t + P.stood - at;
      // holds for sec, fades out over 4·sec
      const a = m && dt >= 0 ? (dt < m.sec ? 1 : clamp(1 - (dt - m.sec) / (m.sec * 4))) : 0;
      if (a > flash) {
        flash = a;
        color = m.color;
      }
    }
  }
  // by its place in the list: the same cue may stand twice in a line
  for (const [k, { name, at }] of cuesOf(p, it).entries()) {
    const m = moments[name];
    if (t >= at && !P.fired.has(k)) {
      P.fired.add(k);
      // a cue passed by a jump is skipped; one passed by a long step of time (a background tab) is played late
      if (at >= P.jumped) playSound(m ? m.sound : name);
    }
  }
  return { flash, color };
}

/* A new line: its own state, the voice of the line before stopped, the next voices loaded ahead, then the frame. */
function enterLine(it) {
  const P = ctx.P;
  lateCues(it);
  P.item = it;
  P.pageIdx = -1;
  P.fired = new Set();
  P.stood = 0;
  P.waited = 0;
  clearVoice();
  preloadVoices(it.i);
  showItem(it);
  lineAria(it);
}

/* The line box is typed letter by letter: screen readers get the whole line at once, when it shows (not under the
   title card or the outcome frame). */
function sayLine(p, it, t) {
  const P = ctx.P;
  if (t < p.lead || t >= p.speechEnd || P.said === it) return;
  P.said = it;
  const who = it.plate || (it.note ? (ctx.data.speakers[it.l.who] || {}).name : '');
  announce(who ? who + ': ' + it.text : it.text);
}

/* The pictures of the frame at time t: the title card gives way to the first line's picture, the outro frame comes
   after the last line. */
function renderPictures(p, it, t) {
  const P = ctx.P;
  // cachedEl() caches the lookup: this runs every frame
  cachedEl('#stage').classList.toggle('idle', !(t >= p.lead && t < p.speechEnd));
  if (P.onOpening && t >= p.lead) {
    P.onOpening = false;
    if (P.picKey !== it.pic.key) setBg(it.pic, { type: 'crossfade', sec: rules(ctx.R).samePlaceSec });
    setFig(it.pic.fig);
  }
  if (p.outcome) outro(p, it, t);
}

/* The text of line it at time t: its page, and how much of the page is typed. */
function renderText(p, it, t) {
  const P = ctx.P;
  let k = it.pages.findIndex(pg => t < pg.start + pg.dur);
  if (k < 0) k = it.pages.length - 1;
  if (k !== P.pageIdx) showPage(it, k);
  const pg = it.pages[k], f = clamp((t - pg.start) / (pg.dur * (1 - p.leadPct)));
  // the soft edge is fully typed by the end of the page's time
  reveal(f * (typedLength(pg.lines) + rules(ctx.R).softEdge));
  cachedEl('#stage').classList.toggle('pagedone', f >= 1);
}

/* What lies over the frame at time t: the flash of a cue, and the black the scene comes out of and goes into (a dip
   between places draws its own, stage.js setBg). */
function renderCover(p, it, t) {
  const P = ctx.P;
  const shot = lineCues(p, it, t), flash = cachedEl('#sFlash');
  flash.style.opacity = shot.flash;
  if (shot.color) flash.style.background = shot.color;
  const fadeIn = rules(ctx.R).sceneStart, fadeOut = rules(ctx.R).sceneEnd;
  P.veilBase = t < fadeIn ? 1 - t / fadeIn : t > p.total - fadeOut ? clamp((t - (p.total - fadeOut)) / fadeOut) : 0;
  if (P.dipping()) return;
  const v = cachedEl('#sVeil');
  v.style.transition = 'none';
  v.style.opacity = P.veilBase;
}

/* One frame at the scene's time: the line, its pictures and text, voice, cues, sounds, effects, the progress line. */
function render() {
  const P = ctx.P, p = P.prep, t = P.t;
  const it = P.items[lineAt(P.items, t)];
  if (it !== P.item) enterLine(it);
  sayLine(p, it, t);
  renderPictures(p, it, t);
  renderText(p, it, t);
  syncVoice();
  renderCover(p, it, t);
  updateAmbient(p, t);
  updateVfx(p, t);
  // scaled, not resized: the line is not laid out anew every frame
  cachedEl('#pFill').style.transform = `scaleX(${clamp(t / p.total)})`;
  if (t >= p.total && !P.ended) end();
}

function end() {
  const P = ctx.P;
  P.ended = true;
  P.playing = false;
  syncBtn();
  try {
    actions.sceneEnded(P.scene);
  } catch (e) {
    console.error(e);
  }
  $('#sEnd').hidden = false;
  // focusing the end card tells a screen reader the scene is over; the focus is on its main button, back to the
  // scenes, so one Enter more of a player paging with Enter does not play the scene again
  $('#eBack').focus();
}

/* The play button shows what a press does now: pause, resume or play again. */
function syncBtn() {
  const b = $('#pPlay'), playing = ctx.P.playing;
  b.textContent = playing ? '❚❚' : '▶';
  const say = playing ? 'p.pause' : ctx.P.ended ? 'p.again' : 'p.resume';
  b.setAttribute('aria-label', T(say));
}

function setPlaying(v) {
  const P = ctx.P;
  if (!P) return;
  // browsers resume audio only inside a user gesture
  wakeAudio();
  // a press while the scene is being prepared does not leave it paused on a black frame once it is ready
  if (!P.ready) return;
  if (P.ended) {
    if (v) open(P.scene, ctx.S, true);
    return;
  }
  P.playing = v;
  syncBtn();
  if (!v) {
    if (P.voice) P.voice.pause();
    P.shots.forEach(a => a.pause());
    return;
  }
  // one-shots interrupted by pause play on
  P.shots.forEach(a => {
    if (a.paused && !a.ended) a.play().catch(() => {});
  });
  if (P.voice) {
    if (!P.voice.ended) P.voice.play().catch(() => {});
  } else {
    syncVoice();
  }
}

/* The current line is taken by time, so quick repeated presses all count. */
function jump(d) {
  const P = ctx.P;
  if (!P || !P.ready) return;
  wakeAudio();
  const to = jumpTarget(P.prep, P.t, d);
  // nothing comes after the end: a step forward does not play the scene again (the play button and the end card do)
  if (!to) return;
  if (to.t === undefined) {
    goTo(P.items[to.line]);
    return;
  }
  P.t = to.t;
  P.jumped = to.t;
  clearVoice();
  silenceShots();
  // as a jump to a line: a jump plays on
  if (!P.playing) setPlaying(true);
}

function goTo(it) {
  goToTime(it.start);
}

/* To a moment of the scene, drawn anew whatever was shown: the start of a line, the title card (0), the outro. */
function goToTime(t) {
  const P = ctx.P;
  wakeAudio();
  P.t = t;
  P.jumped = t;
  P.item = null;
  P.said = null;
  P.ended = false;
  // the line found next draws its own picture: the outro frame, if the time is in it, is entered again over it
  P.outro = false;
  // focus on the end card about to hide moves to the play button, not to the page
  if ($('#sEnd').contains(document.activeElement)) $('#pPlay').focus();
  $('#sEnd').hidden = true;
  clearVoice();
  silenceShots();
  if (!P.playing) setPlaying(true);
}

function lineAria(it) {
  const line = $('#pLine'), n = ctx.P.items.length;
  line.setAttribute('aria-valuemax', String(n));
  line.setAttribute('aria-valuenow', String(it.i + 1));
  line.setAttribute('aria-valuetext', (it.i + 1) + ' / ' + n);
}

// lines per Page Up / Page Down on the progress slider
const PAGE_LINES = 5;

/* Slider keys of the progress line; ← and → are handled window-wide (bind). */
function lineKey(e) {
  const P = ctx.P;
  const steps = { ArrowUp: 1, ArrowDown: -1, PageUp: PAGE_LINES, PageDown: -PAGE_LINES };
  if (e.key !== 'Home' && e.key !== 'End' && !steps[e.key]) return;
  e.preventDefault();
  if (!P || !P.ready) return;
  if (steps[e.key]) jump(steps[e.key]);
  else goTo(e.key === 'Home' ? P.items[0] : P.items[P.items.length - 1]);
}

function seekAt(e) {
  const P = ctx.P;
  if (!P || !P.ready) return;
  const r = $('#pLine').getBoundingClientRect();
  const to = seekTarget(P.prep, clamp((e.clientX - r.left) / r.width) * P.prep.total);
  if (to.t === undefined) goTo(P.items[to.line]);
  else goToTime(to.t);
}

// longest wait for a recording's length and for the fonts
const LOAD_WAIT_MS = 4000;

/* A recording's length from the browser; 0 if it does not say within LOAD_WAIT_MS. */
const voiceDuration = src => new Promise(res => {
  const a = new Audio();
  a.preload = 'metadata';
  let wait = 0;
  const done = v => {
    clearTimeout(wait);
    silence(a);
    res(v);
  };
  a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0);
  a.onerror = () => done(0);
  wait = setTimeout(() => done(0), LOAD_WAIT_MS);
  a.src = src;
});

function flags(scene) {
  const fl = $('#pFlags'), data = ctx.data, total = scene.lines.length;
  fl.innerHTML = '';
  // html(): the strings are interface markup; names from modules are escaped
  const flag = text => fl.append(html('span', 'flag', text));
  if (scene.fb) flag(T('pl.notr', scene.fb, total));
  if (scene.voiced < total) flag(scene.voiced ? T('pl.voice', scene.voiced, total) : T('pl.novoice'));
  if (scene.drawn < scene.bgs.length && scene.kind !== 'lore') {
    flag(scene.drawn ? T('pl.bgs', scene.drawn, scene.bgs.length) : T('pl.nobg'));
  }
  const cast = [...new Set(scene.lines.filter(l => !isNarr(l)).map(l => l.who))];
  const noArt = cast.filter(w => data.speakers[w] && !data.speakers[w].sprite && !data.speakers[w].note);
  if (noArt.length) flag(T('pl.noart', noArt.map(w => data.speakers[w].name).join(', ')));
}

/* again: replay in the open player, keeping full screen. */
async function open(scene, settings, again = false) {
  close(again);
  if (!isOpen('player')) {
    opener = document.activeElement;
    // the same card may be both in "Now at the table" and in the gallery
    openerHome = opener && opener.closest('#now, #gallery');
  }
  ctx.S = settings;
  resetStage();
  const me = ctx.P = sceneState(scene);
  try {
    // the audio context is made inside the opening press: one made after the font and picture waits may stay suspended
    wakeAudio();
    $('#pCode').textContent = scene.id;
    $('#pTitle').textContent = scene.title;
    flags(scene);
    // focus starts on the play button, so Space pauses and Enter does not reopen the card behind
    setLayer('player', true);
    $('#pPlay').focus();
    size();
    syncBtn();
  } catch (e) {
    // a scene that cannot even be shown (odd module data) is closed with the reason, not left half open
    broken(e);
    return;
  }
  // the fonts are split by script and load lazily; without this, lines would be measured in the fallback font
  try {
    // the faces the lines use: regular, italic (narrator, voice-over), bold (nameplate); the size picks no face
    const fonts = ['40px', 'italic 40px', 'bold 40px'];
    const rr = rules(ctx.R);
    const families = [...new Set([rr.fontFamily, rr.plateFamily])];
    const own = ((ctx.data.lang_style || {})[I18N.lang] || {}).fonts || {};
    const sample = 'AaZz' + (own.sample || '');
    const loaded = Promise.all(families.flatMap(fam => fonts.map(f => document.fonts.load(`${f} "${fam}"`, sample))));
    // a font that does not come in time is not waited for, like a picture
    await Promise.race([loaded, new Promise(res => setTimeout(res, LOAD_WAIT_MS))]);
  } catch (e) {
    // wrap with whatever fonts are loaded
  }
  // closed, or another scene opened, meanwhile
  if (ctx.P !== me) return;
  // a scene that cannot be prepared (odd module data) closes with the reason instead of hanging on "Preparing…"
  try {
    await start(me, scene);
  } catch (e) {
    console.error(e);
    if (ctx.P !== me) return;
    close();
    notify(T.text('err.scene', e.message));
  }
}

/* The rest of open(), after the fonts. */
async function start(me, scene) {
  measure ??= canvasMeasure();
  const prep = prepare(scene, { data: ctx.data, R: ctx.R, S: ctx.S, measure, lineScene: ctx.lineScene });
  const extra = [prep.opening, prep.outcome].filter(Boolean).map(x => x.src);
  const pictures = new Set(prep.items.map(it => it.pic.src).concat(extra).filter(Boolean));
  const [durations] = await Promise.all([
    // voice_sec is read from the file header at load; the browser is asked only without it
    Promise.all(prep.items.map(it => (it.l.voice ? it.l.voice_sec || voiceDuration(media(it.l.voice)) : 0))),
    ...[...pictures].map(async x => {
      me.bars[x] = await bgBars(media(x));
    }),
  ]);
  if (ctx.P !== me) return;
  timeline(prep, durations);
  me.prep = prep;
  me.items = prep.items;
  buildAmbient(prep);
  buildVfx(prep);
  preloadVoices(0);
  keepAwake();
  me.ready = true;
  $('#stage').classList.remove('loading');
  render();
  me.started = true;
  playSound(UI_SOUNDS.sceneStart, 0.5);
  // the loading wait is not scene time
  me.last = performance.now();
  me.raf = requestAnimationFrame(loop);
  // a background tab gets no animation frames: time runs on a timer there
  me.tick = setInterval(() => {
    if (!ctx.P || performance.now() - ctx.P.last <= 180) return;
    try {
      // a visible tab that stalled keeps the frame cap
      frame(performance.now(), document.hidden ? TICK_STEP_MAX : FRAME_STEP_MAX);
    } catch (e) {
      broken(e);
    }
  }, 200);
}

/* soft: keep the player shown (replay). */
function close(soft) {
  const old = ctx.P;
  if (!old) return;
  cancelAnimationFrame(old.raf);
  clearInterval(old.tick);
  clearTimeout(old.dip);
  closeAudio();
  // pending callbacks of the old scene check ctx.P and stop
  ctx.P = null;
  const amb = (old.prep && old.prep.amb) || {};
  const sounds = [...old.vcache.values(), old.voice, ...old.shots, ...Object.values(amb)];
  sounds.filter(Boolean).forEach(silence);
  old.shots.length = 0;
  resetStage();
  if (soft === true) return;
  setLayer('player', false);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  // focus goes back to the opener; a card redrawn meanwhile (marked watched) is found again by its scene code
  let back = opener;
  opener = null;
  if (back && !back.isConnected && back.dataset && back.dataset.id) {
    back = (openerHome || document).querySelector(`.card[data-id="${CSS.escape(back.dataset.id)}"]`);
  }
  if (!back || !back.isConnected || back === document.body) {
    const id = CSS.escape(old.scene.id);
    back = $(`#gallery .card[data-id="${id}"]`) || $(`.card[data-id="${id}"]`) || $('#q') || $('#openSettings');
    if (back) back.focus({ preventScroll: true });
  } else {
    back.focus();
  }
}

let bound = false;

function bind() {
  bound = true;
  $('#pClose').onclick = () => close();
  $('#pPrev').onclick = () => jump(-1);
  $('#pNext').onclick = () => jump(1);
  $('#pPlay').onclick = () => setPlaying(!ctx.P.playing);
  $('#pLine').onclick = seekAt;
  $('#pLine').onkeydown = lineKey;
  $('#stage').onclick = e => {
    if (e.target.closest('#sEnd')) return;
    if (!ctx.S.autoplay) jump(1);
    else setPlaying(!ctx.P.playing);
  };
  $('#pFull').onclick = () => {
    const p = $('#player');
    // some phones refuse full screen for an element
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (p.requestFullscreen) p.requestFullscreen().catch(() => {});
  };
  $('#eAgain').onclick = () => open(ctx.P.scene, ctx.S, true);
  $('#eBack').onclick = () => close();
  new ResizeObserver(() => ctx.P && size()).observe($('#stage'));
  addEventListener('keydown', e => {
    if (!ctx.P || (e.target instanceof Element && e.target.matches('input,select'))) return;
    if (e.key === 'Escape') {
      close();
      return;
    }
    // leave browser shortcuts alone
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // Enter and Space on a button press that button
    const onButton = e.target instanceof Element && e.target.closest('button');
    if (e.key === 'ArrowRight' || (e.key === 'Enter' && !onButton)) {
      jump(1);
    } else if (e.key === 'ArrowLeft') {
      jump(-1);
    } else if (e.key === ' ' && !onButton) {
      e.preventDefault();
      setPlaying(!ctx.P.playing);
    } else if (e.code === 'KeyF') {
      // e.code: the F key in any keyboard layout
      $('#pFull').click();
    }
  });
}

/* Called on every game change with the game (state.js app.data) and its line → scene index (app.lineScene);
   buttons and keys are bound once. */
function init(data, lineScene) {
  ctx.data = data;
  ctx.R = data.rules;
  ctx.lineScene = lineScene;
  applyRules();
  if (!bound) bind();
}

export const Player = {
  init, open, close,
  isOpen: () => !!ctx.P,
};
