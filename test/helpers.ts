import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Creates a temporary folder and points HOME and all ckeep paths into it. The caller deletes the folder. */
export function tempEnv(): string {
  const tmp = mkdtempSync(join(tmpdir(), 'ckeep-test-'));
  process.env.HOME = join(tmp, 'home');
  process.env.CKEEP_HOME = join(tmp, 'store');
  process.env.CKEEP_PROJECTS_DIR = join(tmp, 'projects');
  delete process.env.CLAUDE_CONFIG_DIR;
  return tmp;
}

/** Marks ckeep as set up, with default settings. */
export function setUp(): void {
  const store = testDir('CKEEP_HOME');
  mkdirSync(store, { recursive: true, mode: 0o700 });
  writeFileSync(join(store, 'config.json'), '{}', { mode: 0o600 });
}

/**
 * Writes an invented transcript and returns its path. Line n gets the uuid `<id>-<n>` and the time 10:00 plus n minutes,
 * so writing the same session again with more lines keeps the old ones. Fields set in a line win over the generated ones.
 */
export function makeSession(o: { id: string; cwd: string; title?: string; lines: object[] }): string {
  const common = { cwd: o.cwd, sessionId: o.id };
  const lines: object[] = o.lines.map((line, n) => ({ ...common, uuid: `${o.id}-${n}`, timestamp: time(n), ...line }));
  if (o.title !== undefined) {
    lines.unshift({ ...common, uuid: `${o.id}-title`, timestamp: time(0), type: 'custom-title', customTitle: o.title });
  }
  const dir = join(testDir('CKEEP_PROJECTS_DIR'), o.cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${o.id}.jsonl`);
  writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  return file;
}

export const human = (text: string): object => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text } });

export const assistant = (text: string): object => fromClaude({ type: 'text', text });

/** The id is needed only to pair the edit with a toolError. */
export const edit = (path: string, toolUseId = `toolu_${path}`): object =>
  fromClaude({ type: 'tool_use', id: toolUseId, name: 'Edit', input: { file_path: path, old_string: 'a', new_string: 'b' } });

export const bash = (command: string, toolUseId = `toolu_${command}`): object =>
  fromClaude({ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command } });

export const toolError = (toolUseId: string): object =>
  toolResult('Error: failed', { type: 'tool_result', tool_use_id: toolUseId, content: 'failed', is_error: true });

export const answer = (question: string, reply: string): object =>
  toolResult({ questions: [{ question }], answers: { [question]: reply } });

export const plan = (text: string): object => toolResult({ plan: text });

export const agentDone = (text: string): object =>
  toolResult({ status: 'completed', agentId: 'agent-1', content: [{ type: 'text', text }] });

export const handback = (text: string): object => ({
  type: 'user',
  isMeta: true,
  origin: { kind: 'peer', handback: true, handbackReportText: text },
  message: { role: 'user', content: 'A subagent has finished.' },
});

export const notification = (result: string): object => ({
  type: 'user',
  origin: { kind: 'task-notification' },
  message: { role: 'user', content: `<task-notification>\n<status>completed</status>\n<result>${result}</result>\n</task-notification>` },
});

const fromClaude = (block: object) => ({ type: 'assistant', message: { role: 'assistant', content: [block] } });

const toolResult = (toolUseResult: unknown, block: object = { type: 'tool_result', tool_use_id: 'toolu_1', content: 'tool output' }) => ({
  type: 'user',
  toolUseResult,
  message: { role: 'user', content: [block] },
});

const time = (minute: number) => new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString();

/** Without this check a test that forgot tempEnv() would write to the real folders. */
function testDir(name: 'CKEEP_HOME' | 'CKEEP_PROJECTS_DIR'): string {
  const dir = process.env[name];
  if (!dir) throw new Error(`${name} is not set: call tempEnv() first`);
  return dir;
}
