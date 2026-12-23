import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import type { Config } from '../src/config.ts';
import { mainPath } from '../src/paths.ts';
import { addWorkspace, relPath, workspaceOf } from '../src/workspace.ts';

let tmp: string;
// Each test file runs in its own process, so the environment is not restored.
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ckeep-test-'));
  process.env.HOME = p('/home/user');
  process.env.CKEEP_HOME = p('/store');
  process.env.CKEEP_PROJECTS_DIR = p('/projects');
  mkdirSync(p('/home/user'), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** '/w/app' → the same path inside the temporary folder. */
const p = (path: string) => join(tmp, path);
const dir = (path: string) => {
  mkdirSync(p(path), { recursive: true });
  return p(path);
};
const repo = (path: string) => {
  dir(`${path}/.git`);
  return p(path);
};
const worktree = (path: string, gitdir: string) => {
  dir(path);
  writeFileSync(p(`${path}/.git`), `gitdir: ${gitdir}\n`);
};
const config = (...workspaces: [name: string, root: string][]): Config => ({
  autoCheck: true,
  exclude: [],
  forgotten: [],
  workspaces: workspaces.map(([name, root]) => ({ name, roots: [root] })),
});
const explicit = (c: Config): Config => ({ ...c, workspaces: c.workspaces.map((w) => ({ ...w, explicit: true })) });

// --- mainPath ---

test('mainPath: a live worktree maps to the main repository', () => {
  repo('/w/app');
  worktree('/w/app/.claude/worktrees/x', p('/w/app/.git/worktrees/x'));
  assert.equal(mainPath(p('/w/app/.claude/worktrees/x/src/a.ts')), p('/w/app/src/a.ts'));
  assert.equal(mainPath(p('/w/app/.claude/worktrees/x')), p('/w/app'));
});

test('mainPath: a worktree outside the repository, absolute and relative gitdir', () => {
  repo('/w/app');
  worktree('/trees/x', p('/w/app/.git/worktrees/x'));
  worktree('/trees/y', '../../w/app/.git/worktrees/y');
  assert.equal(mainPath(p('/trees/x/src/a.ts')), p('/w/app/src/a.ts'));
  assert.equal(mainPath(p('/trees/y/src/a.ts')), p('/w/app/src/a.ts'));
});

test('mainPath: a removed worktree is recognised by the shape of the path', () => {
  assert.equal(mainPath('/w/gone/.claude/worktrees/y/a.ts'), '/w/gone/a.ts');
  assert.equal(mainPath('/w/gone/.claude/worktrees/y'), '/w/gone');
  assert.equal(mainPath('/w/gone/.claude/worktrees/y/.claude/worktrees/z/a.ts'), '/w/gone/a.ts');
  repo('/w/app');
  assert.equal(mainPath(p('/w/app/.claude/worktrees/y/a.ts')), p('/w/app/a.ts'));
});

test('mainPath: other paths do not change', () => {
  repo('/w/app');
  worktree('/w/app/lib', '../.git/modules/lib'); // a submodule also has a .git file
  for (const path of [p('/w/app/src/a.ts'), p('/w/app/lib/a.ts'), p('/w/app/.claude/worktrees'), '/w/app/src/a.ts', 'src/a.ts', '/']) {
    assert.equal(mainPath(path), path);
  }
});

test('mainPath: a submodule inside a worktree and a separate clone inside a worktree', () => {
  repo('/w/app');
  worktree('/trees/x', p('/w/app/.git/worktrees/x'));
  worktree('/trees/x/lib', p('/w/app/.git/worktrees/x/modules/lib'));
  repo('/trees/x/other');
  assert.equal(mainPath(p('/trees/x/lib/a.ts')), p('/w/app/lib/a.ts'));
  assert.equal(mainPath(p('/trees/x/other/a.ts')), p('/trees/x/other/a.ts'));
});

// --- workspaceOf ---

test('a folder inside a registered workspace', () => {
  for (const c of [config(['mono', p('/w/mono')]), explicit(config(['mono', p('/w/mono')]))]) {
    assert.deepEqual(workspaceOf(c, p('/w/mono/app/src')), { name: 'mono', root: p('/w/mono'), added: false });
    assert.deepEqual(workspaceOf(c, p('/w/mono')), { name: 'mono', root: p('/w/mono'), added: false });
    assert.equal(c.workspaces.length, 1);
  }
});

test('an explicit workspace captures repositories inside it, even registered ones', () => {
  const c = explicit(config(['mono', p('/w/mono')]));
  repo('/w/mono/app');
  assert.deepEqual(workspaceOf(c, p('/w/mono/app/src')), { name: 'mono', root: p('/w/mono'), added: false });
  c.workspaces.push({ name: 'app', roots: [p('/w/mono/app')] });
  assert.equal(workspaceOf(c, p('/w/mono/app/src')).name, 'mono');
});

test('the longest explicit root wins', () => {
  const c = explicit(config(['mono', p('/w/mono')], ['app', p('/w/mono/app')]));
  repo('/w/mono/app');
  assert.equal(workspaceOf(c, p('/w/mono/app/src')).name, 'app');
  assert.equal(workspaceOf(c, p('/w/mono/web')).name, 'mono');
});

test('an automatic workspace without git does not capture repositories inside it', () => {
  const c = config();
  assert.deepEqual(workspaceOf(c, dir('/w/dev')), { name: 'dev', root: p('/w/dev'), added: true });
  repo('/w/dev/app');
  assert.deepEqual(workspaceOf(c, p('/w/dev/app')), { name: 'app', root: p('/w/dev/app'), added: true });
  assert.deepEqual(workspaceOf(c, p('/w/dev/app/src')), { name: 'app', root: p('/w/dev/app'), added: false });
  assert.deepEqual(workspaceOf(c, dir('/w/dev/scratch/x')), { name: 'dev', root: p('/w/dev'), added: false });
  assert.ok(c.workspaces.every((w) => !('explicit' in w)));

  assert.deepEqual(addWorkspace(c, p('/w/dev')), { name: 'dev', merged: ['app'] });
  assert.deepEqual(workspaceOf(c, p('/w/dev/app/src')), { name: 'dev', root: p('/w/dev'), added: false });
  assert.deepEqual(c.workspaces, [{ name: 'dev', roots: [p('/w/dev')], explicit: true }]);
});

test('a folder with a similar prefix is not inside the workspace', () => {
  const c = config(['app', p('/w/app')]);
  assert.equal(workspaceOf(c, dir('/w/app-two')).name, 'app-two');
});

test('the longest registered root wins', () => {
  const c = config(['mono', p('/w/mono')], ['app', p('/w/mono/app')]);
  assert.equal(workspaceOf(c, p('/w/mono/app/src')).name, 'app');
  assert.equal(workspaceOf(c, p('/w/mono/web')).name, 'mono');
});

test('a git repository is registered by its root', () => {
  const c = config();
  repo('/w/app');
  assert.deepEqual(workspaceOf(c, dir('/w/app/src/ui')), { name: 'app', root: p('/w/app'), added: true });
  assert.deepEqual(c.workspaces, [{ name: 'app', roots: [p('/w/app')] }]);
  assert.equal(workspaceOf(c, p('/w/app/src')).added, false);
});

test('a folder that no longer exists still finds its repository', () => {
  repo('/w/app');
  assert.equal(workspaceOf(config(), p('/w/app/removed/deep')).root, p('/w/app'));
});

test('without git the folder itself is the workspace', () => {
  const c = config();
  assert.deepEqual(workspaceOf(c, dir('/w/notes/ideas')), { name: 'ideas', root: p('/w/notes/ideas'), added: true });
});

test('a taken name gets the parent folder as a prefix, then a number', () => {
  const c = config(['app', p('/w/app')]);
  repo('/x/app');
  repo('/y/x/app');
  assert.equal(workspaceOf(c, p('/x/app')).name, 'x-app');
  assert.equal(workspaceOf(c, p('/y/x/app')).name, 'x-app-2');
});

test('names that differ only in letter case are the same name', () => {
  const c = config(['app', p('/w/app')]);
  assert.equal(workspaceOf(c, repo('/x/App')).name, 'x-App');
});

test('the home folder is the workspace home', () => {
  const c = config();
  assert.deepEqual(workspaceOf(c, p('/home/user')), { name: 'home', root: p('/home/user'), added: true });
  assert.equal(workspaceOf(c, p('/home/user')).added, false);
});

test('home does not capture nested folders, even when it is a git repository', () => {
  const c = config(['home', p('/home/user')]);
  repo('/home/user');
  repo('/home/user/code/app');
  assert.deepEqual(workspaceOf(c, p('/home/user/code/app')), { name: 'app', root: p('/home/user/code/app'), added: true });
  assert.equal(workspaceOf(c, dir('/home/user/notes/ideas')).name, 'ideas');
});

test('the root folder and the parents of home do not capture nested folders', () => {
  const c = config(['root', '/'], ['users', p('/home')]);
  assert.equal(workspaceOf(c, '/').name, 'root');
  assert.equal(workspaceOf(c, repo('/home/user/code/app')).name, 'app');
  assert.equal(workspaceOf(config(), '/').name, 'root');
});

test('the name home is kept for the home folder', () => {
  const c = config();
  assert.equal(workspaceOf(c, repo('/w/home')).name, 'w-home');
  assert.equal(workspaceOf(c, p('/home/user')).name, 'home');
});

test('a worktree belongs to the main repository', () => {
  repo('/w/app');
  worktree('/w/app/.claude/worktrees/x', p('/w/app/.git/worktrees/x'));
  const expected = { name: 'app', root: p('/w/app'), added: true };
  assert.deepEqual(workspaceOf(config(), dir('/w/app/.claude/worktrees/x/src')), expected);
  assert.deepEqual(workspaceOf(config(), p('/w/app/.claude/worktrees/removed')), expected);
});

test('names contain only letters, digits, "-", "_" and "."', () => {
  assert.equal(workspaceOf(config(), p('/w/my app (v2)')).name, 'my-app--v2-');
  assert.equal(workspaceOf(config(), p('/w/a_b.c-1')).name, 'a_b.c-1');
  assert.equal(workspaceOf(config(), p('/w/Идеи й')).name, 'Идеи-й');
  assert.equal(workspaceOf(config(), p('/w/Идеи й'.normalize('NFD'))).name, 'Идеи-й');
});

test('names of the store files are reserved', () => {
  for (const name of ['config.json', 'state.json', 'import.log', 'index.db', 'Config.json']) {
    assert.equal(workspaceOf(config(), p(`/w/${name}`)).name, `w-${name}`);
  }
});

// --- addWorkspace ---

test('addWorkspace merges nested workspaces', () => {
  const c = config(['app', p('/w/mono/app')], ['web', p('/w/mono/web')], ['other', p('/w/monolith')]);
  assert.deepEqual(addWorkspace(c, p('/w/mono')), { name: 'mono', merged: ['app', 'web'] });
  assert.deepEqual(c.workspaces, [{ name: 'other', roots: [p('/w/monolith')] }, { name: 'mono', roots: [p('/w/mono')], explicit: true }]);
});

test('addWorkspace leaves only mono in the settings', () => {
  const c = config(['app', p('/w/mono/app')], ['web', p('/w/mono/web')]);
  addWorkspace(c, p('/w/mono'));
  assert.deepEqual(c.workspaces, [{ name: 'mono', roots: [p('/w/mono')], explicit: true }]);
});

test('addWorkspace merges into a common folder that is already registered', () => {
  const c = config(['app', p('/w/mono/app')]);
  assert.equal(workspaceOf(c, dir('/w/mono')).added, true); // a session was started there before setup
  assert.deepEqual(addWorkspace(c, p('/w/mono')), { name: 'mono', merged: ['app'] });
  assert.deepEqual(c.workspaces, [{ name: 'mono', roots: [p('/w/mono')], explicit: true }]);
});

test('addWorkspace never gives the new workspace the name of a merged one', () => {
  const c = config(['shop', p('/w/shop/shop')]);
  assert.deepEqual(addWorkspace(c, p('/w/shop')), { name: 'w-shop', merged: ['shop'] });
});

test('addWorkspace on home does not swallow everything under it', () => {
  const c = config(['app', p('/home/user/code/app')]);
  assert.deepEqual(addWorkspace(c, p('/home/user')), { name: 'home', merged: [] });
  assert.equal(c.workspaces.length, 2);
});

test('addWorkspace twice changes nothing', () => {
  const c = config();
  addWorkspace(c, p('/w/app'));
  const before = structuredClone(c);
  assert.deepEqual(addWorkspace(c, p('/w/app')), { name: 'app', merged: [] });
  assert.deepEqual(addWorkspace(c, `${p('/w/app')}/`, 'App'), { name: 'app', merged: [] });
  assert.deepEqual(c, before);
});

test('addWorkspace with a name: cleaned, unique, and able to rename', () => {
  const c = config(['app', p('/w/app')]);
  assert.equal(addWorkspace(c, p('/w/one'), 'My shop').name, 'My-shop');
  assert.equal(addWorkspace(c, p('/w/two'), 'app').name, 'w-app');
  assert.equal(addWorkspace(c, p('/w/three'), '../..').name, '..-..');
  assert.equal(addWorkspace(c, p('/w/four'), '..').name, '--');
  assert.deepEqual(addWorkspace(c, p('/w/app'), 'main'), { name: 'main', merged: ['app'] });
  assert.deepEqual(c.workspaces.at(-1), { name: 'main', roots: [p('/w/app')], explicit: true });
});

test('addWorkspace in a worktree registers the main repository', () => {
  const c = config();
  repo('/w/app');
  worktree('/trees/x', p('/w/app/.git/worktrees/x'));
  assert.equal(addWorkspace(c, p('/trees/x')).name, 'app');
  assert.deepEqual(c.workspaces, [{ name: 'app', roots: [p('/w/app')], explicit: true }]);
});

// --- relPath ---

test('relPath: relative inside the root, absolute outside', () => {
  assert.equal(relPath('/w/app', '/w/app/src/a.ts'), 'src/a.ts');
  assert.equal(relPath('/w/app', '/w/app'), '.');
  assert.equal(relPath('/w/app', '/w/app/..config'), '..config');
  assert.equal(relPath('/w/app', '/w/app-two/a.ts'), '/w/app-two/a.ts');
  assert.equal(relPath('/w/app', '/w'), '/w');
  assert.equal(relPath('/w/app', 'src/a.ts'), 'src/a.ts');
  assert.equal(relPath('/', '/etc/hosts'), 'etc/hosts');
});
