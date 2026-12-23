#!/usr/bin/env node
// Built for Node 14: an old Node must be able to parse this file and reach the version check.
// Everything else lives in app.mjs, which is loaded only after the check.
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { nodeError } from './node-version.ts';
import { storeDir } from './paths.ts';

const error = nodeError(process.versions.node);
if (!error) {
  // @ts-ignore: the file appears next to this one after the build
  import('./app.mjs');
} else if (process.argv.includes('--quiet')) {
  logQuietly(error);
} else {
  console.error(error);
  process.exitCode = 1;
}

/** For the hook: nothing on screen, and nothing on disk until ckeep is set up. */
function logQuietly(line: string): void {
  try {
    if (!existsSync(join(storeDir(), 'config.json'))) return;
    appendFileSync(join(storeDir(), 'import.log'), `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  } catch {
    // The hook must stay silent even if the log cannot be written.
  }
}
