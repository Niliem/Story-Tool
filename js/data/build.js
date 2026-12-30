/* Builds a game's data from its modules (module-set.js Source, files read by files.js): everything the page needs,
   in one set, listed above build(). Every text is {lang: text}, without the languages that lack it (the page shows
   the ID). Media paths start with the module: "<game>_core/images/bg/a1c01-fork.jpg". A value of the wrong shape is
   left out, not an error: the check names it. */
import { DataError } from './files.js';
import {
  has, get, isMap, or, list, strings, str, words, nameList, sorted, stem, basename, dict, truthy, TAG, asMap,
} from './values.js';
import {
  dig, color, isColor, isIcon, SIDES, SCENE_KINDS, DEFAULT_COLORS, rules, lineSeconds, weatherSpec, INSERT,
} from './rules.js';
import { pattern } from './pattern.js';
import { BG_DIR, ART_DIR, Modules, Source, scenePath, sceneRoutes } from './module-set.js';

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a scene title is "chapter › scene"
const TITLE_SEP = ' › ';
// the order of two texts, by code point
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/* A fate token as conditions.yaml writes it (purple-A) as the page keeps it (purple:A); null for another shape. */
function tokenKey(t) {
  const cut = typeof t === 'string' ? t.lastIndexOf('-') : -1;
  return cut > 0 && cut < t.length - 1 ? t.slice(0, cut) + ':' + t.slice(cut + 1) : null;
}
// in parts.<id>.chapter of a language
const TITLE_SLOT = '{title}';

/* title or when of a quest or scene kind (a language's campaign.yaml); a text alone is its when. */
function campaignText(v, key) {
  if (isMap(v)) return words(get(v, key));
  return key === 'when' ? words(v) : null;
}

export function lineMark(k, v) {
  if (k === 'offscreen') return v === 'caption' || v === 'name' ? v : null;
  if (k === 'note') return v === true ? v : null;
  return typeof v === 'string' && v ? v : null;
}

/* {lang: value} from the same file in every language, without empty values. */
function byLang(perLang, pick) {
  const out = {};
  for (const [lang, doc] of Object.entries(perLang)) {
    const v = pick(doc);
    if (v !== null && v !== undefined && v !== '') out[lang] = v;
  }
  return out;
}

/* A line's ID by the game's line_id scheme: n is the number of the character's line in the scene. */
export function lineId(scheme, scene, who, n) {
  const w = who === 'narrator' && typeof scheme.narrator === 'string' ? scheme.narrator : who;
  return scheme.pattern
    .replaceAll('{scene}', scene.toLowerCase())
    .replaceAll('{who}', w)
    .replaceAll('{nn}', String(n).padStart(2, '0'));
}

// marks copied to the built line as they are
export const LINE_COPY = ['offscreen', 'note', 'alias', 'known_on_route', 'transition', 'weather'];

export class Builder {
  constructor(src) {
    this.src = src;
    const mods = src.mods;
    // in the words of the check of the modules (check.js requireLinks), which names it too: listed once
    this.warnings = mods.missingRequires([src.core, ...Object.values(src.langs), ...Object.values(src.voiceModules)])
      .map(([m, r]) => `module ${m} requires module ${r}, which is not added`);
    const c = src.campaign;
    // parts: {part ID: its keys} in order; a part written empty is a part without keys
    this.parts = Object.entries(asMap(c.parts)).filter(([, p]) => p === null || isMap(p)).map(([id, p]) => ({ ...p, id }));
    this.partById = Object.fromEntries(this.parts.map(p => [p.id, p]));
    // the longest first: a scene of A10 belongs to the part of A10, not to the part of A1
    this.prefixes = this.parts.filter(p => typeof p.prefix === 'string' && p.prefix)
      .map(p => [p.prefix, p.id])
      .sort((a, b) => b[0].length - a[0].length);
    // matched from the start of a scene code; the quest code goes on with "-"
    const missionCode = str(c.mission_code);
    const questCode = str(c.quest_code);
    this.missionRe = missionCode ? pattern(missionCode) : null;
    this.questRe = questCode ? pattern(questCode, '-') : null;
    this.sceneTags = dict(Object.entries(asMap(c.scene_tags)).filter(([, v]) => typeof v === 'string' && TAG.test(v)));
    const tags = Object.keys(this.sceneTags).map(escapeRe).join('|');
    this.tagRe = tags ? new RegExp(`-(${tags})(\\d*)$`) : null;
    this.questRoutes = Object.create(null);
    for (const [route, quests] of Object.entries(asMap(c.routes))) {
      for (const q of strings(quests)) (this.questRoutes[q] ??= []).push(route);
    }

    // {lang: {part: [the text before {title}, the text after it]}}
    this.chapterOf = {};
    for (const [l, x] of Object.entries(src.langCampaign)) {
      this.chapterOf[l] = Object.create(null);
      for (const [pid, p] of Object.entries(asMap(x.parts))) {
        const t = words(get(p, 'chapter'));
        const at = truthy(t) ? t.indexOf(TITLE_SLOT) : -1;
        if (at >= 0) this.chapterOf[l][pid] = [t.slice(0, at), t.slice(at + TITLE_SLOT.length)];
      }
    }
    this.who = src.speakers().who;
    this.bg = dict(Object.entries(src.images(BG_DIR)));
    this.figures = dict(Object.entries(src.images(ART_DIR)));
    this.speakers = Object.create(null);
    // one warning per missing art, not one per line
    this.noFigure = new Set();
  }

  speaker(cid) {
    if (!has(this.speakers, cid)) {
      const c = or(get(this.src.cast, cid), {});
      const names = {};
      for (const [l, t] of Object.entries(this.src.texts)) {
        if (has(t.names, cid)) names[l] = t.names[cid];
      }
      const pick = k => Object.fromEntries(Object.entries(names).filter(([, v]) => truthy(v[k])).map(([l, v]) => [l, v[k]]));
      this.speakers[cid] = {
        name: pick('name'),
        plate: pick('plate'),
        color: color(get(c, 'color'), DEFAULT_COLORS.speaker),
        icon: isIcon(get(c, 'icon')) ? get(c, 'icon') : null,
        sprite: typeof get(c, 'sprite') === 'string' ? get(this.figures, get(c, 'sprite')) : null,
        side: SIDES.includes(get(c, 'side')) ? get(c, 'side') : null,
        note: get(c, 'note') === true,
      };
    }
    return this.speakers[cid];
  }

  figure(name) {
    if (!has(this.figures, name) && !this.noFigure.has(name)) {
      this.noFigure.add(name);
      this.warnings.push(`character art ${name}: no image in images/characters`);
    }
    return get(this.figures, name);
  }

  /* A chapter title as shown inside its part: without what the part puts around it (chapterOf). */
  heading(lang, title, part) {
    const around = get(or(this.chapterOf[lang], {}), part);
    if (!around) return title;
    const [before, after] = around;
    const fits = title.length > before.length + after.length && title.startsWith(before) && title.endsWith(after);
    return fits ? title.slice(before.length, title.length - after.length) : title;
  }

  /* The first group of quest_code, or the whole match without its "-"; null for a scene of no quest. */
  questOf(code) {
    const q = this.questRe && this.questRe.exec(code);
    return q ? q[1] ?? q[0].slice(0, -1) : null;
  }

  /* [the ending, the scene_tags key, the number] of a scene code, or null. */
  tagOf(code) {
    return this.tagRe ? this.tagRe.exec(code) : null;
  }

  /* The title of a scene in a language; null without a title of its own or of its quest. */
  sceneTitle(code, lang, part) {
    const own = or(get(this.src.langScenes[lang], code), {});
    const whole = words(get(own, 'title'));
    if (truthy(whole)) return whole;
    const c = or(this.src.langCampaign[lang], {});
    const quest = this.questOf(code);
    const questTitle = quest ? campaignText(get(or(c.quests, {}), quest), 'title') : null;
    if (!truthy(questTitle)) return null;
    const around = get(or(this.chapterOf[lang], {}), part);
    const chapter = around ? around[0] + questTitle + around[1] : questTitle;
    const tag = this.tagOf(code);
    const kind = tag ? campaignText(get(or(c.kinds, {}), tag[1]), 'title') : null;
    const name = or(words(get(own, 'name')), kind ? kind.replaceAll('{n}', tag[2] || '') : null);
    return truthy(name) ? chapter + TITLE_SEP + name : chapter;
  }

  /* [{lang: when}, the routes of the scene's quest (null: no quest, []: any route)]. */
  condition(code) {
    const quest = this.questOf(code);
    const tag = this.tagOf(code);
    const out = {};
    for (const lang of Object.keys(this.src.langs)) {
      const c = this.src.langCampaign[lang];
      // an empty or odd value counts as none, so the scene gets the warning about its condition
      const own = words(get(or(get(this.src.langScenes[lang], code), {}), 'when'));
      const byQuest = quest ? campaignText(get(or(c.quests, {}), quest), 'when') : null;
      const parts = byQuest ? [byQuest] : [];
      const kind = tag ? campaignText(get(or(c.kinds, {}), tag[1]), 'when') : null;
      const byKind = kind ? kind.replaceAll('{n}', tag[2] || '') : null;
      parts.push(or(own, byKind));
      const kept = parts.filter(truthy);
      if (kept.length) out[lang] = kept.join(' ');
    }
    const routes = quest ? get(this.questRoutes, quest) : null;
    if (truthy(routes)) return [out, [...routes]];
    // a quest no branch lists is played on any branch; a scene of no quest goes by its part
    return [out, quest ? [] : null];
  }

  /* The built lines a scene plays on a branch (null: none chosen; module-set.js scenePath). */
  lines(code, scene, route) {
    const out = [];
    let bg = '';
    let figure = null;
    const texts = this.src.texts;
    const captions = {};
    for (const [l, s] of Object.entries(this.src.langScenes)) captions[l] = or(get(or(get(s, code), {}), 'offscreen'), {});
    for (const e of scenePath(scene, route)) {
      const i = e.id;
      // a background and a figure hold from this line on
      if (typeof e.bg === 'string' && e.bg) bg = e.bg;
      if (typeof e.figure === 'string' && e.figure) figure = e.figure === 'none' ? null : this.figure(e.figure);
      let who = get(this.who, i);
      if (!truthy(who)) {
        // a line of several branches is said once
        const said = `line ${i} is not in any phrases file`;
        if (!this.warnings.includes(said)) this.warnings.push(said);
        who = 'narrator';
      }
      // voice_sec, read from the file header at load, spares the player a request per recording
      const line = { id: i, who, bg, text: {}, voice: {}, voice_sec: {} };
      for (const [l, t] of Object.entries(texts)) {
        if (has(t.text, i)) line.text[l] = t.text[i];
        if (has(t.voices, i)) {
          line.voice[l] = t.voices[i];
          const sec = this.src.files.duration(t.voices[i]);
          if (sec > 0) line.voice_sec[l] = Math.round(sec * 1000) / 1000;
        }
      }
      if (figure) line.figure = figure;
      for (const k of LINE_COPY) {
        const v = lineMark(k, e[k]);
        if (v !== null) line[k] = v;
      }
      const cues = nameList(e.cues);
      if (cues.length) line.cues = cues;
      const reveals = nameList(e.reveals);
      if (reveals.length) line.reveals = reveals;
      if (e.offscreen === 'caption') {
        line.caption = {};
        for (const [l, c] of Object.entries(captions)) {
          const t = words(get(c, i));
          if (t) line.caption[l] = t;
        }
      }
      out.push(line);
      if (who !== 'narrator') this.speaker(who);
    }
    return out;
  }

  /* What a scene plays on each background with its weather: {sfx, outside, space, vfx}, each {key: …} — the sounds
     heard as they are, the weather's sounds heard through the walls, the space (null: the open air), the effects in the
     air. The weather follows the weather mark (data/README.md) from its line on. The key is the background; the same
     background under another weather than the first is "<background>@<weather>", and the lines that show it say so in
     air. paths: the line lists of the scene, one per branch it plays otherwise. */
  air(s, paths, bgs) {
    const R = this.src.rules;
    const catalog = asMap(dig(R, 'effects', 'weather'));
    const weather = name => (typeof name === 'string' && has(catalog, name) && weatherSpec(catalog[name])[0]) || { sfx: [], vfx: [] };
    const own = nameList(s.sfx).filter(Boolean);
    const adds = own.filter(n => !n.startsWith('-'));
    const removes = own.filter(n => n.startsWith('-')).map(n => n.slice(1));
    const ownVfx = or(get(s, 'vfx'), {});
    const { keys, outcomeAir } = this.weatherAlong(s, paths, bgs);
    // keyed by background names from modules: no inherited keys, and __proto__ is a name like any other
    const sfx = Object.create(null), vfx = Object.create(null), outside = Object.create(null), space = Object.create(null);
    for (const [key, { bg: b, weather: now, place, insert }] of keys) {
      const p = place ? this.place(place) : {};
      const sp = place ? this.spaceOf(place) : null;
      const open = sp === null;
      const sky = weather(now);
      sfx[key] = [...new Set([...(open ? sky.sfx : []), ...nameList(get(p, 'sfx')).filter(n => !removes.includes(n)), ...adds])];
      outside[key] = open ? [] : sky.sfx.filter(n => !sfx[key].includes(n));
      space[key] = sp;
      // the scene's own effects on a background replace those of backgrounds.yaml
      const drawn = has(ownVfx, b) ? ownVfx[b] : get(this.place(b), 'vfx');
      vfx[key] = [...new Set([...nameList(drawn), ...(open && !insert ? sky.vfx : [])])];
    }
    return {
      sfx: dict(Object.entries(sfx)), outside: dict(Object.entries(outside)), space: dict(Object.entries(space)), vfx: dict(Object.entries(vfx)),
      outcomeAir,
    };
  }

  /* A background of backgrounds.yaml, {} when it has no entry. */
  place(b) {
    return or(get(this.src.backgrounds, b), {});
  }

  /* The space a background is in, or null for the open air: a space the catalog (effects.spaces) does not have, or has
     in the wrong shape (the player leaves it out, as spaceSpec), is the open air too. */
  spaceOf(b) {
    const sp = str(get(this.place(b), 'space'));
    return truthy(sp) && isMap(get(asMap(dig(this.src.rules, 'effects', 'spaces')), sp)) ? sp : null;
  }

  /* The weather along the lines of a scene (data/README.md, Scenes): every background with a weather and a place the
     scene plays, key → {bg, weather, place, insert} (air), the backgrounds of bgs no line shows included. place is the
     background whose sounds are heard: the background itself, or for an insert the place it is shown from (null before
     any). Sets air on the lines that show a background otherwise than first. paths: as air. */
  weatherAlong(s, paths, bgs) {
    const R = this.src.rules;
    const lore = get(s, 'kind') === 'lore';
    // how each background is first shown, and every way the scene shows a background: key → it
    const first = Object.create(null);
    const keys = new Map();
    const keyOf = (b, weather, place, insert) => {
      // a weather may be null (no default_weather): it is kept as the first one all the same
      first[b] ??= { weather, place, insert };
      const f = first[b];
      const samePlace = place === f.place && insert === f.insert;
      let key = b;
      if (weather !== f.weather) key += `@${weather}`;
      // an insert shown from another place than first (+<place>, +- before any place), or a background once an insert
      // and once a place (+): a name has no + and never is - alone
      if (!samePlace) key += insert ? `+${place ?? '-'}` : '+';
      if (!keys.has(key)) keys.set(key, { bg: b, weather, place, insert });
      return key;
    };
    const def = str(dig(R, 'effects', 'default_weather'));
    // one walk along a line list: a weather mark holds from its line until another mark, as a background does; the scene
    // starts in default_weather; the place goes on by the pictures. Gives the weather of the last line
    const walk = lines => {
      // the line's weather (outside, also when a space hears it through its walls), the place, the background shown and
      // whether it is an insert
      let w = def;
      let where = null;
      let shown = null;
      let held = false;
      for (const x of lines) {
        const bg = x.bg;
        // an insert holds on the lines after it that keep its background
        const insert = !lore && (bg === shown ? held : x.transition === INSERT);
        if (typeof x.weather === 'string') w = x.weather;
        // the line's background in the weather now
        if (bg) {
          const k = keyOf(bg, w, insert ? where : bg, insert);
          if (k !== bg) x.air = k;
        }
        if (bg && !insert) where = bg;
        shown = bg;
        held = insert;
      }
      return w;
    };
    // each branch's list is a walk of its own; the end, for the outcome frame, is that of the first list with lines
    const ends = paths.map(walk);
    // the outcome frame in the weather each line list ends in: outcomeAir, its key per list (paths' order)
    const outcome = str(s.outcome);
    const outcomeAir = truthy(outcome) ? ends.map(w => keyOf(outcome, w, outcome, false)) : [];
    // a background of bgs no line shows: as the first list with lines ends
    const w = paths.some(p => p.length) ? ends[paths.findIndex(p => p.length)] : def;
    for (const b of bgs) {
      if (!keys.has(b)) keys.set(b, { bg: b, weather: w, place: b, insert: false });
    }
    return { keys, outcomeAir };
  }

  tag(code, part) {
    const m = this.tagOf(code);
    if (m) return this.sceneTags[m[1]];
    const own = get(or(part, {}), 'tag');
    return typeof own === 'string' && TAG.test(own) ? own : null;
  }

  /* Scene length in lang as the player counts it: lead-in, lines with the pause after each, outcome frame, tail. */
  sceneSeconds(lines, lang, hasOutcome) {
    const tm = rules(this.src.rules);
    let t = tm.lead + tm.tail;
    if (hasOutcome) t += tm.outcomeHold;
    for (const line of lines) {
      const sec = get(line.voice_sec, lang) || 0;
      t += lineSeconds(get(line.text, lang, line.id), line.who === 'narrator', sec, tm);
      t += tm.holdAfterLine;
    }
    return t;
  }

  /* [part ID, the part] of a scene: by the start of its code, otherwise the part of its file. */
  partOf(code, filePart) {
    const prefix = this.prefixes.find(([k]) => code.startsWith(k));
    const partId = prefix ? prefix[1] : filePart;
    return [partId, or(get(this.partById, partId), {})];
  }

  /* {title, chapter, heading, scene} of a scene, each {lang: text}: the whole title "chapter › scene" and its parts. */
  titles(code, partId) {
    const title = {};
    for (const l of Object.keys(this.src.langScenes)) {
      const t = this.sceneTitle(code, l, partId);
      if (truthy(t)) title[l] = t;
    }
    const map = f => Object.fromEntries(Object.entries(title).map(([l, v]) => [l, f(v, l)]));
    const chapter = map(v => v.split(TITLE_SEP)[0]);
    return {
      title,
      chapter,
      heading: Object.fromEntries(Object.entries(chapter).map(([l, v]) => [l, this.heading(l, v, partId)])),
      scene: map(v => (v.includes(TITLE_SEP) ? v.slice(v.indexOf(TITLE_SEP) + TITLE_SEP.length) : '') || v),
    };
  }

  /* The scene's images in order: its own bgs, or those of its lines (paths: as air, the first first); then the outcome
     frame, last, so the first background (the card) stays. */
  sceneBgs(s, paths, outcome) {
    const own = nameList(s.bgs);
    const named = b => typeof b === 'string' && b !== '';
    const bgs = own.length ? own : [...new Set(paths.flat().map(x => x.bg).filter(named))];
    if (truthy(outcome) && !bgs.includes(outcome)) bgs.push(outcome);
    return bgs;
  }

  /* {lang: "m:ss"}: the scene length in every language. */
  durations(lines, hasOutcome) {
    const dur = {};
    for (const l of Object.keys(this.src.langScenes)) {
      const n = Math.round(this.sceneSeconds(lines, l, hasOutcome));
      dur[l] = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
    }
    return dur;
  }

  scene(code, s0, filePart) {
    const s = or(s0, {});
    const [partId, part] = this.partOf(code, filePart);
    // scenes of a part of extras or of a flat part belong to no mission
    const inMissions = part.extra !== true && part.flat !== true;
    // the lines played when no branch is chosen or the chosen one has none of its own (other), and each branch's own
    const lines = this.lines(code, s, null);
    const routeLines = Object.fromEntries(sceneRoutes(s).map(r => [r, this.lines(code, s, r)]));
    const paths = [lines, ...Object.values(routeLines)];
    let opening = str(get(s, 'opening'));
    if (truthy(opening) && !has(this.bg, opening)) {
      this.warnings.push(`background ${opening}: no image in images/bg`);
      opening = null;
    }
    // the first group of mission_code, or the whole match; an empty match is no mission
    const mm = inMissions && this.missionRe ? this.missionRe.exec(code) : null;
    const mission = mm ? (mm[1] ?? mm[0]) || null : null;
    const { title, chapter, heading, scene } = this.titles(code, partId);
    const [cond, routes] = this.condition(code);
    if (!truthy(cond)) this.warnings.push('no play condition for scene ' + code);
    const outcome = str(s.outcome);
    const bgs = this.sceneBgs(s, paths, outcome);
    const shown = b => has(this.bg, b);
    const { sfx, outside, space, vfx, outcomeAir } = this.air(s, paths, bgs);
    const routeNames = Object.keys(routeLines);
    const needs = or(get(this.src.conditions, code), {});
    const tokens = k => nameList(get(needs, k)).map(tokenKey).filter(truthy);
    const card = get(part, 'card') === 'figure' ? (paths.flat().find(x => x.figure) || {}).figure ?? null : null;
    return {
      id: code,
      mission,
      routes,
      cond,
      at: nameList(get(needs, 'at')),
      tokens: { needs: tokens('needs'), any: tokens('any'), none: tokens('none'), gives: tokens('gives') },
      part: partId,
      tag: this.tag(code, part),
      kind: SCENE_KINDS.includes(get(s, 'kind')) ? get(s, 'kind') : null,
      title,
      chapter,
      heading,
      scene,
      dur: this.durations(lines, truthy(outcome)),
      route_dur: dict(Object.entries(routeLines).map(([r, l]) => [r, this.durations(l, truthy(outcome))])),
      outcome,
      // the key of the outcome frame in the weather its lines end in (air), and on each branch of its own
      outcome_air: outcomeAir[0] ?? null,
      route_outcome_air: dict(routeNames.map((r, i) => [r, outcomeAir[i + 1] ?? null])),
      bgs,
      vfx,
      sfx,
      outside,
      space,
      lines,
      route_lines: dict(Object.entries(routeLines)),
      drawn: bgs.filter(shown).length,
      opening,
      thumb: get(this.bg, bgs.find(shown)) || get(this.bg, opening),
      // a branch that opens on a picture of its own shows it on the card
      route_thumb: dict(Object.entries(routeLines).map(([r, l]) => [r, get(this.bg, l.map(x => x.bg).find(shown))]).filter(([, t]) => t)),
      card,
    };
  }

  scenes() {
    const out = [];
    const missions = [];
    for (const { file, code, scene, used, first } of this.src.sceneEntries()) {
      if (first) this.warnings.push(`scene ${code} is in ${first} and in ${file}: the one in ${first} is used`);
      if (!used) continue;
      const sc = this.scene(code, scene, stem(basename(file)));
      if (sc.mission !== null && !missions.some(m => m.id === sc.mission)) {
        missions.push({ id: sc.mission, name: { ...sc.chapter }, heading: { ...sc.heading }, part: sc.part });
      }
      out.push(sc);
    }
    const ids = new Set(out.map(s => s.id));
    for (const [lang, doc] of Object.entries(this.src.langScenes)) {
      for (const code of Object.keys(doc)) {
        if (!ids.has(code)) this.warnings.push(`scenes.yaml (${lang}): no scene ${code}`);
      }
    }
    return [out, missions];
  }

  /* Whose names the party learns: the hidden name per language and the lines where the name is said: revealed_by on
     the lines played without a branch of their own, revealed_route {branch: line IDs} for each branch a route block
     names, on the lines that branch plays. */
  hiddenNames(scenes) {
    const revealedOn = lines => {
      const out = Object.create(null);
      for (const x of lines) {
        for (const c of x.reveals || []) {
          const ids = (out[c] ??= []);
          if (!ids.includes(x.id)) ids.push(x.id);
        }
      }
      return out;
    };
    const revealed = revealedOn(scenes.flatMap(s => s.lines));
    const routes = [...new Set(scenes.flatMap(s => Object.keys(s.route_lines || {})))];
    const byRoute = Object.fromEntries(routes.map(r => [r, revealedOn(scenes.flatMap(s => (s.route_lines && s.route_lines[r]) || s.lines))]));
    return strings(this.src.settings.hidden_names).map(c => {
      const alias = {};
      for (const [l, t] of Object.entries(this.src.texts)) {
        if (truthy(get(or(get(t.names, c), {}), 'alias'))) alias[l] = t.names[c].alias;
      }
      const revealedRoute = dict(routes.map(r => [r, byRoute[r][c] || []]));
      return { speaker: c, alias, revealed_by: revealed[c] || [], revealed_route: revealedRoute };
    });
  }

  gameInfo() {
    const src = this.src;
    const lc = src.langCampaign;
    const ls = src.langSettings;
    const routeText = (...ks) => byLang(ls, x => words(dig(x, 'routes', ...ks)));
    const routes = asMap(src.campaign.routes);
    // the keys of a part the page reads, each only when of its shape (the check names the others); prefix, tag and
    // card are read by the build itself
    const parts = this.parts.map(p => {
      const part = { id: p.id };
      if (typeof p.route === 'string' && has(routes, p.route)) part.route = p.route;
      if (p.flat === true) part.flat = true;
      if (p.extra === true) part.extra = true;
      const c = color(p.color);
      if (c) part.color = c;
      part.name = byLang(lc, x => words(dig(x, 'parts', p.id, 'name')));
      part.group = byLang(lc, x => words(dig(x, 'parts', p.id, 'group')));
      return part;
    });
    const fates = list(src.settings.fates).filter(g => isMap(g) && typeof g.id === 'string').map(g => ({
      id: g.id, letters: str(g.letters) || '', text: color(g.text), fill: color(g.fill), name: byLang(ls, x => words(dig(x, 'fates', 'names', g.id))),
      // the name of one token of the group (fates.token), for a hint or a label of a single token
      token: byLang(ls, x => words(dig(x, 'fates', 'token', g.id))),
    }));
    const style = src.mods.style(src.info.core, src.universe);
    // a scene tag's color: a color, or the name of a theme color
    const tagColor = v => (isColor(v) ? v : typeof v === 'string' && has(style.colors, v) ? style.colors[v] : null);
    const tagColors = asMap(src.campaign.tags);
    const used = [...Object.values(this.sceneTags), ...this.parts.map(p => p.tag).filter(t => typeof t === 'string' && TAG.test(t))];
    const tags = Object.fromEntries(sorted([...new Set(used)]).map(t => [t, {
      color: tagColor(get(tagColors, t)),
      name: byLang(lc, x => words(dig(x, 'tags', t))),
    }]));
    const langs = truthy(src.langs) ? Object.keys(src.langs) : Object.keys(src.mods.ui());
    return {
      id: src.game,
      style,
      // without game texts, the interface languages
      langs: sorted(langs).sort((a, b) => (a !== 'en') - (b !== 'en')),
      title: src.mods.gameTitles(src.game, src.info),
      subtitle: byLang(lc, x => words(get(x, 'subtitle'))),
      parts,
      tags,
      routes: {
        title: routeText('title'),
        hint: routeText('hint'),
        none: routeText('none'),
        list: Object.keys(asMap(src.campaign.routes)).map(r => ({ id: r, name: byLang(lc, x => words(dig(x, 'routes', r))) })),
      },
      fates: { groups: fates },
    };
  }

  build() {
    const mods = this.src.mods;
    const [scenes, missions] = this.scenes();
    const party = asMap(this.src.settings.party);
    const heroes = strings(party.heroes);
    const companions = strings(party.companions);
    // without max, any number of heroes
    const max = Number.isInteger(party.max) && party.max > 0 ? { max: party.max } : {};
    for (const c of [...heroes, ...companions]) this.speaker(c);
    const allGames = [];
    const found = mods.modules();
    const universes = mods.universes();
    for (const [g, v] of Object.entries(mods.games())) {
      let logo;
      let title;
      try {
        logo = mods.style(v.core, v.universe).logo || null;
        title = mods.gameTitles(g, v);
      } catch (e) {
        // a broken file of another game must not stop this one: list it by its ID
        if (!(e instanceof DataError) || g === this.src.game) throw e;
        this.warnings.push(`game ${g}: ${e.message}`);
        logo = null;
        title = Object.fromEntries([...new Set([...Object.keys(mods.ui()), ...Object.keys(v.langs)])].map(l => [l, g]));
      }
      // the universe by the title its core module gives, or by its ID
      const universe = { id: v.universe, title: words(found[universes[v.universe]].title) || v.universe };
      allGames.push({ id: g, title, logo, universe });
    }
    // grouped by universe: the game list shows each universe's games together
    allGames.sort((a, b) => cmp(a.universe.title, b.universe.title) || cmp(a.universe.id, b.universe.id));
    const time = new Date().toTimeString().slice(0, 8);
    // where a new party starts: the mission the game names, if it has it (the check names one it lacks)
    const start = str(this.src.campaign.start_mission);
    return {
      game: { ...this.gameInfo(), start_mission: missions.some(m => m.id === start) ? start : null },
      games: allGames,
      ui: mods.ui(),
      app_logo: mods.appLogo(this.src.universe),
      lang_style: mods.langStyles(),
      scenes,
      missions,
      speakers: this.speakers,
      party: { heroes, companions, ...max },
      hidden_names: this.hiddenNames(scenes),
      bg: this.bg,
      sounds: this.src.sounds(),
      synths: this.src.synths(),
      spaces: this.src.spaces(),
      shots: this.src.shots(),
      visual: this.src.visual(),
      moments: this.src.moments(),
      rules: this.src.rules,
      warnings: this.warnings,
      built: time,
    };
  }
}

/* What the built game holds and who reads it (a test keeps this list in step with build()):
     game          {id, start_mission, style, langs, title, subtitle, parts, tags, routes, fates} — the game itself: state.js
                   openGame, main.js (theme, titles), settings.js (routes, fates)
     games         [{id, title, logo, universe {id, title}}] — every game there is, by universe: gallery.js (the game
                   list), state.js (the progress file of another game)
     ui            {lang: {key: string}} — interface strings: i18n.js
     app_logo      the logo of the game's universe, path or null: main.js;  lang_style {lang: style.yaml of the interface module}: player/index.js (font letters)
     scenes        [scene] — see below: gallery.js, settings.js, player, tools/scene.mjs, the check
     missions      [{id, name, heading, part}] — in campaign order: state.js, gallery.js, settings.js
     speakers      {character: {name, plate, color, icon, sprite, side, note}} — name and plate {lang: text}: player,
                   settings.js, gallery.js
     party         {heroes, companions, max?}: state.js, settings.js, player/prepare.js
     hidden_names  [{speaker, alias {lang: text}, revealed_by [line IDs], revealed_route {branch: [line IDs]}}]:
                   settings.js, player/prepare.js
     bg            {name: path}: player (pictures)
     sounds        {name: [paths]}, visual {name: effect}, moments {name: flash}: player/sound.js, player/fx.js, index.js
     synths        {name: {synth, its settings}} — background sounds the player makes itself: player/sound.js, synth.js
     spaces        {name: its settings} — the places a background can be (echo, walls, hum): player/sound.js, synth.js
     shots         {name: {synth, its settings}} — one-off sounds the player makes itself: player/sound.js, synth.js
     rules         the merged rules files (rules.js ruleFiles), read through rules.js rules(): the player
     warnings      [text] — what the build had to leave out: gallery.js (the count), tools/check.mjs
     built         the time it was built: gallery.js (statistics)
   A scene: {id, mission, routes, cond, at, tokens: {needs, any, none, gives}, part, tag, kind, title, chapter, heading, scene, dur, route_dur, outcome,
   bgs, vfx, sfx, outside, space, lines, route_lines, drawn, opening, thumb, card}: lines is what it plays without a branch
   of its own, route_lines {branch: lines} and route_dur {branch: dur} what each branch its route blocks name plays
   (state.js played); a line: {id, who, bg, text, voice, voice_sec, figure?, cues?, reveals?, caption?, air? (the key of
   its background in its weather, when not the background), and
   the marks of LINE_COPY}. The page shows a copy in the open language (state.js localized); the built
   game itself is never changed. */
export function build(files, game) {
  return new Builder(new Source(new Modules(files), game)).build();
}
