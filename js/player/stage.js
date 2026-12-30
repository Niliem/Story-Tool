/* Scene frame: picture (two layers for crossfades), figure, sprites, text box, note sheet, subtitles.
   Sizes are in layout units (ctx.js FRAME), scaled by --u. */
import { T } from '../i18n.js';
import { media, cssUrl, $, el, esc, clamp, U, stillness } from '../util.js';
import { ctx, FRAME } from './ctx.js';
import { playSound } from './sound.js';
import { transition } from './prepare.js';
import { rules, FONT_FALLBACK, DEFAULT_COLORS, UI_SOUNDS } from '../data/rules.js';

// sprite metrics: bounding box and body center, measured from the alpha channel
let metrics = {};

// how long a picture may load before the frame goes on without it
const IMAGE_WAIT_MS = 4000;
// a note filters the frame (app.css .stage.note); picture and figure set their transition inline for crossfades, so
// the filter's transition is repeated there, or they would snap while the rest fades
const NOTE_FADE = 'filter .5s';

/* Aspect ratio, or 0 (an SVG without width and height). */
function ratio(img) {
  const ar = img.naturalWidth / img.naturalHeight;
  return Number.isFinite(ar) && ar > 0 ? ar : 0;
}

/* {img, late}: img null if it failed or is late; a late one is not cached, so the next scene measures it again. */
function loadImage(src) {
  return new Promise(res => {
    const img = new Image();
    const wait = setTimeout(() => res({ img: null, late: true }), IMAGE_WAIT_MS);
    img.onload = () => {
      clearTimeout(wait);
      res({ img, late: false });
    };
    img.onerror = () => {
      clearTimeout(wait);
      res({ img: null, late: false });
    };
    img.src = src;
  });
}

/* Fractions of the art; null for art of no size. */
function measureSprite(img) {
  const ar = ratio(img);
  if (!ar) return null;
  const m = { x0: 0, y0: 0, x1: 1, y1: 1, cx: 0.5, ar };
  try {
    const h = 200, w = Math.max(1, Math.round(h * m.ar)), c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, cnt = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = d[(y * w + x) * 4 + 3];
        if (a > 40) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
        if (a > 128) {
          sum += x;
          cnt++;
        }
      }
    }
    if (x1 > x0 && y1 > y0) {
      Object.assign(m, { x0: x0 / w, x1: (x1 + 1) / w, y0: y0 / h, y1: (y1 + 1) / h });
      m.cx = cnt ? (sum / cnt / w - m.x0) / (m.x1 - m.x0) : 0.5;
    }
  } catch (e) {
    // unreadable pixels (tainted canvas): use the whole image
  }
  return m;
}

function spriteMetrics(src) {
  if (metrics[src]) return metrics[src];
  const kept = metrics;
  return (metrics[src] = loadImage(src).then(({ img, late }) => {
    if (late) delete kept[src];
    return img ? measureSprite(img) : null;
  }));
}

// black letterbox bars baked into pictures are cropped
let bars = {};

/* The modules changed: picture addresses are new. */
export function forgetPictures() {
  metrics = {};
  bars = {};
}

const FRAME_RATIO = FRAME.w / FRAME.h;
// a picture this many times wider or narrower than the frame is shown whole
const WHOLE_RATIO = 2;
const NO_BARS = { top: 0, bot: 0, ar: FRAME_RATIO };

/* {top, bot}: bars as fractions of the height; ar: aspect ratio. */
function measureBars(img) {
  let top = 0, bot = 0;
  try {
    const w = 64, h = 180, c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const dark = y => {
      let m = 0;
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        m += d[k] + d[k + 1] + d[k + 2];
      }
      return m / (w * 3) < 14;
    };
    while (top < h / 4 && dark(top)) top++;
    while (bot < h / 4 && dark(h - 1 - bot)) bot++;
    top /= h;
    bot /= h;
  } catch (e) {
    // unreadable pixels: no bars
  }
  return { top, bot, ar: ratio(img) || NO_BARS.ar };
}

export function bgBars(src) {
  if (bars[src]) return bars[src];
  const kept = bars;
  return (bars[src] = loadImage(src).then(({ img, late }) => {
    if (late) delete kept[src];
    return img ? measureBars(img) : NO_BARS;
  }));
}

export function setBg(pic, tr) {
  const P = ctx.P, R = ctx.R, src = pic.src;
  const rr = rules(R);
  // slow push-in
  const cam = P.prep.lore ? { from: rr.loreCameraFrom, to: rr.loreCameraTo, sec: rr.loreCameraSec } : { from: rr.cameraFrom, to: rr.cameraTo, sec: rr.cameraSec };
  P.picKey = pic.key;
  P.picBg = pic.bg;
  // cancel a pending dip; renderCover() of index.js owns the veil again
  clearTimeout(P.dip);
  P.dipUntil = 0;
  // layers swap only when shown, so a dip cancelled before its middle leaves them as they are
  const show = () => {
    P.bgTop = P.bgTop === 'A' ? 'B' : 'A';
    const node = $('#sBg' + P.bgTop);
    const other = $('#sBg' + (P.bgTop === 'A' ? 'B' : 'A'));
    node.className = 'stage-bg' + (src || pic.fig ? '' : ' ph');
    node.dataset.id = pic.bg ? pic.bg + T('pl.bgwait') : '';
    // the picture without its bars covers the frame
    const b = src && P.bars[src], cut = b ? b.top + b.bot : 0;
    if (!src && pic.fig) {
      node.style.backgroundImage = 'var(--fig-backdrop)';
      node.style.backgroundSize = 'cover';
      node.style.backgroundPosition = '50% 50%';
    } else {
      node.style.backgroundImage = src ? `url("${cssUrl(media(src))}")` : '';
      node.style.backgroundSize = cut ? `auto ${Math.max(100 / (1 - cut), 100 * FRAME_RATIO / b.ar)}%` : 'cover';
      node.style.backgroundPosition = cut ? `50% ${b.top / cut * 100}%` : '50% 50%';
      if (b && (b.ar / FRAME_RATIO >= WHOLE_RATIO || FRAME_RATIO / b.ar >= WHOLE_RATIO)) {
        node.style.backgroundImage = `url("${cssUrl(media(src))}"), var(--whole-backdrop)`;
        node.style.backgroundSize = 'contain, cover';
        node.style.backgroundPosition = '50% 50%';
      }
    }
    node.style.animation = 'none';
    // force a reflow so the animation restarts
    void node.offsetWidth;
    node.style.setProperty('--z0', cam.from);
    node.style.setProperty('--z', cam.to);
    node.style.animation = `nwzoom ${cam.sec}s linear forwards`;
    const d = tr.type === 'crossfade' ? (P.prep.lore ? rr.lorePictureSec : tr.sec) : 0;
    node.style.transition = other.style.transition = `opacity ${d}s, ${NOTE_FADE}`;
    node.style.opacity = 1;
    other.style.opacity = 0;
  };
  if (tr.type === 'dip_to_black' && P.started) {
    const veil = $('#sVeil');
    P.dipUntil = performance.now() + tr.sec * 1000;
    veil.style.transition = `opacity ${tr.sec / 2}s`;
    veil.style.opacity = 1;
    P.dip = setTimeout(() => {
      show();
      veil.style.opacity = P.veilBase;
    }, tr.sec * 500);
  } else {
    show();
  }
  if (tr.sound && P.started) playSound(tr.sound, 0.5);
}

function clearFig() {
  document.querySelectorAll('.stage-fig').forEach(n => {
    n.style.transition = 'none';
    n.style.opacity = 0;
    n.style.backgroundImage = '';
    void n.offsetWidth;
  });
}

// crossfades through the second layer
export function setFig(src) {
  const P = ctx.P;
  if (src === P.figKey) return;
  P.figKey = src;
  const rr = rules(ctx.R), d = rr.figureFade;
  P.figTop = P.figTop === 'A' ? 'B' : 'A';
  const layer = P.figTop;
  const node = $('#sFig' + layer);
  const other = $('#sFig' + (layer === 'A' ? 'B' : 'A'));
  other.style.transition = `opacity ${P.started ? d : 0}s, ${NOTE_FADE}`;
  other.style.opacity = 0;
  // the figure enters after the picture
  node.style.transition = src ? `opacity ${d}s ${rr.figureDelay}s, ${NOTE_FADE}` : `opacity ${P.started ? d : 0}s, ${NOTE_FADE}`;
  if (!src) {
    node.style.opacity = 0;
    return;
  }
  node.classList.toggle('shadow', rr.figureShadow);
  node.style.backgroundImage = `url("${cssUrl(media(src))}")`;
  node.style.top = (100 - rr.figureHeight) + '%';
  node.style.backgroundPositionX = rr.figureX + '%';
  void node.offsetWidth;
  node.style.opacity = 1;
}

export async function setSprites(it) {
  const rr = rules(ctx.R);
  const box = $('#sSprites');
  const want = new Map();
  const n = it.left.length + it.right.length;
  const H = FRAME.h * (n >= 3 ? rr.heightRatioCrowded : rr.heightRatio);
  const top = FRAME.h - rr.safeMargin - rr.boxHeight;
  const leftX = k => (it.left.length === 2 ? [rr.slotLeftOuter, rr.slotLeftInner][k] : rr.slotLeft);
  const rightX = k => (it.right.length === 2 ? [rr.slotRightInner, rr.slotRightOuter][k] : rr.slotRight);
  it.left.forEach((w, k) => want.set(w, { x: leftX(k), flip: false }));
  it.right.forEach((w, k) => want.set(w, { x: rightX(k), flip: true }));
  // taken before the await: characters present at scene start enter silently however long their art takes
  // nor on a frame without characters (the title card, the outro): a jump there draws the line under it
  const quiet = !ctx.P.started || offSpeech();
  for (const d of [...box.children]) {
    if (!want.has(d.dataset.who)) {
      d.classList.add('out');
      setTimeout(() => d.remove(), rr.exitSec * 1000);
    }
  }
  for (const [w, pos] of want) {
    const info = ctx.data.speakers[w] || {}, src = info.sprite ? media(info.sprite) : null;
    const m = (src && await spriteMetrics(src)) || null;
    // closed, another line shown, or the outro took the stage
    if (!ctx.P || ctx.P.item !== it || ctx.P.outro) return;
    // one broken character does not keep the others off the stage
    try {
      placeSprite(box, it, w, pos, { info, src, m, H, top, rr, quiet });
    } catch (e) {
      console.error(e);
    }
  }
}

/* Add the character if new, place it in its slot, give it its art once measured. */
function placeSprite(box, it, w, pos, { info, src, m, H, top, rr, quiet }) {
  // looked up after the await: a repeated call may have added the sprite meanwhile
  let d = [...box.children].find(x => x.dataset.who === w && !x.classList.contains('out'));
  const bw = m ? m.ar * (m.x1 - m.x0) / (m.y1 - m.y0) : 0.42, W = H * bw, cx = m ? (pos.flip ? 1 - m.cx : m.cx) : 0.5;
  if (!d) {
    d = el('div', 'sprite enter' + (m ? '' : ' ph'));
    d.dataset.who = w;
    d.style.setProperty('--c', info.color || DEFAULT_COLORS.speaker);
    d.style.setProperty('--from', pos.flip ? '6%' : '-6%');
    d.append(el('div', 'crop'));
    box.append(d);
    requestAnimationFrame(() => d.classList.remove('enter'));
    if (!quiet) playSound(UI_SOUNDS.spriteEnter, 0.35);
  }
  d.style.width = U(W);
  d.style.height = U(H);
  d.style.left = U(pos.x - cx * W);
  d.style.top = U(top + H * rr.sinkRatio - H);
  d.style.setProperty('--w', bw);
  d.classList.toggle('flip', pos.flip);
  d.classList.toggle('on', it.active === w);
  if (m) {
    // a placeholder drawn while the art was late gets it now
    if (!d.querySelector('img')) {
      const im = el('img');
      im.src = src;
      im.alt = '';
      d.firstChild.append(im);
      d.classList.remove('ph');
    }
    const img = d.querySelector('img'), ih = H / (m.y1 - m.y0), iw = ih * m.ar;
    img.style.height = U(ih);
    img.style.width = U(iw);
    img.style.left = U(-m.x0 * iw);
    img.style.top = U(-m.y0 * ih);
  }
}

/* The time is before the first line or after the last: the title card or the outro, where no line is shown. */
const offSpeech = () => {
  const P = ctx.P, p = P.prep;
  return !!p && (P.t < p.lead || P.t >= p.speechEnd);
};

/* Draws line it: picture, figure, nameplate, box, sprites, line counter. */
export function showItem(it) {
  const P = ctx.P;
  const prev = P.items[it.i - 1];
  // from the picture on screen: the line before, or an outro left or a line jumped from
  let tr = P.picBg !== undefined ? transition(ctx.R, P.picBg, it.bg, P.prep.own) : { type: 'none' };
  // the title card gives way softly, as when it is played through: no dip to black, no sound of a new place
  if (P.onOpening) tr = { type: 'crossfade', sec: rules(ctx.R).samePlaceSec };
  // a jump to the outro: the picture of the last line is under it, the outro brings its own change
  if (P.prep.outcome && P.t >= P.prep.speechEnd) tr = { type: 'none' };
  // title card until speech begins
  if (P.prep.opening && P.t < P.prep.lead) {
    if (P.picKey !== P.prep.opening.key) setBg(P.prep.opening, { type: 'none' });
    P.onOpening = true;
  } else {
    P.onOpening = false;
    if (P.picKey !== it.pic.key) setBg(it.pic, tr);
  }
  setFig(P.onOpening ? null : it.pic.fig);
  const st = $('#stage');
  st.classList.toggle('note', it.note);
  st.classList.toggle('lore', it.lore);
  st.style.setProperty('--c', it.color);
  $('#sPlate').textContent = it.plate;
  $('#sPlate').classList.toggle('right', it.side === 'right');
  $('#sBox').classList.toggle('noplate', !it.plate);
  $('#sBox').classList.toggle('italic', it.narr || it.vo);
  if (it.note && (!prev || !prev.note) && P.started && !offSpeech()) playSound(UI_SOUNDS.noteOpen, 0.6);
  if (it.note) $('#sNoteSign').textContent = '— ' + ((ctx.data.speakers[it.l.who] || {}).name || '');
  setSprites(it);
  $('#pCount').textContent = (it.i + 1) + ' / ' + P.items.length;
}

export function showPage(it, k) {
  const P = ctx.P, pg = it.pages[k];
  P.pageIdx = k;
  const html = pg.lines.map(l => `<span class="ln">${esc(l)}</span>`).join('');
  if (it.note) {
    $('#sNoteText').innerHTML = html;
  } else if (it.lore) {
    $('#sSub').innerHTML = html;
  } else {
    $('#sText').innerHTML = html;
    $('#sBox').style.setProperty('--extra', Math.max(0, pg.lines.length - rules(ctx.R).maxLines));
  }
  const pager = it.pages.length > 1 ? `${k + 1}/${it.pages.length}` : '';
  $('#sPager').textContent = it.note || it.lore ? '' : pager;
  $('#sNotePager').textContent = it.note ? pager : '';
  if (k > 0 && P.started) playSound(UI_SOUNDS.pageTurn, 0.3);
  P.spans = [...(it.note ? $('#sNoteText') : it.lore ? $('#sSub') : $('#sText')).querySelectorAll('.ln')];
  P.spans.forEach(s => {
    s.dataset.t = s.textContent;
  });
  P.shown = -1;
}

/* How far reveal() types to show the lines whole: each line and one step after all but the last. A word broken over
   two lines has no space there, so the page's own text is shorter than this. */
export const typedLength = lines => Math.max(0, lines.reduce((n, l) => n + l.length + 1, 0) - 1);

/* Typing with a soft edge. pos: typed characters of the page (fractional). Untyped text stays in the layout, invisible,
   so lines do not jump. */
export function reveal(pos) {
  const P = ctx.P, rr = rules(ctx.R), edge = rr.softEdge;
  const rise = stillness && stillness.matches ? 0 : rr.risePx;
  pos = Math.round(pos * 8) / 8;
  if (pos === P.shown) return;
  P.shown = pos;
  let base = 0;
  for (const s of P.spans) {
    const t = s.dataset.t;
    // a place between the two halves of a character outside the basic plane (an emoji) moves past it
    const whole = i => (i > 0 && i < t.length && /[\uDC00-\uDFFF]/.test(t[i]) && /[\uD800-\uDBFF]/.test(t[i - 1]) ? i + 1 : i);
    const full = whole(clamp(Math.floor(pos - edge - base + 1), 0, t.length));
    const end = whole(clamp(Math.ceil(pos - base), full, t.length));
    let h = esc(t.slice(0, full));
    for (let j = full; j < end; j++) {
      const a = clamp((pos - (base + j)) / (edge || 1));
      const lift = U(((1 - a) * rise).toFixed(1));
      const c = /[\uD800-\uDBFF]/.test(t[j]) ? t.slice(j, j + 2) : t[j];
      h += a >= 1 ? esc(c) : `<b style="opacity:${a.toFixed(2)};top:${lift}">${esc(c)}</b>`;
      j += c.length - 1;
    }
    s.innerHTML = h + (end < t.length ? `<i>${esc(t.slice(end))}</i>` : '');
    base += t.length + 1;
  }
}

export function resetStage() {
  clearFig();
  // the place in the scene before: not told while the next one is prepared
  const line = $('#pLine');
  line.setAttribute('aria-valuemax', '1');
  line.setAttribute('aria-valuenow', '1');
  line.removeAttribute('aria-valuetext');
  for (const x of ['A', 'B']) {
    const n = $('#sBg' + x);
    n.style.transition = 'none';
    n.style.animation = 'none';
    n.style.opacity = 0;
    n.style.backgroundImage = '';
    n.className = 'stage-bg';
    n.dataset.id = '';
  }
  for (const q of ['#sSprites', '#sText', '#sSub', '#sNoteText', '#sNoteSign', '#sPlate', '#sPager', '#sNotePager']) {
    $(q).innerHTML = '';
  }
  for (const cv of document.querySelectorAll('.fx-canvas')) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  // fx.js overlays
  document.querySelectorAll('.fx-layer .fx').forEach(n => n.remove());
  const v = $('#sVeil');
  v.style.transition = 'none';
  v.style.opacity = 1;
  $('#sFlash').style.opacity = 0;
  $('#sEnd').hidden = true;
  $('#pFill').style.transform = '';
  $('#pCount').textContent = '';
  $('#stage').className = 'stage loading';
}

export function size() {
  const st = $('#stage');
  ctx.view = { w: st.clientWidth, h: st.clientHeight };
  st.style.setProperty('--u', (ctx.view.w / FRAME.w) + 'px');
}

/* scene.yaml look values (validated by rules.js) as CSS variables for app.css. */
export function applyRules() {
  const rr = rules(ctx.R), st = $('#stage');
  const set = (k, v) => st.style.setProperty(k, v);
  const family = name => `"${name}", ${FONT_FALLBACK}`;
  // only #rrggbb gets the opacity; other color forms pass unchanged
  const rgba = (c, a) => {
    const m = /^#([0-9a-f]{6})$/i.exec(c);
    if (!m) return c;
    const n = parseInt(m[1], 16);
    return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`;
  };
  set('--tb-side', (FRAME.w - rr.textWidth) / 2);
  set('--tb-bottom', rr.safeMargin);
  set('--tb-h', rr.boxHeight);
  set('--tb-pad-y', rr.padY);
  set('--tb-pad-x', rr.padX);
  set('--tb-bg', rgba(rr.boxColor, rr.boxOpacity));
  set('--tb-border', rr.boxBorder);
  set('--tb-bw', rr.boxBorderWidth);
  set('--tb-rad-top', rr.radiusTop);
  set('--tb-rad-bot', rr.radiusBottom);
  set('--tb-blur', rr.backdropBlur);
  set('--tb-contrast', rr.backdropContrast);
  set('--tb-edge', rr.edgeHeight);
  set('--tb-font', rr.fontSize);
  set('--tb-lh', rr.lineHeight);
  set('--tb-line', rr.fontSize * rr.lineHeight);
  set('--tb-family', family(rr.fontFamily));
  set('--tb-outline', rr.outlineColor);
  set('--tb-ow', rr.outlineWidth);
  set('--tb-count', rr.counterColor);
  set('--tb-count-size', rr.counterSize);
  set('--np-offset', rr.plateOffset);
  set('--np-overlap', rr.plateOverlap);
  set('--np-h', rr.plateHeight);
  set('--np-bevel', rr.plateBevel);
  set('--np-pad', rr.platePadX);
  set('--np-orn', rr.ornamentSize);
  set('--np-font', rr.plateFontSize);
  set('--np-weight', rr.plateWeight);
  set('--np-family', family(rr.plateFamily));
  set('--np-color', rr.plateTextColor);
  set('--np-bg', rgba(rr.plateColor, rr.plateOpacity));
  set('--np-bw', rr.plateBorderWidth);
  set('--sp-l-scale', rr.listenScale);
  set('--sp-l-bright', rr.listenBright);
  set('--sp-l-sat', rr.listenSat);
  set('--sp-s-scale', rr.speakScale);
  set('--sp-s-bright', rr.speakBright);
  set('--sp-glow-blur', rr.glowBlur);
  set('--sp-glow-w', rr.glowWidth);
  set('--sp-glow-pct', rr.glowOpacity * 100 + '%');
  set('--sp-focus', rr.focusSec + 's');
  set('--sp-enter', rr.enterSec + 's');
  set('--sp-exit', rr.exitSec + 's');
  set('--note-bright', rr.noteBright);
  set('--note-blur', rr.noteBlur);
  set('--note-w', rr.noteWidth);
  set('--note-font', rr.noteFontSize);
  set('--note-pad', rr.notePad);
  set('--sub-side', (FRAME.w - rr.subWidth) / 2);
  set('--sub-font', rr.subFontSize);
}
