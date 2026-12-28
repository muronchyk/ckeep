import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { promisify } from 'node:util';
import { addWorkspace } from '../src/workspace.ts';
import { loadConfig, saveConfig, type Config } from '../src/config.ts';
import { getHandoff, saveHandoff } from '../src/handoff.ts';
import { forget } from '../src/manage.ts';
import { findCard, importAll, listCards, readLog, STORE_VERSION, type Card } from '../src/store.ts';
import {
  agentDone, answer, assistant, bash, edit, handback, human, makeSession, plan, setUp, tempEnv, toolError,
} from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
const OTHER = 'ab12cd34-0000-4000-8000-000000000002'; // the same first 8 characters
const SECRET = 'ghp_' + 'a1B2c3D4e5F6'.repeat(3);

let tmp: string;
let app: string;

beforeEach(() => {
  tmp = tempEnv();
  app = join(tmp, 'w', 'app');
  mkdirSync(join(app, '.git'), { recursive: true });
  setUp();
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const store = () => join(tmp, 'store');
/** Every file of the store, as paths relative to it. */
const stored = (): string[] =>
  existsSync(store())
    ? readdirSync(store(), { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(store(), f)).isFile()).sort()
    : [];
const sessionFiles = () => stored().filter((f) => f.endsWith('.md'));
const storedText = () => stored().map((f) => readFileSync(join(store(), f), 'utf8')).join('\n');
const onlyCard = (): Card => {
  const cards = listCards();
  assert.equal(cards.length, 1);
  return cards[0]!;
};
const handoffOf = (card: Card) => card.path.replace(/\.md$/, '.handoff.md');
const changeConfig = (change: (c: Config) => void) => {
  const c = loadConfig()!;
  change(c);
  saveConfig(c);
};
const counts = () => {
  const { imported, unchanged, excluded, empty } = importAll();
  return { imported, unchanged, excluded, empty };
};
const texts = () => readLog(onlyCard()).map((m) => m.text);

test('not set up: nothing is imported and nothing appears on disk', () => {
  rmSync(store(), { recursive: true });
  makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  assert.deepEqual(importAll(), {
    setup: false, imported: 0, unchanged: 0, excluded: 0, empty: 0, broken: 0, newWorkspaces: [], failed: [],
  });
  assert.equal(existsSync(store()), false);
  assert.deepEqual(listCards(), []);
  assert.equal(findCard(ID), null);
});

test('set up, but there are no transcripts yet', () => {
  assert.deepEqual(importAll(), {
    setup: true, imported: 0, unchanged: 0, excluded: 0, empty: 0, broken: 0, newWorkspaces: [], failed: [],
  });
});

test('a session without messages is counted as empty and imported when a message appears', () => {
  const lines = [{ type: 'user', isMeta: true, message: { role: 'user', content: 'service line' } }];
  makeSession({ id: ID, cwd: app, title: 'Empty', lines });
  assert.deepEqual(counts(), { imported: 0, unchanged: 0, excluded: 0, empty: 1 });
  assert.deepEqual(counts(), { imported: 0, unchanged: 0, excluded: 0, empty: 1 });
  assert.deepEqual(sessionFiles(), []);
  assert.deepEqual(loadConfig()!.workspaces, []);

  makeSession({ id: ID, cwd: app, title: 'Empty', lines: [...lines, human('hi')] });
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 0, empty: 0 });
  assert.deepEqual(texts(), ['hi']);
});

test('a new session: card and log', () => {
  makeSession({
    id: ID,
    cwd: join(app, 'src'),
    title: 'Кнопки: loading',
    lines: [
      human('Добавь loading'),
      plan('План А'),
      assistant('Делаю'),
      edit(join(app, 'src/Button.tsx')),
      edit(join(app, 'src/Button.tsx'), 'again'),
      bash('npm test'),
      edit(join(tmp, 'elsewhere/x.ts')),
      answer('Какой цвет?', 'Синий'),
      plan('План Б'),
      agentDone('Отчёт 1'),
      handback('Отчёт 2'),
      agentDone('Отчёт 3'),
      human('Спасибо'),
    ],
  });
  const result = importAll();
  assert.equal(result.imported, 1);
  assert.deepEqual(result.newWorkspaces, ['app']);
  assert.deepEqual(loadConfig()!.workspaces, [{ name: 'app', roots: [app] }]);
  assert.deepEqual(sessionFiles(), ['app/2026-12-20-ab12cd34.log.md', 'app/2026-12-20-ab12cd34.md']);

  const card = onlyCard();
  assert.deepEqual(card, {
    id: ID,
    title: 'Кнопки: loading',
    titleSource: 'custom',
    workspace: 'app',
    cwd: 'src',
    started: '2026-12-20T10:00:00.000Z',
    last: '2026-12-20T10:12:00.000Z',
    family: `${ID}-0`,
    messages: 9,
    lastHumanUuid: `${ID}-12`,
    files: ['src/Button.tsx', join(tmp, 'elsewhere/x.ts')],
    path: join(store(), 'app/2026-12-20-ab12cd34.md'),
    hasHandoff: false,
  });

  const body = readFileSync(card.path, 'utf8').split('\n---\n')[1]!;
  assert.deepEqual(body.match(/^##? .*$/gm), [
    '# Кнопки: loading', '## Запрос', '## Планы', '## Ответы на вопросы', '## Отчёты агентов', '## Последние сообщения',
  ]);
  assert.match(body, /## Запрос\nДобавь loading\n/);
  assert.ok(body.indexOf('План Б') < body.indexOf('План А'));
  assert.match(body, /\n- Какой цвет\? → Синий\n/);
  assert.doesNotMatch(body, /Отчёт 1/);
  assert.match(body, /Отчёт 2[^]*Отчёт 3/);

  const log = readLog(card);
  assert.deepEqual(log[2], {
    n: 3, role: 'assistant', ts: '2026-12-20T10:02:00.000Z', text: 'Делаю',
    files: ['src/Button.tsx', join(tmp, 'elsewhere/x.ts')], commands: ['npm test'],
  });
  assert.deepEqual(log.map((m) => m.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match(
    readFileSync(join(store(), 'app/2026-12-20-ab12cd34.log.md'), 'utf8'),
    /^# Кнопки: loading\n\n### #1 \[human\] 2026-12-20T10:00:00\.000Z\nДобавь loading\n\n### #2 \[plan\]/,
  );
});

test('card texts are cut to their limits, the log keeps them whole', () => {
  const long = (c: string) => c.repeat(9000);
  makeSession({ id: ID, cwd: app, lines: [human(long('a')), plan(long('b')), agentDone(long('c')), assistant(long('d'))] });
  importAll();
  const body = readFileSync(onlyCard().path, 'utf8').split('\n---\n')[1]!;
  const runs = (c: string) => (body.match(new RegExp(`${c}{100,}`, 'g')) ?? []).map((r) => r.length + 1); // plus "…"
  assert.deepEqual([runs('a'), runs('b'), runs('c'), runs('d')], [[2000, 600], [4000], [1500], [600]]);
  assert.deepEqual(texts(), ['a', 'b', 'c', 'd'].map(long));
});

test('cutting does not split an emoji', () => {
  makeSession({ id: ID, cwd: app, lines: [human('a'.repeat(1998) + '😀'.repeat(10))] });
  importAll();
  assert.doesNotMatch(readFileSync(onlyCard().path, 'utf8'), /\ufffd/);
});

test('any title survives the card', () => {
  const titles = ['Say "hi": a\\b', 'one\ntwo\n---\nthree', 'Ёлка 🎄 # {x} [y]', "it's - *yes*", 'a\u2028b\u0085c', '---'];
  for (const [n, title] of titles.entries()) {
    makeSession({ id: ID, cwd: app, title, lines: Array.from({ length: n + 1 }, () => human('hi')) }); // must not become shorter
    importAll();
    assert.equal(onlyCard().title, title);
    assert.equal(texts().length, n + 1);
    const head = readFileSync(onlyCard().path, 'utf8').split('\n---\n')[0]!.split('\n').slice(1);
    for (const line of head) assert.match(line, /^[a-z_]+: ["\d[n]/);
  }
});

test('title: custom wins over ai, the last one counts, without both the first request is used', () => {
  const ai = (aiTitle: string) => ({ type: 'ai-title', aiTitle });
  const custom = (customTitle: string) => ({ type: 'custom-title', customTitle });
  const cases: [object[], string, Card['titleSource']][] = [
    [[human('Fix it\nplease')], 'Fix it', null],
    [[human('Fix it'), ai('A'), ai('B')], 'B', 'ai'],
    [[human('Fix it'), ai('A'), custom('C'), custom('D'), ai('B')], 'D', 'custom'],
  ];
  for (const [lines, title, source] of cases) {
    makeSession({ id: ID, cwd: app, lines });
    importAll();
    assert.deepEqual([onlyCard().title, onlyCard().titleSource], [title, source]);
  }
});

test('the log reads back exactly, even when a message looks like the log itself', () => {
  const messages = [
    'before\n### #5 [human]\nafter',
    '### #1 [human] 2026-12-20T10:00:00.000Z\n\n\n[files] a.ts\n[commands] ls',
    '\\### #5\n\\\\[files] x\n\\[commands] y\n\\other\n[files]\n ### #7',
    'line\r\n### #2 [plan]\r\nend',
    '---\nid: "x"\n---',
  ];
  makeSession({ id: ID, cwd: app, lines: [...messages.map(human), assistant('ok'), bash('cat <<E\n### #9 [human]\nE'), bash('ls')] });
  importAll();
  const log = readLog(onlyCard());
  assert.deepEqual(log.map((m) => m.text), [...messages, 'ok']);
  assert.deepEqual(log.at(-1)!.commands, ['cat <<E\n### #9 [human]\nE', 'ls']);
  assert.deepEqual(log.slice(0, -1).flatMap((m) => [...m.files, ...m.commands]), []);
});

test('actions before the first message belong to it', () => {
  makeSession({ id: ID, cwd: app, lines: [edit(join(app, 'a.ts')), bash('ls'), human('hi'), assistant('ok')] });
  importAll();
  const [first, second] = readLog(onlyCard());
  assert.deepEqual([first!.files, first!.commands, second!.files, second!.commands], [['a.ts'], ['ls'], [], []]);
});

test('lines without uuid and time do not spoil the card', () => {
  makeSession({ id: ID, cwd: app, lines: [{ ...human('hi'), uuid: undefined, timestamp: undefined }, assistant('ok')] });
  importAll();
  const card = onlyCard();
  assert.deepEqual([card.family, card.started, card.lastHumanUuid], [`${ID}-1`, '2026-12-20T10:01:00.000Z', null]);
  assert.deepEqual(readLog(card).map((m) => m.ts), ['', '2026-12-20T10:01:00.000Z']);
});

test('no time at all: the date of the transcript is used and the name stays the same', () => {
  const lines = [{ ...human('hi'), timestamp: undefined }];
  const file = makeSession({ id: ID, cwd: app, lines });
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  importAll();
  const { path } = onlyCard();
  assert.match(path, /2023-11-14-ab12cd34\.md$/);
  makeSession({ id: ID, cwd: app, lines: [...lines, human('more')] });
  importAll();
  assert.equal(onlyCard().path, path);
});

test('a session in a worktree belongs to the main repository', () => {
  const worktree = join(app, '.claude/worktrees/x'); // already removed
  makeSession({ id: ID, cwd: join(worktree, 'src'), lines: [human('hi'), edit(join(worktree, 'src/a.ts')), edit(join(app, 'src/a.ts'), 'b')] });
  assert.deepEqual(importAll().newWorkspaces, ['app']);
  const card = onlyCard();
  assert.deepEqual([card.workspace, card.cwd, card.files], ['app', 'src', ['src/a.ts']]);
});

test('a worktree outside the repository: the session stays in place after the worktree is removed', () => {
  const worktree = join(tmp, 'w', 'app-fix');
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(worktree, '.git'), `gitdir: ${app}/.git/worktrees/app-fix\n`);
  makeSession({ id: ID, cwd: worktree, lines: [human('hi')] });
  importAll();
  rmSync(worktree, { recursive: true });
  assert.equal(counts().unchanged, 1);
  makeSession({ id: ID, cwd: worktree, lines: [human('hi'), human('more')] });
  assert.equal(counts().imported, 1);
  assert.equal(onlyCard().workspace, 'app');
});

test('nothing changed: the transcript is not read', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  utimesSync(file, 1_800_000_000, 1_800_000_000);
  importAll();
  writeFileSync(file, 'x'.repeat(statSync(file).size));
  utimesSync(file, 1_800_000_000, 1_800_000_000);
  const result = importAll();
  assert.deepEqual([result.unchanged, result.imported, result.broken, result.failed], [1, 0, 0, []]);
  assert.deepEqual(texts(), ['hi']);
});

test('new lines: card and log are rebuilt under the same name', () => {
  makeSession({ id: ID, cwd: app, title: 'Old', lines: [human('one')] });
  importAll();
  const before = onlyCard();
  makeSession({ id: ID, cwd: app, title: 'New', lines: [human('one'), assistant('two')] });
  assert.equal(importAll().imported, 1);
  const after = onlyCard();
  assert.deepEqual([after.path, after.messages, after.title], [before.path, 2, 'New']);
  assert.deepEqual(texts(), ['one', 'two']);
  assert.equal(sessionFiles().length, 2);
});

test('an unfinished last line waits for its end', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one'), human('два')] });
  const whole = readFileSync(file);
  writeFileSync(file, whole.subarray(0, whole.indexOf('два') + 1)); // in the middle of a letter
  const result = importAll();
  assert.deepEqual([result.imported, result.broken], [1, 0]);
  assert.deepEqual(texts(), ['one']);

  writeFileSync(file, whole.subarray(0, -1)); // the whole object, but without \n
  importAll();
  assert.deepEqual(texts(), ['one']);

  writeFileSync(file, whole);
  importAll();
  assert.deepEqual(texts(), ['one', 'два']);
});

test('broken lines are counted, the rest is imported', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  appendFileSync(file, '{"type":"user"\nnot json\n');
  assert.equal(importAll().broken, 2);
  assert.deepEqual(texts(), ['one']);
});

test('a transcript that became shorter does not touch the store', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one'), human('two')] });
  importAll();
  const before = storedText();
  truncateSync(file, Math.floor(statSync(file).size / 2));
  for (let i = 0; i < 2; i++) {
    const result = importAll();
    assert.deepEqual([result.imported, result.failed.map((f) => f.path)], [0, [file]]);
    assert.match(result.failed[0]!.error, /shorter/);
    assert.equal(storedText(), before);
  }
});

test('the transcript is deleted: card and log stay', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  importAll();
  rmSync(file);
  assert.deepEqual(importAll().failed, []);
  assert.deepEqual(texts(), ['one']);
  assert.equal(findCard(ID)?.id, ID);
});

test('a secret never reaches the store', () => {
  makeSession({
    id: ID, cwd: app, title: `Key ${SECRET}`,
    lines: [
      human(`token ${SECRET}`), assistant(`ok ${SECRET}`), bash(`curl -H ${SECRET}`), edit(join(app, `${SECRET}.txt`)),
      plan(`use ${SECRET}`), answer(`Is it ${SECRET}?`, SECRET), agentDone(`found ${SECRET}`),
    ],
  });
  makeSession({ id: 'untitled-1', cwd: app, lines: [human(`token ${SECRET}`)] });
  assert.equal(importAll().imported, 2);
  assert.equal(storedText().includes(SECRET.slice(0, 8)), false);
  assert.match(storedText(), /\[secret:github\]/);
});

test('a secret on the edge of a cut command leaves no trace', () => {
  const command = `echo ${'x '.repeat(237)} ${SECRET} ${'y '.repeat(100)}`.slice(0, 600);
  assert.equal(command.indexOf(SECRET), 480);
  makeSession({ id: ID, cwd: app, lines: [human('hi'), bash(command)] });
  importAll();
  assert.equal(storedText().includes('ghp_'), false);
  const [stored] = readLog(onlyCard())[0]!.commands;
  assert.ok(stored!.length <= 500 && stored!.startsWith('echo x x'));
});

test('a failed edit is not a changed file', () => {
  makeSession({
    id: ID, cwd: app,
    lines: [human('hi'), edit(join(app, 'bad.ts'), 'bad'), edit(join(app, 'good.ts'), 'good'), assistant('hm'), toolError('bad')],
  });
  importAll();
  assert.deepEqual(onlyCard().files, ['good.ts']);
  assert.deepEqual(readLog(onlyCard())[0]!.files, ['good.ts']);
  assert.equal(storedText().includes('bad.ts'), false);
});

test('an excluded folder is not imported until it is allowed again', () => {
  changeConfig((c) => c.exclude.push(app));
  makeSession({ id: ID, cwd: join(app, 'src'), lines: [human('hi')] });
  makeSession({ id: 'neighbour-1', cwd: `${app}-2`, lines: [human('hi')] });
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 1, empty: 0 });
  assert.deepEqual(counts(), { imported: 0, unchanged: 1, excluded: 1, empty: 0 });
  assert.equal(onlyCard().id, 'neighbour-1');
  changeConfig((c) => (c.exclude = []));
  assert.deepEqual(counts(), { imported: 1, unchanged: 1, excluded: 0, empty: 0 });
});

test('a session of a worktree is excluded together with its repository', () => {
  changeConfig((c) => c.exclude.push(app));
  makeSession({ id: ID, cwd: join(app, '.claude/worktrees/x'), lines: [human('hi')] });
  assert.equal(importAll().excluded, 1);
  assert.deepEqual(sessionFiles(), []);
});

test('a forgotten session does not come back', () => {
  changeConfig((c) => c.forgotten.push(ID));
  makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  assert.deepEqual(counts(), { imported: 0, unchanged: 0, excluded: 1, empty: 0 });
  assert.deepEqual(sessionFiles(), []);
});

test('transcripts of subagents are skipped', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  const dir = join(dirname(file), ID, 'subagents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'agent-1.jsonl'), readFileSync(file));
  writeFileSync(join(tmp, 'projects', 'stray.jsonl'), readFileSync(file)); // not inside a project folder
  assert.equal(importAll().imported, 1);
  assert.equal(listCards().length, 1);
});

test('a saved handoff survives the import', () => {
  makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  importAll();
  writeFileSync(handoffOf(onlyCard()), 'my handoff');
  assert.equal(onlyCard().hasHandoff, true);
  makeSession({ id: ID, cwd: app, lines: [human('hi'), human('more')] });
  importAll();
  assert.equal(readFileSync(handoffOf(onlyCard()), 'utf8'), 'my handoff');
  assert.equal(onlyCard().messages, 2);
});

test('without state.json, or with a broken one, everything is imported again without duplicates', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('two')] });
  importAll();
  const before = stored();
  for (const spoil of [() => rmSync(join(store(), 'state.json')), () => writeFileSync(join(store(), 'state.json'), '{"a":1,')]) {
    spoil();
    assert.equal(importAll().imported, 2);
    assert.deepEqual(stored(), before);
  }
});

test('a card or a log deleted by hand is restored', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  importAll();
  const before = sessionFiles();
  for (const file of before) {
    rmSync(join(store(), file));
    assert.equal(importAll().imported, 1);
    assert.deepEqual(sessionFiles(), before);
  }
});

test('a card spoiled by hand is replaced under the same name', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  importAll();
  const { path } = onlyCard();
  writeFileSync(path, 'oops');
  makeSession({ id: ID, cwd: app, lines: [human('one'), human('two')] });
  importAll();
  assert.equal(onlyCard().path, path);
  assert.equal(sessionFiles().length, 2);
});

test('sessions with the same first 8 characters get different files', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('two')] });
  importAll();
  assert.deepEqual(sessionFiles().filter((f) => !f.endsWith('.log.md')), [`app/2026-12-20-${OTHER}.md`, 'app/2026-12-20-ab12cd34.md']);
  assert.deepEqual([ID, OTHER].map((id) => readLog(findCard(id)!)[0]!.text), ['one', 'two']);
});

test('one transcript in two project folders: the fuller one is taken', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one'), human('two')] });
  makeSession({ id: ID, cwd: join(app, 'z'), lines: [human('one')] });
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 0, empty: 0 });
  assert.deepEqual(counts(), { imported: 0, unchanged: 1, excluded: 0, empty: 0 });
  assert.deepEqual(texts(), ['one', 'two']);
});

test('a folder became a git repository: the files move, nothing is duplicated', () => {
  const notes = join(tmp, 'w', 'notes');
  mkdirSync(join(notes, 'ideas'), { recursive: true });
  makeSession({ id: ID, cwd: join(notes, 'ideas'), lines: [human('one'), edit(join(notes, 'ideas/a.md'))] });
  importAll();
  const before = onlyCard();
  assert.equal(before.workspace, 'ideas');
  writeFileSync(handoffOf(before), 'my handoff');

  mkdirSync(join(notes, '.git'));
  assert.deepEqual([counts().imported, counts().unchanged], [1, 1]); // the transcript itself did not change
  const after = onlyCard();
  assert.deepEqual([after.workspace, after.cwd, after.files], ['notes', 'ideas', ['ideas/a.md']]);
  assert.equal(readFileSync(handoffOf(after), 'utf8'), 'my handoff');
  assert.deepEqual(sessionFiles().map(dirname), ['notes', 'notes', 'notes']);
  assert.equal(existsSync(dirname(before.path)), false);
});

test('merged workspaces: sessions with the same short name do not overwrite each other', () => {
  const web = join(tmp, 'w', 'web');
  mkdirSync(join(web, '.git'), { recursive: true });
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: web, lines: [human('two')] });
  importAll();
  for (const card of listCards()) writeFileSync(handoffOf(card), `handoff ${card.id}`);
  changeConfig((c) => addWorkspace(c, join(tmp, 'w'), 'mono'));
  assert.equal(importAll().imported, 2);
  assert.deepEqual(listCards().map((c) => [c.workspace, c.cwd]).sort(), [['mono', 'app'], ['mono', 'web']]);
  for (const card of listCards()) assert.equal(readFileSync(handoffOf(card), 'utf8'), `handoff ${card.id}`);
  assert.equal(sessionFiles().length, 6);
});

test('files left in two folders by an interrupted move are merged', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  importAll();
  const card = onlyCard();
  mkdirSync(join(store(), 'old'));
  for (const f of [card.path, card.path.replace(/\.md$/, '.log.md')]) {
    writeFileSync(join(store(), 'old', relative(dirname(card.path), f)), readFileSync(f));
  }
  renameSync(join(store(), 'state.json'), join(tmp, 'state.json'));
  importAll();
  assert.equal(onlyCard().path, card.path);
});

test('one unreadable transcript does not stop the others', () => {
  const bad = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'good-session', cwd: app, lines: [human('two')] });
  rmSync(bad);
  mkdirSync(bad); // reading a folder fails for any user, unlike chmod
  const result = importAll();
  assert.deepEqual([result.imported, result.failed.map((f) => f.path)], [1, [bad]]);
  assert.ok(result.failed[0]!.error);
});

test('findCard: full id, its beginning, with and without state.json', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('two')] });
  makeSession({ id: 'ffffffff-1111', cwd: app, lines: [human('three')] });
  importAll();
  for (let i = 0; i < 2; i++) {
    assert.equal(findCard(ID)?.id, ID);
    assert.equal(findCard(OTHER)?.id, OTHER);
    assert.equal(findCard('ffffffff')?.id, 'ffffffff-1111');
    assert.equal(findCard('ffffffff-11')?.id, 'ffffffff-1111');
    assert.equal(findCard('ab12cd34'), null); // two sessions: do not guess
    assert.equal(findCard('fffffff'), null); // too short
    assert.equal(findCard('ffffffff-2'), null);
    assert.equal(findCard(''), null);
    rmSync(join(store(), 'state.json'), { force: true });
  }
});

test('listCards: one workspace or all, foreign files are ignored', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'other-one', cwd: join(tmp, 'w', 'web'), lines: [human('two')] });
  importAll();
  writeFileSync(join(store(), 'app', 'README.md'), 'my notes');
  writeFileSync(join(store(), 'app', 'broken.md'), '---\nid: "x\n---\n');
  assert.deepEqual(listCards().map((c) => c.id), [ID, 'other-one']);
  assert.deepEqual(listCards('web').map((c) => c.id), ['other-one']);
  assert.deepEqual(listCards('nope'), []);
  assert.deepEqual(listCards('..'), []);
});

test('a card with a very long list of files is read whole', () => {
  const files = Array.from({ length: 3000 }, (_, n) => `папка/файл-${n}.ts`);
  makeSession({ id: ID, cwd: app, lines: [human('hi'), ...files.map((f) => edit(join(app, f)))] });
  importAll();
  assert.deepEqual(onlyCard().files, files);
});

/** Changes the version in state.json; without a number the file looks as it did before versions existed. */
const setVersion = (version?: number) => {
  const file = join(store(), 'state.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version }));
};
const storedVersion = () => JSON.parse(readFileSync(join(store(), 'state.json'), 'utf8')).version;
/** Puts text into the log that the current rules would not have written. */
const spoilLog = (card: Card) => {
  const log = card.path.replace(/\.md$/, '.log.md');
  writeFileSync(log, readFileSync(log, 'utf8').replaceAll('one', 'old text'));
};
const service = (size: number) => ({ type: 'user', isMeta: true, message: { role: 'user', content: 'x'.repeat(size) } });

test('another store version: every session is rebuilt once', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'other-one', cwd: app, lines: [human('one')] });
  makeSession({ id: 'empty-one', cwd: app, lines: [service(5)] });
  importAll();
  const before = stored();
  for (const version of [undefined, STORE_VERSION - 1, STORE_VERSION + 1]) {
    setVersion(version);
    listCards().forEach(spoilLog);
    assert.deepEqual(counts(), { imported: 2, unchanged: 0, excluded: 0, empty: 1 });
    assert.deepEqual(listCards().map((c) => readLog(c)[0]!.text), ['one', 'one']);
    assert.deepEqual(stored(), before);
    assert.equal(storedVersion(), STORE_VERSION);
    assert.deepEqual(counts(), { imported: 0, unchanged: 2, excluded: 0, empty: 1 });
  }
});

test('another store version: a removed worktree is still known, files without a transcript stay', () => {
  const worktree = join(tmp, 'w', 'app-fix');
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(worktree, '.git'), `gitdir: ${app}/.git/worktrees/app-fix\n`);
  makeSession({ id: ID, cwd: worktree, lines: [human('one')] });
  const gone = makeSession({ id: 'gone-session', cwd: app, lines: [human('one')] });
  importAll();
  rmSync(worktree, { recursive: true });
  rmSync(gone);
  spoilLog(findCard('gone-session')!);
  setVersion();
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 0, empty: 0 });
  assert.deepEqual(listCards().map((c) => c.workspace), ['app', 'app']);
  assert.equal(readLog(findCard('gone-session')!)[0]!.text, 'old text');
  assert.equal(storedVersion(), STORE_VERSION);
});

test('another store version: a session that failed is tried again, the others are not rebuilt', () => {
  const file = makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'other-one', cwd: app, lines: [human('one')] });
  importAll();
  const whole = readFileSync(file);
  spoilLog(findCard(ID)!);
  setVersion();
  truncateSync(file, 10);
  assert.deepEqual([importAll().imported, importAll().unchanged], [1, 1]);
  writeFileSync(file, whole);
  assert.deepEqual(counts(), { imported: 1, unchanged: 1, excluded: 0, empty: 0 });
  assert.equal(readLog(findCard(ID)!)[0]!.text, 'one');
});

test('another store version: forgetting a session before the import does not cancel the rebuild', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: 'other-one', cwd: app, lines: [human('one')] });
  importAll();
  setVersion();
  forget('other-one');
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 1, empty: 0 });
});

test('a session that turned out to be empty disappears from the store', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  makeSession({ id: OTHER, cwd: app, lines: [human('two')] });
  importAll();
  const { path } = findCard(ID)!;
  saveHandoff(ID, 'my handoff');
  writeFileSync(`${path}.0000-1.tmp`, 'one');
  writeFileSync(`${path.replace(/\.md$/, '.log.md')}.0000-2.tmp`, 'one');
  makeSession({ id: ID, cwd: app, lines: [service(500)] });
  setVersion();
  assert.deepEqual(counts(), { imported: 1, unchanged: 0, excluded: 0, empty: 1 });
  assert.deepEqual(stored().filter((f) => f.startsWith('app')), [`app/2026-12-20-${OTHER}.log.md`, `app/2026-12-20-${OTHER}.md`]);
  assert.equal(findCard(ID), null);
  assert.deepEqual(counts(), { imported: 0, unchanged: 1, excluded: 0, empty: 1 });
});

test('an empty transcript without a record of its import does not delete the stored copy', () => {
  makeSession({ id: ID, cwd: app, lines: [human('one')] });
  importAll();
  makeSession({ id: ID, cwd: app, lines: [service(5)] });
  rmSync(join(store(), 'state.json'));
  for (let i = 0; i < 2; i++) {
    assert.equal(importAll().empty, 1);
    assert.deepEqual(texts(), ['one']);
    setVersion();
  }
});

test('a handoff saved with more messages than the session has now is still readable', () => {
  const lines = [human('one'), assistant('two'), human('three')];
  makeSession({ id: ID, cwd: app, lines });
  importAll();
  saveHandoff(ID, 'my handoff');
  const saved = readFileSync(handoffOf(onlyCard()), 'utf8');

  makeSession({ id: ID, cwd: app, lines: [service(500), service(5), human('three')] }); // the last request is the same
  setVersion();
  importAll();
  assert.equal(onlyCard().messages, 1);
  assert.deepEqual(getHandoff(ID), { state: 'fresh', body: 'my handoff' });

  makeSession({ id: ID, cwd: app, lines: [human('one'), service(2000), service(5)] }); // the last request is another one
  setVersion();
  importAll();
  assert.deepEqual(getHandoff(ID), { state: 'stale', body: 'my handoff', added: null, parts: 1 });
  assert.equal(readFileSync(handoffOf(onlyCard()), 'utf8'), saved);
});

test('two imports at once', async () => {
  for (let n = 0; n < 20; n++) {
    const cwd = join(tmp, 'w', `project-${n % 4}`);
    makeSession({ id: `${String(n).padStart(8, '0')}-x`, cwd, lines: Array.from({ length: 200 }, (_, i) => human(`message ${i}`)) });
  }
  const script = `import { importAll } from ${JSON.stringify(new URL('../src/store.ts', import.meta.url).href)};
    const { failed } = importAll(); if (failed.length) { console.error(failed); process.exit(1); }`;
  const run = () => promisify(execFile)(process.execPath, ['--no-warnings', '--input-type=module', '-e', script]);
  const check = () => {
    const cards = listCards();
    assert.equal(cards.length, 20);
    assert.equal(new Set(cards.map((c) => c.id)).size, 20);
    for (const card of cards) assert.equal(readLog(card).length, 200);
    assert.equal(sessionFiles().length, 40);
    assert.deepEqual(stored().filter((f) => f.endsWith('.tmp')), []);
  };
  await Promise.all([run(), run()]); // rejects if the exit code is not 0
  check();
  importAll(); // settles whatever was lost in the race
  assert.deepEqual([listCards().length, importAll().unchanged], [20, 20]);

  // Both find another version and rebuild everything; one session turned out to be empty
  makeSession({ id: '00000000-x', cwd: join(tmp, 'w', 'project-0'), lines: [service(200_000)] });
  makeSession({ id: '00000020-x', cwd: join(tmp, 'w', 'project-0'), lines: Array.from({ length: 200 }, (_, i) => human(`message ${i}`)) });
  listCards().forEach((card) => writeFileSync(handoffOf(card), 'my handoff'));
  setVersion();
  await Promise.all([run(), run()]);
  assert.equal(sessionFiles().filter((f) => f.endsWith('.handoff.md')).length, 19);
  listCards().forEach((card) => rmSync(handoffOf(card), { force: true }));
  check();
  assert.equal(findCard('00000000-x'), null);
  assert.equal(storedVersion(), STORE_VERSION);
  importAll();
  assert.equal(importAll().unchanged, 20);
});

test('only the owner can read the store', () => {
  chmodSync(store(), 0o755);
  makeSession({ id: ID, cwd: app, lines: [human('hi')] });
  importAll();
  const mode = (p: string) => statSync(p).mode & 0o777;
  assert.equal(mode(store()), 0o700);
  assert.equal(mode(join(store(), 'app')), 0o700);
  assert.deepEqual(stored().map((f) => mode(join(store(), f))), stored().map(() => 0o600));
  assert.equal(stored().length, 4);
});

// Up to 3 attempts, because other tests run at the same time and take the processor.
test('a 20 MB session is rebuilt in under 2 seconds', (t) => {
  const output = { type: 'user', toolUseResult: { stdout: '' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'const value = compute(input);\n'.repeat(650) }] } };
  const talk = 'Проверил кнопку, the loading state works as expected. '.repeat(40);
  const lines = Array.from({ length: 900 }, (_, n) => [human(`${n} ${talk}`), assistant(talk), bash(`npm test -- ${n}`), edit(join(app, `src/${n}.ts`)), output]).flat();
  const file = makeSession({ id: ID, cwd: app, lines });
  assert.ok(statSync(file).size > 20_000_000);
  const times: number[] = [];
  while (times.length < 3 && !(times.at(-1)! < 2000)) {
    rmSync(join(store(), 'state.json'), { force: true });
    const start = performance.now();
    assert.equal(importAll().imported, 1);
    times.push(Math.round(performance.now() - start));
  }
  t.diagnostic(`${statSync(file).size} bytes: ${times.join(', ')} ms`);
  assert.ok(times.at(-1)! < 2000, `${times.join(', ')} ms`);
  assert.equal(onlyCard().messages, 1800);
});
