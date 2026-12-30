/* The module check, part two: references between files (scenes, lines, characters, images, sounds, texts,
   tokens) and what nothing uses. Methods of the Checker of check.js (linkChecks). */
import { lineId } from './build.js';
import { BG_DIR, ART_DIR, merge, sceneLines, isRouteBlock, OTHER_ROUTE } from './module-set.js';
import { parseCue } from './rules.js';
import { has, get, isMap, or, list, strings, nameList, isNames, sorted, truthy, IMAGE_EXT, basename, stem, asMap, endsWithAny, linePaths } from './values.js';
import { given, show } from './check-shapes.js';

// the name of a picture or sound file (without its ending) and of a sound folder
const FILE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const minus = (a, ...bs) => [...a].filter(x => !bs.some(b => b.has(x)));

/* Methods of Checker (check.js): this is the checker of one game. */
export const linkChecks = {
  conditionLinks() {
    const p = `${this.src.core}/conditions.yaml`;
    const doc = this.src.conditions;
    const scenes = new Set(this.d.scenes.map(s => s.id));
    const missions = new Set(this.d.missions.map(m => m.id));
    const tokens = new Set(this.d.game.fates.groups.flatMap(g => [...g.letters].map(l => `${g.id}-${l}`)));
    for (const [code, v] of Object.entries(doc)) {
      if (!scenes.has(code)) this.ids.push(`${p}: no scene ${code}`);
      this.keys(`${p}: ${code}`, v, 'condition');
      if (!isMap(v)) continue;
      for (const k of ['needs', 'any', 'none', 'gives']) {
        if (v[k] === undefined || v[k] === null) continue;
        this.need(`${p}: ${code}: ${k}`, isNames(v[k]), 'a fate token or a list of them (purple-A)');
        for (const t of isNames(v[k]) ? nameList(v[k]) : []) {
          if (!tokens.has(t)) this.ids.push(`${p}: ${code}: ${k}: no fate token "${t}" (fates in settings.yaml: the color of a group, "-", a letter)`);
        }
      }
      if (v.at !== undefined && v.at !== null) {
        this.need(`${p}: ${code}: at`, isNames(v.at), 'a mission or a list of missions');
        for (const m of isNames(v.at) ? nameList(v.at) : []) {
          if (!missions.has(m)) this.ids.push(`${p}: ${code}: at: no mission "${m}"`);
        }
      }
    }
  },

  /* Sounds without files. */
  soundLinks() {
    const dirs = this.src.soundDirs();
    const rule = 'name must be lowercase Latin letters, digits and hyphens';
    const effects = asMap(this.d.rules.effects);
    const ui = asMap(effects.ui);
    for (const n of Object.keys(asMap(effects.story)).filter(x => has(ui, x))) {
      this.typo.push(`${this.ruleWhere('effects', 'story', n)}: sound "${n}" is in effects.ui too: one name is one sound, the story one is played`);
    }
    for (const [n, files] of Object.entries(this.d.sounds)) {
      const folders = dirs[n].split('/').slice(1).filter(truthy);
      // named in the catalog file that gives the sound (soundEntries: story over ui): the same name in two games'
      // catalogs is two problems
      const group = has(asMap(effects.story), n) ? 'story' : 'ui';
      const where = this.ruleWhere('effects', group, n);
      if (folders.some(x => !FILE_NAME.test(x))) this.typo.push(`${where}: sound "${n}": folder ${dirs[n]}: ${rule}`);
      for (const f of files) {
        if (!FILE_NAME.test(stem(basename(f)))) this.typo.push(`sound file ${f}: ${rule}`);
      }
      if (!files.length) this.nofile.push(`${where}: sound "${n}": folder ${dirs[n]} is empty or missing`);
    }
  },

  sceneFileLinks() {
    const src = this.src;
    const routes = Object.keys(asMap(src.campaign.routes));
    // other is what a route block plays for the branches it does not name
    if (routes.includes(OTHER_ROUTE)) this.typo.push(`${src.core}/campaign.yaml: routes: ${OTHER_ROUTE} is not a branch name: route blocks keep it for the branches they do not name`);
    const bgsOf = new Map(this.d.scenes.map(s => [s.id, s.bgs]));
    for (const f of src.sceneFiles()) {
      // a scene line is one {id: …, <marks>} per text line, not a block mapping
      const text = (this.files.text(f) || '').split('\n');
      for (let i = 0; i < text.length; i++) {
        if (/^\s*-\s+id\s*:/.test(text[i])) this.typo.push(`${f}, line ${i + 1}: write the scene line as {id: …, <marks>}`);
      }
    }
    for (const { file: f, code, scene: s, used } of src.sceneEntries()) {
      const w = `${f}: ${code}`;
      this.keys(w, s, 'scene');
      // only the scene the build uses has these backgrounds
      const bgs = used ? or(bgsOf.get(code), null) : null;
      if (isNames(get(s, 'sfx'))) this.effectNames(`${w} sfx`, 'sfx', nameList(s.sfx).map(n => n.replace(/^-/, '')));
      const ownVfx = get(s, 'vfx');
      for (const [b, names] of Object.entries(asMap(ownVfx))) {
        this.effectNames(`${w} vfx ${b}`, 'vfx', isNames(names) ? names : []);
        if (bgs && !bgs.includes(b)) this.typo.push(`${w} vfx: "${b}" is not a background of the scene (it shows: ${bgs.join(', ')})`);
      }
      if (typeof get(s, 'opening') === 'string' && s.opening) this.usedBg.add(s.opening);
      for (const e of sceneLines(s)) this.lineLinks(w, e, routes);
      // a route block names branches of campaign.yaml, or other
      for (const e of list(get(s, 'lines')).filter(isRouteBlock)) {
        for (const r of Object.keys(asMap(e.route)).filter(x => x !== OTHER_ROUTE && !routes.includes(x))) {
          this.typo.push(`${w}: route: no branch "${r}" in routes (other: the branches the block does not name)`);
        }
      }
    }
  },

  lineLinks(w, e, routes) {
    this.keys(`${w}: ${show(e.id)}`, e, 'line');
    if (typeof e.figure === 'string' && e.figure && e.figure !== 'none') this.usedFig.add(e.figure);
    for (const c of [e.alias, ...given(e.reveals)]) {
      if (typeof c === 'string' && c && !has(this.src.cast, c)) {
        this.ids.push(`${w}: ${e.id}: character ${c} is not in cast.yaml`);
      }
    }
    for (const o of isNames(e.cues) ? nameList(e.cues) : []) {
      const { name, ok } = parseCue(o);
      if (!ok) this.typo.push(`${w}: ${e.id}: cue "${o}": after @ comes the fraction of the line, a number from 0 to 1`);
      if (!this.cueNames.has(name)) this.typo.push(`${w}: ${e.id}: no sound or flash "${name}" in the catalog (effects.ui, effects.story, effects.moment)`);
    }
    const known = e.known_on_route;
    if (typeof known === 'string' && known && !routes.includes(known)) this.typo.push(`${w}: ${e.id}: known_on_route: no branch "${known}" in routes`);
  },

  sceneLinks() {
    const counts = new Map();
    // the speakers come from phrases/: a scene with a line of none is not checked against the scheme
    const speaker = this.src.speakers().who;
    const scheme = isMap(this.src.campaign.line_id) && typeof this.src.campaign.line_id.pattern === 'string' ? this.src.campaign.line_id : null;
    // the scene files as written: the lines in the order they are written, every branch's, a line of two branches once
    const written = new Map(this.src.sceneEntries().filter(x => x.used).map(x => [x.code, x.scene]));
    // keyed by line IDs from modules: no inherited keys
    this.sceneOf = Object.create(null);
    for (const s of this.d.scenes) {
      const order = [...new Set(sceneLines(written.get(s.id)).map(e => e.id))];
      for (const id of order) {
        counts.set(id, (counts.get(id) || 0) + 1);
        this.sceneOf[id] = s.id;
      }
      // twice in what one branch plays is a repeat too: as often as the branch that plays it most
      const most = new Map();
      for (const path of linePaths(s)) {
        const n = new Map();
        for (const x of path) n.set(x.id, (n.get(x.id) || 0) + 1);
        for (const [id, k] of n) most.set(id, Math.max(most.get(id) || 0, k));
        for (const x of path) this.usedBg.add(x.bg);
      }
      for (const [id, k] of most) if (k > 1) counts.set(id, counts.get(id) + k - 1);
      // the scheme numbers a character's lines in the order they are written, all branches together
      if (scheme && order.every(id => has(speaker, id))) {
        const n = new Map();
        for (const id of order) {
          const who = speaker[id];
          n.set(who, (n.get(who) || 0) + 1);
          const want = lineId(scheme, s.id, who, n.get(who));
          if (id !== want) this.ids.push(`${s.id}: line ${id} should be ${want} by the naming scheme`);
        }
      }
      // the outcome frame is among the scene's backgrounds (build.js scene)
      for (const b of s.bgs) this.usedBg.add(b);
      // a background holds from the line that sets it: before the first one there is none to show, on any branch
      const firsts = new Set(linePaths(s).map(p => p[0]).filter(x => x && x.bg === '').map(x => x.id));
      for (const id of firsts) {
        this.ids.push(`${s.id}: line ${id} shows no background: the first line of a scene sets one (bg)`);
      }
    }
    for (const [i, k] of counts) {
      if (k > 1) this.ids.push(`ID ${i} is repeated ${k} times`);
    }
    this.lineIds = new Set(counts.keys());
  },

  /* The images a game names and the image files it has: the art of the cast, the party, the logos, then every
     background and art against the files. */
  imageLinks() {
    const castSprites = this.spriteLinks();
    this.partyLinks();
    this.logoLinks();
    this.imageFileLinks(castSprites);
  },

  /* The art of the characters (sprite in cast.yaml). Returns the art names: one without a file is named here, with its
     character, not again with the art the lines name. */
  spriteLinks() {
    const src = this.src;
    const figureNames = new Set(Object.keys(src.images(ART_DIR)));
    const castSprites = new Set();
    for (const [c, v] of Object.entries(src.cast)) {
      const sprite = or(v, {}).sprite;
      if (typeof sprite === 'string' && sprite) {
        this.usedFig.add(sprite);
        castSprites.add(sprite);
        if (!figureNames.has(sprite)) {
          this.nofile.push(`${src.core}/cast.yaml: ${c}: no art ${sprite} in images/characters`);
          this.toldWarnings.add(`character art ${sprite}: no image in images/characters`);
        }
      }
    }
    return castSprites;
  },

  /* Everyone settings.yaml names is a character of the cast. */
  partyLinks() {
    const src = this.src;
    const party = asMap(src.settings.party);
    for (const c of [...strings(party.heroes), ...strings(party.companions), ...strings(src.settings.hidden_names)]) {
      if (!has(src.cast, c)) this.ids.push(`${src.core}/settings.yaml: character ${c} is not in cast.yaml`);
    }
  },

  /* The logo files: the logo and icon of the universe (its core module), and the logos of the merged theme, each named in the file
     that gives it. */
  logoLinks() {
    const core = this.src.core;
    const base = this.src.base;
    const appStyle = this.mods.baseStyle(this.src.universe);
    for (const [key, what, found] of [['app_logo', 'app logo', this.mods.appLogo(this.src.universe)], ['app_icon', 'app icon', this.mods.appIcon(this.src.universe)]]) {
      const file = appStyle[key];
      if (typeof file !== 'string' || !file) continue;
      this.usedFiles.add(file);
      if (!found) this.nofile.push(`${base}/style.yaml: ${this.noLogo(what, file)}`);
    }
    const ownStyle = this.files.yaml(core + '/style.yaml', {});
    const theme = asMap(merge(appStyle, ownStyle));
    for (const [key, what] of [['title_logo', 'title logo'], ['logo', 'logo']]) {
      const file = theme[key];
      if (typeof file !== 'string' || !file) continue;
      this.usedFiles.add(file);
      const where = `${get(ownStyle, key) !== null ? core : base}/style.yaml`;
      if (!this.mods.style(core, this.src.universe)[key]) this.nofile.push(`${where}: ${this.noLogo(what, file)}`);
    }
  },

  /* Why the logo file is not shown: it is not there, or it is not a picture the page is given. */
  noLogo(what, file) {
    if (this.files.has(file)) return `the ${what} ${file} is not a picture the app shows (${IMAGE_EXT.join(', ')})`;
    return `no ${what} file ${file}`;
  },

  /* Backgrounds and art that have no file, backgrounds.yaml against the files and the scenes, and the game's own
     backgrounds and art nothing uses. The image files the game shows go to usedMedia: what no game uses is told once
     for all the games (check.js unusedFiles). castSprites: spriteLinks. */
  imageFileLinks(castSprites) {
    const src = this.src;
    const core = src.core;
    const frames = src.images(BG_DIR);
    const figures = src.images(ART_DIR);
    const frameNames = new Set(Object.keys(frames));
    const figureNames = new Set(Object.keys(figures));
    for (const b of sorted(minus(this.usedBg, frameNames, new Set([''])))) this.nofile.push(`background ${b}: no image in images/bg`);
    for (const b of sorted(minus(this.usedFig, figureNames, castSprites))) this.nofile.push(`character art ${b}: no image in images/characters`);
    const bgKeys = new Set(Object.keys(src.backgrounds));
    for (const b of sorted(minus(bgKeys, frameNames))) this.nofile.push(`${core}/backgrounds.yaml: ${b}: no such background in images/bg`);
    for (const b of sorted([...bgKeys].filter(x => frameNames.has(x) && !this.usedBg.has(x)))) {
      this.extra.push(`${core}/backgrounds.yaml: ${b}: no scene shows this background`);
    }
    const used = new Set(this.usedFiles);
    for (const [b, p] of Object.entries(frames)) {
      if (this.usedBg.has(b)) used.add(p);
    }
    for (const [b, p] of Object.entries(figures)) {
      if (this.usedFig.has(b)) used.add(p);
    }
    for (const p of used) this.usedMedia.add(p);
    const all = sorted([...this.files.sizes.keys()].filter(p => /^[^/]+\/images\/./.test(p)));
    for (const rel of all) {
      const [mid, , sub] = rel.split('/');
      if (mid !== core && mid !== this.src.base) continue;
      const name = basename(rel);
      // notes for authors are not pictures
      if (name.toLowerCase().endsWith('.md')) continue;
      if (!FILE_NAME.test(stem(name))) this.typo.push(`image ${rel}: name must be lowercase Latin letters, digits and hyphens`);
      // an image of another type is not found by its name
      if ([BG_DIR, ART_DIR].includes(sub) && !endsWithAny(name, IMAGE_EXT)) {
        this.typo.push(`image ${rel}: the app shows only ${IMAGE_EXT.join(', ')} here`);
        continue;
      }
      // the game's own backgrounds and art must all be used
      if (!used.has(rel) && mid === core && [BG_DIR, ART_DIR].includes(sub)) this.extra.push(`image ${rel}: nothing refers to it`);
    }
  },

  textLinks() {
    const src = this.src;
    // offscreen: name shows the speaker's name, only caption takes a caption
    const offscreen = new Set(this.d.scenes.flatMap(s => linePaths(s).flat().filter(x => x.offscreen === 'caption').map(x => x.id)));
    const speaker = src.speakers();
    for (const [lang, mid] of Object.entries(src.langs)) {
      const { text, who, voices } = src.texts[lang];
      for (const i of sorted(Object.keys(who).filter(x => !this.lineIds.has(x)))) this.extra.push(`${mid}/phrases: line ${i} is not in any scene`);
      // the speaker comes from the original language, or the first that has the line
      for (const i of sorted(Object.keys(who).filter(x => speaker.who[x] !== who[x]))) {
        this.ids.push(`${mid}/phrases: line ${i} is under ${who[i]}, but under ${speaker.who[i]} in ${speaker.lang[i]}`);
      }
      for (const i of sorted(Object.keys(voices).filter(x => !this.lineIds.has(x)))) this.extra.push(`${mid}: voice ${voices[i]} has no such line`);
      if (src.original && lang !== src.original && has(src.texts, src.original)) {
        const original = src.texts[src.original].text;
        for (const i of sorted(Object.keys(text).filter(x => !has(original, x)))) {
          this.extra.push(`${mid}: line ${i} has a translation but no original (${src.original})`);
        }
      }
      for (const [code, v] of Object.entries(src.langScenes[lang])) {
        for (const i of Object.keys(asMap(asMap(v).offscreen))) {
          if (!offscreen.has(i)) {
            this.extra.push(`${mid}/scenes.yaml: ${code} has an offscreen voice caption for ${i}, but the line has no offscreen: caption`);
          } else if (this.sceneOf[i] !== code) {
            this.ids.push(`${mid}/scenes.yaml: caption ${i} is in scene ${code}, but the line is in ${show(this.sceneOf[i])}`);
          }
        }
      }
    }
  },

  /* Characters of cast.yaml that nothing uses. */
  castLinks() {
    const src = this.src;
    // without a language module every line is the narrator's
    if (!Object.keys(src.langs).length) return;
    const used = new Set();
    for (const s of this.d.scenes) {
      for (const x of linePaths(s).flat()) {
        used.add(x.who);
        if (x.alias) used.add(x.alias);
        for (const c of x.reveals || []) used.add(c);
      }
    }
    const party = asMap(src.settings.party);
    for (const c of [...strings(party.heroes), ...strings(party.companions), ...strings(src.settings.hidden_names)]) used.add(c);
    for (const c of sorted(Object.keys(src.cast).filter(x => !used.has(x)))) {
      this.extra.push(`${src.core}/cast.yaml: character ${c} has no line, and no line or setting names them`);
    }
  },
};
