import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeDir } from './paths.ts';

export interface Workspace {
  name: string;
  roots: string[];
  /** true: registered by the user, captures everything under its roots. Absent: registered automatically. */
  explicit?: boolean;
}

export interface Config {
  autoCheck: boolean;
  exclude: string[];
  forgotten: string[];
  workspaces: Workspace[];
}

const configFile = () => join(storeDir(), 'config.json');

/** Returns null if ckeep is not set up. Throws if the file exists but cannot be used. */
export function loadConfig(): Config | null {
  const file = configFile();
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    return parseConfig(text);
  } catch (e) {
    const reason = (e as Error).message;
    throw new Error(`ckeep: не удалось прочитать настройки / cannot read settings: ${file}: ${reason}`, { cause: e });
  }
}

export function saveConfig(c: Config): void {
  const dir = storeDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700); // the folder may have existed with other permissions
  writeFileAtomic(configFile(), `${JSON.stringify(c, null, 2)}\n`);
}

/** Readers see either the old file or the new one, never a half-written one. */
export function writeFileAtomic(file: string, text: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (e) {
    rmSync(temporary, { force: true });
    throw e;
  }
}

function parseConfig(text: string): Config {
  const data: unknown = JSON.parse(text);
  if (!isObject(data)) throw new Error('expected an object');
  const c = { autoCheck: true, exclude: [], forgotten: [], workspaces: [], ...data };
  if (typeof c.autoCheck !== 'boolean') throw new Error('autoCheck: expected true or false');
  if (!isStrings(c.exclude)) throw new Error('exclude: expected a list of strings');
  if (!isStrings(c.forgotten)) throw new Error('forgotten: expected a list of strings');
  if (!isWorkspaces(c.workspaces)) throw new Error('workspaces: expected a list of { name, roots, explicit? }');
  return c;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isWorkspaces = (v: unknown): v is Workspace[] =>
  Array.isArray(v) &&
  v.every(
    (w) =>
      isObject(w) &&
      typeof w.name === 'string' &&
      isStrings(w.roots) &&
      (w.explicit === undefined || typeof w.explicit === 'boolean'),
  );
