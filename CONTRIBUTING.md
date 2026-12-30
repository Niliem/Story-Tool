# Contributing

Bug reports, fixes and new games are welcome. Report a bug as an issue with the steps to repeat it, the browser and
the modules added (Settings → Modules lists them). How the code is laid out: [`ARCHITECTURE.md`](ARCHITECTURE.md);
how modules are made: [`data/README.md`](data/README.md).

## Setup

Node.js 22.2 or newer; nothing to install. Unpack each module file (`.storymod`, a ZIP) into `data/<module ID>/`, with
`module.yaml` directly inside it, to work on it as a folder. Git ignores `data/` but for its README.

## Commands

Run from this folder. Every command says how it is used with `--help`.

| Command | What it does |
|---|---|
| `start-app.bat` or `node server.mjs` | the app with the module folders in `data/`, at http://127.0.0.1:8765 |
| `start-app.bat --site` or `node server.mjs --site` | the built site as users get it, at http://127.0.0.1:8766 |
| http://127.0.0.1:8765/sounds | in the running app: listen to and tune the synthesized sounds in every space |
| `node tools/check.mjs` | the module check (`--all`: every problem in full) |
| `node --test tests/*.test.mjs` | all tests |
| `node --test tests/browser/*.test.mjs` | the page in an installed Chrome, Edge or Chromium (see Tests) |
| `node tools/schemas.mjs` | editor schemas for module files (`--check`: are they up to date) |
| `node tools/pack.mjs [module ...]` | module files for users, into `../build/packed/` |
| `node tools/site.mjs` | the site (page and code, no modules), into `../build/site/` |
| `node tools/scene.mjs <scene\|part\|game> [lang]` | scenes as a script to read through |
| `node tools/text.mjs <scene\|part\|game> [lang]` | scenes as plain prose, to compare with their source |
| `node tools/voice-sheet.mjs <game> <lang> --out <file.csv> [--voices <file.yaml>]` | the table to generate voices from; `--voices`: the voice of each character (`character: {voice_id, model, stability, similarity_boost}`), kept outside the app |

The usual order: change the modules → `node tools/check.mjs` → look in the app → `node tools/pack.mjs`.

More about the commands:

- **Server.** Run again, it opens the running app (`--no-browser`: don't open the browser). The app and the site
  have fixed ports because the browser keeps progress, settings and added module files per address. The page
  address holds no state: the last game is reopened. `node server.mjs --check` is the module check.
- **Sounds page.** It reads the catalogs of the core modules at every opening and shows the catalog lines changed there.
- **Check.** It also names the scenes whose first line has no `weather` mark, which is no failure. Links and
  junctions in a module are skipped, each named in a line.
- **Pack.** The whole module folder goes in but for hidden and system files and links or junctions (each named in a
  line); up-to-date files are skipped (`--force` repacks, `--out <folder>`: another folder).
- **Schemas.** Nothing is written without a core module (`kind: core`): the schemas list its catalogs.
- **Scene and text.** A part or a game ID gives all its scenes; an ID several games have is given with its game
  (`<game>:<ID>`). `--ids` adds line IDs (`scene.mjs`); `--out` writes a file.
- **Output.** `--out` of every tool (`pack.mjs`, `scene.mjs`, `text.mjs`, `voice-sheet.mjs`, `site.mjs`) must lead outside
  this folder (links and junctions included). A file of `scene.mjs`, `text.mjs` or `voice-sheet.mjs` named as a key, a
  token or a password (`api-key.txt`, `.env`, `id_rsa`) is never written; the site goes only into an empty folder or
  an earlier site.
- **Exit codes.** Wrong arguments stop a command with exit code 1, and `server.mjs` with 2: `start-app.bat` tells
  them from a check that did not pass.

## The site

The site is built and published by itself on every push to `main` (`.github/workflows/site.yml`), with GitHub Pages of
this repository: in its settings, Pages → Source is GitHub Actions. The tests run first on Node 22.2, the oldest the
app supports, then on the latest 22.x before the build. To see it locally:
`node tools/site.mjs` puts the page, its code, fonts and `LICENSE` into `../build/site/`, and
`node server.mjs --site` serves it. A rebuild removes only the files the build wrote (listed in
`.story-tool-site.json`), so `.git` or `CNAME` stay.

## Code style

- Plain JS modules, no dependencies but the vendored js-yaml; Node only for the server, the tools and the tests.
- js-yaml is updated by hand: the ES module file `js-yaml.mjs` of a release of the npm package `js-yaml` (the
  version in its first line), saved as `js/vendor/js-yaml.js` without its last line (`//# sourceMappingURL=…`: the
  map is not shipped), and its `LICENSE` as `js/vendor/js-yaml.LICENSE.txt`. Then all the tests, `node tools/check.mjs
  --all` on real modules and the browser test: the YAML options of the app (`YAML_OPTIONS` in `js/data/files.js`) must
  still be known.
- English everywhere but the Russian modules.
- One statement per line; comments in English on their own line above the code, only for what the code cannot say;
  each file says at its top what it does.
- Any text the page shows is an interface string, never a literal in the code.
- Rules of a specific game live in its data, never in the code.

## Tests

`node --test tests/*.test.mjs`. Each test file is named after what it checks:

| File | What it checks |
|---|---|
| `data` | build and check of a game's own files in memory: scenes, lines, cast, parts, routes, theme |
| `module-set`, `files`, `rules`, `strings`, `voice-tags` | modules, games and universes; reading module files; scene look, effects and sounds; interface strings; voice tags |
| `pattern`, `zip` | the pattern matcher; reading module files |
| `modules` | module files and the module manager |
| `server`, `site` | the local server; the site build |
| `player`, `player-life`, `player-controls`, `play`, `stage`, `sound` | the player; its life on a page (closing, replaying, focus); its buttons, keys and clicks; a whole scene on a page in memory; the frame; sound |
| `layers`, `state`, `main`, `gallery`, `settings`, `notice`, `ui` | the page |
| `scene`, `tools`, `voice-sheet` | the commands |
| `schemas` | the editor schemas |
| `odd-values` | every value of a sample game replaced with odd ones: a message, never an exception |

The tests use small modules made in memory or in temp folders, never the modules in `data/`. New and changed code
comes with tests.

`node --test tests/browser/*.test.mjs` plays a small game in a real browser, headless: the picture, the snow on the
effects canvas, the voice and the background sound, pausing and closing from the keyboard, another language. It needs
no npm: it drives an installed Chrome, Edge or Chromium over the DevTools protocol (`tests/browser/cdp.mjs`), found
in the usual places or named by `STORY_BROWSER`; without one it is skipped. Run it after a change to the player, the
sound or the page.
