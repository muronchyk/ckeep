import { mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { loadConfig, saveConfig, writeFileAtomic, type Config } from './config.ts';
import { mainPath, storeDir } from './paths.ts';
import { requireCard, requireConfig } from './session.ts';
import {
  FILES, freeCard, handoffPath, importAll, listCards, loadState, logPath, moveAway, parseHead, renderHead, saveState, transcriptIds,
  type Card, type Entry, type ImportResult,
} from './store.ts';
import { redact } from './text/redact.ts';
import { addWorkspace, covers, gitRoot, relPath, workspaceOf } from './workspace.ts';

const LAST_ERRORS = 5;

// ---------------------------------------------------------------- setup

/**
 * Creates the store, registers the folder as a workspace and imports everything. Can be repeated.
 * Inside a workspace the user registered before, nothing new is registered unless a name is given.
 */
export function setup(dir: string, name?: string): { created: boolean; workspace: string; merged: string[]; result: ImportResult } {
  const existing = loadConfig();
  const config: Config = existing ?? { autoCheck: true, exclude: [], forgotten: [], workspaces: [] };
  const before = structuredClone(config);

  const wanted = name?.trim() || undefined;
  const root = (wanted === undefined && registeredRoot(config, dir)) || ownRoot(dir);
  const { name: workspace, merged } = addWorkspace(config, root, wanted);

  // Before the settings are saved: after an interruption the old roots are still known, and setup can be repeated
  const state = loadState();
  for (const card of listCards()) {
    const oldRoot = rootOf(before, card, state.get(card.id));
    if (card.workspace !== workspace && oldRoot && covers(root, resolve(oldRoot, card.cwd))) move(card, oldRoot, workspace, root);
  }
  saveConfig(config);
  return { created: !existing, workspace, merged, result: importAll() };
}

function ownRoot(dir: string): string {
  const path = mainPath(resolve(dir));
  return gitRoot(path) ?? path;
}

/** The root of the workspace registered by the user that contains the folder. */
function registeredRoot(config: Config, dir: string): string | null {
  const found = workspaceOf(structuredClone(config), dir);
  return config.workspaces.some((w) => w.name === found.name && w.explicit) ? found.root : null;
}

/** The import moves only sessions whose transcript still exists, so here the stored files themselves are moved. */
function move(card: Card, oldRoot: string, workspace: string, root: string): void {
  const local = (path: string) => relPath(root, resolve(oldRoot, path));
  const path = join(storeDir(), freeCard({ ...card, workspace }, card.path));
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

  const log = readIfExists(logPath(card.path));
  if (log !== null) {
    const lines = log.split('\n').map((line) => (line.startsWith(FILES) ? FILES + redact(local(line.slice(FILES.length))) : line));
    writeFileAtomic(logPath(path), lines.join('\n'));
  }
  const text = readFileSync(card.path, 'utf8');
  const end = text.indexOf('\n---\n');
  const files = [...new Set(card.files.map((file) => redact(local(file))))];
  const head = { ...parseHead(text.slice(4, end)), workspace, cwd: local(card.cwd), files };
  writeFileAtomic(path, renderHead(head) + text.slice(end + 5));

  for (const file of temporaryFiles(card)) rmSync(file, { force: true });
  moveAway(card.path, path);
}

/** The root that the paths of the card are relative to. Null if its workspace is not in the settings. */
function rootOf(config: Config, card: Card, entry: Entry | undefined): string | null {
  const roots = config.workspaces.find((w) => w.name === card.workspace)?.roots ?? [];
  return roots.find((root) => entry && relPath(root, entry.dir) === card.cwd) ?? roots[0] ?? null;
}

// ---------------------------------------------------------------- deleting

/** Deletes everything stored about the session and never imports it again. */
export function forget(sessionId: string): { title: string; messages: number } {
  const { id, title, messages } = requireCard(sessionId);
  const config = requireConfig();
  if (!config.forgotten.includes(id)) config.forgotten.push(id);
  saveConfig(config); // first, so that an import at the same moment does not bring the session back
  remove(listCards().filter((c) => c.id === id));
  return { title, messages };
}

/** Deletes the stored sessions of the folder and of everything below it, and does not import them any more. */
export function excludeDir(dir: string): number {
  const config = requireConfig();
  const root = resolve(dir);
  if (!config.exclude.includes(root)) config.exclude.push(root);
  saveConfig(config);
  return remove(cardsUnder(config, root));
}

/** What `excludeDir` would delete. `lost`: sessions whose transcript is gone, so they could never be imported again. */
export function previewExclude(dir: string): { sessions: number; lost: number } {
  const ids = [...new Set(cardsUnder(requireConfig(), resolve(dir)).map((c) => c.id))];
  const sources = transcriptIds();
  return { sessions: ids.length, lost: ids.filter((id) => !sources.has(id)).length };
}

function cardsUnder(config: Config, root: string): Card[] {
  const state = loadState();
  return listCards().filter((card) => {
    const entry = state.get(card.id);
    const workspaceRoot = rootOf(config, card, entry);
    const folders = [entry?.cwd, entry?.dir, workspaceRoot && resolve(workspaceRoot, card.cwd)];
    return folders.some((folder) => folder && relPath(root, folder) !== folder);
  });
}

/** Returns the number of sessions. The card goes last: while it is there, an interrupted deletion can be repeated. */
function remove(cards: Card[]): number {
  for (const card of cards) {
    for (const file of [...temporaryFiles(card), handoffPath(card.path), logPath(card.path), card.path]) rmSync(file, { force: true });
    try {
      rmdirSync(dirname(card.path)); // only if it is empty
    } catch {
      // other sessions are still there
    }
  }
  const ids = new Set(cards.map((c) => c.id));
  const state = loadState();
  const known = [...ids].filter((id) => state.delete(id));
  if (known.length) saveState(state);
  return ids.size;
}

/** What an interrupted write of the card, the log or the handoff may have left. */
function temporaryFiles(card: Card): string[] {
  const dir = dirname(card.path);
  const name = basename(card.path, '.md');
  return readdirSync(dir)
    .filter((file) => file.startsWith(`${name}.`) && /^(?:\.log|\.handoff)?\.md\.[\w-]+\.tmp$/.test(file.slice(name.length)))
    .map((file) => join(dir, file));
}

// ---------------------------------------------------------------- status

/** Works before the setup too, and never writes anything. */
export function status(): {
  setup: boolean;
  store: string;
  workspaces: { name: string; sessions: number }[];
  sessions: number;
  oldest: string;
  newest: string;
  bytes: number;
  lastErrors: string[];
} {
  const store = storeDir();
  const lines = (readIfExists(join(store, 'import.log')) ?? '').split('\n').filter((line) => line.trim());
  const lastErrors = lines.slice(-LAST_ERRORS);
  const config = loadConfig();
  if (!config) return { setup: false, store, workspaces: [], sessions: 0, oldest: '', newest: '', bytes: 0, lastErrors };

  const cards = listCards();
  const counts = new Map(config.workspaces.map((w) => [w.name, 0]));
  for (const { workspace } of cards) counts.set(workspace, (counts.get(workspace) ?? 0) + 1);
  return {
    setup: true,
    store,
    workspaces: [...counts].map(([name, sessions]) => ({ name, sessions })),
    sessions: cards.length,
    oldest: cards.map((c) => c.started).sort()[0] ?? '',
    newest: cards.map((c) => c.last).sort().at(-1) ?? '',
    bytes: folderSize(store),
    lastErrors,
  };
}

/** Files may disappear while we count: another process may be importing. */
function folderSize(dir: string): number {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((file) => statSync(join(dir, file), { throwIfNoEntry: false }))
    .reduce((sum, stat) => sum + (stat?.isFile() ? stat.size : 0), 0);
}

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
