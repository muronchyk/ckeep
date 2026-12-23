import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, saveConfig } from '../src/config.ts';
import { answer, assistant, edit, human, makeSession, plan, tempEnv } from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
const WEB = 'ef56ab78-0000-4000-8000-000000000002';
const OLD = '1234abcd-0000-4000-8000-000000000003';
const APP = fileURLToPath(new URL('../src/app.ts', import.meta.url));
const LIMIT = 24_000;

let tmp: string;
let app: string;
let web: string;
let clients: Client[];

beforeEach(() => {
  tmp = realpathSync(tempEnv());
  app = join(tmp, 'w/app');
  web = join(tmp, 'w/web');
  for (const repo of [app, web]) mkdirSync(join(repo, '.git'), { recursive: true });
  clients = [];
});
afterEach(async () => {
  await Promise.all(clients.map((c) => c.close()));
  rmSync(tmp, { recursive: true, force: true });
});

const store = () => join(tmp, 'store');
const names = () => loadConfig()!.workspaces.map((w) => w.name);
const environment = (project: string): Record<string, string> => ({
  HOME: join(tmp, 'home'),
  CKEEP_HOME: store(),
  CKEEP_PROJECTS_DIR: join(tmp, 'projects'),
  CLAUDE_PROJECT_DIR: project,
});

interface Reply {
  isError: boolean;
  text: string;
}

/** Starts the server for a project. The working folder is another one: the project must come from the environment. */
async function start(project = app, env = environment(project), cwd = tmp) {
  const client = new Client({ name: 'test', version: '1' });
  clients.push(client);
  const transport = new StdioClientTransport({ command: process.execPath, args: [APP, 'mcp'], env, cwd, stderr: 'pipe' });
  let stderr = '';
  transport.stderr?.on('data', (chunk) => (stderr += chunk));
  const broken: Error[] = []; // the client reports here every line of stdout that is not the protocol
  client.onerror = (e) => broken.push(e);
  await client.connect(transport);

  const raw = async (name: string, args: object = {}): Promise<Reply> => {
    const r = await client.callTool({ name, arguments: { ...args } });
    const content = r.content as { type: string; text: string }[];
    assert.deepEqual(content.map((c) => c.type), ['text']);
    assert.deepEqual(broken, []);
    return { isError: r.isError === true, text: content[0]!.text };
  };
  const call = async (name: string, args: object = {}): Promise<any> => {
    const { isError, text } = await raw(name, args);
    assert.equal(isError, false, text);
    const value = JSON.parse(text);
    assert.equal(text, JSON.stringify(value)); // compact
    return value;
  };
  const fails = async (name: string, args: object, message: RegExp) => {
    const { isError, text } = await raw(name, args);
    assert.equal(isError, true, text);
    assert.match(text, message);
    assert.match(text, /^ckeep: [^\n]+$/);
  };
  return { client, call, fails, stderr: () => stderr };
}

function buttons(more: object[] = []) {
  return makeSession({
    id: ID, cwd: app, title: 'Кнопки: loading',
    lines: [
      human('Добавь состояние loading для кнопок'),
      plan('Сделать LoadingButton'),
      answer('Какой цвет?', 'Синий'),
      edit(join(app, 'src/Button.tsx')),
      assistant('Готово'),
      ...more,
    ],
  });
}
const webSession = () => makeSession({ id: WEB, cwd: web, title: 'Web page', lines: [human('loading of the page')] });
const ids = (r: { hits: { sessionId: string }[] }) => r.hits.map((h) => h.sessionId);

// ---------------------------------------------------------------- the server

test('instructions, tools and their descriptions', async () => {
  const { client, stderr } = await start();
  assert.equal(
    client.getInstructions(),
    'Local archive of past Claude Code sessions. Use only through the ckeep skills: when the user refers to earlier work, or once at the start of a code-changing task.',
  );
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(client.getServerVersion(), { name: 'ckeep', version });

  const { tools } = await client.listTools();
  const inputs = Object.fromEntries(
    tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {}).map((p) => (t.inputSchema.required?.includes(p) ? p : `${p}?`))]),
  );
  assert.deepEqual(inputs, {
    setup: ['name?'],
    find_sessions: ['words?', 'name?', 'workspace?', 'since?', 'until?', 'current_session?'],
    session_brief: ['session_id'],
    get_handoff: ['session_id', 'part?'],
    read_session: ['session_id', 'part', 'only_human?'],
    save_handoff: ['session_id', 'body'],
    check_related: ['words', 'files', 'current_session?'],
    forget_session: ['session_id', 'confirm?'],
  });
  for (const t of tools) {
    assert.ok(t.description, t.name);
    for (const [name, field] of Object.entries(t.inputSchema.properties!)) {
      assert.ok((field as { description?: string }).description, `${t.name}.${name}`);
    }
  }
  assert.equal(stderr(), '');
});

test('only the protocol in stdout; the server ends with code 0 when stdin closes', () => {
  const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } };
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: init },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'find_sessions', arguments: {} } },
  ].map((m) => `${JSON.stringify(m)}\n`).join('');
  const r = spawnSync(process.execPath, [APP, 'mcp'], { input, cwd: tmp, encoding: 'utf8', env: { ...process.env, ...environment(app) }, timeout: 20_000 });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  const lines = r.stdout.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((m) => [m.jsonrpc, m.id]), [['2.0', 1], ['2.0', 2]]);
});

test('errors: one line, and the server keeps answering', async () => {
  buttons();
  const { call, fails } = await start();
  await call('setup');
  await fails('session_brief', { session_id: 'nope-nope' }, /сессия не найдена \/ session not found: nope-nope/);
  await fails('find_sessions', { since: 'yesterday' }, /invalid date: yesterday/);
  await fails('read_session', { session_id: ID, part: 9 }, /no part 9/);
  await fails('save_handoff', { session_id: ID, body: ' ' }, /handoff is empty/);
  await fails('session_brief', {}, /неверные параметры \/ invalid arguments: session_id/);
  await fails('find_sessions', { wrokspace: 'web', since: 5 }, /invalid arguments: .*since.*wrokspace/);
  await fails('nonsense', {}, /unknown tool: nonsense/);

  const config = readFileSync(join(store(), 'config.json'));
  writeFileSync(join(store(), 'config.json'), '{');
  await fails('find_sessions', {}, /cannot read settings/);
  writeFileSync(join(store(), 'config.json'), config);
  assert.deepEqual(ids(await call('find_sessions')), [ID]);
});

// ---------------------------------------------------------------- setup

test('before setup: { setup: false } and nothing on disk; after it everything works', async () => {
  buttons();
  webSession();
  const { call } = await start();
  const calls: [string, object][] = [
    ['find_sessions', {}],
    ['find_sessions', { words: ['loading'], workspace: '*' }],
    ['check_related', { words: ['loading'], files: [] }],
    ['session_brief', { session_id: ID }],
    ['get_handoff', { session_id: ID }],
    ['read_session', { session_id: ID, part: 1 }],
    ['save_handoff', { session_id: ID, body: 'x' }],
    ['forget_session', { session_id: ID, confirm: true }],
  ];
  for (const [name, args] of calls) assert.deepEqual(await call(name, args), { setup: false }, name);
  assert.equal(existsSync(store()), false);

  const first = { created: true, workspace: 'app', merged: [], sessions: 2, workspaces: 2, store: store(), warnings: [] };
  assert.deepEqual(await call('setup'), first);
  assert.deepEqual(await call('setup', { name: ' ' }), { ...first, created: false });
  assert.deepEqual(ids(await call('find_sessions', { words: ['loading'] })), [ID]);
  assert.deepEqual(ids(await call('check_related', { words: ['loading'], files: [] })), [ID]);
  assert.deepEqual(await call('setup', { name: 'shop' }), { ...first, created: false, workspace: 'shop', merged: ['app'] });
});

test('a new folder is registered as a workspace', async () => {
  const main = await start();
  await main.call('setup');
  const other = join(tmp, 'w/other');
  mkdirSync(join(other, '.git'), { recursive: true });
  const { call } = await start(other);
  assert.deepEqual(await call('find_sessions'), { workspace: 'other', hits: [], warnings: [] });
  assert.deepEqual(names(), ['app', 'other']);
});

test('without CLAUDE_PROJECT_DIR the working folder is the project', async () => {
  const { CLAUDE_PROJECT_DIR: _, ...env } = environment(app);
  const { call } = await start(app, env, app);
  assert.equal((await call('setup')).workspace, 'app');
});

// ---------------------------------------------------------------- find_sessions

test('find_sessions looks only in the current workspace unless another one is asked for', async () => {
  webSession();
  const { call } = await start();
  await call('setup');
  const nothing = { workspace: 'app', hits: [], warnings: [] };
  for (const args of [{ words: ['loading'] }, { name: 'Web page' }, { name: WEB }, {}, { workspace: ' ' }]) {
    assert.deepEqual(await call('find_sessions', args), nothing);
  }
  buttons(); // imported by the search itself
  for (const workspace of ['web', 'WEB', web, '../web']) {
    const r = await call('find_sessions', { words: ['loading'], workspace });
    assert.deepEqual([r.workspace, ids(r)], ['web', [WEB]], workspace);
  }
  const all = await call('find_sessions', { words: ['loading'], workspace: '*' });
  assert.deepEqual([all.workspace, ids(all).sort()], ['*', [ID, WEB].sort()]);
  assert.deepEqual(await call('find_sessions', { workspace: 'nope' }), { candidates: ['app', 'web'] });

  const config = loadConfig()!;
  saveConfig({ ...config, workspaces: [...config.workspaces, { name: 'Web', roots: [join(tmp, 'x')] }] });
  assert.deepEqual(await call('find_sessions', { workspace: 'WEB' }), { candidates: ['web', 'Web'] });
});

test('find_sessions: words, a name, the latest sessions, a period', async () => {
  buttons();
  makeSession({ id: OLD, cwd: app, title: 'Старая', lines: [human('Меню')].map((l) => ({ ...l, timestamp: '2026-11-01T10:00:00Z' })) });
  const { call } = await start();
  await call('setup');
  await call('save_handoff', { session_id: ID, body: 'Дальше: тесты' });

  const { hits: [hit], ...rest } = await call('find_sessions', { words: ['кноп', 'button', 'zzz'] });
  assert.deepEqual(rest, { workspace: 'app', warnings: [] });
  const { snippets, ...fields } = hit;
  assert.deepEqual(fields, {
    sessionId: ID, workspace: 'app', title: 'Кнопки: loading', lastAt: '2026-12-20T10:04:00.000Z', matched: ['кноп', 'button'],
    files: ['src/Button.tsx'], files_more: 0, forks: [], hasHandoff: true,
  });
  assert.equal(snippets[0].text, 'Добавь состояние loading для кнопок');

  for (const args of [{}, { words: [] }, { words: [' '], name: '' }]) {
    const recent = await call('find_sessions', args);
    assert.deepEqual(recent.hits.map((h: any) => [h.sessionId, h.hasHandoff]), [[ID, true], [OLD, false]]);
  }
  assert.deepEqual(ids(await call('find_sessions', { until: '2026-11-30' })), [OLD]);
  assert.deepEqual(ids(await call('find_sessions', { since: '2026-12-01', words: ['меню'] })), []);
  assert.deepEqual(ids(await call('find_sessions', { name: 'старая', words: ['кноп'] })), [OLD]);
  assert.deepEqual(ids(await call('find_sessions', { name: 'ab12cd34' })), [ID]);
});

test('find_sessions returns at most 10 sessions with the same name', async () => {
  for (let n = 10; n < 22; n++) makeSession({ id: `${n}000000-same`, cwd: app, title: 'Отчёт', lines: [human(`run ${n}`)] });
  const { call } = await start();
  await call('setup');
  assert.equal((await call('find_sessions', { name: 'отчет' })).hits.length, 10);
});

test('the current session is excluded only by a real id', async () => {
  buttons();
  const { call } = await start();
  await call('setup');
  for (const [name, args] of [['find_sessions', {}], ['find_sessions', { name: 'кнопки' }], ['check_related', { words: ['loading'], files: [] }]] as const) {
    assert.deepEqual(ids(await call(name, { ...args, current_session: ID })), []);
    for (const current_session of ['', '${CLAUDE_SESSION_ID}']) {
      assert.deepEqual(ids(await call(name, { ...args, current_session })), [ID]);
    }
  }
});

test('long lists of files are cut to 15', async () => {
  buttons(Array.from({ length: 20 }, (_, n) => edit(join(app, `src/f${n}.ts`))));
  const { call } = await start();
  await call('setup');
  for (const r of [await call('find_sessions'), await call('check_related', { words: [], files: [join(app, 'src/f19.ts')] })]) {
    assert.deepEqual([r.hits[0].files.length, r.hits[0].files_more], [15, 6]);
  }
});

test('import failures go to warnings, and the tools still work', async () => {
  buttons();
  const { call } = await start();
  await call('setup');
  makeSession({ id: ID, cwd: app, lines: [human('short')] }); // a shorter transcript is a failure
  const r = await call('find_sessions', { words: ['loading'] });
  assert.deepEqual(ids(r), [ID]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /^[^\n]*transcript became shorter[^\n]*$/);
  assert.equal((await call('setup')).warnings.length, 1);
  for (const [name, args] of [
    ['check_related', { words: ['loading'], files: [] }],
    ['save_handoff', { session_id: ID, body: 'x' }],
    ['session_brief', { session_id: ID }],
    ['get_handoff', { session_id: ID }],
    ['forget_session', { session_id: ID }],
  ] as const) {
    assert.equal((await call(name, args)).warnings.length, 1, name);
  }
});

test('many import failures are summed up', async () => {
  const sessions = Array.from({ length: 9 }, (_, n) => `${n}0000000-many`);
  for (const id of sessions) makeSession({ id, cwd: app, lines: [human('one'), human('two')] });
  const { call } = await start();
  await call('setup');
  for (const id of sessions) makeSession({ id, cwd: app, lines: [human('one')] });
  const { warnings } = await call('find_sessions');
  assert.equal(warnings.length, 6);
  assert.match(warnings[5], /more import errors: 4/);
});

// ---------------------------------------------------------------- check_related

test('check_related: at most 3 sessions of the current workspace, by words and files', async () => {
  webSession();
  buttons();
  for (let n = 1; n < 5; n++) makeSession({ id: `${n}0000000-more`, cwd: app, lines: [human('loading')] });
  const { call } = await start();
  await call('setup');
  const byWords = await call('check_related', { words: ['loading'], files: [] });
  assert.deepEqual([byWords.enabled, byWords.hits.length], [true, 3]);
  assert.ok(byWords.hits.every((h: any) => h.workspace === 'app'));

  for (const file of [join(app, 'src/Button.tsx'), join(app, '.claude/worktrees/x/src/Button.tsx')]) {
    const r = await call('check_related', { words: [], files: [file] });
    assert.deepEqual([ids(r), r.hits[0].matched], [[ID], [file]]);
  }
  assert.deepEqual(await call('check_related', { words: ['zanzibar'], files: [] }), { enabled: true, hits: [] });

  saveConfig({ ...loadConfig()!, autoCheck: false });
  assert.deepEqual(await call('check_related', { words: ['loading'], files: [] }), { enabled: false });
});

// ---------------------------------------------------------------- one session

test('these tools import first', async () => {
  const { call } = await start();
  await call('setup');
  buttons();
  assert.equal((await call('session_brief', { session_id: ID })).title, 'Кнопки: loading');
  webSession();
  assert.deepEqual(await call('get_handoff', { session_id: WEB }), { state: 'none', parts: 1 });
  makeSession({ id: OLD, cwd: app, title: 'Третья', lines: [human('three')] });
  assert.deepEqual(await call('save_handoff', { session_id: OLD, body: 'x' }), { saved: true, title: 'Третья' });
  makeSession({ id: 'fourth-session', cwd: app, lines: [human('unique')] });
  assert.deepEqual(ids(await call('check_related', { words: ['unique'], files: [] })), ['fourth-session']);
  makeSession({ id: 'fifth-session', cwd: app, title: 'Пятая', lines: [human('five')] });
  assert.deepEqual(await call('forget_session', { session_id: 'fifth-session' }), { will_delete: { title: 'Пятая', messages: 1 } });

  makeSession({ id: 'sixth-session', cwd: app, lines: [human('six')] });
  const { fails } = await start();
  await fails('read_session', { session_id: 'sixth-session', part: 1 }, /session not found/); // the only one that does not
});

test('brief, handoff and reading by the beginning of the id', async () => {
  buttons();
  const { call } = await start();
  await call('setup');
  const session_id = 'ab12cd34';
  const brief = await call('session_brief', { session_id });
  assert.deepEqual([brief.sessionId, brief.plan, brief.handoff, brief.nextTitle], [ID, 'Сделать LoadingButton', 'none', 'Кнопки: loading (2)']);

  assert.deepEqual(await call('save_handoff', { session_id, body: 'Дальше: тесты' }), { saved: true, title: 'Кнопки: loading' });
  assert.deepEqual(await call('get_handoff', { session_id }), { state: 'fresh', body: 'Дальше: тесты' });
  assert.deepEqual(await call('get_handoff', { session_id, part: 1 }), { state: 'fresh', body: 'Дальше: тесты' });
  buttons([human('Ещё одно')]);
  const stale = await call('get_handoff', { session_id });
  assert.deepEqual([stale.state, stale.body, stale.parts], ['stale', 'Дальше: тесты', 1]);
  assert.match(stale.added, /Ещё одно/);

  const human1 = await call('read_session', { session_id, part: 1, only_human: true });
  assert.deepEqual([human1.part, human1.parts], [1, 1]);
  assert.match(human1.text, /Синий/);
  assert.doesNotMatch(human1.text, /Готово/);
});

test('read_session: 100,000 Cyrillic characters in parts of at most 24,000', async () => {
  const text = 'Проверка длинного текста. '.repeat(4000).slice(0, 100_000).trim();
  makeSession({ id: ID, cwd: app, lines: [human(text)] });
  const { call } = await start();
  await call('setup');
  const texts: string[] = [];
  for (let part = 1, parts = 1; part <= parts; part++) {
    const r = await call('read_session', { session_id: ID, part });
    assert.ok(r.text.length <= LIMIT);
    parts = r.parts;
    texts.push(r.text);
  }
  assert.ok(texts.length >= 5);
  assert.ok(texts.join('').includes(text));
});

test('get_handoff: a long body comes in parts, and the added messages with the last one', async () => {
  buttons();
  const { call, fails } = await start();
  await call('setup');
  const body = 'ю'.repeat(50_000);
  await call('save_handoff', { session_id: ID, body });
  const first = await call('get_handoff', { session_id: ID });
  assert.deepEqual(first, { state: 'fresh', body: 'ю'.repeat(LIMIT), truncated: true, part: 1, body_parts: 3 });
  assert.deepEqual(await call('get_handoff', { session_id: ID, part: 3 }), {
    state: 'fresh', body: 'ю'.repeat(2000), truncated: false, part: 3, body_parts: 3,
  });
  await fails('get_handoff', { session_id: ID, part: 4 }, /no part 4, valid parts are 1–3/);

  // The body fits, but not together with the added messages
  await call('save_handoff', { session_id: ID, body: 'я'.repeat(20_000) });
  buttons([human('д'.repeat(10_000))]);
  const stale = await call('get_handoff', { session_id: ID });
  assert.deepEqual([stale.state, stale.body.length, stale.truncated, stale.body_parts, 'added' in stale], ['stale', 20_000, true, 2, false]);
  const rest = await call('get_handoff', { session_id: ID, part: 2 });
  assert.deepEqual([rest.body, rest.truncated, rest.added.includes('д'.repeat(10_000))], ['', false, true]);

  // Too much was added: the caller must see at once that the session has to be read again
  await call('save_handoff', { session_id: ID, body });
  buttons([human('д'.repeat(10_000)), human('ж'.repeat(30_000))]);
  const long = await call('get_handoff', { session_id: ID });
  assert.deepEqual([long.added, long.truncated, long.body_parts], [null, true, 3]);
});

test('forget_session deletes only with confirm: true', async () => {
  buttons();
  const { call, fails } = await start();
  await call('setup');
  const session = { title: 'Кнопки: loading', messages: 4 };
  assert.deepEqual(await call('forget_session', { session_id: ID }), { will_delete: session });
  assert.deepEqual(await call('forget_session', { session_id: ID, confirm: false }), { will_delete: session });
  assert.deepEqual(ids(await call('find_sessions')), [ID]);
  assert.deepEqual(await call('forget_session', { session_id: ID, confirm: true }), { deleted: session });
  assert.deepEqual(ids(await call('find_sessions')), []);
  await fails('session_brief', { session_id: ID }, /session not found/);
});
