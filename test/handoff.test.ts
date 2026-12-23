import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { getHandoff, saveHandoff } from '../src/handoff.ts';
import { readPart } from '../src/session.ts';
import { findCard, importAll } from '../src/store.ts';
import { assistant, human, makeSession, setUp, tempEnv } from './helpers.ts';

const ID = 'ab12cd34-0000-4000-8000-000000000001';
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

const imported = (...lines: object[]) => {
  makeSession({ id: ID, cwd: app, lines });
  importAll();
};
const file = () => findCard(ID)!.path.replace(/\.md$/, '.handoff.md');

test('nothing saved: the number of parts to read', () => {
  imported(human('x'.repeat(50_000)));
  assert.deepEqual(getHandoff(ID), { state: 'none', parts: 3 });
});

test('the saved file', () => {
  imported(human('one'), assistant('two'));
  const before = new Date().toISOString();
  saveHandoff(ID, '\n# Цель\n\n---\nid: 1\n---\nконец\n\n');
  const [, savedAt, rest] = /^---\nsaved_at: "(.*)"\n([^]*)$/.exec(readFileSync(file(), 'utf8'))!;
  assert.ok(savedAt! >= before && savedAt! <= new Date().toISOString());
  assert.equal(rest, `messages: 2\nlast_human_uuid: "${ID}-0"\n---\n# Цель\n\n---\nid: 1\n---\nконец\n`);
  assert.equal(statSync(file()).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(file())).filter((f) => f.endsWith('.tmp')), []);
  assert.equal(findCard(ID)!.hasHandoff, true);
  assert.deepEqual(getHandoff(ID), { state: 'fresh', body: '# Цель\n\n---\nid: 1\n---\nконец' });
});

test('a new handoff replaces the old one', () => {
  imported(human('one'));
  saveHandoff(ID, 'first');
  saveHandoff(ID, 'second');
  assert.deepEqual(getHandoff(ID), { state: 'fresh', body: 'second' });
});

test('replies of Claude alone do not make it stale', () => {
  imported(human('one'));
  saveHandoff(ID, 'body');
  imported(human('one'), assistant('saved'));
  assert.equal(getHandoff(ID).state, 'fresh');
});

test('new messages of the user make it stale, short ones are added', () => {
  imported(human('one'), assistant('two'));
  saveHandoff(ID, 'body');
  imported(human('one'), assistant('two'), assistant('three'), human('four'));
  const handoff = getHandoff(ID);
  assert.ok(handoff.state === 'stale');
  assert.deepEqual([handoff.body, handoff.parts], ['body', 1]);
  assert.match(handoff.added!, /^### #3 \[assistant\] \S+\nthree\n\n### #4 \[human\] \S+\nfour\s*$/);
  assert.ok(readPart(ID, 1).text.includes(handoff.added!));
});

test('too many new messages: read the session again', () => {
  imported(human('one'));
  saveHandoff(ID, 'body');
  imported(human('one'), ...Array.from({ length: 10 }, () => human('x'.repeat(3000))));
  assert.deepEqual(getHandoff(ID), { state: 'stale', body: 'body', added: null, parts: 2 });
});

test('a file written by hand is used, but what came after it is unknown', () => {
  imported(human('one'));
  for (const text of ['my notes', '---\nmessages: many\n---\nmy notes', '---\n---\n']) {
    writeFileSync(file(), text);
    assert.deepEqual(getHandoff(ID), { state: 'stale', body: text.trim(), added: null, parts: 1 });
  }
});

test('secrets are masked, an empty text is refused', () => {
  imported(human('one'));
  for (const body of ['', ' \n\t']) assert.throws(() => saveHandoff(ID, body), /handoff пуст.* \/ .*empty/);
  assert.equal(existsSync(file()), false);
  saveHandoff(ID, `token ${SECRET}`);
  assert.equal(readFileSync(file(), 'utf8').includes(SECRET.slice(0, 8)), false);
  assert.match(readFileSync(file(), 'utf8'), /\[secret:github\]/);
});

test('unknown session and missing setup are errors', () => {
  for (const action of [() => getHandoff('nope-nope'), () => saveHandoff('nope-nope', 'x')]) {
    assert.throws(action, { message: 'ckeep: сессия не найдена / session not found: nope-nope' });
  }
  rmSync(join(tmp, 'store'), { recursive: true });
  for (const action of [() => getHandoff(ID), () => saveHandoff(ID, 'x')]) {
    assert.throws(action, { message: 'ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup' });
  }
  assert.equal(existsSync(join(tmp, 'store')), false);
});
