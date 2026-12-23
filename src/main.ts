#!/usr/bin/env node
// Built for Node 14: an old Node must be able to parse this file and reach the version check.
// Everything else lives in app.mjs, which is loaded only after the check.
import { logErrors } from './import-log.ts';
import { nodeError } from './node-version.ts';

const error = nodeError(process.versions.node);
if (!error) {
  // @ts-ignore: the file appears next to this one after the build
  import('./app.mjs');
} else if (process.argv.includes('--quiet')) {
  logErrors([error]);
} else {
  console.error(error);
  process.exitCode = 1;
}
