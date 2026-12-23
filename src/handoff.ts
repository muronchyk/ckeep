import { writeFileAtomic } from './config.ts';
import { PART_LIMIT, renderMessages, requireCard, savedHandoff, splitText, toParts } from './session.ts';
import { handoffPath, readLog, renderHead } from './store.ts';
import { redact } from './text/redact.ts';

export type Handoff =
  | { state: 'fresh'; body: string }
  /** `added`: the messages after the saved handoff, as in readPart. Null: too long or unknown, read the session again. */
  | { state: 'stale'; body: string; added: string | null; parts: number }
  | { state: 'none'; parts: number };

/** One handoff per session: a new one replaces the old one. */
export function saveHandoff(sessionId: string, body: string): void {
  const card = requireCard(sessionId);
  const text = redact(body).trim();
  if (!text) throw new Error('ckeep: handoff пуст, сохранять нечего / the handoff is empty, nothing to save');
  const head = { saved_at: new Date().toISOString(), messages: readLog(card).length, last_human_uuid: card.lastHumanUuid };
  writeFileAtomic(handoffPath(card.path), `${renderHead(head)}${text}\n`);
}

/** Fresh as long as the user has written nothing after it. */
export function getHandoff(sessionId: string): Handoff {
  const card = requireCard(sessionId);
  const saved = savedHandoff(card);
  if (saved?.state === 'fresh') return { state: 'fresh', body: saved.body };

  const log = readLog(card);
  const parts = toParts(log).length;
  if (!saved) return { state: 'none', parts };
  const { body, messages } = saved;
  const added = messages === null ? '' : renderMessages(log.filter((m) => m.n > messages)).join('');
  return { state: 'stale', body, added: added && added.length < PART_LIMIT ? added : null, parts };
}

export type HandoffPart = Handoff | { state: 'fresh' | 'stale'; body: string; added?: string | null; truncated: boolean; part: number; body_parts: number };

/**
 * The handoff as it is if it fits into one MCP reply, otherwise a part of it. The added messages come with the last part;
 * `added: null` comes with every part, because then the body alone is not enough and there is no need to read it on.
 */
export function handoffPart(sessionId: string, part = 1): HandoffPart {
  const handoff = getHandoff(sessionId);
  if (handoff.state === 'none') return handoff;
  const added = handoff.state === 'stale' ? handoff.added : null;
  const bodies = splitText(handoff.body);
  if (bodies.at(-1)!.length + (added?.length ?? 0) > PART_LIMIT) bodies.push('');
  const body = bodies[part - 1];
  if (body === undefined) {
    throw new Error(`ckeep: нет части ${part}, есть 1–${bodies.length} / no part ${part}, valid parts are 1–${bodies.length}`);
  }
  if (bodies.length === 1) return handoff;
  const truncated = part < bodies.length;
  const result = { ...handoff, body, truncated, part, body_parts: bodies.length };
  if (!truncated || added === null) return result;
  const { added: _, ...withoutAdded } = { added, ...result };
  return withoutAdded;
}
