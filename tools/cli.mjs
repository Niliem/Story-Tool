/* Shared by the server and the command-line tools. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = path.join(APP, 'data');
// what the tools build never goes into the app folder: the site (tools/site.mjs) and the module files (tools/pack.mjs)
export const SITE_DIR = path.resolve(APP, '..', 'build', 'site');
export const PACKED_DIR = path.resolve(APP, '..', 'build', 'packed');

/* Whether the module at url is the one node runs, not an import. Real paths are compared: node reports a file run
   through a link or a junction by its real path, the command line by the path as typed. */
export function isMain(url) {
  if (!process.argv[1]) return false;
  const real = p => {
    try {
      return fs.realpathSync.native(p);
    } catch (e) {
      // not a file on the disk (node -e): the path as it is
      return path.resolve(p);
    }
  };
  return real(process.argv[1]) === real(fileURLToPath(url));
}

/* Whether the full path child is parent or inside it; case-insensitive on Windows. */
export function inside(child, parent) {
  const win = process.platform === 'win32';
  const c = win ? child.toLowerCase() : child;
  const p = win ? parent.toLowerCase() : parent;
  const rel = path.relative(p, c);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

/* The real path of p (links and junctions followed), also when p does not exist yet: that of its nearest existing
   folder, with the rest of p after it. */
export function realPath(p) {
  let at = path.resolve(p);
  const tail = [];
  while (!fs.existsSync(at)) {
    const up = path.dirname(at);
    // a drive root that does not exist: the path as it is
    if (up === at) return path.resolve(p);
    tail.unshift(path.basename(at));
    at = up;
  }
  return path.join(fs.realpathSync.native(at), ...tail);
}

/* inside() for real folders: a link or a junction that leads into parent counts as inside it. */
export const insideReal = (child, parent) => inside(realPath(child), realPath(parent));

// the last word of a file name that holds a key: elevenlabs-key.txt, voiceToken.txt, elevenlabs_api.txt
const SECRET_WORDS = new Set(['key', 'apikey', 'api', 'token', 'secret', 'secrets', 'password', 'passwd', 'credential', 'credentials', 'auth']);
// names a key file has whatever its words: .env, .envrc, ssh keys, certificate stores, a cloud service account
const SECRET_FILE = /^\.env|^id_(?:rsa|dsa|ecdsa|ed25519)\b|\.(?:pem|key|p12|pfx|keystore)$|service[-_]?account/i;

/* Whether a file name is one of a key or a password: its last word (camelCase words apart) or the kind of file. A word
   inside the name (key-moments.md, secrets-of-the-north.md) is a story's, not a key's. */
export function secretName(name) {
  if (SECRET_FILE.test(name)) return true;
  const stem = name.replace(/\.[^.]*$/, '');
  const words = stem.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().split(/[-_.\s]+/).filter(Boolean);
  return words.length > 0 && SECRET_WORDS.has(words[words.length - 1]);
}

/* Why a tool cannot write to out, or null. Never inside the app folder, also not through a link or a junction, where
   it could replace a module or app file. what names the output in the message; app: the app folder (another one only
   in tests). */
export function outRefusal(out, what, app = APP) {
  // the folder written to may also keep keys of outside services (a voice service, say): a mistyped --out must not
  // replace one
  if (secretName(path.basename(out))) {
    return `${what} cannot be written to ${path.basename(out)}: the name is one of a key or a password; choose another name`;
  }
  if (insideReal(out, app)) {
    return `${what} cannot be written inside the app folder: choose a place outside the app`;
  }
  return null;
}

function usageError(message) {
  const e = new Error(message);
  e.code = 'USAGE';
  return e;
}

/* Parses args into {flags: Set of the given flags, out: the --out value (when out is true) or null, values: {option:
   its value} of the options of values given, rest: the words}. Throws an Error with code 'USAGE' for an unknown
   option, a bad --out or an option of values without its value. */
export function options(args, { flags = [], out = false, values = [] } = {}) {
  const found = new Set();
  const rest = [];
  const given = {};
  let folder = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const named = values.find(v => a === v || a.startsWith(v + '='));
    if (flags.includes(a)) {
      found.add(a);
    } else if (named) {
      if (named in given) throw usageError(`${named} is given twice: give it once`);
      let value = a.slice(named.length + 1);
      if (a === named) {
        i++;
        value = args[i];
      }
      if (!value || value.startsWith('--')) throw usageError(`${named} needs a file: ${named} <file>`);
      given[named] = value;
    } else if (out && (a === '--out' || a.startsWith('--out='))) {
      if (folder !== null) throw usageError('--out is given twice: give it once');
      let value = a.slice('--out='.length);
      if (a === '--out') {
        i++;
        value = args[i];
      }
      if (!value || value.startsWith('--')) throw usageError('--out needs a folder: --out <folder>');
      folder = value;
    } else if (a.startsWith('--')) {
      throw usageError(`unknown argument ${a}`);
    } else {
      rest.push(a);
    }
  }
  return { flags: found, out: folder, values: given, rest };
}

/* Ends the command with the message and the exit code (1: the work could not be done). */
export function stop(message, code = 1) {
  console.log(message);
  process.exit(code);
}

/* Write a tool's text to file (its folder is made), or stop with one line: what names the text ("the script"). */
export function writeOut(file, text, what) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  } catch (e) {
    // a folder given as the file, a folder that cannot be made, a file that is locked: one line, not a stack
    stop(`${what} could not be written to ${file}: ${e.code || e.message}`);
  }
}

/* options() of the running command, or a stop with the problem and the usage. words: the command takes words too;
   usageCode: the exit code of wrong arguments. */
export function command(usage, { flags = [], out = false, values = [], words = false, usageCode = 1 } = {}) {
  // asked how the command is used: that is not a mistake
  if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
    console.log(usage);
    process.exit(0);
  }
  let given;
  try {
    given = options(process.argv.slice(2), { flags, out, values });
  } catch (e) {
    if (e.code !== 'USAGE') throw e;
    stop(`${e.message}. ${usage}`, usageCode);
  }
  if (!words && given.rest.length) stop(`unknown argument ${given.rest.join(', ')}. ${usage}`, usageCode);
  return given;
}
