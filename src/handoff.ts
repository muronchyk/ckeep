import { writeFileAtomic } from './config.ts';
import { PART_LIMIT, renderMessages, requireCard, savedHandoff, toParts } from './session.ts';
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
