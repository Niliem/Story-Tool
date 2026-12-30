# Story Tool

A player for story scenes in the browser: pictures, text, voices and sound, in the order of your campaign. The app
comes empty: every story, its art, sounds and texts, and even the interface come in modules.

https://niliem.github.io/Story-Tool/

## Features

- **A gallery of the campaign.** Every story scene by part and chapter, "Now at the table" with the quest the party
  plays, search, and scenes of other paths locked or hidden.
- **A scene player in the style of a visual novel.** Backgrounds, characters, the text line by line, voices, sounds,
  weather and visual effects; lines advance by themselves or by click and space.
- **The party's progress.** Where the party is, its path, who is in it, which names it knows, its fate tokens and the
  watched scenes; saved in the browser and to a file, to continue on another computer.
- **Several languages.** The interface, the lines and the voices, switched in the settings.
- **Games come as modules.** Each story is a set of module files added in the page; the same tool plays any game
  made for it. Games belong to universes, and the game list shows them by universe.
- **Keyboard and screen readers.** The page and the player work from the keyboard, and the player passes each line
  to screen readers.

## Getting started

### In the browser

Open the site, then Settings → Modules → add the module files (`.storymod`) of the game. The browser keeps them: they
are added once. The module files are not part of this repository.

A game needs these modules:

| Module | `kind` | What it holds |
|---|---|---|
| `tool_<lang>` | `ui` | the interface of the app in a language (`tool_en`, `tool_ru`) |
| `<universe>_core` | `core` | a universe: the shared art, sounds and effects, and the theme of its games |
| `<game>_core` | `game` | the game: scenes, characters, backgrounds |
| `<game>_<lang>` | `lang` | the game's text in a language |
| `<game>_<lang>_voices` | `voices` | the game's voices in a language, if it is voiced |

### On your computer

Requires [Node.js](https://nodejs.org) 22.2 or newer and nothing else: no build step, no npm, no packages. Clone or
download this repository, then in its folder:

```sh
node server.mjs
```

On Windows, `start-app.bat` does the same. The app opens at http://127.0.0.1:8765; add the module files in the page
as above, or unpack them into `data/` (see [`CONTRIBUTING.md`](CONTRIBUTING.md)).

## Making a game

All content comes in modules: [`data/README.md`](data/README.md) describes the format, the editor schemas in
`schemas/` give key hints in the editor, and `node tools/check.mjs` names what is wrong.

## Contributing

Bug reports and fixes are welcome: [`CONTRIBUTING.md`](CONTRIBUTING.md) has the commands, the tests and the code
style, [`ARCHITECTURE.md`](ARCHITECTURE.md) what each file does.

## Licenses

| What | License | Where it is written |
|---|---|---|
| the app's code, the tools, the tests, the editor schemas | MIT | [`LICENSE`](LICENSE) |
| the fonts PT Serif, PT Sans, PT Mono, © ParaType Ltd. | SIL Open Font License 1.1 | `fonts/OFL-PTSerif.txt`, `OFL-PTSans.txt`, `OFL-PTMono.txt` |
| [js-yaml](https://github.com/nodeca/js-yaml), © Vitaly Puzrin | MIT | `js/vendor/js-yaml.LICENSE.txt` |

Background sounds are made by the app's own code and have no files. Modules are not part of the repository and are
not under its license: each module says its own terms.
