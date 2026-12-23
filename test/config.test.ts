import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig } from '../src/config.ts';
import type { Config } from '../src/config.ts';
import { projectsDir, storeDir } from '../src/paths.ts';

let tmp: string;
// Each test file runs in its own process, so the environment is not restored.
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ckeep-test-'));
  process.env.HOME = join(tmp, 'home');
  process.env.CKEEP_HOME = join(tmp, 'store');
  process.env.CKEEP_PROJECTS_DIR = join(tmp, 'projects');
  delete process.env.CLAUDE_CONFIG_DIR;
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const sample: Config = {
  autoCheck: false,
  exclude: ['/work/secret'],
  forgotten: ['ab12cd34'],
  workspaces: [{ name: 'app', roots: ['/w/app'] }],
};

test('storeDir and projectsDir: environment first, then the home folder', () => {
  assert.equal(storeDir(), join(tmp, 'store'));
  assert.equal(projectsDir(), join(tmp, 'projects'));
  delete process.env.CKEEP_HOME;
  delete process.env.CKEEP_PROJECTS_DIR;
  assert.equal(storeDir(), join(tmp, 'home', '.ckeep'));
  assert.equal(projectsDir(), join(tmp, 'home', '.claude', 'projects'));
  process.env.CLAUDE_CONFIG_DIR = join(tmp, 'claude');
  assert.equal(projectsDir(), join(tmp, 'claude', 'projects'));
});

test('no config: null, and nothing appears on disk', () => {
  assert.equal(loadConfig(), null);
  assert.equal(existsSync(storeDir()), false);
});

test('config survives a round trip', () => {
  saveConfig(sample);
  assert.equal(loadConfig()!.autoCheck, false);
  assert.deepEqual(loadConfig(), sample);
});

test('explicit survives a round trip, and an automatic workspace does not gain it', () => {
  const workspaces = [{ name: 'app', roots: ['/w/app'] }, { name: 'mono', roots: ['/w/mono'], explicit: true }];
  saveConfig({ ...sample, workspaces });
  assert.deepEqual(loadConfig()!.workspaces, workspaces);
  assert.equal('explicit' in loadConfig()!.workspaces[0]!, false);
});

test('store is 0700, config is 0600, no temporary files are left', () => {
  saveConfig(sample);
  saveConfig(sample);
  assert.equal(statSync(storeDir()).mode & 0o777, 0o700);
  assert.equal(statSync(join(storeDir(), 'config.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(storeDir()), ['config.json']);
});

test('an existing store folder with loose permissions is tightened', () => {
  mkdirSync(storeDir());
  chmodSync(storeDir(), 0o755);
  saveConfig(sample);
  assert.equal(statSync(storeDir()).mode & 0o777, 0o700);
});

test('a failed save leaves no temporary file', () => {
  mkdirSync(join(storeDir(), 'config.json'), { recursive: true }); // rename onto a folder fails
  assert.throws(() => saveConfig(sample));
  assert.deepEqual(readdirSync(storeDir()), ['config.json']);
});

test('missing fields get defaults', () => {
  mkdirSync(storeDir());
  writeFileSync(join(storeDir(), 'config.json'), '{}');
  assert.deepEqual(loadConfig(), { autoCheck: true, exclude: [], forgotten: [], workspaces: [] });
});

test('a broken config is an error that names the file', () => {
  mkdirSync(storeDir());
  const file = join(storeDir(), 'config.json');
  const broken = ['{"autoCheck":', '', 'null', '[]', '{"exclude":"/w"}', '{"autoCheck":1}', '{"workspaces":[{"name":"app"}]}',
    '{"workspaces":[{"name":"app","roots":[],"explicit":"yes"}]}'];
  for (const text of broken) {
    writeFileSync(file, text);
    assert.throws(() => loadConfig(), (e: Error) => e.message.includes(file), text);
  }
});

test('app: no command prints the command list, an unknown one exits with 1', () => {
  const app = fileURLToPath(new URL('../src/app.ts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, ['--no-warnings', app, ...args], { encoding: 'utf8' });
  const list = run();
  assert.equal(list.status, 0);
  assert.match(list.stdout, /ckeep setup/);
  assert.equal(list.stderr, '');
  const unknown = run('nonsense');
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /ckeep setup/);
  assert.equal(existsSync(storeDir()), false);
});
