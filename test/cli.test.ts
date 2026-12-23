import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig } from '../src/config.ts';
import { saveHandoff } from '../src/handoff.ts';
import { setup } from '../src/manage.ts';
import { listCards } from '../src/store.ts';
import { answer, assistant, edit, human, makeSession, plan, tempEnv } from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
const WEB = 'ef56ab78-0000-4000-8000-000000000002';
const NOT_SET_UP = 'ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup\n';
const APP = fileURLToPath(new URL('../src/app.ts', import.meta.url));

let tmp: string;
let app: string;
let web: string;

beforeEach(() => {
  tmp = realpathSync(tempEnv()); // process.cwd() of the command is a real path, and on macOS the temporary folder is a link
  app = join(tmp, 'w/app');
  web = join(tmp, 'w/web');
  for (const repo of [app, web]) mkdirSync(join(repo, '.git'), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const store = () => join(tmp, 'store');
const log = () => join(store(), 'import.log');
const ids = () => listCards().map((c) => c.id).sort();
const names = () => loadConfig()!.workspaces.map((w) => w.name);

/** 10:00 UTC, the time of the first line in makeSession, is 19:00 in Tokyo. */
function run(cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [APP, ...args], { cwd, encoding: 'utf8', env: { ...process.env, TZ: 'Asia/Tokyo' } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const silent = { code: 0, stdout: '', stderr: '' };

function assertError(r: ReturnType<typeof run>, message: RegExp) {
  assert.equal(r.code, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, message);
  assert.equal(r.stderr.split('\n').length, 2, r.stderr); // one line
}

function buttons() {
  return makeSession({
    id: ID, cwd: app, title: 'Кнопки: loading',
    lines: [
      human('Добавь состояние loading для кнопок'),
      plan('Сделать LoadingButton'),
      answer('Какой цвет?', 'Синий'),
      edit(join(app, 'src/Button.tsx')),
      assistant('Готово'),
    ],
  });
}

const webSession = () => makeSession({ id: WEB, cwd: web, title: 'Web page', lines: [human('loading of the page')] });

// ---------------------------------------------------------------- commands

test('help and unknown commands', () => {
  const help = run(app, 'help');
  assert.deepEqual([help.code, help.stderr], [0, '']);
  for (const name of ['setup', 'import', 'search', 'show', 'forget', 'exclude', 'status', 'mcp']) {
    assert.match(help.stdout, new RegExp(`^  ckeep ${name}\\b`, 'm'));
  }
  assert.deepEqual(run(app), help);
  assert.deepEqual(run(app, 'nonsense'), { code: 1, stdout: '', stderr: help.stdout });
  assert.equal(existsSync(store()), false);
});

test('before setup: a hint, and nothing on disk', () => {
  buttons();
  for (const args of [['search', 'loading'], ['show', ID], ['forget', ID, '--yes'], ['exclude', app, '--yes']]) {
    assert.deepEqual(run(app, ...args), { code: 1, stdout: '', stderr: NOT_SET_UP });
  }
  for (const command of ['status', 'import']) {
    const r = run(app, command);
    assert.deepEqual([r.code, r.stderr], [0, '']);
    assert.match(r.stdout, /Не настроено.*ckeep setup.*\/ Not set up/);
  }
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  assert.equal(existsSync(store()), false);
});

test('setup: one line; the second time it shows the status', () => {
  buttons();
  webSession();
  const first = run(app, 'setup');
  assert.deepEqual([first.code, first.stderr], [0, '']);
  assert.match(first.stdout, /^Готово.*сессий: 2, воркспейсов: 2.*\/ Done.*sessions: 2, workspaces: 2.*\n$/);
  assert.deepEqual(names(), ['app', 'web']);

  const second = run(app, 'setup');
  assert.deepEqual(second, run(app, 'status'));
  assert.match(second.stdout, /Сессий \/ Sessions: 2/);

  assert.equal(run(app, 'setup', '--name', 'shop').code, 0);
  assert.deepEqual(names().sort(), ['shop', 'web']);
});

test('status: numbers, workspaces and the last errors', () => {
  buttons();
  webSession();
  setup(app);
  const old = 'ckeep: нужен Node 20 или новее, сейчас 18.20.1 / Node 20+ required, found 18.20.1';
  writeFileSync(log(), `2026-12-21T10:00:00.000Z ${old}\n`);
  const r = run(tmp, 'status');
  assert.deepEqual([r.code, r.stderr], [0, '']);
  assert.ok(r.stdout.includes(join(process.env.CKEEP_HOME!)));
  assert.match(r.stdout, /Сессий \/ Sessions: 2 \(2026-12-20 19:00 – 2026-12-20 19:04\)/);
  assert.match(r.stdout, /^ +app +1$/m);
  assert.match(r.stdout, /^ +web +1$/m);
  assert.match(r.stdout, /\d (?:KB|MB)/);
  assert.ok(r.stdout.includes(`2026-12-21 19:00 ${old}\n`));
});

// ---------------------------------------------------------------- import

test('import: a summary, and the failures in stderr', () => {
  setup(app);
  buttons();
  const r = run(app, 'import');
  assert.deepEqual([r.code, r.stderr], [0, '']);
  assert.match(r.stdout, /^Импортировано: 1.*\/ Imported: 1.*\n$/);
  assert.deepEqual(ids(), [ID]);

  makeSession({ id: ID, cwd: app, lines: [human('short')] }); // a shorter transcript is a failure
  const failed = run(app, 'import');
  assert.equal(failed.code, 0);
  assert.match(failed.stderr, /transcript became shorter/);

  const search = run(app, 'search', 'loading');
  assert.match(search.stdout, /Кнопки: loading/);
  assert.match(search.stderr, /failed to import: 1/);

  writeFileSync(join(store(), 'config.json'), '{');
  assertError(run(app, 'import'), /cannot read settings/);
});

test('import --quiet: silent, errors go to import.log', () => {
  setup(app);
  const file = buttons();
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  assert.deepEqual([ids(), existsSync(log())], [[ID], false]);

  writeFileSync(file, '{"broken\n');
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  const lines = readFileSync(log(), 'utf8').split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /^\d{4}-\d\d-\d\dT[\d:.]+Z .*transcript became shorter/);
  assert.equal(statSync(log()).mode & 0o777, 0o600);
  assert.match(run(app, 'status').stdout, /transcript became shorter/);
});

test('import --quiet: unreadable lines are reported in the log', () => {
  setup(app);
  const file = buttons();
  writeFileSync(file, `${readFileSync(file, 'utf8')}{"broken\n`);
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  assert.match(readFileSync(log(), 'utf8'), /unreadable lines: 1\n$/);
});

test('import --quiet: the log keeps the last 200 lines and does not repeat the last one', () => {
  setup(app);
  writeFileSync(join(store(), 'config.json'), '{');
  const lines = Array.from({ length: 300 }, (_, n) => `2026-12-21T10:00:00.000Z error ${n}\n`);
  writeFileSync(log(), lines.join(''));
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  const once = readFileSync(log(), 'utf8');
  assert.ok(once.startsWith(`${lines.slice(101).join('')}20`));
  assert.match(once, /cannot read settings[^\n]*\n$/);
  assert.equal(once.split('\n').length, 201);
  assert.equal(statSync(log()).mode & 0o777, 0o600);

  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  assert.equal(readFileSync(log(), 'utf8'), once);
  assert.deepEqual(readdirSync(store()).filter((f) => f.endsWith('.tmp')), []);
});

test('import --quiet stays silent with broken settings, wrong arguments and an unwritable log', () => {
  setup(app);
  writeFileSync(join(store(), 'config.json'), '{');
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
  assert.match(readFileSync(log(), 'utf8'), /cannot read settings/);
  assert.deepEqual(run(app, 'import', '--quiet', '--nonsense'), silent);
  rmSync(log());
  mkdirSync(log());
  assert.deepEqual(run(app, 'import', '--quiet'), silent);
});

test('import --quiet: a store without settings is not set up, nothing is logged', () => {
  mkdirSync(store());
  assert.deepEqual(run(app, 'import', '--quiet', '--nonsense'), silent);
  assert.deepEqual(readdirSync(store()), []);
});

// ---------------------------------------------------------------- search

test('search imports first and looks in the workspace of the current folder', () => {
  setup(app);
  buttons();
  webSession();
  const r = run(join(app, '.git'), 'search', 'loading', 'кноп', 'zzz');
  assert.deepEqual([r.code, r.stderr], [0, '']);
  assert.match(r.stdout, /^Кнопки: loading\n {2}2026-12-20 19:04 · ab12cd34\n {2}совпало \/ matched: loading, кноп\n {2}\[human\] Добавь состояние loading для кнопок\n/);
  assert.doesNotMatch(r.stdout, /Web page|handoff/);

  saveHandoff(ID, 'Дальше: тесты');
  const all = run(app, 'search', 'loading', '--all').stdout;
  assert.match(all, /19:04 · ab12cd34 · app · handoff\n/);
  assert.match(all, /\n\nWeb page\n {2}2026-12-20 19:00 · ef56ab78 · web\n/);
  assert.match(run(app, 'search', 'loading', '--workspace', 'WEB').stdout, /^Web page\n/);
});

test('search without words shows the latest sessions; a period; nothing found', () => {
  buttons();
  webSession();
  setup(app);
  assert.match(run(app, 'search').stdout, /^Кнопки: loading\n {2}2026-12-20 19:04 · ab12cd34\n$/);
  const nothing = { code: 0, stdout: 'Ничего не найдено в app / Nothing found in app\n', stderr: '' };
  assert.deepEqual(run(app, 'search', 'zanzibar'), nothing);
  assert.deepEqual(run(app, 'search', '--since', '2026-12-21'), nothing);
  assert.match(run(app, 'search', 'zanzibar', '--all').stdout, /^Ничего не найдено .*\/ Nothing found in all workspaces\n$/);
  assertError(run(app, 'search', '--until', 'yesterday'), /invalid date: yesterday/);
});

test('search in an unknown folder registers nothing', () => {
  buttons();
  setup(app);
  const other = join(tmp, 'w/other');
  mkdirSync(other);
  assert.deepEqual(run(other, 'search', 'loading'), {
    code: 0, stdout: 'Ничего не найдено в other / Nothing found in other\n', stderr: '',
  });
  assert.deepEqual(names(), ['app']);
});

test('search: unknown and ambiguous workspaces, wrong options', () => {
  webSession();
  setup(app);
  assertError(run(app, 'search', 'a', '--workspace', 'nope'), /workspace not found: nope.*app, web/);
  const config = loadConfig()!;
  saveConfig({ ...config, workspaces: [...config.workspaces, { name: 'Web', roots: [join(tmp, 'x')] }] });
  assertError(run(app, 'search', 'a', '--workspace', 'WEB'), /ambiguous.*web, Web/);
  assertError(run(app, 'search', '--all', '--workspace', 'web'), /--all.*--workspace/);
  assertError(run(app, 'search', '--nonsense'), /invalid arguments.*--nonsense/);
});

// ---------------------------------------------------------------- show, forget, exclude

test('show: the card and the handoff', () => {
  setup(app);
  buttons();
  const r = run(web, 'show', 'ab12cd34');
  assert.deepEqual([r.code, r.stderr], [0, '']);
  assert.match(r.stdout, /^# Кнопки: loading\n\n- id: ab12cd34-0000-4000-8000-000000000001\n/);
  assert.match(r.stdout, /: app\n/);
  assert.match(r.stdout, /2026-12-20 19:00 – 2026-12-20 19:04\n/);
  for (const text of ['src/Button.tsx', 'Добавь состояние', 'Сделать LoadingButton', 'Синий', '### [assistant] 2026-12-20 19:04\nГотово']) {
    assert.ok(r.stdout.includes(text), text);
  }
  assert.doesNotMatch(r.stdout, /^---$|last_human_uuid/m);

  assertError(run(app, 'show', ID, '--handoff'), /no handoff saved/);
  saveHandoff(ID, 'Дальше: тесты');
  assert.deepEqual(run(app, 'show', ID, '--handoff'), { code: 0, stdout: 'Дальше: тесты\n', stderr: '' });

  assertError(run(app, 'show', 'nope-nope'), /session not found: nope-nope/);
  assertError(run(app, 'show'), /session id/);
});

test('forget: only with --yes', () => {
  buttons();
  setup(app);
  const preview = run(app, 'forget', ID);
  assert.deepEqual([preview.code, preview.stderr, ids()], [1, '', [ID]]);
  assert.match(preview.stdout, /Кнопки: loading.*4.*--yes/s);
  assertError(run(app, 'forget', 'nope-nope', '--yes'), /session not found/);

  const done = run(app, 'forget', ID, '--yes');
  assert.deepEqual([done.code, done.stderr, ids()], [0, '', []]);
  assert.match(done.stdout, /Удалено.*\/ Deleted.*Кнопки: loading/);
  run(app, 'import');
  assert.deepEqual(ids(), []);
});

test('exclude: only with --yes, and says what cannot be imported again', () => {
  const file = buttons();
  makeSession({ id: 'second-session', cwd: join(app, 'src'), lines: [human('two')] });
  webSession();
  setup(app);
  rmSync(file);
  const preview = run(join(tmp, 'w'), 'exclude', 'app');
  assert.deepEqual([preview.code, preview.stderr, ids().length, loadConfig()!.exclude], [1, '', 3, []]);
  assert.ok(preview.stdout.includes(app));
  assert.match(preview.stdout, /sessions to delete: 2, of them without a source transcript[^\n]*: 1/);

  const done = run(join(tmp, 'w'), 'exclude', 'app', '--yes');
  assert.deepEqual([done.code, done.stderr, ids(), loadConfig()!.exclude], [0, '', [WEB], [app]]);
  assert.match(done.stdout, /sessions deleted: 2/);
  assertError(run(app, 'exclude'), /folder/);
});
