import { resolve } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { errorLine, problems } from './cli.ts';
import { loadConfig, saveConfig, type Config } from './config.ts';
import { handoffPart, saveHandoff } from './handoff.ts';
import { forget, setup, status } from './manage.ts';
import { findByName, recent, resolveWorkspace, search, type Hit, type Scope } from './search.ts';
import { brief, readPart, requireCard, requireConfig } from './session.ts';
import { cut, importAll, type ImportResult } from './store.ts';
import { workspaceOf } from './workspace.ts';

const VERSION = '0.1.0';
const INSTRUCTIONS =
  'Local archive of past Claude Code sessions. Use only through the ckeep skills: when the user refers to earlier work, or once at the start of a code-changing task.';
const LIMITS = { named: 10, related: 3, files: 15, warnings: 5, warning: 400 };

/** Resolves with the exit code when the client closes the connection. */
export async function runMcp(): Promise<number> {
  console.log = console.info = console.debug = console.error; // stdout is only for the protocol
  // Not McpServer: it reports wrong arguments in its own words, on several lines
  const server = new Server({ name: 'ckeep', version: VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [...TOOLS].map(([name, tool]) => ({ name, ...tool.about })) }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => call(params.name, params.arguments));

  const closed = new Promise<void>((done) => {
    server.onclose = done;
    process.stdin.once('end', done).once('close', done);
    process.stdout.on('error', () => done());
  });
  await server.connect(new StdioServerTransport());
  await closed;
  await server.close();
  return 0;
}

function call(name: string, args: unknown): CallToolResult {
  try {
    const tool = TOOLS.get(name);
    if (!tool) throw new Error(`ckeep: нет такого инструмента / unknown tool: ${name}`);
    return { content: [{ type: 'text', text: JSON.stringify(tool.run(args ?? {})) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: errorLine(e) }], isError: true };
  }
}

// ---------------------------------------------------------------- tools

interface RegisteredTool {
  about: Omit<Tool, 'name'>;
  run: (args: unknown) => object;
}

const TOOLS = new Map<string, RegisteredTool>();

function tool<S extends z.ZodObject>(name: string, description: string, input: S, run: (args: z.infer<S>) => object): void {
  const inputSchema = z.toJSONSchema(input) as Tool['inputSchema'];
  TOOLS.set(name, {
    about: { description, inputSchema },
    run: (args) => {
      const parsed = input.safeParse(args);
      if (parsed.success) return run(parsed.data);
      const wrong = parsed.error.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(': '));
      throw new Error(`ckeep: неверные параметры / invalid arguments: ${wrong.join('; ')}`);
    },
  });
}

/** A tool that does nothing until ckeep is set up. */
function toolAfterSetup<S extends z.ZodObject>(name: string, description: string, input: S, run: (args: z.infer<S>) => object): void {
  tool(name, description, input, (args) => (loadConfig() ? run(args) : { setup: false }));
}

const sessionId = z.string().describe('Full session id, or its first 8 or more characters.');
const currentSession = z.string().optional().describe('Full id of the current session; it is left out of the results.');
const partNumber = z.number().int().min(1);

tool(
  'setup',
  'Creates the local archive, registers the project folder as a workspace and imports all past sessions. If ckeep is already set up, imports what is new and returns the current totals.',
  z.strictObject({
    name: z.string().optional().describe('Workspace name. Only if the user gave one; by default it is the name of the project folder.'),
  }),
  ({ name }) => {
    const { result, ...done } = setup(projectDir(), name);
    const { sessions, workspaces, store } = status();
    return { ...done, sessions, workspaces: workspaces.length, store, warnings: warnings(result) };
  },
);

toolAfterSetup(
  'find_sessions',
  'Finds past sessions of the current workspace by title or by words, best matches first. Without name and words it returns the latest sessions.',
  z.strictObject({
    words: z.array(z.string()).optional()
      .describe('Up to 12 beginnings of words without endings, with synonyms in Russian and English. A session matches if it has at least one of them.'),
    name: z.string().optional().describe('Session title or a part of it, or a session id. If given, words, since and until are ignored.'),
    workspace: z.string().optional()
      .describe('Another workspace, by name or path, or "*" for all of them. Only if the user asked for it; by default the current workspace.'),
    since: z.string().optional().describe('Only sessions last active on or after this date: YYYY-MM-DD (local day) or an ISO date and time.'),
    until: z.string().optional().describe('Only sessions last active on or before this date: YYYY-MM-DD (local day) or an ISO date and time.'),
    current_session: currentSession,
  }),
  (args) => {
    const result = importAll();
    const current = currentWorkspace();
    const found = chooseWorkspace(args.workspace, current);
    if ('candidates' in found) return found;

    const { workspace } = found;
    const options = { scope: scopeOf(workspace), exclude: realId(args.current_session), since: args.since, until: args.until };
    const name = args.name?.trim();
    const words = args.words?.filter((w) => w.trim()) ?? [];
    const hits = name
      ? findByName({ ...options, name }).slice(0, LIMITS.named)
      : words.length ? search({ ...options, words }) : recent(options);
    return { workspace, hits: hits.map(shorten), warnings: warnings(result) };
  },
);

toolAfterSetup(
  'check_related',
  'Checks whether past sessions of the current workspace already dealt with the same topic or changed the same files. Returns at most 3 sessions.',
  z.strictObject({
    words: z.array(z.string()).describe('Up to 12 beginnings of words about the task, in Russian and English. May be empty.'),
    files: z.array(z.string()).describe('Absolute paths of the files that are going to be changed. May be empty.'),
    current_session: currentSession,
  }),
  ({ words, files, current_session }) => {
    if (!requireConfig().autoCheck) return { enabled: false };
    const result = importAll();
    const scope = { workspace: currentWorkspace() };
    const hits = search({ words, files, scope, exclude: realId(current_session), limit: LIMITS.related });
    return { enabled: true, hits: hits.map(shorten), ...problemsOf(result) };
  },
);

toolAfterSetup(
  'session_brief',
  'Returns the main facts about one session: the first request, the approved plan, answers of the user, changed files, the last messages and an excerpt of the saved handoff.',
  z.strictObject({ session_id: sessionId }),
  ({ session_id }) => {
    const result = importAll();
    return { ...brief(session_id), ...problemsOf(result) };
  },
);

toolAfterSetup(
  'get_handoff',
  'Returns the saved handoff of a session: state "fresh", "stale" (with the messages added since, or added: null if there are too many of them) or "none". If truncated is true, request the next parts up to body_parts; the added messages come with the last one.',
  z.strictObject({
    session_id: sessionId,
    part: partNumber.optional().describe('Part of a long handoff, starting from 1. The default is 1.'),
  }),
  ({ session_id, part }) => {
    const result = importAll();
    return { ...handoffPart(session_id, part), ...problemsOf(result) };
  },
);

toolAfterSetup(
  'read_session',
  'Returns one part of the full conversation of a session, at most 24,000 characters, and the number of parts.',
  z.strictObject({
    session_id: sessionId,
    part: partNumber.describe('Part number, starting from 1.'),
    only_human: z.boolean().optional().describe('Only the messages and answers of the user. They are divided into parts of their own.'),
  }),
  ({ session_id, part, only_human }) => readPart(session_id, part, only_human),
);

toolAfterSetup(
  'save_handoff',
  'Saves a handoff text for a session, replacing the previous one.',
  z.strictObject({ session_id: sessionId, body: z.string().describe('The handoff, in Markdown.') }),
  ({ session_id, body }) => {
    const result = importAll();
    const { id, title } = requireCard(session_id);
    saveHandoff(id, body);
    return { saved: true, title, ...problemsOf(result) };
  },
);

toolAfterSetup(
  'forget_session',
  'Permanently deletes a session from the archive and never imports it again. Without confirm: true it only returns what would be deleted.',
  z.strictObject({
    session_id: sessionId,
    confirm: z.boolean().optional().describe('true deletes the session. Only after the user has confirmed the deletion.'),
  }),
  ({ session_id, confirm }) => {
    const result = importAll();
    const { id, title, messages } = requireCard(session_id);
    const answer = confirm ? { deleted: forget(id) } : { will_delete: { title, messages } };
    return { ...answer, ...problemsOf(result) };
  },
);

// ---------------------------------------------------------------- workspaces

const projectDir = (): string => resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());

/** A new workspace is saved at once. */
function currentWorkspace(): string {
  const config = requireConfig();
  const { name, added } = workspaceOf(config, projectDir());
  if (added) saveConfig(config);
  return name;
}

function chooseWorkspace(given: string | undefined, current: string): { workspace: string } | { candidates: string[] } {
  const wanted = given?.trim();
  if (!wanted) return { workspace: current };
  if (wanted === '*') return { workspace: wanted };
  const config: Config = requireConfig();
  const found = resolveWorkspace(config, /^\.\.?(?:[\\/]|$)/.test(wanted) ? resolve(projectDir(), wanted) : wanted);
  if ('workspace' in found || found.candidates.length) return found;
  return { candidates: config.workspaces.map((w) => w.name) };
}

const scopeOf = (workspace: string): Scope => (workspace === '*' ? { all: true } : { workspace });

// ---------------------------------------------------------------- helpers

/** Claude Code may leave the variable as it is if it does not know the id. */
function realId(given: string | undefined): string | undefined {
  const id = given?.trim();
  return id && id !== '${CLAUDE_SESSION_ID}' ? id : undefined;
}

const shorten = (hit: Hit): Hit & { files_more: number } => ({
  ...hit,
  files: hit.files.slice(0, LIMITS.files),
  files_more: Math.max(0, hit.files.length - LIMITS.files),
});

function warnings(result: ImportResult): string[] {
  const lines = problems(result).map((line) => cut(line, LIMITS.warning));
  const more = lines.length - LIMITS.warnings;
  if (more <= 0) return lines;
  return [...lines.slice(0, LIMITS.warnings), `ckeep: ещё ошибок импорта: ${more}, все: ckeep import / more import errors: ${more}, all: ckeep import`];
}

/** For the tools whose answer has `warnings` only when there is something to report. */
function problemsOf(result: ImportResult): { warnings?: string[] } {
  const lines = warnings(result);
  return lines.length ? { warnings: lines } : {};
}
