/* Calls between parts of the page that cannot import each other (a cycle, or reaching into main.js); main.js connects
   them at start-up. Until then each logs that it is not connected, so a missing link shows at once. */

const missing = name => () => console.error(`actions.${name} is not connected (main.js connect)`);

export const actions = {
  // a scene card was pressed: open the scene in the player
  openScene: missing('openScene'),
  // open (true) or close (false) the settings panel
  toggleDrawer: missing('toggleDrawer'),
  // another game was picked in the game list
  switchGame: missing('switchGame'),
  // the language was changed (msg: a message to show in the redrawn settings panel)
  switchLang: missing('switchLang'),
  // the modules have changed (module manager): build the open game again
  rebuild: missing('rebuild'),
  // the player played a scene to its end
  sceneEnded: missing('sceneEnded'),
};

/* Only the names above, so a typo is an error, not a new action nobody calls. */
export function connect(fns) {
  for (const [name, fn] of Object.entries(fns)) {
    if (!(name in actions)) throw new Error(`no action ${name}`);
    actions[name] = fn;
  }
}
