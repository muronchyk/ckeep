import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { loadConfig, saveConfig } from '../src/config.ts';
import { getHandoff, saveHandoff } from '../src/handoff.ts';
import { excludeDir, forget, setup, status } from '../src/manage.ts';
import { findCard, importAll, listCards, readLog } from '../src/store.ts';
import { assistant, edit, human, makeSession, tempEnv } from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
const OTHER = 'ab12cd34-0000-4000-8000-000000000002'; // the same first 8 characters

let tmp: string;
let work: string;
let app: string;
let web: string;

beforeEach(() => {
  tmp = tempEnv();
  work = join(tmp, 'w');
  app = join(work, 'app');
  web = join(work, 'web');
  for (const repo of [app, web]) mkdirSync(join(repo, '.git'), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const store = () => join(tmp, 'store');
const stored = (): string[] =>
  readdirSync(store(), { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(store(), f)).isFile()).sort();
const storedText = () => stored().map((f) => readFileSync(join(store(), f), 'utf8')).join('\n');
const folders = () => readdirSync(store()).filter((f) => statSync(join(store(), f)).isDirectory());
const workspaces = () => loadConfig()!.workspaces.map((w) => w.name);
/** Everything about the sessions that must not depend on how they were moved. */
const contents = () => listCards().map(({ path, ...card }) => ({ ...card, log: readLog({ path, ...card }) })).sort((a, b) => (a.id < b.id ? -1 : 1));

test('setup of an empty store imports everything, the second run changes nothing', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'other-one', cwd: web, lines: [human('two')] });
  const first = setup(join(app, 'src'));
  assert.deepEqual([first.created, first.workspace, first.merged, first.result.imported], [true, 'app', [], 2]);
  assert.deepEqual(loadConfig(), {
    autoCheck: true, exclude: [], forgotten: [], workspaces: [{ name: 'app', roots: [app], explicit: true }, { name: 'web', roots: [web] }],
  });
  assert.equal(statSync(store()).mode & 0o777, 0o700);
  assert.deepEqual(stored().map((f) => statSync(join(store(), f)).mode & 0o777), stored().map(() => 0o600));

  const before = storedText();
  const second = setup(app);
  assert.deepEqual([second.created, second.workspace, second.merged, second.result.unchanged], [false, 'app', [], 2]);
  assert.equal(storedText(), before);
});

test('setup registers the folder even without sessions and without git', () => {
  const notes = join(work, 'notes');
  assert.equal(setup(notes, 'My notes').workspace, 'My-notes');
  assert.deepEqual(loadConfig()!.workspaces, [{ name: 'My-notes', roots: [notes], explicit: true }]);
});

test('setup in a worktree registers the main repository', () => {
  setup(join(app, '.claude/worktrees/x/src'));
  assert.deepEqual(loadConfig()!.workspaces.map((w) => w.roots), [[app]]);
});

test('setup keeps the settings', () => {
  saveConfig({ autoCheck: false, exclude: ['/x'], forgotten: ['y'], workspaces: [] });
  setup(app);
  const { autoCheck, exclude, forgotten } = loadConfig()!;
  assert.deepEqual([autoCheck, exclude, forgotten], [false, ['/x'], ['y']]);
});

test('setup in a common folder: everything moves, with transcripts and without them', () => {
  const lines = (repo: string) => [
    human('hi\n[files] not a file'), edit(join(repo, 'src/a.ts')), assistant('ok'), edit(join(web, 'b.ts')), edit(join(tmp, 'far.ts')),
  ];
  const results = [false, true].map((deleted) => {
    rmSync(store(), { recursive: true, force: true });
    const files = [
      makeSession({ id: ID, cwd: join(app, 'src'), title: 'One', lines: lines(app) }),
      makeSession({ id: OTHER, cwd: web, title: 'Two', lines: lines(web) }),
    ];
    setup(app);
    for (const { id } of listCards()) saveHandoff(id, `handoff ${id}`);
    if (deleted) for (const file of files) rmSync(file);

    const { created, workspace, merged, result } = setup(work, 'mono');
    assert.deepEqual([created, workspace, merged.sort(), result.failed], [false, 'mono', ['app', 'web'], []]);
    assert.deepEqual(workspaces(), ['mono']);
    assert.deepEqual(folders(), ['mono']);
    assert.equal(stored().filter((f) => f.endsWith('.md')).length, 6);
    for (const id of [ID, OTHER]) {
      assert.deepEqual(getHandoff(id), { state: 'fresh', body: `handoff ${id}` });
      assert.equal(findCard(id)!.workspace, 'mono');
    }
    assert.deepEqual(stored().map((f) => statSync(join(store(), f)).mode & 0o777), stored().map(() => 0o600));
    return contents();
  });
  assert.deepEqual(results[1], results[0]); // moving gives the same as importing again
  const [one] = results[1]!;
  assert.deepEqual([one!.cwd, one!.files], ['app/src', ['app/src/a.ts', 'web/b.ts', join(tmp, 'far.ts')]]);
  assert.equal(one!.log[0]!.text, 'hi\n[files] not a file');
});

test('setup with another name renames the workspace', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  setup(app);
  rmSync(file);
  assert.deepEqual([setup(app, 'shop').workspace, folders(), findCard(ID)!.workspace], ['shop', ['shop'], 'shop']);
});

test('setup inside a common workspace does not split it, unless a name is given', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  setup(work, 'mono');
  assert.equal(setup(app).workspace, 'mono');
  assert.deepEqual(workspaces(), ['mono']);

  const { workspace, merged } = setup(app, 'app');
  assert.deepEqual([workspace, merged, findCard(ID)!.workspace, findCard(ID)!.cwd], ['app', [], 'app', '.']);
});

test('a move interrupted before the settings were saved can be repeated', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  setup(app);
  rmSync(file);
  const old = loadConfig()!;
  setup(work, 'mono');
  saveConfig(old);
  assert.equal(setup(work, 'mono').workspace, 'mono');
  assert.deepEqual([findCard(ID)!.workspace, findCard(ID)!.cwd, folders()], ['mono', 'app', ['mono']]);
});

test('forget: nothing of the session is left, and it does not come back', () => {
  makeSession({ id: ID, cwd: app, title: 'Secret plan', lines: [human('zanzibar'), assistant('ok')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('neighbour')] });
  setup(app);
  saveHandoff(ID, 'zanzibar');
  saveHandoff(OTHER, 'stays');
  const { path } = findCard(ID)!;
  for (const end of ['.md', '.log.md', '.handoff.md']) writeFileSync(path.replace(/\.md$/, `${end}.0-1-2.tmp`), 'zanzibar');

  assert.deepEqual(forget(ID), { title: 'Secret plan', messages: 2 });
  assert.equal(storedText().includes('zanzibar'), false);
  assert.deepEqual(stored().filter((f) => f.startsWith('app')).length, 3); // the neighbour
  assert.equal(readFileSync(join(store(), 'state.json'), 'utf8').includes(ID), false);
  assert.deepEqual(loadConfig()!.forgotten, [ID]);
  importAll();
  assert.equal(storedText().includes('zanzibar'), false);
  assert.throws(() => forget(ID), /session not found/);
  assert.equal(getHandoff(OTHER).state, 'fresh');
});

test('forget by the beginning of the id; the last session takes its folder along', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  setup(app);
  forget(ID.slice(0, 8));
  assert.deepEqual([loadConfig()!.forgotten, folders()], [[ID], []]);
});

test('excludeDir deletes the sessions of the folder and below it, the neighbours stay', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  const file = makeSession({ id: OTHER, cwd: join(app, 'src'), lines: [human('two')] });
  makeSession({ id: 'worktree-1', cwd: join(app, '.claude/worktrees/x'), lines: [human('three')] });
  makeSession({ id: 'neighbour-1', cwd: `${app}-2`, lines: [human('four')] });
  setup(web);
  rmSync(file);
  assert.equal(excludeDir(`${app}/`), 3);
  assert.deepEqual(listCards().map((c) => c.id), ['neighbour-1']);
  assert.deepEqual(loadConfig()!.exclude, [app]);
  assert.deepEqual([importAll().excluded, listCards().length], [2, 1]);
  assert.deepEqual([excludeDir(app), loadConfig()!.exclude], [0, [app]]);
});

test('excludeDir: a worktree does not take the repository with it, and state.json is not required', () => {
  const worktree = join(app, '.claude/worktrees/x');
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: worktree, lines: [human('two')] });
  makeSession({ id: 'web-session', cwd: join(web, 'src'), lines: [human('three')] });
  setup(app);
  assert.equal(excludeDir(worktree), 1);
  assert.deepEqual(listCards().map((c) => c.id), [ID, 'web-session']);
  rmSync(join(store(), 'state.json'));
  assert.equal(excludeDir(join(web, 'src')), 1);
  assert.deepEqual(listCards().map((c) => c.id), [ID]);
});

test('status', () => {
  const empty = { setup: false, store: store(), workspaces: [], sessions: 0, oldest: '', newest: '', bytes: 0, lastErrors: [] };
  assert.deepEqual(status(), empty);
  assert.equal(existsSync(store()), false);

  mkdirSync(store());
  writeFileSync(join(store(), 'import.log'), Array.from({ length: 30 }, (_, n) => `error ${n}\n`).join(''));
  assert.deepEqual(status(), { ...empty, lastErrors: [25, 26, 27, 28, 29].map((n) => `error ${n}`) });
  assert.deepEqual(readdirSync(store()), ['import.log']);

  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('one'), human('two')] });
  setup(web);
  const { bytes, ...rest } = status();
  assert.equal(bytes, stored().reduce((sum, f) => sum + statSync(join(store(), f)).size, 0));
  assert.deepEqual(rest, {
    setup: true, store: store(), workspaces: [{ name: 'web', sessions: 0 }, { name: 'app', sessions: 2 }], sessions: 2,
    oldest: '2026-12-20T10:00:00.000Z', newest: '2026-12-20T10:01:00.000Z', lastErrors: rest.lastErrors,
  });
});

test('unknown session and missing setup are errors, and nothing is written', () => {
  for (const action of [() => forget(ID), () => excludeDir(app)]) {
    assert.throws(action, { message: 'ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup' });
  }
  assert.equal(existsSync(store()), false);
  setup(app);
  assert.throws(() => forget('nope-nope'), { message: 'ckeep: сессия не найдена / session not found: nope-nope' });
  assert.deepEqual(loadConfig()!.forgotten, []);
  assert.equal(dirname(store()), tmp);
});
