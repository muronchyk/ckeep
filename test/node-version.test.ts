import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nodeError } from '../src/node-version.ts';

const message = 'ckeep: нужен Node 20 или новее, сейчас 18.20.1 / Node 20+ required, found 18.20.1';

let tmp: string;
let store: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ckeep-test-'));
  store = join(tmp, 'store');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs the launcher in a process that reports itself as Node 18. */
function runOnOldNode(...args: string[]) {
  const fake = 'Object.defineProperty(process,"versions",{value:{...process.versions,node:"18.20.1"}})';
  const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', `data:text/javascript,${encodeURIComponent(fake)}`, main, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: tmp, CKEEP_HOME: store, CKEEP_PROJECTS_DIR: join(tmp, 'projects') },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('nodeError accepts Node 20 and newer', () => {
  assert.equal(nodeError('24.0.0'), null);
  assert.equal(nodeError('20.0.0'), null);
  assert.equal(nodeError('100.1.0'), null);
});

test('nodeError explains an old version in both languages', () => {
  assert.equal(nodeError('18.20.1'), message);
  assert.notEqual(nodeError('19.9.0'), null);
  assert.notEqual(nodeError('8.0.0'), null);
});

test('old Node: one line in stderr and exit code 1', () => {
  assert.deepEqual(runOnOldNode('status'), { code: 1, stdout: '', stderr: `${message}\n` });
  assert.deepEqual(runOnOldNode('mcp'), { code: 1, stdout: '', stderr: `${message}\n` });
  assert.equal(existsSync(store), false);
});

test('old Node with --quiet: silent, the line goes to import.log', () => {
  mkdirSync(store);
  writeFileSync(join(store, 'config.json'), '{}');
  assert.deepEqual(runOnOldNode('import', '--quiet'), { code: 0, stdout: '', stderr: '' });
  runOnOldNode('import', '--quiet');
  const log = join(store, 'import.log');
  const lines = readFileSync(log, 'utf8').split('\n');
  assert.equal(lines.length, 2); // the second run does not repeat the line
  assert.ok(lines[0]!.endsWith(message));
  assert.equal(lines[1], '');
  assert.equal(statSync(log).mode & 0o777, 0o600);
});

test('old Node with --quiet before setup: silent and nothing on disk', () => {
  assert.deepEqual(runOnOldNode('import', '--quiet'), { code: 0, stdout: '', stderr: '' });
  assert.equal(existsSync(store), false);

  mkdirSync(store); // the folder exists, but there is no config.json yet
  assert.deepEqual(runOnOldNode('import', '--quiet'), { code: 0, stdout: '', stderr: '' });
  assert.equal(existsSync(join(store, 'import.log')), false);
});

test('old Node with --quiet: an unwritable log does not break silence', () => {
  mkdirSync(join(store, 'import.log'), { recursive: true });
  writeFileSync(join(store, 'config.json'), '{}');
  assert.deepEqual(runOnOldNode('import', '--quiet'), { code: 0, stdout: '', stderr: '' });
});
