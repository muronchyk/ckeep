import { readFileSync } from 'node:fs';
import { loadConfig, type Config } from './config.ts';
import { cut, findCard, handoffPath, listCards, parseHead, readLog, renderMessage, type Card, type LogMessage } from './store.ts';
import type { Role } from './transcript.ts';

export interface Brief {
  sessionId: string;
  title: string;
  workspace: string;
  startedAt: string;
  lastAt: string;
  firstRequest: string;
  /** The last approved one. */
  plan: string | null;
  answers: string[];
  agentReports: string[];
  lastMessages: { role: Role; text: string }[];
  files: string[];
  handoff: 'fresh' | 'stale' | 'none';
  handoffExcerpt: string | null;
  nextTitle: string;
}

/** Leaves room under the limit of an MCP reply, 25,000 tokens. */
export const PART_LIMIT = 24_000;

const BRIEF_LIMIT = 8000;
const LIMITS = { title: 200, request: 2000, plan: 4000, report: 1500, message: 600, handoff: 4000 };
const COUNTS = { answers: 20, reports: 2, messages: 6, files: 30 };

// ---------------------------------------------------------------- access

export function requireConfig(): Config {
  const config = loadConfig();
  if (!config) throw new Error('ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup');
  return config;
}

export function requireCard(sessionId: string): Card {
  requireConfig();
  const card = findCard(sessionId);
  if (!card) throw new Error(`ckeep: сессия не найдена / session not found: ${sessionId}`);
  return card;
}

/** `messages` is how many messages the session had at that moment; null if the file was written by hand. */
export function savedHandoff(card: Card): { state: 'fresh' | 'stale'; body: string; messages: number | null } | null {
  let text: string;
  try {
    text = readFileSync(handoffPath(card.path), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  const [, lines, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(text) ?? [];
  const head = lines === undefined ? null : parseHead(lines);
  if (typeof head?.messages !== 'number') return { state: 'stale', body: text.trim(), messages: null };
  return {
    state: head.last_human_uuid === card.lastHumanUuid ? 'fresh' : 'stale',
    body: body!.trim(),
    messages: head.messages,
  };
}

// ---------------------------------------------------------------- brief

/** As JSON it is at most 8000 characters: the longest texts are cut first. */
export function brief(sessionId: string): Brief {
  const card = requireCard(sessionId);
  const log = readLog(card);
  const handoff = savedHandoff(card);
  const texts = (...roles: Role[]) => log.filter((m) => roles.includes(m.role)).map((m) => m.text);
  const short = (title: string) => cut(title, LIMITS.title);
  const answers = texts('answer');
  const hidden = answers.length - COUNTS.answers;
  const next = nextTitle(short(card.title), listCards(card.workspace).map((c) => short(c.title)));

  const build = (max: number): Brief => {
    const fit = (text: string, limit = Infinity) => cut(text, Math.min(max, limit));
    const plan = texts('plan').at(-1);
    return {
      sessionId: card.id,
      title: fit(card.title, LIMITS.title),
      workspace: card.workspace,
      startedAt: card.started,
      lastAt: card.last,
      firstRequest: fit(texts('human')[0] ?? '', LIMITS.request),
      plan: plan === undefined ? null : fit(plan, LIMITS.plan),
      // Later answers may cancel the earlier ones
      answers: [...(hidden > 0 ? [`… +${hidden}`] : []), ...answers.slice(-COUNTS.answers).map((t) => fit(t))],
      agentReports: texts('agent_report').slice(-COUNTS.reports).map((t) => fit(t, LIMITS.report)),
      lastMessages: log
        .filter((m) => m.role === 'human' || m.role === 'assistant')
        .slice(-COUNTS.messages)
        .map((m) => ({ role: m.role, text: fit(m.text, LIMITS.message) })),
      files: [
        ...card.files.slice(0, COUNTS.files).map((f) => fit(f)),
        ...(card.files.length > COUNTS.files ? [`… +${card.files.length - COUNTS.files}`] : []),
      ],
      handoff: handoff?.state ?? 'none',
      handoffExcerpt: handoff && fit(handoff.body, LIMITS.handoff),
      nextTitle: next,
    };
  };

  // The largest common limit for all texts with which the whole still fits
  let [fits, tooLong] = [1, BRIEF_LIMIT + 1];
  while (tooLong - fits > 1) {
    const middle = Math.floor((fits + tooLong) / 2);
    if (JSON.stringify(build(middle)).length <= BRIEF_LIMIT) fits = middle;
    else tooLong = middle;
  }
  return build(fits);
}

/** A name for a session that continues `title`: the next free number. */
export function nextTitle(title: string, existing: string[]): string {
  const own = split(title);
  const numbers = existing.map(split).filter((t) => t.name === own.name).map((t) => t.number);
  return `${own.name} (${Math.max(own.number, ...numbers) + 1})`;
}

/** Up to two digits: "Report (2024)" is a name, not the 2024th session. */
function split(title: string): { name: string; number: number } {
  const line = title.replace(/\s+/g, ' ').trim();
  const [, name, number] = /^(.+) \(([2-9]|[1-9]\d)\)$/.exec(line) ?? [];
  return name === undefined ? { name: line, number: 1 } : { name, number: Number(number) };
}

// ---------------------------------------------------------------- reading

/** With `onlyHuman`: the requests and answers of the user, divided into parts of their own. */
export function readPart(sessionId: string, part: number, onlyHuman = false): { part: number; parts: number; text: string } {
  const log = readLog(requireCard(sessionId));
  const parts = toParts(onlyHuman ? log.filter((m) => m.role === 'human' || m.role === 'answer') : log);
  const text = parts[part - 1];
  if (text === undefined) {
    throw new Error(`ckeep: нет части ${part}, есть 1–${parts.length} / no part ${part}, valid parts are 1–${parts.length}`);
  }
  return { part, parts: parts.length, text };
}

export const renderMessages = (messages: LogMessage[]): string[] => messages.map((m) => `${renderMessage(m)}\n\n`);

/** At least one part. Joined without a separator, the parts give the whole text: nothing is lost or repeated. */
export function toParts(messages: LogMessage[]): string[] {
  const parts = [''];
  for (const piece of renderMessages(messages).flatMap(splitText)) {
    if (parts.at(-1) !== '' && parts.at(-1)!.length + piece.length > PART_LIMIT) parts.push('');
    parts[parts.length - 1] += piece;
  }
  return parts;
}

/** Pieces of at most PART_LIMIT characters; at least one. */
export function splitText(text: string): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > PART_LIMIT) {
    const end = cutPoint(rest);
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...pieces, rest];
}

/** Where to divide a text that is longer than a part: after a line if one ends nearby, and never inside an emoji. */
function cutPoint(text: string): number {
  const line = text.lastIndexOf('\n', PART_LIMIT - 1) + 1;
  if (line > PART_LIMIT * 0.9) return line;
  return /[\ud800-\udbff]/.test(text[PART_LIMIT - 1]!) ? PART_LIMIT - 1 : PART_LIMIT;
}
