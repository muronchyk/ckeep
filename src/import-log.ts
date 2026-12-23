import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { storeDir } from './paths.ts';

// The launcher uses this file on an old Node, so it imports only what Node 14 has.

const KEEP = 200;

/** For the hook: never throws and prints nothing. Before the setup nothing is written. */
export function logErrors(messages: string[]): void {
  try {
    if (messages.length === 0 || !existsSync(join(storeDir(), 'config.json'))) return;
    const file = join(storeDir(), 'import.log');
    const old = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line !== '') : [];
    const lines = [...old];
    const now = new Date().toISOString();
    for (const message of messages) {
      const last = lines[lines.length - 1];
      if (last === undefined || withoutTime(last) !== message) lines.push(`${now} ${message}`);
    }
    if (lines.length > old.length) replace(file, lines.slice(-KEEP).map((line) => `${line}\n`).join(''));
  } catch {
    // The hook must stay silent even if the log cannot be written.
  }
}

const withoutTime = (line: string): string => line.replace(/^\S+ /, '');

/** Like writeFileAtomic in config.ts, which needs a newer Node. */
function replace(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, file);
  } catch (e) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw e;
  }
}
