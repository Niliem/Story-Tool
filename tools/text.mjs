/* Scenes as plain prose: the lines of one language one after another, the narrator as is, a character's line after
   the name in brackets ([Mira] …). For comparing the texts with their source; no staging, no IDs.
   Missing texts show as [no text]. */
import path from 'node:path';
import { fsStore } from './fs-store.mjs';
import { DATA, isMain, command, stop, outRefusal, writeOut } from './cli.mjs';
import { load } from '../js/data/files.js';
import { pickOrStop } from './scene.mjs';

/* One scene as text: its title, then a paragraph per line. d: a built game; lang: the language. The name is the
   character's real name as the nameplate shows it once known, never the hidden one. */
export function sceneText(d, scene, lang) {
  const out = [`# ${scene.id} — ${scene.title[lang] || '[no title]'}`, ''];
  // a branch's own lines after the others (route blocks), when they are other lines than those
  const said = lines => lines.map(l => l.id).join(' ');
  const own = Object.entries(scene.route_lines || {}).filter(([, ls]) => said(ls) !== said(scene.lines));
  for (const [route, lines] of [[null, scene.lines], ...own]) {
    if (route) out.push(`(on the branch ${route})`, '');
    for (const l of lines) {
      const text = l.text[lang] || '[no text]';
      const name = l.who === 'narrator' ? '' : (d.speakers[l.who] || {}).plate?.[lang] || l.who;
      out.push(name ? `[${name}] ${text}` : text, '');
    }
  }
  return out.join('\n');
}

if (isMain(import.meta.url)) {
  const usage = 'node tools/text.mjs <scene|part|game|game:scene|game:part> [lang] [--out <file>]';
  const given = command(usage, { out: true, words: true });
  const refused = given.out ? outRefusal(given.out, 'the text') : null;
  if (refused) stop(refused);
  const files = await load(fsStore(DATA));
  const asked = pickOrStop(files, given.rest, usage);
  const text = asked.scenes.map(s => sceneText(asked.d, s, asked.lang)).join('\n');
  if (given.out) {
    const file = path.resolve(given.out);
    writeOut(file, text, 'the text');
    console.log(`${asked.scenes.length} scenes (${asked.lang}) written to ${file}`);
  } else {
    process.stdout.write(text);
  }
}
