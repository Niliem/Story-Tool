/* The scene's time. By lines: when each line and page is shown (timeline), the line at a time, where a jump goes.
   By pictures: runs of lines on the same picture (segments) and the fades of what plays on them, shared by the
   background sounds (sound.js) and the visual effects (fx.js). Pure data, no DOM. */
import { clamp } from '../util.js';
import { lineSeconds } from '../data/rules.js';

/* Runs of lines with the same picture in the same weather (an item's air, else its bg): {air, bg, start, end, names},
   names: what map gives the air (sound layers or visual effects). The first starts at 0, the last runs to the end. An
   outro of another picture is a segment of its own. */
export function segsOf(p, map) {
  const segs = [];
  const names = air => (map && map[air]) || [];
  for (const it of p.items) {
    const air = it.air || it.bg;
    const last = segs[segs.length - 1];
    if (last && last.air === air) last.end = it.end;
    else segs.push({ air, bg: it.bg, start: it.start, end: it.end, names: names(air) });
  }
  if (!segs.length) return segs;
  segs[0].start = 0;
  const last = segs[segs.length - 1];
  // an outro on the last line's picture goes on in its segment, in the weather of the last line
  if (p.outcome && p.outcome.bg !== last.bg) {
    last.end = p.speechEnd;
    const air = p.outcome.air || p.outcome.bg;
    segs.push({ air, bg: p.outcome.bg, start: p.speechEnd, end: p.total, names: names(air) });
  } else {
    last.end = p.total;
  }
  return segs;
}

/* Progress 0…1 of a fade of len seconds after x; len 0 is a cut. */
const ramp = (x, len) => (len > 0 ? clamp(x / len) : x >= 0 ? 1 : 0);

/* Layer volume 0…1 at t: fades in during the lead before its segment, out during the tail before its end. A name
   present on both sides of a boundary is not interrupted. early false: the fade-in starts with the segment itself, for
   what is seen, so the next place's effect never shows over the picture before it. */
export function fadeGain(p, segs, name, t, { early = true } = {}) {
  let g = 0;
  segs.forEach((s, k) => {
    if (!s.names.includes(name)) return;
    const prev = segs[k - 1], next = segs[k + 1];
    const cont0 = prev && prev.names.includes(name);
    const cont1 = next && next.names.includes(name);
    const half = (s.end - s.start) / 2;
    // an early fade-in takes at most half of the segment before, one inside the segment at most half of its own
    const fin = k === 0 || !early ? Math.min(p.lead, half) : Math.min(p.lead, (prev.end - prev.start) / 2);
    const fout = Math.min(p.tail, half);
    let v = 0;
    if (k === 0 || !early) {
      if (t >= s.start && t < s.end) v = cont0 ? 1 : ramp(t - s.start, fin);
    } else if (t >= s.start - fin && t < s.end) {
      // the fade-in happens at the end of the previous segment
      v = cont0 ? 1 : ramp(t - (s.start - fin), fin);
    }
    if (t >= s.end - fout && !cont1) v = Math.min(v, ramp(s.end - t, fout));
    g = Math.max(g, v);
  });
  return g;
}

/* The line shown at time t; the first during the title card, the last during the outro. */
export function lineAt(items, t) {
  const k = items.findIndex(x => t < x.end);
  return k < 0 ? items.length - 1 : k;
}

/* Where d lines forward or back goes from time t: {line} or {t}; null forward from the end. The title card is left by a
   step forward and is not gone back to (back on the first line starts the line again); forward on the last line goes to
   the outro, then to the end. */
export function jumpTarget(p, t, d) {
  if (d > 0 && t >= p.total) return null;
  const last = p.items.length - 1;
  const within = k => Math.max(0, Math.min(last, k));
  if (t < p.items[0].start) return d > 0 ? { line: within(d - 1) } : { t: 0 };
  if (d < 0 && t >= p.speechEnd) return { line: within(last + d + 1) };
  const cur = lineAt(p.items, t);
  if (d > 0 && cur === last) return { t: t >= p.speechEnd ? p.total : p.speechEnd };
  return { line: within(cur + d) };
}

/* Where a click on the progress line at time t goes: {t} or {line}. The line shows time: its part before the first
   line is the title card, the one after the last line the outro. */
export function seekTarget(p, t) {
  if (p.opening && t < p.lead) return { t: 0 };
  if (p.outcome && t >= p.speechEnd) return { t: p.speechEnd };
  return { line: lineAt(p.items, t) };
}

/* A line lasts as long as its recording (durations[k]) or its text (lineSeconds); its pages share that by length. */
export function timeline(p, durations) {
  let t = p.lead;
  p.items.forEach((it, k) => {
    const chars = it.pages.reduce((a, x) => a + x.text.length, 0) || 1, vd = durations[k] || 0;
    const sec = lineSeconds(it.l.text, it.narr, vd, p.rr);
    it.voiceDur = vd;
    it.start = t;
    let pt = t;
    for (const pg of it.pages) {
      pg.start = pt;
      pg.dur = sec * (pg.text.length || 1) / chars;
      pt += pg.dur;
    }
    it.end = pt + p.hold;
    t = it.end;
  });
  p.speechEnd = t;
  p.total = t + p.outcomeHold + p.tail;
}
