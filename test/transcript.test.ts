import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { parseLine } from '../src/transcript.ts';
import type { Event } from '../src/transcript.ts';
import {
  agentDone, answer, assistant, bash, edit, handback, human, makeSession, notification, plan, setUp, tempEnv, toolError,
} from './helpers.ts';

let tmp: string;
beforeEach(() => {
  tmp = tempEnv();
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const ts = '2026-12-20T14:03:11.000Z';
const parse = (line: object): Event[] => parseLine(JSON.stringify({ uuid: 'u1', timestamp: ts, ...line }));
/** Everything except the `line` event, which has its own tests. */
const events = (line: object): Event[] => parse(line).filter((e) => e.kind !== 'line');
const message = (role: string, text: string) => ({ kind: 'message', uuid: 'u1', role, ts, text });

const user = (content: unknown, extra: object = {}) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const claude = (...content: unknown[]) => ({ type: 'assistant', message: { role: 'assistant', content } });
const text = (t: string) => ({ type: 'text', text: t });
const output = (extra: object = {}) => ({ type: 'tool_result', tool_use_id: 't1', content: [text('tool output')], ...extra });

// --- Rows of the format table ---

test('line: every user and assistant line gives uuid, time and folder', () => {
  const line = { kind: 'line', uuid: 'u1', ts, cwd: '/w/app' };
  assert.deepEqual(parse({ ...human('hi'), cwd: '/w/app' }), [line, message('human', 'hi')]);
  assert.deepEqual(parse({ ...assistant('hello'), cwd: '/w/app' }), [line, message('assistant', 'hello')]);
  assert.deepEqual(parse({ ...user([output()]), cwd: '/w/app' }), [line]);
  assert.deepEqual(parse({ ...human('hi'), isMeta: true, cwd: '/w/app' }), [line]);
});

test('line: without a folder there is no cwd key', () => {
  assert.deepEqual(parse(user([output()])), [{ kind: 'line', uuid: 'u1', ts }]);
});

test('titles: custom and ai', () => {
  assert.deepEqual(parse({ type: 'custom-title', customTitle: 'Buttons' }), [{ kind: 'title', title: 'Buttons', source: 'custom' }]);
  assert.deepEqual(parse({ type: 'ai-title', aiTitle: 'Fix buttons' }), [{ kind: 'title', title: 'Fix buttons', source: 'ai' }]);
  assert.deepEqual(parse({ type: 'custom-title', customTitle: ' ' }), []);
  assert.deepEqual(parse({ type: 'ai-title' }), []);
});

test('human message: a string or an array of blocks', () => {
  assert.deepEqual(events(human('Почини кнопку')), [message('human', 'Почини кнопку')]);
  assert.deepEqual(events(user([text('one'), text('two')], { origin: { kind: 'human' } })), [message('human', 'one\n\ntwo')]);
});

test('human message: isMeta is skipped', () => {
  assert.deepEqual(events({ ...human('service text'), isMeta: true }), []);
});

test('assistant message: text blocks only, thinking is skipped', () => {
  assert.deepEqual(events(claude({ type: 'thinking', thinking: 'secret thoughts' }, text('one'), text('two'))), [
    message('assistant', 'one\n\ntwo'),
  ]);
  assert.deepEqual(events(claude({ type: 'thinking', thinking: 'secret thoughts' })), []);
});

test('assistant message comes before the edits and commands of the same line', () => {
  const line = claude({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }, text('Running tests'));
  assert.deepEqual(events(line).map((e) => e.kind), ['message', 'command']);
});

test('tool output gives no message', () => {
  assert.deepEqual(events(user([output()])), []);
  assert.deepEqual(events(user([output()], { toolUseResult: 'tool output' })), []);
  assert.deepEqual(events(user([output()], { toolUseResult: { stdout: 'tool output' } })), []);
  assert.deepEqual(events(user([output(), text('added by the tool')])), []);
});

test('answers to questions: one message per question', () => {
  assert.deepEqual(events(answer('Which color?', 'Blue')), [message('answer', 'Which color? → Blue')]);
  const toolUseResult = { questions: [], answers: { 'Color?': 'Blue', 'Sizes?': ['S', 'M'], 'Empty?': '' } };
  assert.deepEqual(events(user([output()], { toolUseResult })), [message('answer', 'Color? → Blue'), message('answer', 'Sizes? → S, M')]);
});

test('approved plan', () => {
  assert.deepEqual(events(plan('1. Do it')), [message('plan', '1. Do it')]);
});

test('rejected plan gives no plan', () => {
  assert.deepEqual(events(user([output({ is_error: true })], { toolUseResult: { plan: '1. Do it' } })), [
    { kind: 'tool_error', toolUseId: 't1' },
  ]);
});

test('agent report 1: a completed agent, but not a launched one', () => {
  assert.deepEqual(events(agentDone('Found it')), [message('agent_report', 'Found it')]);
  const result = { agentId: 'a1', content: [text('Found it')] };
  assert.deepEqual(events(user([output()], { toolUseResult: { ...result, status: 'async_launched' } })), []);
  assert.deepEqual(events(user([output()], { toolUseResult: { status: 'completed', content: result.content } })), []);
});

test('agent report 2: a handback, although it is isMeta', () => {
  assert.deepEqual(events(handback('Report')), [message('agent_report', 'Report')]);
  const peer = (origin: object) => user('wrapper', { isMeta: true, origin: { kind: 'peer', ...origin } });
  assert.deepEqual(events(peer({ handback: { id: 1 }, body: 'Body' })), [message('agent_report', 'Body')]);
  assert.deepEqual(events(peer({ handback: true, handbackReportText: '', body: 'Body' })), [message('agent_report', 'Body')]);
  assert.deepEqual(events(peer({ body: 'Body' })), []);
});

test('a message from another agent is not a human message', () => {
  assert.deepEqual(events(user('hello', { origin: { kind: 'peer', body: 'hello' } })), []);
  assert.deepEqual(events(user('hello', { origin: { kind: 'something-new' } })), []);
});

test('agent report 3: the result of a task notification', () => {
  assert.deepEqual(events(notification('Done: 3 files')), [message('agent_report', 'Done: 3 files')]);
  assert.deepEqual(events(notification('use the </result> tag')), [message('agent_report', 'use the </result> tag')]);
  assert.deepEqual(events(notification('The report was delivered to you as a message.')), []);
  assert.deepEqual(events(user('<task-notification>no result</task-notification>', { origin: { kind: 'task-notification' } })), []);
});

test('agent report 3: several notifications in one line are separate reports', () => {
  const one = (result: string) => `<task-notification><result>${result}</result></task-notification>`;
  const content = [text(one('first') + one('report was delivered to you as a message')), text(one('second'))];
  assert.deepEqual(events(user(content, { origin: { kind: 'task-notification' } })), [
    message('agent_report', 'first'),
    message('agent_report', 'second'),
  ]);
});

test('changed files: Edit, Write and NotebookEdit', () => {
  const file = (path: string, toolUseId = 't1') => ({ kind: 'file', toolUseId, path, ts });
  const use = (name: string, input: object) => claude({ type: 'tool_use', id: 't1', name, input });
  assert.deepEqual(events(edit('/w/a.ts', 't9')), [file('/w/a.ts', 't9')]);
  assert.deepEqual(events(use('Write', { file_path: '/w/b.ts' })), [file('/w/b.ts')]);
  assert.deepEqual(events(use('NotebookEdit', { notebook_path: '/w/c.ipynb' })), [file('/w/c.ipynb')]);
  assert.deepEqual(events(use('Read', { file_path: '/w/a.ts' })), []);
});

test('a failed tool gives tool_error with the same id', () => {
  assert.deepEqual(events(toolError('t9')), [{ kind: 'tool_error', toolUseId: 't9' }]);
  assert.deepEqual(events(user([output({ is_error: false })])), []);
});

test('commands', () => {
  assert.deepEqual(events(bash('npm test', 't9')), [{ kind: 'command', toolUseId: 't9', command: 'npm test', ts }]);
});

test('subagent lines and compact summaries give only the line event', () => {
  const lines = [human('x'), assistant('x'), edit('/w/a.ts'), agentDone('x'), handback('x'), notification('x'), toolError('t1')];
  for (const flag of ['isSidechain', 'isCompactSummary']) {
    for (const line of lines) assert.deepEqual(parse({ ...line, [flag]: true }), [{ kind: 'line', uuid: 'u1', ts }]);
  }
});

test('images are skipped', () => {
  const image = { type: 'image', source: { type: 'base64', data: 'AAAA' } };
  assert.deepEqual(events(user([image, text('look')], { origin: { kind: 'human' } })), [message('human', 'look')]);
  assert.deepEqual(events(user([image], { origin: { kind: 'human' } })), []);
});

test('other line types give nothing', () => {
  assert.deepEqual(parseLine('{"type":"новый-тип"}'), []);
  assert.deepEqual(parse({ type: 'system', message: { content: 'x' } }), []);
  assert.deepEqual(parseLine('{}'), []);
  assert.deepEqual(parseLine(''), []);
});

test('broken lines', () => {
  const broken = [{ kind: 'broken' }];
  assert.deepEqual(parseLine('{"type":"user"'), broken);
  assert.deepEqual(parseLine('{"type":"user"}'), broken);
  assert.deepEqual(parseLine('{"type":"assistant","message":"text"}'), broken);
  for (const line of ['null', '[]', '5', '"text"']) assert.deepEqual(parseLine(line), broken, line);
});

// --- Cleaning of human text ---

test('cleaning: system-reminder is cut out', () => {
  assert.deepEqual(events(human('<system-reminder>a\nb</system-reminder>\nFix it<system-reminder>c</system-reminder>')), [
    message('human', 'Fix it'),
  ]);
  assert.deepEqual(events(human('<system-reminder>only this</system-reminder>')), []);
});

test('cleaning: an unclosed tag is ordinary text', () => {
  assert.deepEqual(events(human('What is <system-reminder> for?')), [message('human', 'What is <system-reminder> for?')]);
});

test('cleaning: a slash command becomes "/x y"', () => {
  const name = '<command-name>/review</command-name>';
  const label = '<command-message>review</command-message>';
  assert.deepEqual(events(human(`${name}\n${label}\n<command-args>src/a.ts</command-args>`)), [message('human', '/review src/a.ts')]);
  assert.deepEqual(events(human(`${label}\n${name}\n<command-args>src/a.ts</command-args>`)), [message('human', '/review src/a.ts')]);
  assert.deepEqual(events(human(`${name}\n${label}\n<command-args></command-args>`)), [message('human', '/review')]);
  assert.deepEqual(events(human(`${label}\n${name}`)), [message('human', '/review')]);
});

test('cleaning: $ in command arguments is kept as is', () => {
  assert.deepEqual(events(human("<command-name>/x</command-name><command-args>$& $1 $'</command-args>")), [message('human', "/x $& $1 $'")]);
});

test('cleaning: output of local commands is skipped', () => {
  assert.deepEqual(events(human('<local-command-stdout>Set model</local-command-stdout>')), []);
  assert.deepEqual(events(human('<local-command-stdout>cut off')), []);
});

test('cleaning: an interruption is skipped, but not a mention of it', () => {
  assert.deepEqual(events(human('[Request interrupted by user for tool use]')), []);
  assert.deepEqual(events(user([text('[Request interrupted by user]'), text('Do it differently')])), [message('human', 'Do it differently')]);
  assert.deepEqual(events(human('Why "[Request interrupted"?')), [message('human', 'Why "[Request interrupted"?')]);
});

test('a line without origin and tool_result is a human message, cleaned too', () => {
  assert.deepEqual(events(user('Fix it<system-reminder>x</system-reminder>')), [message('human', 'Fix it')]);
  assert.deepEqual(events(user([text('Fix it')])), [message('human', 'Fix it')]);
  assert.deepEqual(events(user('service text', { isMeta: true })), []);
});

test('assistant text is not cleaned', () => {
  const quote = 'The tag <system-reminder>x</system-reminder> is service text';
  assert.deepEqual(events(assistant(quote)), [message('assistant', quote)]);
});

test('cleaning: a shell command of the human becomes "!cmd", its output is removed', () => {
  const input = '<bash-input>echo $& $1</bash-input>';
  const result = '<bash-stdout>out\nput</bash-stdout><bash-stderr>warning</bash-stderr>';
  assert.deepEqual(events(human(input)), [message('human', '!echo $& $1')]);
  assert.deepEqual(events(human(`${input}\n${result}`)), [message('human', '!echo $& $1')]);
  assert.deepEqual(events(user([text(input), text(result)])), [message('human', '!echo $& $1')]);
  assert.deepEqual(events(human(result)), []);
  assert.deepEqual(events(human('<bash-stdout></bash-stdout><bash-stderr></bash-stderr>')), []);
  assert.deepEqual(events(human('<bash-stdout>cut off')), []);
  assert.deepEqual(events(human('<bash-stderr>cut off')), []);
  assert.deepEqual(events(human('<bash-input> </bash-input>')), []);
});

test('cleaning: errors of local commands are skipped', () => {
  assert.deepEqual(events(human('<local-command-stderr>Failed</local-command-stderr>')), []);
  assert.deepEqual(events(human('<local-command-stderr>cut off')), []);
  assert.deepEqual(events(human('<local-command-stderr>Failed</local-command-stderr>\nTry again')), [message('human', 'Try again')]);
});

test('app events and messages of agents are not human messages', () => {
  const tags = [
    'side-sessions-event', 'ci-monitor-event', 'task-notification', 'system-notification',
    'agent-message', 'cross-session-message', 'teammate-message', 'channel-message',
  ];
  for (const tag of tags) {
    for (const t of [`<${tag}>x</${tag}>`, `\n <${tag} id="1">\nx\n</${tag}>\nmore`, `<${tag}>cut off`, `<system-reminder>x</system-reminder><${tag}>x`]) {
      assert.deepEqual(events(human(t)), [], t);
      assert.deepEqual(events(user(t)), [], t);
      assert.deepEqual(events(user([text(t), text('Fix it')])), [message('human', 'Fix it')], t);
    }
    assert.deepEqual(events(human(`What is <${tag}>?`)), [message('human', `What is <${tag}>?`)]);
    assert.deepEqual(events(human(`<${tag}-list> is my tag`)), [message('human', `<${tag}-list> is my tag`)]);
  }
});

test('cleaning: context added by the app, the editor and hooks is removed', () => {
  for (const tag of ['ide_opened_file', 'ide_selection', 'user-prompt-submit-hook']) {
    assert.deepEqual(events(human(`<${tag}>a\nb</${tag}>\nFix it`)), [message('human', 'Fix it')]);
    assert.deepEqual(events(human(`Fix it\n<${tag} id="1">a</${tag}>`)), [message('human', 'Fix it')]);
    assert.deepEqual(events(human(`<${tag}>only this</${tag}>`)), []);
    assert.deepEqual(events(human(`<${tag}> unclosed`)), [message('human', `<${tag}> unclosed`)]);
  }
});

test('cleaning: context of the app interface is removed, also under names not seen yet', () => {
  const known = ['artifact-view-context', 'preview-annotation-context'];
  for (const tag of [...known, 'new-thing-view-context', 'pdf-annotation-context']) {
    assert.deepEqual(events(human(`<${tag} id="1">a\nb</${tag}>\nFix it`)), [message('human', 'Fix it')]);
    assert.deepEqual(events(human(`Fix <${tag}>a</${tag}>it<${tag}>b</${tag}>`)), [message('human', 'Fix it')]);
    assert.deepEqual(events(human(`<${tag}>only this</${tag}>`)), []);
    const unclosed = `<${tag} id="1"> unclosed`;
    assert.deepEqual(events(human(unclosed)), known.includes(tag) ? [] : [message('human', unclosed)]);
    assert.deepEqual(events(human(`Look: ${unclosed}`)), [message('human', `Look: ${unclosed}`)]);
  }
  // An unclosed element does not hide a closed one after it, and a closing tag of another name does not count
  assert.deepEqual(events(human('<a-view-context>x <b-view-context>y</b-view-context>')), [message('human', '<a-view-context>x')]);
  for (const t of ['<a-view-context>x</b-view-context>', '<view-context>x</view-context>', '<a-view-contexts>x</a-view-contexts>']) {
    assert.deepEqual(events(human(t)), [message('human', t)]);
  }
});

test('cleaning: wrappers are removed, their text stays', () => {
  for (const tag of ['pasted_content', 'user_memory_input']) {
    assert.deepEqual(events(human(`Look:\n<${tag} id="a1">\nline 1\n\nline 2\n</${tag} id="a1">\nFix it`)), [
      message('human', 'Look:\nline 1\n\nline 2\nFix it'),
    ]);
    assert.deepEqual(events(human(`<${tag}>one</${tag}> and <${tag}>two</${tag}>`)), [message('human', 'one and two')]);
    assert.deepEqual(events(human(`<${tag}> unclosed`)), [message('human', `<${tag}> unclosed`)]);
  }
});

test('cleaning: pasted text that starts like an app event is kept', () => {
  for (const pasted of ['<task-notification>x</task-notification>', '[Request interrupted by user]']) {
    assert.deepEqual(events(human(`<pasted_content>\n${pasted}\n</pasted_content>\nWhat is it?`)), [message('human', `${pasted}\nWhat is it?`)]);
  }
});

test('cleaning: unknown tags are ordinary text', () => {
  for (const t of ['<div class="a">x</div>', '<new-service-tag>x</new-service-tag> Fix it', '<bash-inputs>x</bash-inputs>', '<command-name>/x', '</bash-stdout> x', '<']) {
    assert.deepEqual(events(human(t)), [message('human', t)]);
  }
});

// --- Robustness ---

const tags = [
  'system-reminder', 'local-command-stdout', 'local-command-stderr', 'command-name', 'command-message', 'command-args',
  'bash-input', 'bash-stdout', 'bash-stderr', 'side-sessions-event', 'preview-annotation-context', 'artifact-view-context',
  'new-view-context', 'ide_opened_file', 'ide_selection', 'user-prompt-submit-hook', 'pasted_content', 'user_memory_input', 'result',
];
const allTags = `x${tags.map((tag) => `<${tag} a="1">x</${tag}>`).join('')}`;

test('malformed fields never throw and never give wrong types', () => {
  const junk = [null, true, 0, 7, '', 'text', [], [null], [[]], [5, 'x', { type: 'text', text: 5 }], {}, { type: 5 }, { a: null }];
  const samples = [
    human('x'), assistant('x'), edit('/w/a.ts'), bash('ls'), toolError('t1'), answer('Q', 'A'), plan('x'), agentDone('x'), handback('x'),
    notification('x'), user([text('x')]), human(allTags), user([text(allTags), text('x')]), { type: 'custom-title', customTitle: 'x' }, { type: 'ai-title', aiTitle: 'x' },
  ].map((line) => ({ uuid: 'u1', timestamp: ts, cwd: '/w', isMeta: false, isSidechain: false, toolUseResult: null, origin: null, ...line }));
  let checked = 0;
  for (const sample of samples) {
    for (const variant of variants(sample, junk)) {
      const line = JSON.stringify(variant);
      for (const event of parseLine(line)) {
        for (const [key, value] of Object.entries(event)) assert.equal(typeof value, 'string', `${key} in ${line}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 1000, String(checked));
});

/** The value with each nested part in turn replaced by every junk value or removed. */
function* variants(value: unknown, junk: unknown[]): Generator<unknown> {
  if (typeof value !== 'object' || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    const replaced = (v: unknown) => (Array.isArray(value) ? value.with(Number(key), v) : { ...value, [key]: v });
    yield replaced(undefined);
    for (const j of junk) yield replaced(j);
    for (const v of variants(child, junk)) yield replaced(v);
  }
}

test('truncated lines never throw', () => {
  const line = JSON.stringify(agentDone('Отчёт'));
  for (let i = 1; i < line.length; i++) assert.deepEqual(parseLine(line.slice(0, i)), [{ kind: 'broken' }]);
  assert.deepEqual(parseLine('['.repeat(1_000_000)), [{ kind: 'broken' }]);
});

test('any mix of tag pieces is parsed without errors and keeps the real text', () => {
  const pieces = tags.flatMap((tag) => [`<${tag}>`, `</${tag}>`, `<${tag} `, `<${tag}`, `</${tag}`]).concat('>', '<', '\n', '$&');
  let seed = 1;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n; // the same mixes in every run
  for (let i = 0; i < 5000; i++) {
    const mix = Array.from({ length: 1 + next(8) }, () => pieces[next(pieces.length)]).join('');
    const line = user([text(mix), text('Fix it')], { origin: { kind: 'human' } });
    const [event, ...others] = events(line);
    assert.ok(event?.kind === 'message' && event.text.endsWith('Fix it') && others.length === 0, mix);
  }
});

test('lines of 1 MB, including unclosed tags, are parsed fast', () => {
  const pieces = tags.flatMap((tag) => [`<${tag}>`, `<${tag} `, `<${tag}></${tag}>`, `<${tag}>x</${tag} `]);
  const long = ['x', ...pieces].map((s) => s.repeat(Math.ceil(1_000_000 / s.length)));
  long.push(Array.from({ length: 45_000 }, (_, i) => `<a${i}-view-context>`).join('')); // every name is different
  const start = performance.now();
  for (const t of long) for (const line of [human(t), assistant(t), notification(t)]) parse(line);
  const elapsed = performance.now() - start;
  assert.ok(elapsed / long.length < 200, `${elapsed} ms`); // three lines of 1 MB for each piece
  assert.deepEqual(events(human(long[0]!)), [message('human', long[0]!)]);
});

// --- Helpers ---

test('makeSession writes a transcript into the folder of its cwd', () => {
  const file = makeSession({ id: 'ab12cd34', cwd: '/w/my_app.x', title: 'Buttons', lines: [human('hi'), { ...assistant('hello'), uuid: 'own' }] });
  assert.equal(file, join(tmp, 'projects', '-w-my-app-x', 'ab12cd34.jsonl'));
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.pop(), '');
  for (const line of lines) {
    const { cwd, sessionId, uuid, timestamp } = JSON.parse(line);
    assert.deepEqual([cwd, sessionId, typeof uuid, typeof timestamp], ['/w/my_app.x', 'ab12cd34', 'string', 'string']);
  }
  const all = lines.flatMap(parseLine);
  assert.deepEqual(all.map((e) => e.kind), ['title', 'line', 'message', 'line', 'message']);
  assert.deepEqual(all.flatMap((e) => (e.kind === 'line' ? [e.uuid] : [])), ['ab12cd34-0', 'own']);
});

test('setUp creates default settings', () => {
  assert.equal(loadConfig(), null);
  setUp();
  assert.deepEqual(loadConfig(), { autoCheck: true, exclude: [], forgotten: [], workspaces: [] });
});
