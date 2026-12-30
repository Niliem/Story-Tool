/* Wrapping and pagination. measure(text, font) gives a width: a canvas in the browser, any function in tests. */

import { rules, FONT_FALLBACK, NOTE_LINE_HEIGHT, NOTE_FOOT } from '../data/rules.js';

export function canvasMeasure() {
  const g = document.createElement('canvas').getContext('2d');
  return (text, font) => {
    g.font = font;
    return g.measureText(text).width;
  };
}

/* From line limit on, reserve is kept free on the right for the marker and the page counter. A word wider than a
   whole line is broken where the line is full. */
export function wrap(measure, text, font, width, limit, reserve) {
  const lines = [];
  let cur = '';
  for (let w of text.split(/\s+/).filter(Boolean)) {
    while (w) {
      const room = width - (lines.length >= limit - 1 ? reserve : 0), next = cur ? cur + ' ' + w : w;
      if (measure(next, font) <= room) {
        cur = next;
        break;
      }
      if (cur) {
        lines.push(cur);
        cur = '';
        continue;
      }
      // a word that fits the whole line stays whole on a line of its own, though it runs into the reserve
      if (measure(w, font) <= width) {
        cur = w;
        break;
      }
      // as much of the word as fits, at least one character (by code points: an emoji stays whole)
      let fit = '';
      for (const c of w) {
        if (fit && measure(fit + c, font) > room) break;
        fit += c;
      }
      lines.push(fit);
      w = w.slice(fit.length);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/* The sentences of text, each ending at . ! ? or … before spaces, which are dropped. Written without a lookbehind:
   Safari before 16.4 cannot parse one, and the whole page would not load. */
export function sentences(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?…]\s+/g)) {
    out.push(text.slice(from, m.index + 1));
    from = m.index + m[0].length;
  }
  out.push(text.slice(from));
  return out;
}

// above this many sentences pages are filled greedily instead of evened out
const EVEN_MAX = 60;

/* Pages of whole sentences: fewest pages, then most even lengths. A sentence longer than maxLines lines gets a page of
   longLines lines. */
export function paginate(measure, text, font, width, maxLines, longLines, reserve) {
  if (!text.trim()) return [{ text: '', lines: [] }];
  const sn = sentences(text.trim()), n = sn.length;
  const join = (i, j) => sn.slice(i, j).join(' ');
  const fits = (i, j) => j - i === 1 || wrap(measure, join(i, j), font, width, maxLines, reserve).length <= maxLines;
  // [pages, sum of squared lengths, from]
  const best = Array.from({ length: n + 1 }, () => [Infinity, Infinity, -1]);
  best[0] = [0, 0, -1];
  // greedy for huge lines (only a broken module has them): the even search would take minutes
  if (n > EVEN_MAX) {
    let from = 0;
    while (from < n) {
      // the furthest end that fits: doubling steps, then bisection, so no try is much longer than a page
      let ok = from + 1;
      let step = 1;
      while (ok + step <= n && fits(from, ok + step)) {
        ok += step;
        step *= 2;
      }
      let bad = Math.min(n + 1, ok + step);
      while (bad - ok > 1) {
        const mid = Math.floor((ok + bad) / 2);
        if (fits(from, mid)) ok = mid;
        else bad = mid;
      }
      best[ok] = [best[from][0] + 1, 0, from];
      from = ok;
    }
  } else {
    // the even search: for each end the best start
    for (let j = 1; j <= n; j++) {
      // starts tried nearest first: once i..j does not fit, no earlier start does
      for (let i = j - 1; i >= 0; i--) {
        if (!fits(i, j)) break;
        if (best[i][0] === Infinity) continue;
        const c = [best[i][0] + 1, best[i][1] + join(i, j).length ** 2, i];
        // on a tie the earlier start wins
        if (c[0] < best[j][0] || (c[0] === best[j][0] && c[1] <= best[j][1])) best[j] = c;
      }
    }
  }
  const cuts = [];
  for (let j = n; j > 0; j = best[j][2]) cuts.unshift([best[j][2], j]);
  return cuts.map(([i, j]) => {
    const t = join(i, j);
    let lines = wrap(measure, t, font, width, maxLines, reserve);
    if (lines.length > maxLines) lines = wrap(measure, t, font, width, longLines, reserve);
    return { text: t, lines };
  });
}

/* Lore subtitles: no reserve for the marker. */
export const paginateSubtitles = (measure, text, font, width, maxLines) =>
  paginate(measure, text, font, width, maxLines, maxLines + 1, 0);

/* Note sheet pages: no taller than max_height, minus padding and the signature row (NOTE_FOOT). */
export function notePages(measure, R, text) {
  // as app.css draws a note: the box's font in italic
  const rr = rules(R), font = `italic ${rr.noteFontSize}px "${rr.fontFamily}", ${FONT_FALLBACK}`;
  const room = rr.noteMaxHeight - rr.notePad - NOTE_FOOT;
  const maxLines = Math.max(3, Math.floor(room / (rr.noteFontSize * NOTE_LINE_HEIGHT)));
  return paginate(measure, text, font, rr.noteWidth - rr.notePad * 2, maxLines, maxLines + 2, 0);
}
