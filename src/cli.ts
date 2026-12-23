import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { excludeDir, forget, previewExclude, setup, status } from './manage.ts';
import { storeDir } from './paths.ts';
import { recent, resolveWorkspace, search, type Hit, type Scope } from './search.ts';
import { requireCard, requireConfig, savedHandoff } from './session.ts';
import { importAll, type ImportResult } from './store.ts';
import { workspaceOf } from './workspace.ts';

const USAGE = `ckeep – архив сессий Claude Code / archive of Claude Code sessions

  ckeep setup [--name <имя/name>]            настроить и импортировать всё / set up and import everything
  ckeep import [--quiet]                     импортировать новое / import what is new
  ckeep search [<слова/words>] [--workspace <имя/name>] [--all] [--since <дата/date>] [--until <дата/date>]
                                             найти сессии / find sessions
  ckeep show <id> [--handoff]                показать сессию / show a session
  ckeep forget <id> --yes                    удалить сессию / delete a session
  ckeep exclude <папка/folder> --yes         исключить папку и удалить её сессии / exclude a folder and delete its sessions
  ckeep status                               состояние / status
  ckeep mcp                                  MCP-сервер для Claude / MCP server for Claude
`;

const HINT =
  'Не настроено. Запустите ckeep setup или /ckeep:setup в Claude Code / Not set up. Run ckeep setup, or /ckeep:setup in Claude Code';

type Command = (args: string[]) => number;

const COMMANDS = new Map<string, Command>([
  ['setup', runSetup],
  ['import', runImport],
  ['status', runStatus],
  ['search', afterSetup(runSearch)],
  ['show', afterSetup(runShow)],
  ['forget', afterSetup(runForget)],
  ['exclude', afterSetup(runExclude)],
]);

/** Returns the exit code. Errors are printed as one line. */
export async function runCli(argv: string[]): Promise<number> {
  const [name, ...args] = argv;
  if (name === undefined || ['help', '--help', '-h'].includes(name)) {
    print(USAGE.trimEnd());
    return 0;
  }
  if (name === 'import' && args.includes('--quiet')) return importQuietly(args);
  const command = COMMANDS.get(name);
  if (!command) {
    process.stderr.write(USAGE);
    return 1;
  }
  // `ckeep show … | head` closes the output early, and that is not an error
  process.stdout.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE') throw e;
  });
  try {
    return command(args);
  } catch (e) {
    const message = messageOf(e);
    warn(message.startsWith('ckeep: ') ? message : `ckeep: ${message}`);
    return 1;
  }
}

// ---------------------------------------------------------------- setup, import, status

function runSetup(args: string[]): number {
  const { name } = parse(args, { name: { type: 'string' } }).values;
  const { created, workspace, merged, result } = setup(process.cwd(), name);
  if (created) {
    const { sessions, workspaces, store } = status();
    const n = workspaces.length;
    print(
      `Готово, сессий: ${sessions}, воркспейсов: ${n}, хранилище: ${store} / ` +
        `Done, sessions: ${sessions}, workspaces: ${n}, store: ${store}`,
    );
  } else {
    if (merged.length) print(`Объединено в ${workspace} / Merged into ${workspace}: ${merged.join(', ')}`);
    printStatus();
  }
  problems(result).forEach(warn);
  return 0;
}

function runImport(args: string[]): number {
  parse(args, {});
  const r = importAll();
  if (!r.setup) {
    print(HINT);
    return 0;
  }
  print(
    `Импортировано: ${r.imported}, без изменений: ${r.unchanged}, исключено: ${r.excluded}, пустых: ${r.empty} / ` +
      `Imported: ${r.imported}, unchanged: ${r.unchanged}, excluded: ${r.excluded}, empty: ${r.empty}`,
  );
  problems(r).forEach(warn);
  return 0;
}

/** For the hook: whatever happens, nothing on screen and exit code 0. */
function importQuietly(args: string[]): number {
  try {
    parse(args, { quiet: { type: 'boolean' } });
    logErrors(problems(importAll()));
  } catch (e) {
    logErrors([messageOf(e)]);
  }
  return 0;
}

/** The launcher writes lines of the same form, see main.ts. Before the setup nothing is written. */
function logErrors(messages: string[]): void {
  try {
    if (messages.length === 0 || !existsSync(join(storeDir(), 'config.json'))) return;
    const now = new Date().toISOString();
    appendFileSync(join(storeDir(), 'import.log'), messages.map((m) => `${now} ${m}\n`).join(''), { mode: 0o600 });
  } catch {
    // The hook must stay silent even if the log cannot be written.
  }
}

/** One line for each. */
function problems({ failed, broken }: ImportResult): string[] {
  const lines = failed.map(({ path, error }) => oneLine(`${path}: ${error}`));
  return broken ? [...lines, `ckeep: нечитаемых строк в транскриптах: ${broken} / unreadable lines: ${broken}`] : lines;
}

function runStatus(args: string[]): number {
  parse(args, {});
  printStatus();
  return 0;
}

function printStatus(): void {
  const s = status();
  if (s.setup) {
    const period = s.sessions ? ` (${localTime(s.oldest)} – ${localTime(s.newest)})` : '';
    print(`Хранилище / Store: ${s.store}, ${size(s.bytes)}`);
    print(`Сессий / Sessions: ${s.sessions}${period}`);
    print('Воркспейсы / Workspaces:');
    const width = Math.max(0, ...s.workspaces.map((w) => w.name.length));
    for (const { name, sessions } of s.workspaces) print(`  ${name.padEnd(width)}  ${sessions}`);
  } else {
    print(HINT);
  }
  if (s.lastErrors.length) {
    print('Последние ошибки импорта / Last import errors:');
    for (const line of s.lastErrors) print(`  ${line.replace(/^\d{4}-\S+Z(?= )/, localTime)}`);
  }
}

// ---------------------------------------------------------------- search

function runSearch(args: string[]): number {
  const { values, positionals } = parse(
    args,
    { workspace: { type: 'string' }, all: { type: 'boolean' }, since: { type: 'string' }, until: { type: 'string' } },
    true,
  );
  if (values.all && values.workspace !== undefined) {
    throw new Error('ckeep: укажите что-то одно, --all или --workspace / use either --all or --workspace');
  }
  refresh();
  const scope: Scope = values.all ? { all: true } : { workspace: chooseWorkspace(values.workspace) };
  const options = { scope, since: values.since, until: values.until };
  const words = positionals.filter((w) => w.trim());
  const hits = words.length ? search({ ...options, words }) : recent(options);

  if (hits.length) print(hits.map((hit) => renderHit(hit, 'all' in scope)).join('\n\n'));
  else if ('all' in scope) print('Ничего не найдено во всех воркспейсах / Nothing found in all workspaces');
  else print(`Ничего не найдено в ${scope.workspace} / Nothing found in ${scope.workspace}`);
  return 0;
}

/** Without a name: the workspace of the current folder. Registers nothing: a new one is added only to the copy. */
function chooseWorkspace(wanted: string | undefined): string {
  const config = requireConfig();
  if (wanted === undefined) return workspaceOf(structuredClone(config), process.cwd()).name;
  const found = resolveWorkspace(config, wanted);
  if ('workspace' in found) return found.workspace;
  if (found.candidates.length) {
    throw new Error(`ckeep: подходит несколько воркспейсов / ambiguous workspace: ${wanted} (${found.candidates.join(', ')})`);
  }
  const known = config.workspaces.map((w) => w.name).join(', ') || '–';
  throw new Error(`ckeep: воркспейс не найден / workspace not found: ${wanted}. Есть / available: ${known}`);
}

function renderHit(hit: Hit, withWorkspace: boolean): string {
  const about = [
    localTime(hit.lastAt),
    hit.sessionId.slice(0, 8),
    ...(withWorkspace ? [hit.workspace] : []),
    ...(hit.hasHandoff ? ['handoff'] : []),
  ];
  return [
    oneLine(hit.title),
    `  ${about.join(' · ')}`,
    ...(hit.matched.length ? [`  совпало / matched: ${hit.matched.join(', ')}`] : []),
    ...hit.snippets.map((s) => `  [${s.role}] ${oneLine(s.text)}`),
  ].join('\n');
}

// ---------------------------------------------------------------- show, forget, exclude

function runShow(args: string[]): number {
  const { values, positionals } = parse(args, { handoff: { type: 'boolean' } }, true);
  const id = single(positionals, 'укажите id сессии / give one session id');
  refresh();
  const card = requireCard(id);

  if (values.handoff) {
    const saved = savedHandoff(card);
    if (!saved) throw new Error(`ckeep: handoff не сохранён / no handoff saved: ${id}`);
    print(saved.body);
    if (saved.state === 'stale') warn('ckeep: после handoff в сессии есть новые сообщения / the session has newer messages than the handoff');
    return 0;
  }

  const text = readFileSync(card.path, 'utf8');
  const body = text.slice(text.indexOf('\n---\n') + 5).replace(/^# .*\n+/, '');
  const about = [
    `- id: ${card.id}`,
    `- Воркспейс / Workspace: ${card.workspace}`,
    `- Даты / Dates: ${localTime(card.started)} – ${localTime(card.last)}`,
    `- Сообщений / Messages: ${card.messages}`,
    ...(card.hasHandoff ? [`- Handoff: ckeep show ${card.id.slice(0, 8)} --handoff`] : []),
  ];
  const files = card.files.length ? ['', '## Файлы / Files', ...card.files.map((f) => `- ${oneLine(f)}`)] : [];
  const dated = body.replace(/^(### \[\w+\]) (\S+)$/gm, (_, role: string, ts: string) => `${role} ${localTime(ts)}`);
  print([`# ${oneLine(card.title)}`, '', ...about, ...files, '', dated.trimEnd()].join('\n'));
  return 0;
}

function runForget(args: string[]): number {
  const { values, positionals } = parse(args, { yes: { type: 'boolean' } }, true);
  const id = single(positionals, 'укажите id сессии / give one session id');
  refresh();
  if (!values.yes) {
    const { title, messages } = requireCard(id);
    print(`Будет удалена сессия / This session will be deleted: ${oneLine(title)} (сообщений / messages: ${messages})`);
    print('Вернуть её будет нельзя. Чтобы удалить, добавьте --yes / This cannot be undone. Add --yes to delete it');
    return 1;
  }
  const { title, messages } = forget(id);
  print(`Удалено / Deleted: ${oneLine(title)} (сообщений / messages: ${messages})`);
  return 0;
}

function runExclude(args: string[]): number {
  const { values, positionals } = parse(args, { yes: { type: 'boolean' } }, true);
  const dir = resolve(single(positionals, 'укажите папку / give one folder'));
  refresh();
  if (!values.yes) {
    const { sessions, lost } = previewExclude(dir);
    print(`Папка / Folder: ${dir}`);
    print(
      `Будет удалено сессий: ${sessions}, из них без исходного транскрипта, вернуть нельзя: ${lost} / ` +
        `sessions to delete: ${sessions}, of them without a source transcript, cannot be imported again: ${lost}`,
    );
    print('Чтобы исключить папку, добавьте --yes / Add --yes to exclude the folder');
    return 1;
  }
  const deleted = excludeDir(dir);
  print(`Папка исключена, удалено сессий: ${deleted} / Folder excluded, sessions deleted: ${deleted}: ${dir}`);
  return 0;
}

// ---------------------------------------------------------------- helpers

function afterSetup(command: Command): Command {
  return (args) => {
    requireConfig();
    return command(args);
  };
}

/** Failures do not stop the command: what is already stored can still be used. */
function refresh(): void {
  const { failed } = importAll();
  if (failed.length === 0) return;
  const n = failed.length;
  warn(`ckeep: не импортировано: ${n}, подробнее: ckeep import / failed to import: ${n}, details: ckeep import`);
}

function parse<const O extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: O, allowPositionals = false) {
  try {
    return parseArgs({ args, options, allowPositionals });
  } catch (e) {
    throw new Error(`ckeep: неверные параметры / invalid arguments: ${messageOf(e)}`, { cause: e });
  }
}

function single(positionals: string[], hint: string): string {
  const [value, ...rest] = positionals;
  if (!value || rest.length) throw new Error(`ckeep: ${hint}`);
  return value;
}

const messageOf = (e: unknown): string => oneLine(e instanceof Error ? e.message : String(e));
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Stored texts may contain control characters, and a terminal would obey them. */
const printable = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
const print = (text: string): void => void process.stdout.write(`${printable(text)}\n`);
const warn = (text: string): void => void process.stderr.write(`${printable(text)}\n`);

function localTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '?';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const size = (bytes: number): string =>
  bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
