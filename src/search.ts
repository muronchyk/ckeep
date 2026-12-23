import { homedir } from 'node:os';
import { isAbsolute, normalize, resolve } from 'node:path';
import { loadConfig, type Config } from './config.ts';
import { mainPath } from './paths.ts';
import { listCards, readLog, type Card, type LogMessage } from './store.ts';
import { redact } from './text/redact.ts';
import type { Role } from './transcript.ts';
import { relPath, workspaceOf } from './workspace.ts';

export type Scope = { workspace: string } | { all: true };

export interface Hit {
  sessionId: string;
  workspace: string;
  title: string;
  lastAt: string;
  /** The words and files that matched, as they were given. */
  matched: string[];
  snippets: Snippet[];
  files: string[];
  /** Other sessions of the same family, whether they match or not. */
  forks: string[];
  hasHandoff: boolean;
}

interface Snippet {
  role: Role;
  ts: string;
  text: string;
}

interface Period {
  since?: string;
  until?: string;
}

interface Word {
  given: string;
  folded: string;
}

interface Match {
  card: Card;
  matched: string[];
  inCard: boolean;
}

const LIMITS = { hits: 5, words: 12, snippets: 3, snippet: 240 };

// ---------------------------------------------------------------- entry points

/** By name or by a path inside the workspace. Registers nothing. */
export function resolveWorkspace(c: Config, nameOrPath: string): { workspace: string } | { candidates: string[] } {
  const wanted = nameOrPath.trim().normalize('NFC');
  const names = c.workspaces.map((w) => w.name);
  if (names.includes(wanted)) return { workspace: wanted };
  const similar = names.filter((name) => name.toLowerCase() === wanted.toLowerCase());
  if (similar.length === 1) return { workspace: similar[0]! };
  const isPath = isAbsolute(wanted) || /^(?:~|\.\.?)(?:[\\/]|$)/.test(wanted);
  if (similar.length > 1 || !isPath) return { candidates: similar };

  const path = resolve(wanted.replace(/^~/, () => homedir()));
  const found = workspaceOf(structuredClone(c), path); // a new workspace is added only to the copy
  return found.added ? { candidates: [] } : { workspace: found.name };
}

/** Sessions with at least one of the words or files. The best come first: see `byRelevance`. */
export function search(o: { words?: string[]; files?: string[]; scope: Scope; exclude?: string; limit?: number } & Period): Hit[] {
  const config = settings();
  const words = usableWords(o.words ?? []);
  const filesOf = fileFinder(config, o.files ?? []);
  const cards = cardsIn(o.scope, o.exclude);

  const matches = cards
    .filter(during(o))
    .map((card) => matchSession(card, words, filesOf(card)))
    .filter((m) => m.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length || byLength(a.card, b.card));
  return onePerFamily(matches)
    .sort(byRelevance)
    .slice(0, limit(o.limit))
    .map((m) => toHit(m.card, cards, m.matched, snippets(m.card, words)));
}

/** The latest sessions. Within one day the sessions with a handoff come first. */
export function recent(o: { scope: Scope; exclude?: string; limit?: number } & Period): Hit[] {
  settings();
  const cards = cardsIn(o.scope, o.exclude);
  const latest = cards.filter(during(o)).sort((a, b) => byTime(a, b) || b.messages - a.messages);
  return onePerFamily(latest.map((card) => ({ card, day: startOfDay(lastTime(card)) })))
    .sort((a, b) => b.day - a.day || Number(b.card.hasHandoff) - Number(a.card.hasHandoff) || byTime(a.card, b.card))
    .slice(0, limit(o.limit))
    .map(({ card }) => toHit(card, cards));
}

/** By the full id, by its beginning of at least 8 characters, or by a part of the title. */
export function findByName(o: { name: string; scope: Scope; exclude?: string }): Hit[] {
  settings();
  const name = foldTitle(o.name);
  if (!name) return [];
  const cards = cardsIn(o.scope, o.exclude);

  /** The smaller, the closer; -1 if the name does not fit. */
  const closeness = ({ id, title }: Card): number => {
    const folded = foldTitle(title);
    return [
      id.toLowerCase() === name,
      name.length >= 8 && id.toLowerCase().startsWith(name),
      folded === name,
      [...name].length === 1 ? hasSeparate(folded, name) : folded.includes(name),
    ].indexOf(true);
  };
  const found = cards.map((card) => ({ card, rank: closeness(card) })).filter((f) => f.rank >= 0);
  return onePerFamily(found.sort((a, b) => a.rank - b.rank || byLength(a.card, b.card)))
    .sort((a, b) => a.rank - b.rank || byTime(a.card, b.card))
    .map(({ card }) => toHit(card, cards));
}

// ---------------------------------------------------------------- choosing sessions

function settings(): Config {
  const config = loadConfig();
  if (!config) throw new Error('ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup');
  return config;
}

/** After an interrupted move a session may have two cards: the fuller one is taken. */
function cardsIn(scope: Scope, exclude?: string): Card[] {
  const cards = new Map<string, Card>();
  for (const card of listCards('all' in scope ? undefined : scope.workspace)) {
    const known = cards.get(card.id);
    if (card.id !== exclude && (!known || card.messages > known.messages)) cards.set(card.id, card);
  }
  return [...cards.values()];
}

function during({ since, until }: Period): (card: Card) => boolean {
  const from = since ? parseDate(since).start : -Infinity;
  const to = until ? parseDate(until).end : Infinity;
  return (card) => lastTime(card) >= from && lastTime(card) <= to;
}

/** A date without time is the whole day in the time zone of the computer: "yesterday" is said about local days. */
function parseDate(text: string): { start: number; end: number } {
  const [, date, time] = /^(\d{4}-\d\d-\d\d)([T ].+)?$/.exec(text.trim()) ?? [];
  const start = date && isRealDate(date) ? Date.parse(`${date}${time ?? 'T00:00'}`) : NaN;
  if (Number.isNaN(start)) throw new Error(`ckeep: неверная дата / invalid date: ${text}`);
  if (time) return { start, end: start };
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return { start, end: next.getTime() - 1 };
}

/** Date.parse silently turns February 30 into March 2. */
function isRealDate(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date);
}

const lastTime = (card: Card): number => Date.parse(card.last) || 0;
const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);
const byTime = (a: Card, b: Card): number => lastTime(b) - lastTime(a);
const byLength = (a: Card, b: Card): number => b.messages - a.messages || byTime(a, b);
const byRelevance = (a: Match, b: Match): number =>
  b.matched.length - a.matched.length || Number(b.inCard) - Number(a.inCard) || byTime(a.card, b.card);

const limit = (wanted = LIMITS.hits): number => Math.max(0, wanted);

/** Keeps the first session of every family. */
function onePerFamily<T extends { card: Card }>(found: T[]): T[] {
  const families = new Map<string, T>();
  for (const f of found) if (!families.has(f.card.family)) families.set(f.card.family, f);
  return [...families.values()];
}

function toHit(card: Card, all: Card[], matched: string[] = [], found: Snippet[] = []): Hit {
  return {
    sessionId: card.id,
    workspace: card.workspace,
    title: card.title,
    lastAt: card.last,
    matched,
    snippets: found,
    files: card.files,
    forks: all.filter((c) => c.family === card.family && c !== card).map((c) => c.id),
    hasHandoff: card.hasHandoff,
  };
}

// ---------------------------------------------------------------- matching

/** Reads the conversation only if the title and the files do not contain all the words. */
function matchSession(card: Card, words: Word[], files: string[]): Match {
  const found = new Set<Word>();
  const look = (text: string) => {
    const left = words.filter((w) => !found.has(w));
    if (left.length === 0) return;
    const prepared = prepare(text);
    for (const word of left) if (indexOfWord(prepared, word.folded) >= 0) found.add(word);
  };

  for (const text of [card.title, ...card.files]) look(text);
  let inCard = files.length > 0 || found.size > 0;
  if (found.size < words.length) {
    const { main, other } = splitLog(readLog(card));
    for (const m of main) look(m.text);
    inCard ||= found.size > 0;
    for (const m of other) look(m.text);
  }
  return { card, matched: [...words.filter((w) => found.has(w)).map((w) => w.given), ...files], inCard };
}

/** Main are the messages that the card is made of: the first request, plans and answers. Commands are separate items. */
function splitLog(messages: LogMessage[]): { main: Snippet[]; other: Snippet[] } {
  const request = messages.find((m) => m.role === 'human');
  const isMain = (m: LogMessage) => m === request || m.role === 'plan' || m.role === 'answer';
  // Claude runs the commands, even when the message before them is from the human
  const commands = messages.flatMap((m) => m.commands.map((text): Snippet => ({ role: 'assistant', ts: m.ts, text })));
  return { main: messages.filter(isMain), other: [...messages.filter((m) => !isMain(m)), ...commands] };
}

/** For a card, returns those of the given files that the session changed. Paths are compared as the import stores them. */
function fileFinder(config: Config, files: string[]): (card: Card) => string[] {
  const paths = files.map((given) => ({ given, path: isAbsolute(given) ? mainPath(resolve(given)) : normalize(given) }));
  const roots = new Map(config.workspaces.map((w) => [w.name, w.roots]));
  return (card) => {
    const changed = new Set(card.files.map((f) => f.normalize('NFC')));
    const found = new Map<string, string>();
    for (const { given, path } of paths) {
      const stored = [path, ...(roots.get(card.workspace) ?? []).map((root) => relPath(root, path))]
        .map((p) => redact(p).normalize('NFC'))
        .find((p) => changed.has(p));
      if (stored !== undefined && !found.has(stored)) found.set(stored, given);
    }
    return [...found.values()];
  };
}

function usableWords(given: string[]): Word[] {
  const words = new Map<string, Word>();
  for (const word of given.map((w) => w.trim())) {
    const { folded } = prepare(word);
    if ([...folded].length >= 2 && !words.has(folded)) words.set(folded, { given: word, folded });
  }
  return [...words.values()].slice(0, LIMITS.words);
}

/** The text and its form for comparison: lower case, "ё" as "е". Positions in both are the same. */
interface Prepared {
  text: string;
  folded: string;
}

function prepare(source: string): Prepared {
  const text = source.normalize('NFC');
  let lower = text.toLowerCase();
  // A few letters, such as "İ", become longer in lower case: they are left as they are
  if (lower.length !== text.length) {
    lower = Array.from(text, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
  }
  return { text, folded: lower.replaceAll('ё', 'е') };
}

const foldTitle = (text: string): string => prepare(text.replace(/\s+/g, ' ').trim()).folded;

/** The first place at or after `from` where the word begins a word of the text or a part of a camelCase name; -1 if none. */
function indexOfWord({ text, folded }: Prepared, word: string, from = 0): number {
  for (let i = folded.indexOf(word, from); i >= 0; i = folded.indexOf(word, i + 1)) {
    const before = charBefore(text, i);
    if (!isLetterOrDigit(before)) return i;
    if (/\p{Ll}/u.test(before) && /^\p{Lu}/u.test(text.slice(i, i + 2))) return i;
  }
  return -1;
}

/** Whether the character stands alone, with no letters or digits around. */
function hasSeparate(text: string, char: string): boolean {
  const chars = ['', ...text, ''];
  return chars.some((c, i) => c === char && !isLetterOrDigit(chars[i - 1]!) && !isLetterOrDigit(chars[i + 1]!));
}

const isLetterOrDigit = (char: string): boolean => /[\p{L}\p{N}]/u.test(char);
const charBefore = (text: string, i: number): string => /.$/su.exec(text.slice(Math.max(0, i - 2), i))?.[0] ?? '';

// ---------------------------------------------------------------- snippets

interface Excerpt {
  source: Snippet;
  start: number;
  end: number;
  words: Word[];
}

/** Each next snippet is the one with the most words that are not shown yet; with equal ones, the card goes first. */
function snippets(card: Card, words: Word[]): Snippet[] {
  if (words.length === 0) return [];
  const { main, other } = splitLog(readLog(card));
  let left = [...main, ...other].flatMap((message) => excerpts(message, words));
  const result: Snippet[] = [];
  const shown = new Set<Word>();
  while (left.length > 0 && result.length < LIMITS.snippets) {
    const news = (e: Excerpt) => e.words.filter((w) => !shown.has(w)).length;
    const best = left.reduce((a, b) => (news(b) > news(a) ? b : a));
    result.push(cutOut(best));
    for (const word of best.words) shown.add(word);
    left = left.filter((e) => e.source !== best.source || e.start >= best.end || e.end <= best.start);
  }
  return result;
}

/** One excerpt around the first match of every word. */
function excerpts(source: Snippet, words: Word[]): Excerpt[] {
  const prepared = prepare(source.text);
  const { text } = prepared;
  const message = { ...source, text };
  const size = LIMITS.snippet - 2; // room for "…" on both sides
  return words.flatMap((word) => {
    const at = indexOfWord(prepared, word.folded);
    if (at < 0) return [];
    const lead = Math.max(0, Math.min(90, Math.floor((size - word.folded.length) / 2)));
    const start = Math.max(0, Math.min(at - lead, text.length - size));
    const end = Math.min(text.length, start + size);
    const visible = words.filter((w) => {
      const i = indexOfWord(prepared, w.folded, start);
      return i >= 0 && i + w.folded.length <= end;
    });
    return [{ source: message, start, end, words: visible }];
  });
}

function cutOut({ source: { role, ts, text }, start, end }: Excerpt): Snippet {
  const part = text.slice(start, end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').trim(); // no halves of emoji
  return { role, ts, text: `${start > 0 ? '…' : ''}${part}${end < text.length ? '…' : ''}` };
}
