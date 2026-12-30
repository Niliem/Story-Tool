/* Shared player state. data: the built game; R: display rules (scene.yaml and effects/, game's own on top);
   S: the settings object handed to open(): app.S may be replaced later (reset, progress file), the open scene keeps
   its own; P: the open scene (sceneState), null when closed. */
import { hash, rng } from '../util.js';

// the frame's layout size: every size in scene.yaml and the player is in these units, scaled to the frame (--u)
export const FRAME = { w: 1920, h: 1080 };

export const ctx = {
  data: null,
  R: null,
  S: {},
  P: null,
  // line ID → scene code, for names revealed by a line (reveals)
  lineScene: {},
  // the frame's size on the page, px (stage.js size): read every frame by the effects, so not asked of the page there
  view: { w: 0, h: 0 },
};

/* The state of a scene being opened: every field the player keeps, grouped by what it is about. */
export function sceneState(scene) {
  const P = {
    scene,
    // the scene laid out (prepare.js) and its lines, once ready
    prep: null,
    items: [],
    // seeded by the scene: the same sound files on a replay
    rand: rng(hash(scene.id)),
    // ---- time (index.js): seconds into the scene, the last frame's time, the frame request and the background timer
    t: 0,
    last: performance.now(),
    raf: 0,
    tick: 0,
    playing: true,
    // prepared; the first frame drawn; the end reached
    ready: false,
    started: false,
    ended: false,
    // the line shown (index.js enterLine), its page (stage.js showPage), the
    // one-offs of the line already played, the time the last jump went to (one-offs before it are not played), how
    // long the scene has waited for this line's recording to load
    item: null,
    pageIdx: -1,
    fired: new Set(),
    jumped: 0,
    waited: 0,
    // the line last told to screen readers (index.js sayLine)
    said: null,
    // how long time has stood at the end of a line in manual mode
    stood: 0,
    // the opening picture (stage.js showItem, index.js renderPictures) or the outcome frame (index.js outro) is shown
    onOpening: false,
    outro: false,
    // ---- the frame (stage.js): the picture shown, its background and the layer on top, the figure, the bars cut off
    // each picture (measured by index.js start); undefined: nothing drawn yet, so the first picture or figure (even
    // none) is drawn
    picKey: undefined,
    picBg: undefined,
    bgTop: 'B',
    figKey: undefined,
    figTop: 'B',
    bars: {},
    // a dip through black: its timer, when it ends, the veil without it (scene start and end, index.js renderCover)
    dip: 0,
    dipUntil: 0,
    veilBase: 1,
    dipping: () => performance.now() < P.dipUntil,
    // the letters of the page and how many are shown
    spans: [],
    shown: -1,
    // ---- sound (sound.js): the audio context, the one-offs playing, the voice playing and those loaded ahead, the
    // file last picked of each sound
    audio: null,
    shots: [],
    voice: null,
    vcache: new Map(),
    picked: {},
  };
  return P;
}
