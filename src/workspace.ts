import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Config, Workspace } from './config.ts';
import { ancestors, mainPath } from './paths.ts';

/** Files of the store itself: a workspace folder with such a name would collide with them. */
const RESERVED = ['config.json', 'state.json', 'import.log', 'index.db'];
const HOME = 'home';

/**
 * Finds the workspace of a folder. A new one is added to `c`; with `added: true` the caller saves the config.
 * Only a workspace the user registered captures the repositories inside it; an automatic one does not.
 */
export function workspaceOf(c: Config, dir: string): { name: string; root: string; added: boolean } {
  const path = mainPath(resolve(dir));
  const roots = c.workspaces
    .flatMap((w) => w.roots.map((root) => ({ name: w.name, root, explicit: w.explicit === true })))
    .sort((a, b) => b.root.length - a.root.length);
  const repo = gitRoot(path);
  const known =
    roots.find((r) => r.explicit && covers(r.root, path)) ??
    roots.find((r) => !r.explicit && (repo ? relative(r.root, repo) === '' : covers(r.root, path)));
  if (known) return { name: known.name, root: known.root, added: false };

  const root = repo ?? path;
  const name = freeName(c, root);
  c.workspaces.push({ name, roots: [root] });
  return { name, root, added: true };
}

/**
 * Registers a folder as an explicit workspace. Workspaces that lie inside it are removed from `c` and listed in `merged`.
 * A folder that is already registered keeps its name, unless another one is given: then it is renamed,
 * and its old name is listed in `merged` too.
 */
export function addWorkspace(c: Config, root: string, name?: string): { name: string; merged: string[] } {
  const path = mainPath(resolve(root));
  const own = c.workspaces.find((w) => w.roots.includes(path));
  const keepsName = own !== undefined && (name === undefined || sameName(own.name, cleanName(name)));
  const result: Workspace = keepsName ? own : { name: freeName(c, path, name), roots: own?.roots ?? [path] };
  result.explicit = true;

  // `own` may already exist while nested workspaces are still separate: a session started in the common folder registers it.
  const merged = c.workspaces.filter((w) => w !== result && (w === own || isNested(path, w.roots)));
  c.workspaces = c.workspaces.filter((w) => !merged.includes(w));
  if (!keepsName) c.workspaces.push(result);
  return { name: result.name, merged: merged.map((w) => w.name) };
}

function isNested(parent: string, roots: string[]): boolean {
  return roots.length > 0 && roots.every((root) => covers(parent, root));
}

/** Path relative to the workspace root; a path outside the root is returned unchanged. */
export function relPath(root: string, p: string): string {
  return isAbsolute(p) && isInside(root, p) ? relative(root, p) || '.' : p;
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The home folder and everything above it match only exactly, otherwise they would capture every project. */
export function covers(root: string, path: string): boolean {
  return isInside(root, homedir()) ? relative(root, path) === '' : isInside(root, path);
}

/** The nearest folder with .git. The home folder and its parents do not count: dotfiles are often kept in git. */
export function gitRoot(path: string): string | null {
  return ancestors(path).find((dir) => !isInside(dir, homedir()) && existsSync(join(dir, '.git'))) ?? null;
}

/** The wanted name; if it is taken, `parent-name`, then `parent-name-2` and so on. */
function freeName(c: Config, root: string, wanted?: string): string {
  const isHome = relative(root, homedir()) === '';
  const taken = [...RESERVED, ...(isHome ? [] : [HOME]), ...c.workspaces.map((w) => w.name)];
  const isFree = (name: string) => !taken.some((t) => sameName(t, name));

  const name = cleanName(wanted ?? (isHome ? HOME : basename(root)));
  if (isFree(name)) return name;
  const long = cleanName(`${basename(dirname(root))}-${name}`);
  if (isFree(long)) return long;
  let n = 2;
  while (!isFree(`${long}-${n}`)) n++;
  return `${long}-${n}`;
}

/** Only letters, digits, "-", "_" and "."; never "." or "..", because the name becomes a folder in the store. */
function cleanName(name: string): string {
  const clean = name.normalize('NFC').replace(/[^\p{L}\p{N}._-]/gu, '-');
  return /^\.*$/.test(clean) ? '-'.repeat(clean.length) || 'root' : clean;
}

/** The macOS file system does not tell "App" from "app", so neither do we. */
function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
