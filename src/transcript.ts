export type Role = 'human' | 'assistant' | 'answer' | 'plan' | 'agent_report';

export type Event =
  | { kind: 'line'; uuid: string; ts: string; cwd?: string } // every user or assistant line
  | { kind: 'message'; uuid: string; role: Role; ts: string; text: string }
  | { kind: 'file'; toolUseId: string; path: string; ts: string }
  | { kind: 'command'; toolUseId: string; command: string; ts: string }
  | { kind: 'tool_error'; toolUseId: string }
  | { kind: 'title'; title: string; source: 'custom' | 'ai' }
  | { kind: 'broken' }; // not a JSON object, or a user or assistant line without a message

type Json = Record<string, unknown>;
interface Message {
  role: Role;
  text: string;
}

/** Turns one line of a transcript into events. The format is internal to Claude Code, so no field is trusted. Never throws. */
export function parseLine(line: string): Event[] {
  if (!line.trim()) return [];
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return [{ kind: 'broken' }];
  }
  if (!isObject(data)) return [{ kind: 'broken' }];
  switch (data.type) {
    case 'custom-title':
      return titleEvents(data.customTitle, 'custom');
    case 'ai-title':
      return titleEvents(data.aiTitle, 'ai');
    case 'user':
    case 'assistant':
      return isObject(data.message) ? conversationEvents(data, data.message.content) : [{ kind: 'broken' }];
    default:
      return [];
  }
}

function titleEvents(value: unknown, source: 'custom' | 'ai'): Event[] {
  const title = str(value).trim();
  return title ? [{ kind: 'title', title, source }] : [];
}

function conversationEvents(data: Json, content: unknown): Event[] {
  const uuid = str(data.uuid);
  const ts = str(data.timestamp);
  const cwd = str(data.cwd);
  const line: Event = { kind: 'line', uuid, ts, ...(cwd && { cwd }) };
  if (data.isSidechain || data.isCompactSummary) return [line];

  const fromUser = data.type === 'user';
  const messages = fromUser ? userMessages(data, content) : assistantMessages(data, content);
  return [
    line,
    ...messages
      .map(({ role, text }): Event => ({ kind: 'message', uuid, role, ts, text: text.trim() }))
      .filter((e) => e.kind === 'message' && e.text),
    ...(fromUser ? toolErrors(content) : data.isMeta ? [] : toolUses(content, ts)),
  ];
}

function assistantMessages(data: Json, content: unknown): Message[] {
  return data.isMeta ? [] : [{ role: 'assistant', text: joinTexts(content) }];
}

/** The order matters: handbacks are also isMeta, and tool results have no origin. */
function userMessages(data: Json, content: unknown): Message[] {
  const origin = isObject(data.origin) ? data.origin : null;
  if (origin?.kind === 'peer') return handbackReport(origin);
  if (origin?.kind === 'task-notification') return notificationReports(joinTexts(content));

  const fromTool = toolMessages(data.toolUseResult, content);
  if (fromTool.length > 0) return fromTool;

  if (data.isMeta) return [];
  const isHuman = origin ? origin.kind === 'human' : !data.toolUseResult && !blocks(content).some(isToolResult);
  return isHuman ? [{ role: 'human', text: texts(content).map(cleanHumanText).filter(Boolean).join('\n\n') }] : [];
}

function handbackReport(origin: Json): Message[] {
  if (!origin.handback) return [];
  return [{ role: 'agent_report', text: str(origin.handbackReportText).trim() || str(origin.body) }];
}

function notificationReports(text: string): Message[] {
  return text.split('</task-notification>').flatMap((part): Message[] => {
    const open = part.indexOf('<result>');
    const close = part.lastIndexOf('</result>'); // the report itself may mention the tag
    if (open < 0 || close < open) return [];
    const result = part.slice(open + '<result>'.length, close);
    return result.includes('report was delivered to you as a message') ? [] : [{ role: 'agent_report', text: result }];
  });
}

/** Tool results that are part of the conversation: answers to questions, approved plans, agent reports. */
function toolMessages(result: unknown, content: unknown): Message[] {
  if (!isObject(result)) return [];
  if (result.questions && isObject(result.answers)) {
    return Object.entries(result.answers).flatMap(([question, value]): Message[] => {
      const reply = Array.isArray(value) ? value.filter((v) => typeof v === 'string').join(', ') : str(value);
      return reply.trim() ? [{ role: 'answer', text: `${question} → ${reply}` }] : [];
    });
  }
  if (str(result.plan)) {
    return blocks(content).some(isFailedResult) ? [] : [{ role: 'plan', text: str(result.plan) }];
  }
  if (result.status === 'completed' && result.agentId) return [{ role: 'agent_report', text: joinTexts(result.content) }];
  return [];
}

function toolErrors(content: unknown): Event[] {
  return blocks(content).flatMap((b): Event[] => {
    const toolUseId = str(b.tool_use_id);
    return isFailedResult(b) && toolUseId ? [{ kind: 'tool_error', toolUseId }] : [];
  });
}

function toolUses(content: unknown, ts: string): Event[] {
  return blocks(content).flatMap((b): Event[] => {
    if (b.type !== 'tool_use' || !isObject(b.input)) return [];
    const toolUseId = str(b.id);
    if (b.name === 'Bash') {
      const command = str(b.input.command);
      return command.trim() ? [{ kind: 'command', toolUseId, command, ts }] : [];
    }
    const path = changedFile(b.name, b.input);
    return path ? [{ kind: 'file', toolUseId, path, ts }] : [];
  });
}

function changedFile(tool: unknown, input: Json): string {
  if (tool === 'Edit' || tool === 'Write') return str(input.file_path);
  if (tool === 'NotebookEdit') return str(input.notebook_path);
  return '';
}

/** Removes what Claude Code itself adds to the text of the human. */
function cleanHumanText(text: string): string {
  const cleaned = unwrapCommand(cutTag(cutTag(text, 'system-reminder'), 'local-command-stdout')).trim();
  return cleaned.startsWith('<local-command-stdout>') || cleaned.startsWith('[Request interrupted') ? '' : cleaned;
}

/** <command-name>/x</command-name>…<command-args>y</command-args> → /x y */
function unwrapCommand(text: string): string {
  if (!findTag(text, 'command-name')) return text;
  const rest = cutTag(text, 'command-message');
  const name = findTag(rest, 'command-name');
  if (!name) return text;
  const args = findTag(rest, 'command-args', name.end);
  const command = `${name.inner.trim()} ${args?.inner.trim() ?? ''}`.trim();
  return rest.slice(0, name.start) + command + rest.slice((args ?? name).end);
}

function cutTag(text: string, tag: string): string {
  let kept = '';
  let from = 0;
  for (let found = findTag(text, tag); found; found = findTag(text, tag, from)) {
    kept += text.slice(from, found.start);
    from = found.end;
  }
  return kept + text.slice(from);
}

/** indexOf instead of a regular expression: the time stays linear on long texts with unclosed tags. */
function findTag(text: string, tag: string, from = 0): { start: number; end: number; inner: string } | null {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = text.indexOf(open, from);
  if (start < 0) return null;
  const closeAt = text.indexOf(close, start + open.length);
  if (closeAt < 0) return null;
  return { start, end: closeAt + close.length, inner: text.slice(start + open.length, closeAt) };
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const blocks = (content: unknown): Json[] => (Array.isArray(content) ? content.filter(isObject) : []);
const isToolResult = (b: Json) => b.type === 'tool_result';
const isFailedResult = (b: Json) => isToolResult(b) && b.is_error === true;

/** Content is a string or an array of blocks. */
const texts = (content: unknown): string[] =>
  typeof content === 'string' ? [content] : blocks(content).flatMap((b) => (b.type === 'text' ? [str(b.text)] : []));
const joinTexts = (content: unknown): string => texts(content).filter((t) => t.trim()).join('\n\n');
