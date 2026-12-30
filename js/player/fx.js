/* Visual effects of the catalog (rules.js visualEffect): particles on a canvas, or CSS overlays. They fade like ambient
   layers (timeline.js fadeGain), so an effect shared by neighboring pictures is not interrupted, but only once their
   picture is shown. */
import { $, cachedEl, el, stillness } from '../util.js';
import { ctx, FRAME } from './ctx.js';
import { segsOf, fadeGain } from './timeline.js';
import { transition } from './prepare.js';

// catalog layer → frame layer: overlays go into .fx-layer.<place>, particles onto its canvas
const PLACE = { over_characters: 'front', over_background: 'back' };
const CANVAS = { front: '#sFx', back: '#sFxBack' };
// a full turn, radians
const TURN = Math.PI * 2;
// cap on canvas pixels per page pixel: sharp on HiDPI without 4× the drawing on the densest screens
const MAX_DENSITY = 2;

/* The segments of the visual effects (timeline.js segsOf), moved to when their pictures are seen. */
export function vfxSegs(p, R) {
  const segs = segsOf(p, p.scene.vfx);
  // the opening picture is not the first place: its effects start with the first line
  if (p.opening && segs.length) segs[0].start = p.lead;
  // a picture reached through black is shown at the middle of the dip: its effects start there, not over the picture
  // before, whose effects stay until then (an effect of both is not interrupted)
  for (let k = 1; k < segs.length; k++) {
    const tr = transition(R, segs[k - 1].bg, segs[k].bg, p.own);
    if (tr.type !== 'dip_to_black') continue;
    // a long dip onto a picture held for a short line: its effects are not drawn at all, never past its end
    segs[k].start = Math.min(segs[k].start + tr.sec / 2, segs[k].end);
    segs[k - 1].end = segs[k].start;
  }
  return segs;
}

export function buildVfx(p) {
  const r = Math.random;
  const between = ([a, b]) => a + r() * (b - a);
  const catalog = ctx.data.visual || {};
  p.vsegs = vfxSegs(p, ctx.R);
  p.vfx = {};
  for (const name of new Set(p.vsegs.flatMap(s => s.names))) {
    const d = catalog[name];
    // unknown or undrawable (the check reports both)
    if (!d) continue;
    const e = { g: 0, place: PLACE[d.layer], node: null, particles: d.particles || null, parts: [] };
    if (d.overlay) {
      e.node = el('i', 'fx ' + d.overlay);
      $('.fx-layer.' + e.place).append(e.node);
    } else {
      for (let i = 0; i < d.particles.count; i++) {
        e.parts.push({
          x: r() * FRAME.w, y: r() * FRAME.h, vy: between(d.particles.fall), vx: between(d.particles.drift),
          s: between(d.particles.size), a: between(d.particles.opacity), ph: r() * TURN,
        });
      }
    }
    p.vfx[name] = e;
  }
}

export function updateVfx(p, t) {
  for (const [name, e] of Object.entries(p.vfx)) {
    e.g = fadeGain(p, p.vsegs, name, t, { early: false });
    if (e.node) e.node.style.opacity = e.g.toFixed(3);
  }
}

/* k: page pixels per layout pixel; density: canvas pixels per page pixel (shadowBlur ignores the transform). */
function drawParticles(g, e, dt, k, w, h, density) {
  const d = e.particles;
  if (d.veil) {
    g.globalAlpha = e.g;
    g.fillStyle = d.veil;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }
  g.fillStyle = `rgb(${d.rgb})`;
  // the glow is the shadow of each particle, as strong as the particle shows
  g.shadowColor = `rgba(${d.rgb},0.9)`;
  g.shadowBlur = d.glow ? 6 * k * density : 0;
  for (const p of e.parts) {
    p.ph += dt * 1.3;
    p.x += (p.vx + Math.sin(p.ph) * 14) * dt;
    p.y += p.vy * dt;
    // a particle that leaves the frame comes back on the other side
    if (p.y > FRAME.h + 10) {
      p.y = -10;
      p.x = Math.random() * FRAME.w;
    }
    if (p.y < -12) {
      p.y = FRAME.h + 8;
      p.x = Math.random() * FRAME.w;
    }
    if (p.x > FRAME.w + 20) p.x = -20;
    if (p.x < -22) p.x = FRAME.w + 18;
    // the color is set once for the effect: only how much of it shows differs between particles
    g.globalAlpha = (d.glow ? p.a * (0.6 + 0.4 * Math.sin(p.ph * 3)) : p.a) * e.g;
    g.beginPath();
    if (d.streak) g.ellipse(p.x * k, p.y * k, p.s * 2.6 * k, p.s * 0.55 * k, Math.atan2(p.vy, p.vx), 0, TURN);
    else g.arc(p.x * k, p.y * k, p.s * 0.5 * k, 0, TURN);
    g.fill();
  }
  g.globalAlpha = 1;
  g.shadowBlur = 0;
}

// the canvases with nothing drawn on them
const empty = new WeakSet();

export function drawVfx(dt) {
  const { w, h } = ctx.view, k = w / FRAME.w, P = ctx.P;
  // device pixels for sharpness, drawn in page pixels
  const density = Math.min(MAX_DENSITY, globalThis.devicePixelRatio || 1);
  const cw = Math.round(w * density), ch = Math.round(h * density);
  for (const [place, selector] of Object.entries(CANVAS)) {
    const cv = cachedEl(selector);
    if (cv.width !== cw || cv.height !== ch) {
      cv.width = cw;
      cv.height = ch;
      empty.delete(cv);
    }
    const seen = Object.values(P.prep.vfx).filter(e => e.place === place && e.particles && e.g > 0.003);
    // nothing to draw and nothing left from the frame before: most scenes have no particles at all
    if (!seen.length && empty.has(cv)) continue;
    const g = cv.getContext('2d');
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, w, h);
    for (const e of seen) drawParticles(g, e, stillness && stillness.matches ? 0 : dt, k, w, h, density);
    if (seen.length) empty.delete(cv);
    else empty.add(cv);
  }
}
