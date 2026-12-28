import {
  chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmdirSync, rmSync, statSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { loadConfig, saveConfig, writeFileAtomic, type Config } from './config.ts';
import { mainPath, projectsDir, storeDir } from './paths.ts';
import { redact } from './text/redact.ts';
import { parseLine, type Role } from './transcript.ts';
import { relPath, workspaceOf } from './workspace.ts';

export interface Card {
  id: string;
  /** Without a title in the transcript: the first line of the first request, and `titleSource` is null. */
  title: string;
  titleSource: 'custom' | 'ai' | null;
  workspace: string;
  cwd: string;
  started: string;
  last: string;
  family: string;
  messages: number;
  lastHumanUuid: string | null;
  files: string[];
  /** Absolute path of the card. The log and the handoff lie next to it: `.log.md` and `.handoff.md` instead of `.md`. */
  path: string;
  hasHandoff: boolean;
}

export interface LogMessage {
  n: number;
  role: Role;
  ts: string;
  text: string;
  files: string[];
  commands: string[];
}

export interface ImportResult {
  setup: boolean;
  imported: number;
  unchanged: number;
  /** Sessions of excluded folders and forgotten sessions. */
  excluded: number;
  empty: number;
  /** Unreadable lines in the transcripts read this time. */
  broken: number;
  newWorkspaces: string[];
  failed: { path: string; error: string }[];
}

/**
 * Bump whenever the transcript parser, the redaction rules or the card or log format change:
 * then the next import rebuilds every session whose transcript still exists.
 */
export const STORE_VERSION = 2;

type Outcome = 'imported' | 'unchanged' | 'excluded' | 'empty';

/** What is remembered about a transcript in state.json. */
export interface Entry {
  /** Relative to the store; null if the session has no card. */
  card: string | null;
  size: number;
  mtime: number;
  /** The first folder of the session: as written in the transcript, and translated from a worktree to the repository. */
  cwd: string;
  dir: string;
  excluded?: boolean;
  /** Imported by another STORE_VERSION and not rebuilt since. */
  stale?: boolean;
}

interface Session {
  cwd: string;
  started: string;
  last: string;
  family: string;
  title: string;
  titleSource: Card['titleSource'];
  lastHumanUuid: string | null;
  /** Texts and commands are already redacted; paths are still as in the transcript. */
  messages: LogMessage[];
  broken: number;
}

interface Run {
  config: Config;
  state: Map<string, Entry>;
  newWorkspaces: Set<string>;
  /** Session id → its cards, relative to the store. Several only after an interrupted move. */
  cards: () => Map<string, string[]>;
}

const LIMITS = { command: 500, title: 80, request: 2000, plan: 4000, report: 1500, message: 600 };
const REPORTS = 2;
const LAST_MESSAGES = 6;

const stateFile = () => join(storeDir(), 'state.json');
export const logPath = (card: string) => card.replace(/\.md$/, '.log.md');
export const handoffPath = (card: string) => card.replace(/\.md$/, '.handoff.md');

// ---------------------------------------------------------------- import

/**
 * Brings the store up to date with the transcripts. A changed transcript is read whole and its files are replaced,
 * so two imports at once need no lock: at worst they do the same work twice.
 */
export function importAll(): ImportResult {
  const result: ImportResult = {
    setup: false, imported: 0, unchanged: 0, excluded: 0, empty: 0, broken: 0, newWorkspaces: [], failed: [],
  };
  const config = loadConfig();
  if (!config) return result;
  result.setup = true;

  const before = readState();
  const state = parseState(before);
  let cards: Map<string, string[]> | undefined;
  const run: Run = { config, state, newWorkspaces: new Set(), cards: () => (cards ??= cardsById()) };
  const attempt = (path: string, action: () => void) => {
    try {
      action();
    } catch (e) {
      result.failed.push({ path, error: (e as Error).message });
    }
  };

  attempt(storeDir(), () => chmodSync(storeDir(), 0o700));
  for (const [id, path] of transcripts(attempt)) {
    attempt(path, () => {
      const { outcome, broken } = importSession(run, id, path);
      result[outcome]++;
      result.broken += broken;
    });
  }
  if (renderState(state) !== before) {
    attempt(stateFile(), () => saveState(state));
  }
  result.newWorkspaces = [...run.newWorkspaces];
  return result;
}

/** Session id → transcript. Subagents lie deeper and are not listed. The order is fixed: see `freeCard`. */
function transcripts(attempt: (path: string, action: () => void) => void): Map<string, string> {
  const found = new Map<string, string>();
  const root = projectsDir();
  attempt(root, () => {
    for (const project of list(root)) {
      const dir = join(root, project);
      attempt(dir, () => {
        for (const file of list(dir)) {
          if (!file.endsWith('.jsonl')) continue;
          const id = basename(file, '.jsonl');
          const path = join(dir, file);
          const known = found.get(id);
          // The same session in two project folders: transcripts only grow, so the larger one is fuller
          if (!known || fileSize(path) > fileSize(known)) found.set(id, path);
        }
      });
    }
  });
  return found;
}

/** The sessions that can still be imported. A folder that cannot be read counts as missing. */
export function transcriptIds(): Set<string> {
  const found = transcripts((_path, action) => {
    try {
      action();
    } catch {
      // the import reports it
    }
  });
  return new Set(found.keys());
}

function importSession(run: Run, id: string, path: string): { outcome: Outcome; broken: number } {
  if (run.config.forgotten.includes(id)) {
    run.state.delete(id);
    return { outcome: 'excluded', broken: 0 };
  }
  const known = run.state.get(id);
  if (known && isExcluded(run.config, known)) return { outcome: 'excluded', broken: 0 };

  let source = statSync(path);
  if (known?.card && source.size < known.size) {
    throw new Error('ckeep: транскрипт стал короче, сохранённая копия оставлена / transcript became shorter, the stored copy is kept');
  }
  if (known && !known.stale && known.size === source.size && known.mtime === source.mtimeMs) {
    const outcome = settled(run, known);
    if (outcome) return { outcome, broken: 0 };
  }

  let rebuilt = rebuild(run, id, path, source);
  // The transcript grew meanwhile. Another import may have already stored the new lines and we have just replaced them
  // with the old ones, so read again. Once is enough: whatever is written later is left to the next import.
  const now = statSync(path, { throwIfNoEntry: false });
  if (now && now.size > source.size) {
    source = now;
    rebuilt = rebuild(run, id, path, source);
  }
  return rebuilt;
}

/** The outcome for a transcript that did not change, or null if its files still have to be rebuilt. */
function settled(run: Run, entry: Entry): Outcome | null {
  if (entry.excluded) return null; // the folder is allowed again
  if (!entry.card) return 'empty';
  const card = join(storeDir(), entry.card);
  if (!existsSync(card) || !existsSync(logPath(card))) return null;
  return findWorkspace(run, entry.dir).name === dirname(entry.card) ? 'unchanged' : null;
}

function rebuild(run: Run, id: string, path: string, source: { size: number; mtimeMs: number }): { outcome: Outcome; broken: number } {
  const session = readSession(path);
  const { cwd, broken } = session;
  const known = run.state.get(id);
  const translated = cwd && mainPath(cwd);
  // A worktree that is already removed cannot be translated any more, but the previous import could do it
  const dir = translated === cwd && known?.cwd === cwd ? known.dir : translated;
  const entry: Entry = { card: known?.card ?? null, size: source.size, mtime: source.mtimeMs, cwd, dir };

  if (isExcluded(run.config, entry)) {
    run.state.set(id, { ...entry, excluded: true });
    return { outcome: 'excluded', broken };
  }
  if (session.messages.length === 0) {
    // Without a record of the import the transcript may simply have been cut, so files found in the store are kept
    if (known?.card) removeSession(run, id);
    run.state.set(id, { ...entry, card: null });
    return { outcome: 'empty', broken };
  }
  if (!cwd) throw new Error('ckeep: в транскрипте нет рабочей папки / no working folder in the transcript');

  const { name, root } = findWorkspace(run, dir);
  const fallback = new Date(source.mtimeMs).toISOString();
  const files = localPaths(session, root);
  const meta: Omit<Card, 'path' | 'hasHandoff'> = {
    id,
    title: session.title,
    titleSource: session.titleSource,
    workspace: name,
    cwd: relPath(root, dir),
    started: session.started || fallback,
    last: session.last || fallback,
    family: session.family || id,
    messages: session.messages.length,
    lastHumanUuid: session.lastHumanUuid,
    files,
  };
  const card = writeSession(run, meta, session.messages);
  run.state.set(id, { ...entry, card });
  return { outcome: 'imported', broken };
}

/** A new workspace is saved at once, on top of the current settings: another process may have changed them. */
function findWorkspace(run: Run, dir: string): { name: string; root: string } {
  const found = workspaceOf(run.config, dir);
  if (!found.added) return found;
  const config = loadConfig() ?? run.config;
  const again = workspaceOf(config, dir);
  if (again.added) {
    saveConfig(config);
    run.newWorkspaces.add(again.name);
  }
  run.config = config;
  return again;
}

function isExcluded(config: Config, { cwd, dir }: Entry): boolean {
  return cwd !== '' && config.exclude.some((root) => [cwd, dir].some((path) => relPath(root, path) !== path));
}

/** Makes the paths in messages relative to the workspace root. Returns all changed files of the session. */
function localPaths(session: Session, root: string): string[] {
  const known = new Map<string, string>();
  const local = (path: string): string => {
    const result = known.get(path) ?? redact(relPath(root, mainPath(path)));
    known.set(path, result);
    return result;
  };
  for (const m of session.messages) m.files = [...new Set(m.files.map(local))];
  return [...new Set(session.messages.flatMap((m) => m.files))];
}

// ---------------------------------------------------------------- transcript → session

function readSession(path: string): Session {
  const bytes = readFileSync(path);
  const lines = bytes.toString('utf8', 0, bytes.lastIndexOf(10) + 1).split('\n'); // the last line may be unfinished
  const s: Session = {
    cwd: '', started: '', last: '', family: '', title: '', titleSource: null, lastHumanUuid: null, messages: [], broken: 0,
  };
  const titles = { custom: '', ai: '' };
  const failed = new Set<string>();
  const edits: { toolUseId: string; path: string; message: number }[] = [];
  const commands: { command: string; message: number }[] = [];
  const current = () => Math.max(s.messages.length - 1, 0);

  for (const e of lines.flatMap(parseLine)) {
    switch (e.kind) {
      case 'line': {
        const ts = validTime(e.ts);
        s.cwd ||= e.cwd ?? '';
        s.family ||= e.uuid;
        s.started ||= ts;
        s.last = ts || s.last;
        break;
      }
      case 'message':
        s.messages.push({ n: s.messages.length + 1, role: e.role, ts: validTime(e.ts), text: redact(e.text), files: [], commands: [] });
        if (e.role === 'human') s.lastHumanUuid = e.uuid || null;
        break;
      case 'file':
        edits.push({ toolUseId: e.toolUseId, path: e.path, message: current() });
        break;
      case 'command':
        commands.push({ command: cut(redact(e.command.trim()), LIMITS.command), message: current() });
        break;
      case 'tool_error':
        failed.add(e.toolUseId);
        break;
      case 'title':
        titles[e.source] = e.title;
        break;
      case 'broken':
        s.broken++;
    }
  }
  for (const { toolUseId, path, message } of edits) {
    if (!failed.has(toolUseId)) s.messages[message]?.files.push(path);
  }
  for (const { command, message } of commands) s.messages[message]?.commands.push(command);

  s.titleSource = titles.custom ? 'custom' : titles.ai ? 'ai' : null;
  const request = s.messages.find((m) => m.role === 'human') ?? s.messages[0];
  s.title = redact(titles.custom || titles.ai) || cut(request?.text.split('\n')[0]!.trim() ?? '', LIMITS.title);
  return s;
}

/** The time becomes a part of a file name and of a heading, so anything unusual is dropped. */
const validTime = (ts: string): string => (/^\d{4}-\d\d-\d\d[\w:.+-]*$/.test(ts) ? ts : '');

/** `max` is at least 1. */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`; // no halves of emoji
}

// ---------------------------------------------------------------- session → files

/** Writes the log and the card, and removes the files of the session from other places. Returns the card relative to the store. */
function writeSession(run: Run, meta: Omit<Card, 'path' | 'hasHandoff'>, messages: LogMessage[]): string {
  const store = storeDir();
  const known = run.cards().get(meta.id) ?? lostCard(run, meta.id);
  const card = known.find((c) => dirname(c) === meta.workspace) ?? freeCard(meta, known[0]);
  const path = join(store, card);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileAtomic(logPath(path), renderLog(meta.title, messages));
  writeFileAtomic(path, renderCard(meta, messages));

  for (const old of known) if (old !== card) moveAway(join(store, old), path);
  run.cards().set(meta.id, [card]);
  return card;
}

/** Deletes everything stored about a session in which only service text was found. */
function removeSession(run: Run, id: string): void {
  for (const card of run.cards().get(id) ?? lostCard(run, id)) {
    const path = join(storeDir(), card);
    const dir = dirname(path);
    const name = basename(path, '.md');
    const temporary = list(dir).filter((f) => f.startsWith(`${name}.`) && /^(?:\.log|\.handoff)?\.md\.[\w-]+\.tmp$/.test(f.slice(name.length)));
    for (const file of [...temporary.map((f) => join(dir, f)), handoffPath(path), logPath(path), path]) rmSync(file, { force: true });
    removeIfEmpty(dir);
  }
  run.cards().delete(id);
}

/** The place of a card that was deleted or spoiled by hand: its log and handoff may still be there. */
function lostCard(run: Run, id: string): string[] {
  const card = run.state.get(id)?.card;
  return card && !readCard(join(storeDir(), card)) ? [card] : [];
}

/**
 * A name in the workspace that does not belong to another session. Transcripts are always processed in the same order,
 * so two imports at once choose the same names.
 */
export function freeCard({ id, workspace, started }: Pick<Card, 'id' | 'workspace' | 'started'>, moved?: string): string {
  const date = started.slice(0, 10);
  const names = [...(moved ? [basename(moved)] : []), `${date}-${id.slice(0, 8)}.md`];
  const isFree = (card: string) => !existsSync(card) || readCard(card)?.id === id;
  const name = names.find((n) => isFree(join(storeDir(), workspace, n))) ?? `${date}-${id}.md`;
  return join(workspace, name);
}

/** Moves the handoff to the new place and deletes the old card and log. Another import may be doing the same. */
export function moveAway(old: string, card: string): void {
  const [from, to] = [handoffPath(old), handoffPath(card)];
  if (modified(from) > modified(to)) {
    try {
      renameSync(from, to);
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
  }
  for (const file of [from, logPath(old), old]) rmSync(file, { force: true });
  removeIfEmpty(dirname(old));
}

function removeIfEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // other sessions are still there
  }
}

const sectionText = (title: string, parts: string[]): string[] => (parts.length ? [`## ${title}\n${parts.join('\n\n')}`] : []);

function renderCard(meta: Omit<Card, 'path' | 'hasHandoff'>, messages: LogMessage[]): string {
  const head = {
    id: meta.id,
    title: meta.title,
    title_source: meta.titleSource,
    workspace: meta.workspace,
    cwd: meta.cwd,
    started: meta.started,
    last: meta.last,
    family: meta.family,
    messages: meta.messages,
    last_human_uuid: meta.lastHumanUuid,
    files: meta.files,
  };
  const of = (...roles: Role[]) => messages.filter((m) => roles.includes(m.role));
  const dated = (m: LogMessage, max: number) => `### [${m.role}] ${m.ts}`.trimEnd() + `\n${cut(m.text, max)}`;
  const answers = of('answer').map((m) => `- ${m.text.replaceAll('\n', '\n  ')}`);
  const sections = [
    `# ${oneLine(meta.title)}`,
    ...sectionText('Запрос', of('human').slice(0, 1).map((m) => cut(m.text, LIMITS.request))),
    ...sectionText('Планы', of('plan').reverse().map((m) => dated(m, LIMITS.plan))),
    ...sectionText('Ответы на вопросы', answers.length ? [answers.join('\n')] : []),
    ...sectionText('Отчёты агентов', of('agent_report').slice(-REPORTS).map((m) => dated(m, LIMITS.report))),
    ...sectionText('Последние сообщения', of('human', 'assistant').slice(-LAST_MESSAGES).map((m) => dated(m, LIMITS.message))),
  ];
  return `${renderHead(head)}${sections.join('\n\n')}\n`;
}

/** The block between the `---` lines, with both of them. */
export function renderHead(head: object): string {
  const lines = Object.entries(head).map(([key, value]) => `${key}: ${yamlValue(value)}`);
  return `---\n${lines.join('\n')}\n---\n`;
}

/** Takes the lines of the block without the `---`. Null if a value is not JSON. */
export function parseHead(head: string): Record<string, unknown> | null {
  const data: Record<string, unknown> = {};
  try {
    for (const line of head.split('\n')) {
      const colon = line.indexOf(': ');
      if (colon > 0) data[line.slice(0, colon)] = JSON.parse(line.slice(colon + 2));
    }
  } catch {
    return null;
  }
  return data;
}

/** JSON is valid YAML, except for a few characters that YAML treats as line breaks or forbids. */
const yamlValue = (value: unknown): string =>
  JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- log format

const HEADER = /^### #(\d+) \[(\w+)\](?: (\S+))?$/;
export const FILES = '[files] ';
const COMMANDS = '[commands] ';
/** Stands for a line break inside a command: in the log a command takes one line. */
const BREAK = ' ⏎ ';

function renderLog(title: string, messages: LogMessage[]): string {
  return `${[`# ${oneLine(title)}`, ...messages.map(renderMessage)].join('\n\n')}\n`;
}

/** A message as it stands in the log, without a line break at the end. */
export function renderMessage(m: LogMessage): string {
  return [
    `### #${m.n} [${m.role}] ${m.ts}`.trimEnd(),
    m.text.replace(/^(?=\\*(?:### #|\[files\] |\[commands\] ))/gm, '\\'),
    ...m.files.map((f) => FILES + f.replaceAll('\n', BREAK)),
    ...m.commands.map((c) => COMMANDS + c.replaceAll('\n', BREAK)),
  ].join('\n');
}

/** The whole conversation, in order. Empty if the log file is gone. */
export function readLog(card: Card): LogMessage[] {
  let log: string;
  try {
    log = readFileSync(logPath(card.path), 'utf8');
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  const messages: LogMessage[] = [];
  let text: string[] = [];
  const finish = () => {
    const last = messages.at(-1);
    if (last) last.text = text.slice(0, -1).join('\n'); // without the empty line before the next heading
    text = [];
  };
  for (const line of log.split('\n')) {
    const header = HEADER.exec(line);
    const current = messages.at(-1);
    if (header) {
      finish();
      messages.push({ n: Number(header[1]), role: header[2] as Role, ts: header[3] ?? '', text: '', files: [], commands: [] });
    } else if (line.startsWith(FILES)) {
      current?.files.push(line.slice(FILES.length).replaceAll(BREAK, '\n'));
    } else if (line.startsWith(COMMANDS)) {
      current?.commands.push(line.slice(COMMANDS.length).replaceAll(BREAK, '\n'));
    } else {
      text.push(line.replace(/^\\(?=\\*(?:### #|\[files\] |\[commands\] ))/, ''));
    }
  }
  finish();
  return messages;
}

// ---------------------------------------------------------------- reading cards

/** Cards of one workspace or of all, sorted by path. Reads only the block between the `---` lines. */
export function listCards(workspace?: string): Card[] {
  return cardFiles(workspace).flatMap((path) => readCard(path) ?? []);
}

/** By the full id or its beginning of at least 8 characters. Null if nothing is found or several sessions fit. */
export function findCard(sessionId: string): Card | null {
  if (!sessionId) return null;
  const known = loadState().get(sessionId)?.card;
  const card = known ? readCard(join(storeDir(), known)) : null;
  if (card?.id === sessionId) return card;

  const found = cardFiles()
    .filter((path) => {
      const id = basename(path, '.md').slice('2026-12-20-'.length); // the first 8 characters or the full id
      return id !== '' && (sessionId.startsWith(id) || id.startsWith(sessionId));
    })
    .flatMap((path) => readCard(path) ?? []);
  const exact = found.find((c) => c.id === sessionId);
  if (exact) return exact;
  const similar = sessionId.length < 8 ? [] : found.filter((c) => c.id.startsWith(sessionId));
  return new Set(similar.map((c) => c.id)).size === 1 ? similar[0]! : null;
}

function cardFiles(workspace?: string): string[] {
  const store = storeDir();
  return list(store)
    .filter((name) => workspace === undefined || name === workspace)
    .flatMap((name) => list(join(store, name)).map((file) => join(store, name, file)))
    .filter((path) => path.endsWith('.md') && !/\.(?:log|handoff)\.md$/.test(path));
}

function cardsById(): Map<string, string[]> {
  const cards = new Map<string, string[]>();
  for (const { id, path } of listCards()) {
    cards.set(id, [...(cards.get(id) ?? []), join(basename(dirname(path)), basename(path))]);
  }
  return cards;
}

/** Null if the file is gone or is not a card. */
function readCard(path: string): Card | null {
  const head = readHead(path);
  if (head === null) return null;
  const data = parseHead(head);
  if (!data) return null;
  const str = (key: string) => (typeof data[key] === 'string' ? data[key] : '');
  if (!str('id')) return null;
  const source = data.title_source;
  return {
    id: str('id'),
    title: str('title'),
    titleSource: source === 'custom' || source === 'ai' ? source : null,
    workspace: str('workspace') || basename(dirname(path)),
    cwd: str('cwd'),
    started: str('started'),
    last: str('last'),
    family: str('family') || str('id'),
    messages: typeof data.messages === 'number' ? data.messages : 0,
    lastHumanUuid: str('last_human_uuid') || null,
    files: Array.isArray(data.files) ? data.files.filter((f) => typeof f === 'string') : [],
    path,
    hasHandoff: existsSync(handoffPath(path)),
  };
}

/** The text between the first two `---` lines, without reading the rest of the file. */
function readHead(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
  try {
    let bytes = Buffer.alloc(0);
    for (let size = 4096; ; size *= 2) {
      const chunk = Buffer.alloc(size);
      const read = readSync(fd, chunk);
      bytes = Buffer.concat([bytes, chunk.subarray(0, read)]);
      if (bytes.toString('latin1', 0, 4) !== '---\n') return null;
      const end = bytes.indexOf('\n---\n');
      if (end >= 0) return bytes.toString('utf8', 4, end);
      if (read === 0) return null;
    }
  } finally {
    closeSync(fd);
  }
}

// ---------------------------------------------------------------- state and small helpers

/**
 * The state is a cache: a missing or broken file only means that everything is imported again.
 * In the file the version stands next to the sessions. If it is not ours, every entry comes out as stale, and stays so
 * until its session is rebuilt; that is why the state can always be saved with our version.
 */
export const loadState = (): Map<string, Entry> => parseState(readState());

export function saveState(state: Map<string, Entry>): void {
  writeFileAtomic(stateFile(), renderState(state));
}

function readState(): string {
  try {
    return readFileSync(stateFile(), 'utf8');
  } catch {
    return '';
  }
}

function parseState(text: string): Map<string, Entry> {
  try {
    const { version, ...sessions } = JSON.parse(text) as Record<string, unknown>;
    const entries = Object.entries(sessions as Record<string, Entry>).filter(([, entry]) => isEntry(entry));
    return new Map(version === STORE_VERSION ? entries : entries.map(([id, entry]) => [id, { ...entry, stale: true }]));
  } catch {
    return new Map();
  }
}

const renderState = (state: Map<string, Entry>): string =>
  `${JSON.stringify({ version: STORE_VERSION, ...Object.fromEntries(state) }, null, 1)}\n`;

const isEntry = (e: Partial<Entry> | null): boolean =>
  typeof e?.size === 'number' &&
  typeof e.mtime === 'number' &&
  typeof e.cwd === 'string' &&
  typeof e.dir === 'string' &&
  (e.card === null || typeof e.card === 'string');

/** Sorted names in a folder; empty if it does not exist or is a file. */
function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch (e) {
    if (isMissing(e) || (e as NodeJS.ErrnoException).code === 'ENOTDIR') return [];
    throw e;
  }
}

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';
const fileSize = (path: string): number => statSync(path, { throwIfNoEntry: false })?.size ?? -1;
const modified = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;
