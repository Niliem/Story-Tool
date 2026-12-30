/* A scene laid out for display: plates, sides, pictures, pages, timing. Pure data, no DOM, so tests can run it. */
import { paginate, paginateSubtitles, notePages } from './text.js';
import { rules, DEFAULT_COLORS, FONT_FALLBACK, TRANSITION_SEC_MAX, UI_SOUNDS } from '../data/rules.js';

export const isNarr = l => l.who === 'narrator';

/* The watched scene that reveals the speaker's name, or ''. The current scene does not count: on a replay the name is
   revealed at its own line again. */
export function revealedBy(data, lineScene, speaker, S, except) {
  const k = data.hidden_names.find(x => x.speaker === speaker);
  if (!k) return '';
  const seen = (S && S.seen) || {};
  // the lines the party's branch plays: a name said on another branch only is not known
  const own = S && S.route && k.revealed_route ? k.revealed_route[S.route] : undefined;
  for (const id of own || k.revealed_by || []) {
    const scene = lineScene[id];
    if (scene && scene !== except && seen[scene]) return scene;
  }
  return '';
}

/* Off-screen caption, alias until the name is known, or the plate name. */
export function plateFor(data, lineScene, line, S, sceneId) {
  if (line.offscreen === 'caption') return line.caption;
  const c = line.alias;
  if (c) {
    const k = data.hidden_names.find(x => x.speaker === c);
    const known = (S.known_names || {})[c] || revealedBy(data, lineScene, c, S, sceneId);
    const routeKnows = line.known_on_route && S.route === line.known_on_route;
    if (k && !known && !routeKnows) return k.alias;
  }
  return (data.speakers[line.who] || { plate: line.who }).plate;
}

/* {background: transition name} from the lines' transition marks. */
export function ownTransitions(scene) {
  const own = {};
  for (const l of scene.lines) {
    if (typeof l.transition !== 'string') continue;
    if (l.bg) own[l.bg] = l.transition;
  }
  return own;
}

/* Transition from background a to b: a named one (own, see ownTransitions) or by place. */
export function transition(R, a, b, own = {}) {
  const rr = rules(R);
  const base = x => x.split('-').slice(0, rr.samePlaceWords).join('-');
  const named = x => ((R.transitions || {}).own || {})[own[x]];
  // an unusable sec takes the default of its type (the check names it)
  const side = x => {
    const t = { ...(x || {}) };
    const def = t.type === 'dip_to_black' ? rr.newPlaceSec : rr.samePlaceSec;
    t.sec = Number.isFinite(t.sec) && t.sec >= 0 && t.sec <= TRANSITION_SEC_MAX ? t.sec : def;
    return t;
  };
  if (!a || a === b) return { type: 'none', sec: 0 };
  if (named(b)) return side(named(b).in);
  if (named(a)) return side(named(a).out);
  if (base(a) === base(b) || a.startsWith(b) || b.startsWith(a)) {
    return { type: 'crossfade', sec: rr.samePlaceSec, sound: UI_SOUNDS.bgChange };
  }
  return { type: 'dip_to_black', sec: rr.newPlaceSec, sound: UI_SOUNDS.locationChange };
}

/* A character's side, fixed for the scene. Party only: cast.yaml side; no heroes: first speaker left, second right;
   otherwise heroes left, others right. */
function sides(data, heroes, speakers) {
  const partyOnly = speakers.length > 0 && speakers.every(w => heroes.includes(w));
  const noHeroes = !speakers.some(w => heroes.includes(w));
  const sideOf = {};
  const pickSide = (w, left, right) => {
    if (sideOf[w]) return sideOf[w];
    let s;
    const side = (data.speakers[w] || {}).side;
    if (partyOnly) {
      s = side === 'left' || side === 'right' ? side : (right.length >= 2 ? 'left' : 'right');
    } else if (noHeroes) {
      const taken = Object.values(sideOf);
      if (!taken.length) s = 'left';
      else if (taken.includes('left') && !taken.includes('right')) s = 'right';
      else s = left.length <= right.length ? 'left' : 'right';
    } else {
      s = heroes.includes(w) ? 'left' : 'right';
    }
    return (sideOf[w] = s);
  };
  // the side if already chosen, without choosing
  pickSide.peek = w => sideOf[w];
  return pickSide;
}

export function prepare(scene, env) {
  const { data, R, S, measure, lineScene } = env;
  const lore = scene.kind === 'lore';
  const heroes = data.party.heroes.concat(data.party.companions);
  const speakers = [...new Set(scene.lines.filter(l => !isNarr(l)).map(l => l.who))];
  const sideOf = sides(data, heroes, speakers);
  const isNote = l => !!(l.note || (data.speakers[l.who] || {}).note);
  const rr = rules(R);
  const width = rr.textWidth - rr.padX * 2;
  const font = italic => `${italic ? 'italic ' : ''}${rr.fontSize}px "${rr.fontFamily}", ${FONT_FALLBACK}`;
  const subFont = `${rr.subFontSize}px "${rr.fontFamily}", ${FONT_FALLBACK}`;
  const img = bg => data.bg[bg] || null;
  const pic = (src, bg, fig) => ({ src, fig: fig || null, bg, key: (src || 'ph') + '|' + bg });
  let left = [], right = [], lastBg = null;
  const own = ownTransitions(scene);
  const items = scene.lines.map((l, i) => {
    const narr = isNarr(l), note = !lore && isNote(l), vo = !!l.offscreen, text = l.text;
    const bg = l.bg || lastBg || scene.bgs[0] || '';
    // the background in this line's weather: the key of the scene's sfx, vfx, outside and space (build.js air)
    const air = l.air || bg;
    // a new place or a long narration clears the stage
    const newPlace = lastBg && bg !== lastBg && transition(R, lastBg, bg, own).type === 'dip_to_black';
    const longNarr = narr && text.length > rr.actionLineChars;
    if (newPlace || longNarr) {
      left = [];
      right = [];
    }
    const onStage = !narr && !note && !vo && !lore;
    if (onStage) {
      const arr = sideOf(l.who, left, right) === 'left' ? left : right, k = arr.indexOf(l.who);
      if (k >= 0) arr.splice(k, 1);
      arr.push(l.who);
      if (arr.length > 2) arr.shift();
    }
    let pages;
    if (lore) pages = paginateSubtitles(measure, text, subFont, rr.subWidth, rr.subMaxLines);
    else if (note) pages = notePages(measure, R, text);
    else {
      pages = paginate(measure, text, font(narr || vo), width, rr.maxLines, rr.longLines, rr.reserveRight);
    }
    lastBg = bg;
    return {
      l, i, narr, note, vo, lore, bg, air, text, pages,
      left: left.slice(), right: right.slice(), active: onStage ? l.who : null,
      plate: narr || note || lore ? '' : plateFor(data, lineScene, l, S, scene.id),
      side: sideOf.peek(l.who) || (vo ? 'right' : 'left'),
      color: narr ? rr.narratorColor : (data.speakers[l.who] || {}).color || DEFAULT_COLORS.text,
      pic: pic(img(bg), bg, l.figure),
    };
  });
  const opening = scene.opening ? pic(img(scene.opening), scene.opening) : null;
  // the outcome frame in the weather the lines end in (build.js outcome_air)
  const outcome = scene.outcome ? { ...pic(img(scene.outcome), scene.outcome), air: scene.outcome_air || scene.outcome } : null;
  // the same timings the build uses, so the scene lasts as long as its card says
  return {
    scene, items, own, lore, opening, outcome, outcomeHold: outcome ? rr.outcomeHold : 0,
    lead: rr.lead,
    tail: rr.tail,
    // all the rules (rules.js rules()), for the line lengths in timeline()
    rr,
    hold: rr.holdAfterLine,
    leadPct: rr.leadPercent / 100,
  };
}
