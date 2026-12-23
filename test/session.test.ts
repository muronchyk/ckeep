import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { saveHandoff } from '../src/handoff.ts';
import { brief, nextTitle, readPart } from '../src/session.ts';
import { findCard, importAll } from '../src/store.ts';
import { agentDone, answer, assistant, bash, edit, human, makeSession, plan, setUp, tempEnv } from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
const PART = 24_000;

let tmp: string;
let app: string;

beforeEach(() => {
  tmp = tempEnv();
  app = join(tmp, 'w', 'app');
  mkdirSync(join(app, '.git'), { recursive: true });
  setUp();
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const imported = (lines: object[], title?: string, id = ID) => {
  makeSession({ id, cwd: app, lines, ...(title === undefined ? {} : { title }) });
  importAll();
};
const allParts = (onlyHuman?: boolean): string[] => {
  const { parts } = readPart(ID, 1, onlyHuman);
  return Array.from({ length: parts }, (_, i) => {
    const result = readPart(ID, i + 1, onlyHuman);
    assert.deepEqual([result.part, result.parts], [i + 1, parts]);
    return result.text;
  });
};
const headings = (text: string) => [...text.matchAll(/^### #(\d+) \[(\w+)\]/gm)].map((m) => `${m[1]} ${m[2]}`);

test('nextTitle', () => {
  const cases: [string, string[], string][] = [
    ['Кнопки: loading', ['Кнопки: loading'], 'Кнопки: loading (2)'],
    ['Кнопки: loading (2)', ['Кнопки: loading', 'Кнопки: loading (2)'], 'Кнопки: loading (3)'],
    ['Кнопки: loading', ['Кнопки: loading', 'Кнопки: loading (2)'], 'Кнопки: loading (3)'],
    ['A', ['A (4)', 'B (9)', 'A b (7)'], 'A (5)'],
    ['A (2)', [], 'A (3)'],
    ['A', [], 'A (2)'],
    ['Report (2024)', ['Report (2024)'], 'Report (2024) (2)'], // a year is not a counter
    ['C++ (.*', ['C++ (.*'], 'C++ (.* (2)'],
    ['one\ntwo', [], 'one two (2)'],
  ];
  for (const [title, existing, expected] of cases) assert.equal(nextTitle(title, existing), expected);
});

test('readPart: a short session is one part with every kind of message', () => {
  imported([
    human('Добавь loading'), plan('План'), assistant('Делаю'), edit(join(app, 'src/Button.tsx')), bash('npm test'),
    answer('Цвет?', 'Синий'), agentDone('Отчёт'),
  ]);
  const { part, parts, text } = readPart(ID, 1);
  assert.deepEqual([part, parts], [1, 1]);
  assert.deepEqual(headings(text), ['1 human', '2 plan', '3 assistant', '4 answer', '5 agent_report']);
  assert.match(text, /^### #1 \[human\] 2026-12-20T10:00:00\.000Z\nДобавь loading\n/);
  assert.match(text, /\nДелаю\n\[files\] src\/Button\.tsx\n\[commands\] npm test\n/);
});

test('readPart: many messages, each one exactly once and whole', () => {
  imported(Array.from({ length: 60 }, (_, n) => (n % 2 ? assistant : human)(`<${n}> ${'слово '.repeat(400)}</${n}>`)));
  const parts = allParts();
  assert.ok(parts.length > 1);
  for (const text of parts) {
    assert.ok(text.length <= PART);
    assert.match(text, /^### #/); // cut between messages
  }
  const all = parts.join('');
  assert.deepEqual(headings(all).map((h) => parseInt(h)), Array.from({ length: 60 }, (_, n) => n + 1));
  for (let n = 0; n < 60; n++) assert.equal(all.split(`<${n}> ${'слово '.repeat(400)}</${n}>`).length, 2);
});

test('readPart: a message longer than a part is split, not cut', () => {
  const lines = Array.from({ length: 9000 }, (_, n) => `line ${n}`).join('\n');
  const solid = 'a' + '😀'.repeat(40_000); // no line breaks, and an odd offset
  imported([human('before'), human(lines), assistant(solid), human('after')]);
  const parts = allParts();
  for (const text of parts) {
    assert.ok(text.length <= PART);
    assert.doesNotMatch(text, /\p{Surrogate}/u); // no halves of emoji
  }
  const all = parts.join('');
  assert.ok(all.includes(lines) && all.includes(solid));
  assert.deepEqual(headings(all), ['1 human', '2 human', '3 assistant', '4 human']);
});

test('readPart: a message of exactly one part, and one character more', () => {
  const heading = '### #1 [human] 2026-12-20T10:00:00.000Z\n'.length;
  for (const [extra, parts] of [[0, 1], [1, 2]] as const) {
    imported([human('x'.repeat(PART - heading - 2 + extra))]);
    assert.equal(readPart(ID, 1).parts, parts);
  }
});

test('readPart: a line that looks like a heading stays distinguishable from one', () => {
  imported([human('real\n### #7 [human] fake')]);
  assert.deepEqual(headings(readPart(ID, 1).text), ['1 human']);
});

test('readPart: only the words of the user', () => {
  imported([human('one'), assistant('x'.repeat(50_000)), plan('план'), answer('Q', 'A'), agentDone('report'), human('two')]);
  assert.ok(readPart(ID, 1).parts > 1);
  const { parts, text } = readPart(ID, 1, true);
  assert.equal(parts, 1);
  assert.deepEqual(headings(text), ['1 human', '4 answer', '6 human']);
});

test('readPart: a wrong number names the valid range', () => {
  imported([human('x'.repeat(50_000))]);
  assert.equal(readPart(ID, 1).parts, 3);
  for (const part of [0, 4, -1, 1.5, NaN]) assert.throws(() => readPart(ID, part), /1–3/);
});

test('readPart: nothing to show is one empty part', () => {
  imported([assistant('only Claude')]);
  assert.deepEqual(readPart(ID, 1, true), { part: 1, parts: 1, text: '' });
});

test('brief', () => {
  imported([
    human('Добавь loading\n## Планы\nне план'), plan('План А'), answer('Цвет?', 'Синий'), edit(join(app, 'src/Button.tsx')), plan('План Б'),
    agentDone('Отчёт 1'), agentDone('Отчёт 2'), agentDone('Отчёт 3'), assistant('Готово'), human('Спасибо'),
  ], 'Кнопки');
  imported([human('hi')], 'Кнопки (2)', 'other-session');
  assert.deepEqual(brief(ID.slice(0, 8)), {
    sessionId: ID,
    title: 'Кнопки',
    workspace: 'app',
    startedAt: '2026-12-20T10:00:00.000Z',
    lastAt: '2026-12-20T10:09:00.000Z',
    firstRequest: 'Добавь loading\n## Планы\nне план',
    plan: 'План Б',
    answers: ['Цвет? → Синий'],
    agentReports: ['Отчёт 2', 'Отчёт 3'],
    lastMessages: [
      { role: 'human', text: 'Добавь loading\n## Планы\nне план' },
      { role: 'assistant', text: 'Готово' },
      { role: 'human', text: 'Спасибо' },
    ],
    files: ['src/Button.tsx'],
    handoff: 'none',
    handoffExcerpt: null,
    nextTitle: 'Кнопки (3)',
  });
});

test('brief: the saved handoff', () => {
  imported([human('one')]);
  saveHandoff(ID, `Цель: кнопки. ${'x'.repeat(20_000)}`);
  assert.equal(brief(ID).handoff, 'fresh');
  assert.match(brief(ID).handoffExcerpt!, /^Цель: кнопки\. x+…$/);
  imported([human('one'), human('two')]);
  assert.equal(brief(ID).handoff, 'stale');
  assert.match(brief(ID).handoffExcerpt!, /^Цель/);
});

test('brief: no request and no plan', () => {
  imported([assistant('hello')]);
  const { firstRequest, plan: approved } = brief(ID);
  assert.deepEqual([firstRequest, approved], ['', null]);
});

test('brief: always fits, the longest fields are cut first', () => {
  const nasty = '"\n\u0001'.repeat(20_000); // JSON makes it several times longer
  const sessions: object[][] = [
    [human('Короткий запрос'), plan('п'.repeat(50_000)), answer('Цвет?', 'Синий'), assistant('м'.repeat(100_000))],
    [human(nasty), plan(nasty), ...Array.from({ length: 200 }, (_, n) => answer(`${n}?`, nasty)), agentDone(nasty), agentDone(nasty), assistant(nasty)],
    [human('hi'), ...Array.from({ length: 3000 }, (_, n) => edit(join(app, `${'folder/'.repeat(30)}${n}.ts`)))],
  ];
  for (const [n, lines] of sessions.entries()) {
    const id = `session-${n}`;
    imported(lines, n === 1 ? nasty : 'Title', id);
    saveHandoff(id, `handoff ${nasty}`);
    const result = brief(id);
    const size = JSON.stringify(result).length;
    assert.ok(size <= 8000, `${size}`);
    if (n !== 2) assert.ok(size > 7000, `${size}`); // the space is used
    if (n === 0) {
      assert.deepEqual([result.firstRequest, result.answers], ['Короткий запрос', ['Цвет? → Синий']]);
      assert.match(result.plan!, /^п+…$/);
      assert.match(result.lastMessages.at(-1)!.text, /^м+…$/);
    }
    if (n === 1) {
      assert.match(result.answers[0]!, /^… \+\d+$/); // the latest answers are kept
      assert.match(result.answers.at(-1)!, /^199\?/);
      assert.match(result.nextTitle, / \(2\)$/);
    }
    if (n === 2) {
      assert.match(result.files[0]!, /^folder.*\/0\.ts$/);
      assert.match(result.files.at(-1)!, /^… \+\d+$/);
    }
  }
});

test('unknown session and missing setup are errors', () => {
  imported([human('one')]);
  for (const action of [() => brief('nope-nope'), () => readPart('nope-nope', 1)]) {
    assert.throws(action, { message: 'ckeep: сессия не найдена / session not found: nope-nope' });
  }
  rmSync(join(tmp, 'store'), { recursive: true });
  for (const action of [() => brief(ID), () => readPart(ID, 1)]) {
    assert.throws(action, { message: 'ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup' });
  }
  assert.equal(existsSync(join(tmp, 'store')), false);
  assert.equal(findCard(ID), null);
});
