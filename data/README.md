# App modules

The app is assembled from modules: folders in `data/`, each with a `module.yaml`. Code: [`README.md`](../README.md).
Only this file of `data/` is in the repository (`.gitignore`); the modules are shared as module files.

Every key of every module file but the interface strings (`ui/<lang>.json`) is described in the editor schemas
(`schemas/`): with the Red Hat YAML extension in
VS Code a module file gets key hints, catalog names and underlined mistakes. `node tools/schemas.mjs` makes them anew
after a change to the code or to the catalogs of a core module. In a language module whose code ends in a part
longer than three characters (`<game>_zh_hans`, `<game>_sr_latn`), `campaign.yaml`,
`settings.yaml`, `scenes.yaml` and `cast.yaml` get no schema in the editor (`module.yaml` and `phrases/` still
do); the check reads them all the same. This file says how the modules fit together and what the schemas cannot. The
full check is `node tools/check.mjs` (typos, values of the wrong shape, missing and unused files, IDs and links); the
app's own tests never read the modules here.

## Modules

| Module | `kind` | What it holds |
|---|---|---|
| `tool_<lang>` | `ui` | the interface of the app in a language (`ui/<lang>.json`), optionally `style.yaml` with `fonts.sample` |
| `<universe>_core` | `core` | a universe of games, no text: the scene look (`scene.yaml`), effects and sounds (`effects/`, `sfx/`), the theme (`style.yaml`), shared art (`images/`) |
| `<game>_core` | `game` | the game without text: `campaign.yaml`, `settings.yaml`, `cast.yaml`, `conditions.yaml`, `backgrounds.yaml`, `scenes/`, `style.yaml`, `images/`; optionally `scene.yaml` and `effects/` over those of its universe |
| `<game>_<lang>` | `lang` | game texts in a language: `campaign.yaml`, `settings.yaml`, `scenes.yaml`, `cast.yaml`, `phrases/` |
| `<game>_<lang>_voices` | `voices` | voice recordings (`voices/<line ID>.mp3`, `.wav` or `.ogg`, in any subfolder); separate because it is large. Nothing else: the settings the recordings are generated with are kept outside the modules (`node tools/voice-sheet.mjs --voices`) |

```yaml
# <game>_<lang>/module.yaml
id: tale_en                 # the folder name
kind: lang                  # core, ui, game, lang or voices
game: tale                  # game, lang and voices modules; not core and ui
lang: en                    # ui, lang and voices modules
requires: [tale_core]       # the modules it is of no use without; the app says which one is missing
about: "The Tale in English: titles, when to play, names, lines."
```

- A core module names its universe (`universe: myth`, the ID its games give) and may give its name for the game
  list (`title: "Myth"`); a game module names the universe it is in (`universe: myth`). The language and voices
  modules of a game are in the universe of its game module.
- A game module also names the original language of the game (`original: en`): a translation of a text the original
  lacks is reported. Its `campaign.yaml` may give a `title`, shown while no language module gives one.
- A text file of a language module is named after the `<game>_core` file it translates; `scenes.yaml` covers all of
  `scenes/`. A language with a subtag is written with `_` in the ID (`lang: pt-br`, `<game>_pt_br`).
- A module file `<id>.storymod` is a ZIP of the module folder, pictures and sound stored without compression:
  `node tools/pack.mjs` makes them. A module folder here wins over a module file with its ID.
- A `README.md` in a module is for its author (`<core module>/sfx/README.md`: where each sound comes from); the app does
  not read it. It goes into the module file with everything else in the folder: only hidden and system files
  (`.git`, `Thumbs.db`, `.DS_Store`) and links or junctions are left out; the check skips links and junctions too, naming
  each.

## How the app is assembled

- A game opens only in its universe: the core module of the universe it names is required. A game module that names
  no universe is in the only universe there is, and opens in none while there are several (the check names it). Of
  two core modules of one universe the first by ID is read; the check names the other. The game list shows the games
  by universe. A game is listed if its game module or a language module is present (voices alone are not); what is missing is missing in the app: no `<game>_core` — no scenes, no `<game>_<lang>` — no texts.
- English is the default language. A text missing in the chosen language is shown as its ID: there is no fallback, so
  gaps show at once. An interface string missing in `tool_<lang>` falls back to English (`tool_en`, or the app's built-in strings), then
  to its key.
- A game module overrides any value of its universe's `scene.yaml` in its own `scene.yaml`, and adds or overrides catalog
  entries in its own `effects/`. An entry given again (`effects.<catalog>.<name>`, `transitions.own.<name>`) replaces
  the earlier one whole, so it is written with all its keys; one written empty (`name:`) keeps the earlier one.
- Images are looked for in the game module, then in the core module of its universe; art a second game needs moves
  there.

## Writing module files

- YAML 1.2: `yes`, `no`, `on`, `10:30` and dates are texts; only `true`/`false` are booleans. Aliases (`*name`) are
  not allowed. An empty value counts as missing.
- Texts in language modules go in quotes (otherwise `true`, `12` or `0x10` are not texts and `He said # more` ends at
  the `#`).
- Patterns (`mission_code`, `quest_code`) go in single quotes (`'A1M\d\d'`) and match at the start of a scene code.
  The app's own matcher (`js/data/pattern.js`) supports literals and escapes, `\d \w \s` and their negations, `.`,
  classes, `^ $ \b \B`, groups `( )` `(?: )` with `|`, and `? * + {n} {n,} {n,m}` (also lazy). Not supported:
  back-references, look-arounds, named groups, unknown escapes, empty classes, bounds above 1000, more than 300
  characters; such a pattern matches nothing and the check names it.
- Interface strings keep only `<b>`, `<i>`, `<code>`, `<br>`; other module texts are plain text.

## Rules

- **The app is self-contained**: it reads nothing outside its folder; tools write only outside the app folder,
  except `tools/schemas.mjs`.
- **`data/` holds only what the game shows**; the check lists unused files.
- **Line text lives only in `phrases/`** (`phrases/<character>.yaml`, minor voices share `minor.yaml`); everywhere else
  a line is its ID. Every character of `phrases/` is in `<game>_core/cast.yaml` (the narrator may be left out). A stress mark (U+0301) and a voice tag in braces (`{whispers}`, `{low, steady voice}`: English,
  anywhere in the line, in any language) are for voice-over and never shown; the voice sheet sends a tag as
  `[whispers]`. The check names a brace without its pair, an empty tag, one not in English, and a line with no words
  besides its tags.
- **IDs are never shortened**: a search for an ID finds every place it is used.
- **Line ID** follows `line_id` in `<game>_core/campaign.yaml`, e.g. `{scene}_{who}_{nn}` → `a1m01-enc2_narr_02`: the
  scene code in lowercase, the character, the character's own count of its lines in the scene from `01` without
  gaps. A line inserted later renumbers the following ones in every language and voices module; the check catches a
  broken sequence but not a recording left on the wrong line.
- **Character ID**: lowercase Latin letters and hyphens (`mira`, `river-warden`); saves refer to characters by it.
- **Names** of image and sound files, folders and catalog entries: lowercase Latin letters, digits and hyphens. A voice
  recording is named by its line ID.
- **A scene belongs to the part** with the longest `prefix` its code starts with; without such a part, to the one its
  file is named after (`scenes/<part ID>.yaml`).

## Scenes

```yaml
A1M01-START:
  kind: lore                       # pictures with voice-over and subtitles
  sfx: [surge, -fire]              # sounds of the situation; -name removes a sound of the place
  lines:
    - {id: a1m01-start_narr_01, bg: a1c01-mill-yard, weather: blizzard}
    - {id: a1m01-start_narr_02, cues: [horn@0.17]}
```

- `bg` and `weather` follow one rule: a mark holds from its line until a line sets another, so the first line of a
  scene sets both. A scene whose first line has no `weather` starts in `default_weather` (`node tools/check.mjs`
  names it). A new background does not change the weather, nor a new weather the background. Where official art
  fits, it is used instead of a generated image.
- A place sounds and looks as `backgrounds.yaml` says (`space`, `sfx`, `vfx`); a background without `space` is open air,
  where the weather is seen and heard; a space hears it through its walls.
- A background shown with `transition: insert` (a close-up, a map, a note) shows no place: the place before
  it goes on. In a `kind: lore` scene an insert is a place like any other: its `backgrounds.yaml` entry and the weather
  of its line apply.
- Weather effects are not drawn on an insert. A close-up seen out in the snow gets them from the scene:
  `vfx: {<background>: [snowfall, …]}` replaces the `vfx` of that background in `backgrounds.yaml` for the scene, so
  it lists the effects of the place too.
- **Lines by branch**: an item of `lines` may be a route block. Each branch of `campaign.yaml` `routes` it names plays
  its own lines there, `other` is for the branches it does not name and for a party with no branch chosen; a branch
  with neither plays nothing of the block. Common lines go on around blocks, and a scene may have several:

  ```yaml
  J-B03:
    lines:
      - route:
          river:
            - {id: j-b03_narr_01, bg: a2r02-temple-int, weather: snowing}
          other:
            - {id: j-b03_narr_01, bg: a2h02-temple-int, weather: snowing}
      - {id: j-b03_narr_02}                 # every branch, in the picture its branch set
  ```

  A line may be in several branches (the same text, other marks), never twice on one. `bg` and `weather` hold through
  a block as anywhere. The line ID scheme numbers the lines in the order written, all branches together. A scene that
  leaves the party's branch without lines is dimmed and not played.
- A voice not in the frame: `offscreen: caption` shows the caption given for the line in the language's `scenes.yaml`
  on the nameplate, `offscreen: name` the speaker's own name.
- A mark of the wrong shape is ignored and reported.

## Images

| Folder | Contents |
|---|---|
| `images/bg/` | backgrounds: everything behind the text |
| `images/characters/` | full-length art without background, with transparency |
| `images/brand/` | a game's logos, shown only through `logo` and `title_logo` in its `style.yaml`; the logo of a universe above the title of its games and the page icon while one of them is open, in its core module (`app_logo`, `app_icon`); the first screen has the app's own |
| other folders of `images/` | shared art of a core module (emblems, signs), not shown by the app; packed with the module like every file, but only PNG, JPG (`.jpeg`) and WebP files are served |

- PNG, JPG and WebP are all read as they are: the app and the tools convert no picture. So that nothing loses
  quality, a JPG is added as the JPG it came as (WebP without loss would be larger, with loss would lose more), a PNG
  is converted to WebP without loss before it is added (the same pixels, about 40% smaller); the page icon
  (`app_icon`) stays PNG, as some browsers show no WebP icon.
- The name without extension is the image's name, unique across the game's and its universe's `bg`, and across their
  `characters`; nothing checks it, and a game's image is shown in place of its universe's one of the same name.
- Two backgrounds are one place when their first `transitions.same_place.words` words match (`a1c01-mill`,
  `a1c01-mill-burnt`) or one name starts with the other: the same place dissolves, another goes through black.
- A background fills the frame, cropped evenly, and is slowly pushed in; black bars baked into a picture are cut off
  first. One at least twice as wide or as narrow as the frame is shown whole.
- Every file of a module the app takes (a folder with a `module.yaml` that has a `kind`) is accounted for by the
  check. A game's backgrounds and character art nothing shows, a recording of no line, a sound file in a folder no catalog entry names and a text file under a name the app does not
  read (`casts.yaml`, `cast.yml`) are reported as unused; so is a picture outside `images/`. Other pictures no game
  shows (everything else in a core module, a game's `brand`) are only listed, once for all the games, as kept for
  later; so are files of a kind the app cannot read (a `.txt`, a `.psd`), except in `images/bg` and `images/characters`
  (a game's or a core module's), where such a file is reported. A `.md` file is passed over. A YAML, picture or
  sound file with `?` or `#` in its name is reported: the local server does not give it to the page from a module
  folder (a module file does).

## Sounds

Background sounds are made by the app (`synth: wind`, `drone`, `rumble`, `fire`, `water`, `room`), as are some
one-off sounds (`synth: hit`, `quake`, `steps`); other one-off sounds are recordings: a folder of files, one picked at
random. Sound folders are paths from `data/`: `<core module>/sfx/story/door/`. Volume is set in the app.
