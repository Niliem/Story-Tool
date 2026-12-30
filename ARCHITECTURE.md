# Architecture

The app is plain ES modules loaded directly by the browser (`<script type="module">`), a small Node server and
command-line tools; there is no build step and no package. Content (games, text, pictures, sounds, the interface
strings) comes only from modules, described in [`data/README.md`](data/README.md). Rules of a specific game live in
its data, never in the code.

How each file works is said at its top.

## The page

| File | What it is |
|---|---|
| `index.html`, `app.css` | markup and styles; colors, radii and headings come from the theme (`style.yaml`) |
| `fonts/` | PT Serif, PT Sans, PT Mono by ParaType (SIL OFL 1.1, `OFL-*.txt`) |
| `js/main.js` | opening a game and rebuilding it when modules change, the first screen, theme, game and language switch |
| `js/state.js` | the open game in the selected language, settings, progress and the progress file |
| `js/gallery.js` | parts menu, "Now at the table", scene cards and their hints, search, game list |
| `js/settings.js` | settings panel |
| `js/modules.js` | module manager |
| `js/i18n.js` | interface strings and the built-in ones needed before any module is added |
| `js/layers.js` | page layers and what the keyboard reaches |
| `js/notice.js` | messages in the page and for screen readers |
| `js/actions.js` | calls between parts of the page that cannot import each other |
| `js/util.js` | small page helpers |
| `js/vendor/js-yaml.js` | [js-yaml](https://github.com/nodeca/js-yaml) (MIT, `js-yaml.LICENSE.txt`) |

## The player

| File | What it is |
|---|---|
| `js/player/index.js` | the scene player: open, close, time, buttons and keys |
| `js/player/prepare.js` | a scene laid out for display: plates, placement, pictures, pages |
| `js/player/text.js` | text wrapping and pages |
| `js/player/stage.js` | the frame: picture, figure, sprites, line box, note sheet |
| `js/player/timeline.js` | the scene's time: when each line and page is shown, where a jump goes; by pictures, the segments and the fades of sounds and effects on them |
| `js/player/sound.js` | background layers, one-off sounds, voice |
| `js/player/synth.js` | synthesized background and one-off sounds, spaces |
| `js/player/fx.js` | visual effects |
| `js/player/ctx.js` | shared player state, every field of an open scene (`sceneState`), the layout size |

## Module data

| File | What it is |
|---|---|
| `js/data/files.js` | module files from any source; YAML and JSON errors with file and place |
| `js/data/values.js` | value helpers shared by the build, the check, the packer and the server |
| `js/data/module-set.js` | the modules there are, the universes and their games, one game's files in them, which files the page reads to open a game |
| `js/data/build.js` | a game's data built from its modules |
| `js/data/rules.js` | scene look and sound rules (`RULES`), the theme; readers of the effects catalogs (synths, spaces, weather, visual effects, flashes); how long a line plays; the interface sounds |
| `js/data/pattern.js` | the pattern matcher for module patterns |
| `js/data/check.js` | the module check: the whole of it (`checkAll`), what the games share, and the order of a game's checks |
| `js/data/check-shapes.js`, `check-links.js` | a game's checks: values of the wrong shape; references between files and what nothing uses |
| `js/data/status.js` | what works with the present modules, for the user |
| `js/data/zip.js`, `archive.js` | reading `.storymod` files, with limits against archives made to exhaust memory |
| `js/data/library.js` | added module files in browser storage (OPFS) |
| `js/data/sources.js` | module folders and module files as one source |
| `js/data/http-store.js` | module files from the local server |
| `js/data/audio.js` | mp3 and wav length from the file header |

## Server and tools

| File | What it is |
|---|---|
| `server.mjs` | the local server: the page, its code, the module file list (`api/files`), the module files and the sounds page (`/sounds`); `--site` serves the built site |
| `start-app.bat` | starts the server on Windows and keeps its window open when it stops |
| `tools/cli.mjs` | shared by the server and the tools: arguments, the folders the tools build into, the rule that keeps output out of the app |
| `tools/fs-store.mjs` | module files from a folder on disk |
| `tools/sounds.mjs` | the sounds page the server gives at `/sounds` |
| the other `tools/*.mjs` | the commands in [`CONTRIBUTING.md`](CONTRIBUTING.md) |

## The rest

| File | What it is |
|---|---|
| `tests/` | the tests (`*.test.mjs`, see [`CONTRIBUTING.md`](CONTRIBUTING.md); `browser/`: the page in a real browser); `helpers.mjs`, `schema-check.mjs`, `zip-fixture.mjs`, `dom.mjs` (a page in memory), `fake-page.mjs` (index.html on it, with time moved by hand, for the player) and `page-game.mjs` (a small game opened on it) are shared by them |
| `schemas/`, `.vscode/settings.json` | editor schemas for module files, generated (`node tools/schemas.mjs`), for development only: not part of the site or of a module |
| `CLAUDE.md` | for work with Claude Code: where the rules of the project are written |
| `.claude/launch.json` | the two servers (the app, the built site) for the preview pane of Claude Code |
| `.gitattributes` | line endings: LF, CRLF for `.bat` |
| `.github/workflows/site.yml` | tests and builds the site on every push to `main` and publishes it with GitHub Pages of this repository |

## Security of the page

The page runs only its own code (CSP in `index.html`). Module files are data: the page reads YAML, JSON, pictures and
sound from them and never runs anything they hold; their sizes are limited, and archives made to exhaust memory are
refused before they are read. The local server listens only on this computer and refuses requests from other sites.
