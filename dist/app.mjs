// src/cli.ts
import { appendFileSync, existsSync as existsSync3, readFileSync as readFileSync6 } from "node:fs";
import { join as join6, resolve as resolve5 } from "node:path";
import { parseArgs } from "node:util";

// src/manage.ts
import { mkdirSync as mkdirSync3, readdirSync as readdirSync2, readFileSync as readFileSync5, rmdirSync as rmdirSync2, rmSync as rmSync3, statSync as statSync3 } from "node:fs";
import { basename as basename3, dirname as dirname4, join as join5, resolve as resolve3 } from "node:path";

// src/config.ts
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync as readFileSync2, renameSync, rmSync, writeFileSync } from "node:fs";
import { join as join2 } from "node:path";

// src/paths.ts
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
function storeDir() {
  return process.env.CKEEP_HOME || join(homedir(), ".ckeep");
}
function projectsDir() {
  return process.env.CKEEP_PROJECTS_DIR || join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
}
function ancestors(dir) {
  const parent = dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}
function mainPath(p) {
  if (!isAbsolute(p)) return p;
  for (const dir of ancestors(p)) {
    const git = join(dir, ".git");
    if (isDirectory(git)) break;
    const repo = worktreeRepo(git);
    if (repo) return join(repo, relative(dir, p));
  }
  return withoutWorktreeFolder(p);
}
function worktreeRepo(gitFile) {
  let text;
  try {
    text = readFileSync(gitFile, "utf8");
  } catch {
    return null;
  }
  const gitdir = /^gitdir: (.+?)\s*$/m.exec(text)?.[1];
  if (!gitdir) return null;
  return /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(dirname(gitFile), gitdir))?.[1] || null;
}
function withoutWorktreeFolder(p) {
  const match = /^(.+?)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(.*)$/s.exec(p);
  return match ? withoutWorktreeFolder(match[1] + match[2]) : p;
}
function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// src/config.ts
var configFile = () => join2(storeDir(), "config.json");
function loadConfig() {
  const file = configFile();
  let text;
  try {
    text = readFileSync2(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    return parseConfig(text);
  } catch (e) {
    const reason = e.message;
    throw new Error(`ckeep: \u043D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 / cannot read settings: ${file}: ${reason}`, { cause: e });
  }
}
function saveConfig(c) {
  const dir = storeDir();
  mkdirSync(dir, { recursive: true, mode: 448 });
  chmodSync(dir, 448);
  writeFileAtomic(configFile(), `${JSON.stringify(c, null, 2)}
`);
}
function writeFileAtomic(file, text) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 384 });
    renameSync(temporary, file);
  } catch (e) {
    rmSync(temporary, { force: true });
    throw e;
  }
}
function parseConfig(text) {
  const data = JSON.parse(text);
  if (!isObject(data)) throw new Error("expected an object");
  const c = { autoCheck: true, exclude: [], forgotten: [], workspaces: [], ...data };
  if (typeof c.autoCheck !== "boolean") throw new Error("autoCheck: expected true or false");
  if (!isStrings(c.exclude)) throw new Error("exclude: expected a list of strings");
  if (!isStrings(c.forgotten)) throw new Error("forgotten: expected a list of strings");
  if (!isWorkspaces(c.workspaces)) throw new Error("workspaces: expected a list of { name, roots, explicit? }");
  return c;
}
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
var isWorkspaces = (v) => Array.isArray(v) && v.every(
  (w) => isObject(w) && typeof w.name === "string" && isStrings(w.roots) && (w.explicit === void 0 || typeof w.explicit === "boolean")
);

// src/session.ts
import { readFileSync as readFileSync4 } from "node:fs";

// src/store.ts
import {
  chmodSync as chmodSync2,
  closeSync,
  existsSync as existsSync2,
  mkdirSync as mkdirSync2,
  openSync,
  readdirSync,
  readFileSync as readFileSync3,
  readSync,
  renameSync as renameSync2,
  rmdirSync,
  rmSync as rmSync2,
  statSync as statSync2
} from "node:fs";
import { basename as basename2, dirname as dirname3, join as join4 } from "node:path";

// src/text/redact.ts
var NAME = "((?:password|passwd|passphrase|(?<=[_-])pass|pwd|secret|token|\u043F\u0430\u0440\u043E\u043B\u044C|\u0442\u043E\u043A\u0435\u043D|(?:api|access|private|secret|encryption|signing|master|role|auth)[_-]?key)(?:_(?:production|prod|staging|dev|test|live|local|old|new)|_?\\d{1,3})?)";
var ASSIGN = "((?:\\\\{0,3}[\"'`]\\]?)?(?:[ \\t]*:[ \\t]*string(?=[ \\t]*=))?[ \\t]*(?::=|[:=])[ \\t]*)";
var QUOTED = new RegExp(`${NAME}${ASSIGN}(\\\\{0,3}["'\`])((?:(?!\\3)(?:\\\\.|[^\\\\\\n])){1,20000})`, "gi");
var ENV = new RegExp(`${NAME}(=)((?:(?!\\\\[nrt"'])[^\\s"'\`]){1,20000})`, "gi");
var BARE = new RegExp(`${NAME}${ASSIGN}([^\\s"'\`&,;|(){}[\\]<>\\\\]{1,20000})([([]?)`, "gi");
var ARGUMENT = `(?:(\\\\{0,3}["'])((?:(?!\\QUOTE)(?:\\\\.|[^\\\\\\n])){1,20000})|((?:(?!\\\\[nrt"'])[^\\s"'\`;|&<>()]){1,20000}))`;
var argument = (quoteGroup) => ARGUMENT.replace("QUOTE", String(quoteGroup));
var FLAG = new RegExp(`((?:(?<![\\w-])|(?<=\\\\[nrt]))--(?!no-)[\\w-]{0,40}?)${NAME}([ \\t]+|=)${argument(4)}`, "gi");
var USER_FLAG = new RegExp(`((?<![\\w-])(?:-[a-zA-Z]{0,6}u[ \\t]+|--(?:proxy-)?user(?:[ \\t]+|=)))${argument(2)}`, "g");
var DB_COMMAND = /(?<![\w-])(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump|psql|redis-cli)(?=[ \t])(?:\\\r?\n|(?!\\[nr])(?:"[^"\n]*"|'[^'\n]*'|[^\n;|&])){0,20000}/g;
var DB_PASSWORD_FLAG = new RegExp(`([ \\t]-p[ \\t]*)${argument(2)}`, "g");
var REDIS_PASSWORD_FLAG = new RegExp(`([ \\t]-a[ \\t]+)${argument(2)}`, "g");
var RULES = [
  [
    /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:[^-]|-(?!----)){0,50000}-{5,}END [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g,
    "[secret:private-key]"
  ],
  // The same block cut off before its end
  [
    /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:(?:\\[nr]|\s){1,4}[A-Za-z0-9+/=]{40,20000})+/g,
    "[secret:private-key]"
  ],
  [/(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, "[secret:aws]"],
  [/(?:gh[opsur]_[A-Za-z0-9_]{36,}|ghs_\d+_eyJ[\w-]+)(?:\.[\w-]{16,}){0,2}|github_pat_\w{20,}/g, "[secret:github]"],
  [/(?:(?<![A-Za-z0-9]|[A-Za-z0-9]-)|(?<=\\[nrt]))sk-ant-[\w-]{10,}/g, "[secret:api-key]"],
  // Only lowercase words with hyphens are a CSS class, not a key
  [
    /(?:(?<!\w|\w-)|(?<=\\[nrt]))sk-(?=[\w-]{0,100}(?:[0-9A-Z]|[a-z]{20}))[\w-]{20,}/g,
    "[secret:api-key]"
  ],
  [/[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, "[secret:api-key]"],
  [/(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}/g, "[secret:slack]"],
  [/npm_[A-Za-z0-9]{36,}/g, "[secret:npm]"],
  [/AIza[\w-]{35,}/g, "[secret:google]"],
  [/(?:(?<![\w-])|(?<=\\[nrt]))eyJ[\w-]{8,}\.[\w-]*(?:\.[\w-]{4,}){1,3}/g, "[secret:jwt]"],
  [/(\bAuthorization\\?["']?[ \t]*[:=][ \t]*\\?["'`]?Bearer[ \t]+)[\w.~+/=-]{6,}(?<!\.)/gi, "$1[secret:bearer]"],
  [/(\bAuthorization\\?["']?[ \t]*[:=][ \t]*\\?["'`]?Basic[ \t]+)[\w+/=-]{6,}/gi, "$1[secret:password]"],
  [/(\bBearer[ \t]+)(?=[\w.~+/=-]{0,100}\d)[\w.~+/=-]{16,}(?<!\.)/gi, "$1[secret:bearer]"],
  [
    /(:\/\/[^\s/:@[\]"'`<>]*:)(?!\$[{(]|\$\w+@|[<{]|\[secret:)[^\s/?#"'`<>]+(?=@)/g,
    "$1[secret:password]"
  ],
  [
    FLAG,
    (match, dashes, name, separator, quote = "", quoted, word) => isFlagSecret(name, separator, quoted, word) ? `${dashes}${name}${separator}${quote}[secret:value]` : match
  ],
  [
    USER_FLAG,
    (match, flag, quote = "", quoted, word) => {
      const [, user, password] = /^([^\s:[]+):(.+)$/.exec(quoted ?? word) ?? [];
      if (!user || !password || isReference(password) || password.startsWith("//")) return match;
      if (user === password || /^\d+:\d+$/.test(`${user}:${password}`)) return match;
      return `${flag}${quote}${user}:[secret:password]`;
    }
  ],
  [
    DB_COMMAND,
    (command) => command.replace(
      command.startsWith("redis-cli") ? REDIS_PASSWORD_FLAG : DB_PASSWORD_FLAG,
      (match, flag, quote = "", quoted, word) => isDbSecret(command, flag, quoted ?? word) ? `${flag}${quote}[secret:value]` : match
    )
  ],
  [
    QUOTED,
    (match, name, assign, quote, value) => assign === "=" && isEnvSecret(name, value) || isQuotedSecret(name, value) ? `${name}${assign}${quote}[secret:value]` : match
  ],
  [ENV, (match, name, assign, value) => isEnvSecret(name, value) ? `${name}${assign}[secret:value]` : match],
  [
    BARE,
    (match, name, assign, value, bracket) => {
      const secret = value.replace(/[.:]{1,3}$/, "");
      if (bracket || !isBareSecret(name, secret)) return match;
      return `${name}${assign}[secret:value]${value.slice(secret.length)}`;
    }
  ]
];
function redact(text) {
  return RULES.reduce(
    (result, [pattern, replacement]) => typeof replacement === "string" ? result.replace(pattern, replacement) : result.replace(pattern, replacement),
    text
  );
}
function isQuotedSecret(name, value) {
  if (isReference(value) || isTooPlain(name, value) || TYPE_OR_LABEL.test(value)) return false;
  if (/\s/.test(value)) return /\d/.test(value) && !value.includes("[secret:");
  if (/^[А-ЯЁа-яё]+$/.test(value)) return false;
  return !(isToken(name) && /^[^A-Za-z0-9]*$|^[A-Za-z_-]{1,15}$/.test(value));
}
function isFlagSecret(name, separator, quoted, word) {
  const value = quoted ?? word;
  if (isReference(value) || isTooPlain(name, value)) return false;
  if (quoted !== void 0 || separator === "=") return true;
  return !/^(?:[-\\[#]|id=)/.test(value) && !/^[а-яё]+[,.:]?$/i.test(value) && !PROSE.test(value);
}
var PROSE = /^(?:a|an|and|are|argument|as|but|by|can|does|flag|flags|for|from|has|if|in|instead|is|must|on|option|options|or|parameter|should|string|that|the|to|value|was|when|which|will|with|you|your)[,.:]?$/i;
function isDbSecret(command, flag, value) {
  if (isReference(value) || /\s/.test(value)) return false;
  const separate = /[ \t]$/.test(flag);
  if (separate && /^[-\\]/.test(value)) return false;
  return !(/^\d{1,5}(?::\d{1,5})*$/.test(value) && (command.startsWith("psql") || separate && / -p/.test(flag)));
}
function isEnvSecret(name, value) {
  if (name !== name.toUpperCase()) return false;
  return !isReference(value) && !isTooPlain(name, value) && !/^[A-Za-z_][\w.]*[([]/.test(value);
}
function isBareSecret(name, value) {
  if (isReference(value) || isTooPlain(name, value)) return false;
  if (!/\d/.test(value) || value.length < 6) return false;
  const isPath = /^[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)+$/.test(value);
  if (isPath && !/\w{20}/.test(value)) return false;
  return value.length >= 24 || !/token|passw|pwd|secret|key|sha\d|int\d|base64/i.test(value);
}
var TYPE_OR_LABEL = /^(?:string|number|text|password|passwd|secret|token|api[_-]?key|required|optional|hidden)$/i;
function isReference(value) {
  return /^(?:\$[{(]|\$(?:[A-Z_][A-Z0-9_]*|[a-z_]+|\d|)$|<|\{|%[sdv]$|\[secret:|[=>])/.test(value) || /^(?:true|false|null|undefined|none)$/i.test(value) || /^(?:https?:\/\/|~\/|\.{1,2}\/|\/(?:Users|home|etc|var|tmp|opt|usr|run|private)\/)/.test(value);
}
function isTooPlain(name, value) {
  if (/pwd$/i.test(name) && value.startsWith("/")) return true;
  return /^[\d.,:_-]+$/.test(value) && (!/pass|pwd|пароль/i.test(name) || value.length < 4);
}
var isToken = (name) => /token|токен/i.test(name);

// src/transcript.ts
function parseLine(line) {
  if (!line.trim()) return [];
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    return [{ kind: "broken" }];
  }
  if (!isObject2(data)) return [{ kind: "broken" }];
  switch (data.type) {
    case "custom-title":
      return titleEvents(data.customTitle, "custom");
    case "ai-title":
      return titleEvents(data.aiTitle, "ai");
    case "user":
    case "assistant":
      return isObject2(data.message) ? conversationEvents(data, data.message.content) : [{ kind: "broken" }];
    default:
      return [];
  }
}
function titleEvents(value, source) {
  const title = str(value).trim();
  return title ? [{ kind: "title", title, source }] : [];
}
function conversationEvents(data, content) {
  const uuid = str(data.uuid);
  const ts = str(data.timestamp);
  const cwd = str(data.cwd);
  const line = { kind: "line", uuid, ts, ...cwd && { cwd } };
  if (data.isSidechain || data.isCompactSummary) return [line];
  const fromUser = data.type === "user";
  const messages = fromUser ? userMessages(data, content) : assistantMessages(data, content);
  return [
    line,
    ...messages.map(({ role, text }) => ({ kind: "message", uuid, role, ts, text: text.trim() })).filter((e) => e.kind === "message" && e.text),
    ...fromUser ? toolErrors(content) : data.isMeta ? [] : toolUses(content, ts)
  ];
}
function assistantMessages(data, content) {
  return data.isMeta ? [] : [{ role: "assistant", text: joinTexts(content) }];
}
function userMessages(data, content) {
  const origin = isObject2(data.origin) ? data.origin : null;
  if (origin?.kind === "peer") return handbackReport(origin);
  if (origin?.kind === "task-notification") return notificationReports(joinTexts(content));
  const fromTool = toolMessages(data.toolUseResult, content);
  if (fromTool.length > 0) return fromTool;
  if (data.isMeta) return [];
  const isHuman = origin ? origin.kind === "human" : !data.toolUseResult && !blocks(content).some(isToolResult);
  return isHuman ? [{ role: "human", text: texts(content).map(cleanHumanText).filter(Boolean).join("\n\n") }] : [];
}
function handbackReport(origin) {
  if (!origin.handback) return [];
  return [{ role: "agent_report", text: str(origin.handbackReportText).trim() || str(origin.body) }];
}
function notificationReports(text) {
  return text.split("</task-notification>").flatMap((part) => {
    const open = part.indexOf("<result>");
    const close = part.lastIndexOf("</result>");
    if (open < 0 || close < open) return [];
    const result = part.slice(open + "<result>".length, close);
    return result.includes("report was delivered to you as a message") ? [] : [{ role: "agent_report", text: result }];
  });
}
function toolMessages(result, content) {
  if (!isObject2(result)) return [];
  if (result.questions && isObject2(result.answers)) {
    return Object.entries(result.answers).flatMap(([question, value]) => {
      const reply = Array.isArray(value) ? value.filter((v) => typeof v === "string").join(", ") : str(value);
      return reply.trim() ? [{ role: "answer", text: `${question} \u2192 ${reply}` }] : [];
    });
  }
  if (str(result.plan)) {
    return blocks(content).some(isFailedResult) ? [] : [{ role: "plan", text: str(result.plan) }];
  }
  if (result.status === "completed" && result.agentId) return [{ role: "agent_report", text: joinTexts(result.content) }];
  return [];
}
function toolErrors(content) {
  return blocks(content).flatMap((b) => {
    const toolUseId = str(b.tool_use_id);
    return isFailedResult(b) && toolUseId ? [{ kind: "tool_error", toolUseId }] : [];
  });
}
function toolUses(content, ts) {
  return blocks(content).flatMap((b) => {
    if (b.type !== "tool_use" || !isObject2(b.input)) return [];
    const toolUseId = str(b.id);
    if (b.name === "Bash") {
      const command = str(b.input.command);
      return command.trim() ? [{ kind: "command", toolUseId, command, ts }] : [];
    }
    const path = changedFile(b.name, b.input);
    return path ? [{ kind: "file", toolUseId, path, ts }] : [];
  });
}
function changedFile(tool, input) {
  if (tool === "Edit" || tool === "Write") return str(input.file_path);
  if (tool === "NotebookEdit") return str(input.notebook_path);
  return "";
}
function cleanHumanText(text) {
  const cleaned = unwrapCommand(cutTag(cutTag(text, "system-reminder"), "local-command-stdout")).trim();
  return cleaned.startsWith("<local-command-stdout>") || cleaned.startsWith("[Request interrupted") ? "" : cleaned;
}
function unwrapCommand(text) {
  if (!findTag(text, "command-name")) return text;
  const rest = cutTag(text, "command-message");
  const name = findTag(rest, "command-name");
  if (!name) return text;
  const args = findTag(rest, "command-args", name.end);
  const command = `${name.inner.trim()} ${args?.inner.trim() ?? ""}`.trim();
  return rest.slice(0, name.start) + command + rest.slice((args ?? name).end);
}
function cutTag(text, tag) {
  let kept = "";
  let from = 0;
  for (let found = findTag(text, tag); found; found = findTag(text, tag, from)) {
    kept += text.slice(from, found.start);
    from = found.end;
  }
  return kept + text.slice(from);
}
function findTag(text, tag, from = 0) {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const start = text.indexOf(open, from);
  if (start < 0) return null;
  const closeAt = text.indexOf(close, start + open.length);
  if (closeAt < 0) return null;
  return { start, end: closeAt + close.length, inner: text.slice(start + open.length, closeAt) };
}
var isObject2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" ? v : "";
var blocks = (content) => Array.isArray(content) ? content.filter(isObject2) : [];
var isToolResult = (b) => b.type === "tool_result";
var isFailedResult = (b) => isToolResult(b) && b.is_error === true;
var texts = (content) => typeof content === "string" ? [content] : blocks(content).flatMap((b) => b.type === "text" ? [str(b.text)] : []);
var joinTexts = (content) => texts(content).filter((t) => t.trim()).join("\n\n");

// src/workspace.ts
import { existsSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename, dirname as dirname2, isAbsolute as isAbsolute2, join as join3, relative as relative2, resolve as resolve2, sep } from "node:path";
var RESERVED = ["config.json", "state.json", "import.log", "index.db"];
var HOME = "home";
function workspaceOf(c, dir) {
  const path = mainPath(resolve2(dir));
  const roots = c.workspaces.flatMap((w) => w.roots.map((root2) => ({ name: w.name, root: root2, explicit: w.explicit === true }))).sort((a, b) => b.root.length - a.root.length);
  const repo = gitRoot(path);
  const known = roots.find((r) => r.explicit && covers(r.root, path)) ?? roots.find((r) => !r.explicit && (repo ? relative2(r.root, repo) === "" : covers(r.root, path)));
  if (known) return { name: known.name, root: known.root, added: false };
  const root = repo ?? path;
  const name = freeName(c, root);
  c.workspaces.push({ name, roots: [root] });
  return { name, root, added: true };
}
function addWorkspace(c, root, name) {
  const path = mainPath(resolve2(root));
  const own = c.workspaces.find((w) => w.roots.includes(path));
  const keepsName = own !== void 0 && (name === void 0 || sameName(own.name, cleanName(name)));
  const result = keepsName ? own : { name: freeName(c, path, name), roots: own?.roots ?? [path] };
  result.explicit = true;
  const merged = c.workspaces.filter((w) => w !== result && (w === own || isNested(path, w.roots)));
  c.workspaces = c.workspaces.filter((w) => !merged.includes(w));
  if (!keepsName) c.workspaces.push(result);
  return { name: result.name, merged: merged.map((w) => w.name) };
}
function isNested(parent, roots) {
  return roots.length > 0 && roots.every((root) => covers(parent, root));
}
function relPath(root, p) {
  return isAbsolute2(p) && isInside(root, p) ? relative2(root, p) || "." : p;
}
function isInside(root, path) {
  const rel = relative2(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute2(rel);
}
function covers(root, path) {
  return isInside(root, homedir2()) ? relative2(root, path) === "" : isInside(root, path);
}
function gitRoot(path) {
  return ancestors(path).find((dir) => !isInside(dir, homedir2()) && existsSync(join3(dir, ".git"))) ?? null;
}
function freeName(c, root, wanted) {
  const isHome = relative2(root, homedir2()) === "";
  const taken = [...RESERVED, ...isHome ? [] : [HOME], ...c.workspaces.map((w) => w.name)];
  const isFree = (name2) => !taken.some((t) => sameName(t, name2));
  const name = cleanName(wanted ?? (isHome ? HOME : basename(root)));
  if (isFree(name)) return name;
  const long = cleanName(`${basename(dirname2(root))}-${name}`);
  if (isFree(long)) return long;
  let n = 2;
  while (!isFree(`${long}-${n}`)) n++;
  return `${long}-${n}`;
}
function cleanName(name) {
  const clean = name.normalize("NFC").replace(/[^\p{L}\p{N}._-]/gu, "-");
  return /^\.*$/.test(clean) ? "-".repeat(clean.length) || "root" : clean;
}
function sameName(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

// src/store.ts
var LIMITS = { command: 500, title: 80, request: 2e3, plan: 4e3, report: 1500, message: 600 };
var REPORTS = 2;
var LAST_MESSAGES = 6;
var stateFile = () => join4(storeDir(), "state.json");
var logPath = (card) => card.replace(/\.md$/, ".log.md");
var handoffPath = (card) => card.replace(/\.md$/, ".handoff.md");
function importAll() {
  const result = {
    setup: false,
    imported: 0,
    unchanged: 0,
    excluded: 0,
    empty: 0,
    broken: 0,
    newWorkspaces: [],
    failed: []
  };
  const config = loadConfig();
  if (!config) return result;
  result.setup = true;
  const state = loadState();
  const before = JSON.stringify([...state]);
  let cards;
  const run2 = { config, state, newWorkspaces: /* @__PURE__ */ new Set(), cards: () => cards ??= cardsById() };
  const attempt = (path, action) => {
    try {
      action();
    } catch (e) {
      result.failed.push({ path, error: e.message });
    }
  };
  attempt(storeDir(), () => chmodSync2(storeDir(), 448));
  for (const [id, path] of transcripts(attempt)) {
    attempt(path, () => {
      const { outcome, broken } = importSession(run2, id, path);
      result[outcome]++;
      result.broken += broken;
    });
  }
  if (JSON.stringify([...state]) !== before) {
    attempt(stateFile(), () => saveState(state));
  }
  result.newWorkspaces = [...run2.newWorkspaces];
  return result;
}
function transcripts(attempt) {
  const found = /* @__PURE__ */ new Map();
  const root = projectsDir();
  attempt(root, () => {
    for (const project of list(root)) {
      const dir = join4(root, project);
      attempt(dir, () => {
        for (const file of list(dir)) {
          if (!file.endsWith(".jsonl")) continue;
          const id = basename2(file, ".jsonl");
          const path = join4(dir, file);
          const known = found.get(id);
          if (!known || fileSize(path) > fileSize(known)) found.set(id, path);
        }
      });
    }
  });
  return found;
}
function transcriptIds() {
  const found = transcripts((_path, action) => {
    try {
      action();
    } catch {
    }
  });
  return new Set(found.keys());
}
function importSession(run2, id, path) {
  if (run2.config.forgotten.includes(id)) {
    run2.state.delete(id);
    return { outcome: "excluded", broken: 0 };
  }
  const known = run2.state.get(id);
  if (known && isExcluded(run2.config, known)) return { outcome: "excluded", broken: 0 };
  let source = statSync2(path);
  if (known?.card && source.size < known.size) {
    throw new Error("ckeep: \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442 \u0441\u0442\u0430\u043B \u043A\u043E\u0440\u043E\u0447\u0435, \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u0430\u044F \u043A\u043E\u043F\u0438\u044F \u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u0430 / transcript became shorter, the stored copy is kept");
  }
  if (known && known.size === source.size && known.mtime === source.mtimeMs) {
    const outcome = settled(run2, known);
    if (outcome) return { outcome, broken: 0 };
  }
  let rebuilt = rebuild(run2, id, path, source);
  const now = statSync2(path, { throwIfNoEntry: false });
  if (now && now.size > source.size) {
    source = now;
    rebuilt = rebuild(run2, id, path, source);
  }
  return rebuilt;
}
function settled(run2, entry) {
  if (entry.excluded) return null;
  if (!entry.card) return "empty";
  const card = join4(storeDir(), entry.card);
  if (!existsSync2(card) || !existsSync2(logPath(card))) return null;
  return findWorkspace(run2, entry.dir).name === dirname3(entry.card) ? "unchanged" : null;
}
function rebuild(run2, id, path, source) {
  const session = readSession(path);
  const { cwd, broken } = session;
  const known = run2.state.get(id);
  const translated = cwd && mainPath(cwd);
  const dir = translated === cwd && known?.cwd === cwd ? known.dir : translated;
  const entry = { card: known?.card ?? null, size: source.size, mtime: source.mtimeMs, cwd, dir };
  if (isExcluded(run2.config, entry)) {
    run2.state.set(id, { ...entry, excluded: true });
    return { outcome: "excluded", broken };
  }
  if (session.messages.length === 0) {
    run2.state.set(id, { ...entry, card: null });
    return { outcome: "empty", broken };
  }
  if (!cwd) throw new Error("ckeep: \u0432 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442\u0435 \u043D\u0435\u0442 \u0440\u0430\u0431\u043E\u0447\u0435\u0439 \u043F\u0430\u043F\u043A\u0438 / no working folder in the transcript");
  const { name, root } = findWorkspace(run2, dir);
  const fallback = new Date(source.mtimeMs).toISOString();
  const files = localPaths(session, root);
  const meta = {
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
    files
  };
  const card = writeSession(run2, meta, session.messages);
  run2.state.set(id, { ...entry, card });
  return { outcome: "imported", broken };
}
function findWorkspace(run2, dir) {
  const found = workspaceOf(run2.config, dir);
  if (!found.added) return found;
  const config = loadConfig() ?? run2.config;
  const again = workspaceOf(config, dir);
  if (again.added) {
    saveConfig(config);
    run2.newWorkspaces.add(again.name);
  }
  run2.config = config;
  return again;
}
function isExcluded(config, { cwd, dir }) {
  return cwd !== "" && config.exclude.some((root) => [cwd, dir].some((path) => relPath(root, path) !== path));
}
function localPaths(session, root) {
  const known = /* @__PURE__ */ new Map();
  const local = (path) => {
    const result = known.get(path) ?? redact(relPath(root, mainPath(path)));
    known.set(path, result);
    return result;
  };
  for (const m of session.messages) m.files = [...new Set(m.files.map(local))];
  return [...new Set(session.messages.flatMap((m) => m.files))];
}
function readSession(path) {
  const bytes = readFileSync3(path);
  const lines = bytes.toString("utf8", 0, bytes.lastIndexOf(10) + 1).split("\n");
  const s = {
    cwd: "",
    started: "",
    last: "",
    family: "",
    title: "",
    titleSource: null,
    lastHumanUuid: null,
    messages: [],
    broken: 0
  };
  const titles = { custom: "", ai: "" };
  const failed = /* @__PURE__ */ new Set();
  const edits = [];
  const commands = [];
  const current = () => Math.max(s.messages.length - 1, 0);
  for (const e of lines.flatMap(parseLine)) {
    switch (e.kind) {
      case "line": {
        const ts = validTime(e.ts);
        s.cwd ||= e.cwd ?? "";
        s.family ||= e.uuid;
        s.started ||= ts;
        s.last = ts || s.last;
        break;
      }
      case "message":
        s.messages.push({ n: s.messages.length + 1, role: e.role, ts: validTime(e.ts), text: redact(e.text), files: [], commands: [] });
        if (e.role === "human") s.lastHumanUuid = e.uuid || null;
        break;
      case "file":
        edits.push({ toolUseId: e.toolUseId, path: e.path, message: current() });
        break;
      case "command":
        commands.push({ command: cut(redact(e.command.trim()), LIMITS.command), message: current() });
        break;
      case "tool_error":
        failed.add(e.toolUseId);
        break;
      case "title":
        titles[e.source] = e.title;
        break;
      case "broken":
        s.broken++;
    }
  }
  for (const { toolUseId, path: path2, message } of edits) {
    if (!failed.has(toolUseId)) s.messages[message]?.files.push(path2);
  }
  for (const { command, message } of commands) s.messages[message]?.commands.push(command);
  s.titleSource = titles.custom ? "custom" : titles.ai ? "ai" : null;
  const request = s.messages.find((m) => m.role === "human") ?? s.messages[0];
  s.title = redact(titles.custom || titles.ai) || cut(request?.text.split("\n")[0].trim() ?? "", LIMITS.title);
  return s;
}
var validTime = (ts) => /^\d{4}-\d\d-\d\d[\w:.+-]*$/.test(ts) ? ts : "";
function cut(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "")}\u2026`;
}
function writeSession(run2, meta, messages) {
  const store = storeDir();
  const known = run2.cards().get(meta.id) ?? lostCard(run2, meta.id);
  const card = known.find((c) => dirname3(c) === meta.workspace) ?? freeCard(meta, known[0]);
  const path = join4(store, card);
  mkdirSync2(dirname3(path), { recursive: true, mode: 448 });
  writeFileAtomic(logPath(path), renderLog(meta.title, messages));
  writeFileAtomic(path, renderCard(meta, messages));
  for (const old of known) if (old !== card) moveAway(join4(store, old), path);
  run2.cards().set(meta.id, [card]);
  return card;
}
function lostCard(run2, id) {
  const card = run2.state.get(id)?.card;
  return card && !readCard(join4(storeDir(), card)) ? [card] : [];
}
function freeCard({ id, workspace, started }, moved) {
  const date = started.slice(0, 10);
  const names = [...moved ? [basename2(moved)] : [], `${date}-${id.slice(0, 8)}.md`];
  const isFree = (card) => !existsSync2(card) || readCard(card)?.id === id;
  const name = names.find((n) => isFree(join4(storeDir(), workspace, n))) ?? `${date}-${id}.md`;
  return join4(workspace, name);
}
function moveAway(old, card) {
  const [from, to] = [handoffPath(old), handoffPath(card)];
  if (modified(from) > modified(to)) {
    try {
      renameSync2(from, to);
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
  }
  for (const file of [from, logPath(old), old]) rmSync2(file, { force: true });
  try {
    rmdirSync(dirname3(old));
  } catch {
  }
}
var sectionText = (title, parts) => parts.length ? [`## ${title}
${parts.join("\n\n")}`] : [];
function renderCard(meta, messages) {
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
    files: meta.files
  };
  const of = (...roles) => messages.filter((m) => roles.includes(m.role));
  const dated = (m, max) => `### [${m.role}] ${m.ts}`.trimEnd() + `
${cut(m.text, max)}`;
  const answers = of("answer").map((m) => `- ${m.text.replaceAll("\n", "\n  ")}`);
  const sections = [
    `# ${oneLine(meta.title)}`,
    ...sectionText("\u0417\u0430\u043F\u0440\u043E\u0441", of("human").slice(0, 1).map((m) => cut(m.text, LIMITS.request))),
    ...sectionText("\u041F\u043B\u0430\u043D\u044B", of("plan").reverse().map((m) => dated(m, LIMITS.plan))),
    ...sectionText("\u041E\u0442\u0432\u0435\u0442\u044B \u043D\u0430 \u0432\u043E\u043F\u0440\u043E\u0441\u044B", answers.length ? [answers.join("\n")] : []),
    ...sectionText("\u041E\u0442\u0447\u0451\u0442\u044B \u0430\u0433\u0435\u043D\u0442\u043E\u0432", of("agent_report").slice(-REPORTS).map((m) => dated(m, LIMITS.report))),
    ...sectionText("\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 \u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u044F", of("human", "assistant").slice(-LAST_MESSAGES).map((m) => dated(m, LIMITS.message)))
  ];
  return `${renderHead(head)}${sections.join("\n\n")}
`;
}
function renderHead(head) {
  const lines = Object.entries(head).map(([key, value]) => `${key}: ${yamlValue(value)}`);
  return `---
${lines.join("\n")}
---
`;
}
function parseHead(head) {
  const data = {};
  try {
    for (const line of head.split("\n")) {
      const colon = line.indexOf(": ");
      if (colon > 0) data[line.slice(0, colon)] = JSON.parse(line.slice(colon + 2));
    }
  } catch {
    return null;
  }
  return data;
}
var yamlValue = (value) => JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
var oneLine = (text) => text.replace(/\s+/g, " ").trim();
var HEADER = /^### #(\d+) \[(\w+)\](?: (\S+))?$/;
var FILES = "[files] ";
var COMMANDS = "[commands] ";
var BREAK = " \u23CE ";
function renderLog(title, messages) {
  return `${[`# ${oneLine(title)}`, ...messages.map(renderMessage)].join("\n\n")}
`;
}
function renderMessage(m) {
  return [
    `### #${m.n} [${m.role}] ${m.ts}`.trimEnd(),
    m.text.replace(/^(?=\\*(?:### #|\[files\] |\[commands\] ))/gm, "\\"),
    ...m.files.map((f) => FILES + f.replaceAll("\n", BREAK)),
    ...m.commands.map((c) => COMMANDS + c.replaceAll("\n", BREAK))
  ].join("\n");
}
function readLog(card) {
  let log;
  try {
    log = readFileSync3(logPath(card.path), "utf8");
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  const messages = [];
  let text = [];
  const finish = () => {
    const last = messages.at(-1);
    if (last) last.text = text.slice(0, -1).join("\n");
    text = [];
  };
  for (const line of log.split("\n")) {
    const header = HEADER.exec(line);
    const current = messages.at(-1);
    if (header) {
      finish();
      messages.push({ n: Number(header[1]), role: header[2], ts: header[3] ?? "", text: "", files: [], commands: [] });
    } else if (line.startsWith(FILES)) {
      current?.files.push(line.slice(FILES.length).replaceAll(BREAK, "\n"));
    } else if (line.startsWith(COMMANDS)) {
      current?.commands.push(line.slice(COMMANDS.length).replaceAll(BREAK, "\n"));
    } else {
      text.push(line.replace(/^\\(?=\\*(?:### #|\[files\] |\[commands\] ))/, ""));
    }
  }
  finish();
  return messages;
}
function listCards(workspace) {
  return cardFiles(workspace).flatMap((path) => readCard(path) ?? []);
}
function findCard(sessionId) {
  if (!sessionId) return null;
  const known = loadState().get(sessionId)?.card;
  const card = known ? readCard(join4(storeDir(), known)) : null;
  if (card?.id === sessionId) return card;
  const found = cardFiles().filter((path) => {
    const id = basename2(path, ".md").slice("2026-12-20-".length);
    return id !== "" && (sessionId.startsWith(id) || id.startsWith(sessionId));
  }).flatMap((path) => readCard(path) ?? []);
  const exact = found.find((c) => c.id === sessionId);
  if (exact) return exact;
  const similar = sessionId.length < 8 ? [] : found.filter((c) => c.id.startsWith(sessionId));
  return new Set(similar.map((c) => c.id)).size === 1 ? similar[0] : null;
}
function cardFiles(workspace) {
  const store = storeDir();
  return list(store).filter((name) => workspace === void 0 || name === workspace).flatMap((name) => list(join4(store, name)).map((file) => join4(store, name, file))).filter((path) => path.endsWith(".md") && !/\.(?:log|handoff)\.md$/.test(path));
}
function cardsById() {
  const cards = /* @__PURE__ */ new Map();
  for (const { id, path } of listCards()) {
    cards.set(id, [...cards.get(id) ?? [], join4(basename2(dirname3(path)), basename2(path))]);
  }
  return cards;
}
function readCard(path) {
  const head = readHead(path);
  if (head === null) return null;
  const data = parseHead(head);
  if (!data) return null;
  const str2 = (key) => typeof data[key] === "string" ? data[key] : "";
  if (!str2("id")) return null;
  const source = data.title_source;
  return {
    id: str2("id"),
    title: str2("title"),
    titleSource: source === "custom" || source === "ai" ? source : null,
    workspace: str2("workspace") || basename2(dirname3(path)),
    cwd: str2("cwd"),
    started: str2("started"),
    last: str2("last"),
    family: str2("family") || str2("id"),
    messages: typeof data.messages === "number" ? data.messages : 0,
    lastHumanUuid: str2("last_human_uuid") || null,
    files: Array.isArray(data.files) ? data.files.filter((f) => typeof f === "string") : [],
    path,
    hasHandoff: existsSync2(handoffPath(path))
  };
}
function readHead(path) {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
  try {
    let bytes = Buffer.alloc(0);
    for (let size2 = 4096; ; size2 *= 2) {
      const chunk = Buffer.alloc(size2);
      const read = readSync(fd, chunk);
      bytes = Buffer.concat([bytes, chunk.subarray(0, read)]);
      if (bytes.toString("latin1", 0, 4) !== "---\n") return null;
      const end = bytes.indexOf("\n---\n");
      if (end >= 0) return bytes.toString("utf8", 4, end);
      if (read === 0) return null;
    }
  } finally {
    closeSync(fd);
  }
}
function loadState() {
  try {
    const data = JSON.parse(readFileSync3(stateFile(), "utf8"));
    return new Map(Object.entries(data).filter(([, entry]) => isEntry(entry)));
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
function saveState(state) {
  writeFileAtomic(stateFile(), `${JSON.stringify(Object.fromEntries(state), null, 1)}
`);
}
var isEntry = (e) => typeof e?.size === "number" && typeof e.mtime === "number" && typeof e.cwd === "string" && typeof e.dir === "string" && (e.card === null || typeof e.card === "string");
function list(dir) {
  try {
    return readdirSync(dir).sort();
  } catch (e) {
    if (isMissing(e) || e.code === "ENOTDIR") return [];
    throw e;
  }
}
var isMissing = (e) => e.code === "ENOENT";
var fileSize = (path) => statSync2(path, { throwIfNoEntry: false })?.size ?? -1;
var modified = (path) => statSync2(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;

// src/session.ts
function requireConfig() {
  const config = loadConfig();
  if (!config) throw new Error("ckeep: \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D\u043E, \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 /ckeep:setup / not set up, run /ckeep:setup");
  return config;
}
function requireCard(sessionId) {
  requireConfig();
  const card = findCard(sessionId);
  if (!card) throw new Error(`ckeep: \u0441\u0435\u0441\u0441\u0438\u044F \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430 / session not found: ${sessionId}`);
  return card;
}
function savedHandoff(card) {
  let text;
  try {
    text = readFileSync4(handoffPath(card.path), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  const [, lines, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(text) ?? [];
  const head = lines === void 0 ? null : parseHead(lines);
  if (typeof head?.messages !== "number") return { state: "stale", body: text.trim(), messages: null };
  return {
    state: head.last_human_uuid === card.lastHumanUuid ? "fresh" : "stale",
    body: body.trim(),
    messages: head.messages
  };
}

// src/manage.ts
var LAST_ERRORS = 5;
function setup(dir, name) {
  const existing = loadConfig();
  const config = existing ?? { autoCheck: true, exclude: [], forgotten: [], workspaces: [] };
  const before = structuredClone(config);
  const wanted = name?.trim() || void 0;
  const root = wanted === void 0 && registeredRoot(config, dir) || ownRoot(dir);
  const { name: workspace, merged } = addWorkspace(config, root, wanted);
  const state = loadState();
  for (const card of listCards()) {
    const oldRoot = rootOf(before, card, state.get(card.id));
    if (card.workspace !== workspace && oldRoot && covers(root, resolve3(oldRoot, card.cwd))) move(card, oldRoot, workspace, root);
  }
  saveConfig(config);
  return { created: !existing, workspace, merged, result: importAll() };
}
function ownRoot(dir) {
  const path = mainPath(resolve3(dir));
  return gitRoot(path) ?? path;
}
function registeredRoot(config, dir) {
  const found = workspaceOf(structuredClone(config), dir);
  return config.workspaces.some((w) => w.name === found.name && w.explicit) ? found.root : null;
}
function move(card, oldRoot, workspace, root) {
  const local = (path2) => relPath(root, resolve3(oldRoot, path2));
  const path = join5(storeDir(), freeCard({ ...card, workspace }, card.path));
  mkdirSync3(dirname4(path), { recursive: true, mode: 448 });
  const log = readIfExists(logPath(card.path));
  if (log !== null) {
    const lines = log.split("\n").map((line) => line.startsWith(FILES) ? FILES + redact(local(line.slice(FILES.length))) : line);
    writeFileAtomic(logPath(path), lines.join("\n"));
  }
  const text = readFileSync5(card.path, "utf8");
  const end = text.indexOf("\n---\n");
  const files = [...new Set(card.files.map((file) => redact(local(file))))];
  const head = { ...parseHead(text.slice(4, end)), workspace, cwd: local(card.cwd), files };
  writeFileAtomic(path, renderHead(head) + text.slice(end + 5));
  for (const file of temporaryFiles(card)) rmSync3(file, { force: true });
  moveAway(card.path, path);
}
function rootOf(config, card, entry) {
  const roots = config.workspaces.find((w) => w.name === card.workspace)?.roots ?? [];
  return roots.find((root) => entry && relPath(root, entry.dir) === card.cwd) ?? roots[0] ?? null;
}
function forget(sessionId) {
  const { id, title, messages } = requireCard(sessionId);
  const config = requireConfig();
  if (!config.forgotten.includes(id)) config.forgotten.push(id);
  saveConfig(config);
  remove(listCards().filter((c) => c.id === id));
  return { title, messages };
}
function excludeDir(dir) {
  const config = requireConfig();
  const root = resolve3(dir);
  if (!config.exclude.includes(root)) config.exclude.push(root);
  saveConfig(config);
  return remove(cardsUnder(config, root));
}
function previewExclude(dir) {
  const ids = [...new Set(cardsUnder(requireConfig(), resolve3(dir)).map((c) => c.id))];
  const sources = transcriptIds();
  return { sessions: ids.length, lost: ids.filter((id) => !sources.has(id)).length };
}
function cardsUnder(config, root) {
  const state = loadState();
  return listCards().filter((card) => {
    const entry = state.get(card.id);
    const workspaceRoot = rootOf(config, card, entry);
    const folders = [entry?.cwd, entry?.dir, workspaceRoot && resolve3(workspaceRoot, card.cwd)];
    return folders.some((folder) => folder && relPath(root, folder) !== folder);
  });
}
function remove(cards) {
  for (const card of cards) {
    for (const file of [...temporaryFiles(card), handoffPath(card.path), logPath(card.path), card.path]) rmSync3(file, { force: true });
    try {
      rmdirSync2(dirname4(card.path));
    } catch {
    }
  }
  const ids = new Set(cards.map((c) => c.id));
  const state = loadState();
  const known = [...ids].filter((id) => state.delete(id));
  if (known.length) saveState(state);
  return ids.size;
}
function temporaryFiles(card) {
  const dir = dirname4(card.path);
  const name = basename3(card.path, ".md");
  return readdirSync2(dir).filter((file) => file.startsWith(`${name}.`) && /^(?:\.log|\.handoff)?\.md\.[\w-]+\.tmp$/.test(file.slice(name.length))).map((file) => join5(dir, file));
}
function status() {
  const store = storeDir();
  const lines = (readIfExists(join5(store, "import.log")) ?? "").split("\n").filter((line) => line.trim());
  const lastErrors = lines.slice(-LAST_ERRORS);
  const config = loadConfig();
  if (!config) return { setup: false, store, workspaces: [], sessions: 0, oldest: "", newest: "", bytes: 0, lastErrors };
  const cards = listCards();
  const counts = new Map(config.workspaces.map((w) => [w.name, 0]));
  for (const { workspace } of cards) counts.set(workspace, (counts.get(workspace) ?? 0) + 1);
  return {
    setup: true,
    store,
    workspaces: [...counts].map(([name, sessions]) => ({ name, sessions })),
    sessions: cards.length,
    oldest: cards.map((c) => c.started).sort()[0] ?? "",
    newest: cards.map((c) => c.last).sort().at(-1) ?? "",
    bytes: folderSize(store),
    lastErrors
  };
}
function folderSize(dir) {
  return readdirSync2(dir, { recursive: true, encoding: "utf8" }).map((file) => statSync3(join5(dir, file), { throwIfNoEntry: false })).reduce((sum, stat) => sum + (stat?.isFile() ? stat.size : 0), 0);
}
function readIfExists(path) {
  try {
    return readFileSync5(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// src/search.ts
import { homedir as homedir3 } from "node:os";
import { isAbsolute as isAbsolute3, normalize, resolve as resolve4 } from "node:path";
var LIMITS2 = { hits: 5, words: 12, snippets: 3, snippet: 240 };
function resolveWorkspace(c, nameOrPath) {
  const wanted = nameOrPath.trim().normalize("NFC");
  const names = c.workspaces.map((w) => w.name);
  if (names.includes(wanted)) return { workspace: wanted };
  const similar = names.filter((name) => name.toLowerCase() === wanted.toLowerCase());
  if (similar.length === 1) return { workspace: similar[0] };
  const isPath = isAbsolute3(wanted) || /^(?:~|\.\.?)(?:[\\/]|$)/.test(wanted);
  if (similar.length > 1 || !isPath) return { candidates: similar };
  const path = resolve4(wanted.replace(/^~/, () => homedir3()));
  const found = workspaceOf(structuredClone(c), path);
  return found.added ? { candidates: [] } : { workspace: found.name };
}
function search(o) {
  const config = settings();
  const words = usableWords(o.words ?? []);
  const filesOf = fileFinder(config, o.files ?? []);
  const cards = cardsIn(o.scope, o.exclude);
  const matches = cards.filter(during(o)).map((card) => matchSession(card, words, filesOf(card))).filter((m) => m.matched.length > 0).sort((a, b) => b.matched.length - a.matched.length || byLength(a.card, b.card));
  return onePerFamily(matches).sort(byRelevance).slice(0, limit(o.limit)).map((m) => toHit(m.card, cards, m.matched, snippets(m.card, words)));
}
function recent(o) {
  settings();
  const cards = cardsIn(o.scope, o.exclude);
  const latest = cards.filter(during(o)).sort((a, b) => byTime(a, b) || b.messages - a.messages);
  return onePerFamily(latest.map((card) => ({ card, day: startOfDay(lastTime(card)) }))).sort((a, b) => b.day - a.day || Number(b.card.hasHandoff) - Number(a.card.hasHandoff) || byTime(a.card, b.card)).slice(0, limit(o.limit)).map(({ card }) => toHit(card, cards));
}
function settings() {
  const config = loadConfig();
  if (!config) throw new Error("ckeep: \u043D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D\u043E, \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 /ckeep:setup / not set up, run /ckeep:setup");
  return config;
}
function cardsIn(scope, exclude) {
  const cards = /* @__PURE__ */ new Map();
  for (const card of listCards("all" in scope ? void 0 : scope.workspace)) {
    const known = cards.get(card.id);
    if (card.id !== exclude && (!known || card.messages > known.messages)) cards.set(card.id, card);
  }
  return [...cards.values()];
}
function during({ since, until }) {
  const from = since ? parseDate(since).start : -Infinity;
  const to = until ? parseDate(until).end : Infinity;
  return (card) => lastTime(card) >= from && lastTime(card) <= to;
}
function parseDate(text) {
  const [, date, time] = /^(\d{4}-\d\d-\d\d)([T ].+)?$/.exec(text.trim()) ?? [];
  const start = date && isRealDate(date) ? Date.parse(`${date}${time ?? "T00:00"}`) : NaN;
  if (Number.isNaN(start)) throw new Error(`ckeep: \u043D\u0435\u0432\u0435\u0440\u043D\u0430\u044F \u0434\u0430\u0442\u0430 / invalid date: ${text}`);
  if (time) return { start, end: start };
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return { start, end: next.getTime() - 1 };
}
function isRealDate(date) {
  const day = /* @__PURE__ */ new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date);
}
var lastTime = (card) => Date.parse(card.last) || 0;
var startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
var byTime = (a, b) => lastTime(b) - lastTime(a);
var byLength = (a, b) => b.messages - a.messages || byTime(a, b);
var byRelevance = (a, b) => b.matched.length - a.matched.length || Number(b.inCard) - Number(a.inCard) || byTime(a.card, b.card);
var limit = (wanted = LIMITS2.hits) => Math.max(0, wanted);
function onePerFamily(found) {
  const families = /* @__PURE__ */ new Map();
  for (const f of found) if (!families.has(f.card.family)) families.set(f.card.family, f);
  return [...families.values()];
}
function toHit(card, all, matched = [], found = []) {
  return {
    sessionId: card.id,
    workspace: card.workspace,
    title: card.title,
    lastAt: card.last,
    matched,
    snippets: found,
    files: card.files,
    forks: all.filter((c) => c.family === card.family && c !== card).map((c) => c.id),
    hasHandoff: card.hasHandoff
  };
}
function matchSession(card, words, files) {
  const found = /* @__PURE__ */ new Set();
  const look = (text) => {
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
function splitLog(messages) {
  const request = messages.find((m) => m.role === "human");
  const isMain = (m) => m === request || m.role === "plan" || m.role === "answer";
  const commands = messages.flatMap((m) => m.commands.map((text) => ({ role: "assistant", ts: m.ts, text })));
  return { main: messages.filter(isMain), other: [...messages.filter((m) => !isMain(m)), ...commands] };
}
function fileFinder(config, files) {
  const paths = files.map((given) => ({ given, path: isAbsolute3(given) ? mainPath(resolve4(given)) : normalize(given) }));
  const roots = new Map(config.workspaces.map((w) => [w.name, w.roots]));
  return (card) => {
    const changed = new Set(card.files.map((f) => f.normalize("NFC")));
    const found = /* @__PURE__ */ new Map();
    for (const { given, path } of paths) {
      const stored = [path, ...(roots.get(card.workspace) ?? []).map((root) => relPath(root, path))].map((p) => redact(p).normalize("NFC")).find((p) => changed.has(p));
      if (stored !== void 0 && !found.has(stored)) found.set(stored, given);
    }
    return [...found.values()];
  };
}
function usableWords(given) {
  const words = /* @__PURE__ */ new Map();
  for (const word of given.map((w) => w.trim())) {
    const { folded } = prepare(word);
    if ([...folded].length >= 2 && !words.has(folded)) words.set(folded, { given: word, folded });
  }
  return [...words.values()].slice(0, LIMITS2.words);
}
function prepare(source) {
  const text = source.normalize("NFC");
  let lower = text.toLowerCase();
  if (lower.length !== text.length) {
    lower = Array.from(text, (c) => c.toLowerCase().length === c.length ? c.toLowerCase() : c).join("");
  }
  return { text, folded: lower.replaceAll("\u0451", "\u0435") };
}
function indexOfWord({ text, folded }, word, from = 0) {
  for (let i = folded.indexOf(word, from); i >= 0; i = folded.indexOf(word, i + 1)) {
    const before = charBefore(text, i);
    if (!isLetterOrDigit(before)) return i;
    if (new RegExp("\\p{Ll}", "u").test(before) && new RegExp("^\\p{Lu}", "u").test(text.slice(i, i + 2))) return i;
  }
  return -1;
}
var isLetterOrDigit = (char) => /[\p{L}\p{N}]/u.test(char);
var charBefore = (text, i) => /.$/su.exec(text.slice(Math.max(0, i - 2), i))?.[0] ?? "";
function snippets(card, words) {
  if (words.length === 0) return [];
  const { main, other } = splitLog(readLog(card));
  let left = [...main, ...other].flatMap((message) => excerpts(message, words));
  const result = [];
  const shown = /* @__PURE__ */ new Set();
  while (left.length > 0 && result.length < LIMITS2.snippets) {
    const news = (e) => e.words.filter((w) => !shown.has(w)).length;
    const best = left.reduce((a, b) => news(b) > news(a) ? b : a);
    result.push(cutOut(best));
    for (const word of best.words) shown.add(word);
    left = left.filter((e) => e.source !== best.source || e.start >= best.end || e.end <= best.start);
  }
  return result;
}
function excerpts(source, words) {
  const prepared = prepare(source.text);
  const { text } = prepared;
  const message = { ...source, text };
  const size2 = LIMITS2.snippet - 2;
  return words.flatMap((word) => {
    const at = indexOfWord(prepared, word.folded);
    if (at < 0) return [];
    const lead = Math.max(0, Math.min(90, Math.floor((size2 - word.folded.length) / 2)));
    const start = Math.max(0, Math.min(at - lead, text.length - size2));
    const end = Math.min(text.length, start + size2);
    const visible = words.filter((w) => {
      const i = indexOfWord(prepared, w.folded, start);
      return i >= 0 && i + w.folded.length <= end;
    });
    return [{ source: message, start, end, words: visible }];
  });
}
function cutOut({ source: { role, ts, text }, start, end }) {
  const part = text.slice(start, end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "").trim();
  return { role, ts, text: `${start > 0 ? "\u2026" : ""}${part}${end < text.length ? "\u2026" : ""}` };
}

// src/cli.ts
var USAGE = `ckeep \u2013 \u0430\u0440\u0445\u0438\u0432 \u0441\u0435\u0441\u0441\u0438\u0439 Claude Code / archive of Claude Code sessions

  ckeep setup [--name <\u0438\u043C\u044F/name>]            \u043D\u0430\u0441\u0442\u0440\u043E\u0438\u0442\u044C \u0438 \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0432\u0441\u0451 / set up and import everything
  ckeep import [--quiet]                     \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u043D\u043E\u0432\u043E\u0435 / import what is new
  ckeep search [<\u0441\u043B\u043E\u0432\u0430/words>] [--workspace <\u0438\u043C\u044F/name>] [--all] [--since <\u0434\u0430\u0442\u0430/date>] [--until <\u0434\u0430\u0442\u0430/date>]
                                             \u043D\u0430\u0439\u0442\u0438 \u0441\u0435\u0441\u0441\u0438\u0438 / find sessions
  ckeep show <id> [--handoff]                \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0441\u0435\u0441\u0441\u0438\u044E / show a session
  ckeep forget <id> --yes                    \u0443\u0434\u0430\u043B\u0438\u0442\u044C \u0441\u0435\u0441\u0441\u0438\u044E / delete a session
  ckeep exclude <\u043F\u0430\u043F\u043A\u0430/folder> --yes         \u0438\u0441\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043F\u0430\u043F\u043A\u0443 \u0438 \u0443\u0434\u0430\u043B\u0438\u0442\u044C \u0435\u0451 \u0441\u0435\u0441\u0441\u0438\u0438 / exclude a folder and delete its sessions
  ckeep status                               \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 / status
  ckeep mcp                                  MCP-\u0441\u0435\u0440\u0432\u0435\u0440 \u0434\u043B\u044F Claude / MCP server for Claude
`;
var HINT = "\u041D\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043D\u043E. \u0417\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0435 ckeep setup \u0438\u043B\u0438 /ckeep:setup \u0432 Claude Code / Not set up. Run ckeep setup, or /ckeep:setup in Claude Code";
var COMMANDS2 = /* @__PURE__ */ new Map([
  ["setup", runSetup],
  ["import", runImport],
  ["status", runStatus],
  ["search", afterSetup(runSearch)],
  ["show", afterSetup(runShow)],
  ["forget", afterSetup(runForget)],
  ["exclude", afterSetup(runExclude)]
]);
async function runCli(argv) {
  const [name, ...args] = argv;
  if (name === void 0 || ["help", "--help", "-h"].includes(name)) {
    print(USAGE.trimEnd());
    return 0;
  }
  if (name === "import" && args.includes("--quiet")) return importQuietly(args);
  const command = COMMANDS2.get(name);
  if (!command) {
    process.stderr.write(USAGE);
    return 1;
  }
  process.stdout.on("error", (e) => {
    if (e.code !== "EPIPE") throw e;
  });
  try {
    return command(args);
  } catch (e) {
    const message = messageOf(e);
    warn(message.startsWith("ckeep: ") ? message : `ckeep: ${message}`);
    return 1;
  }
}
function runSetup(args) {
  const { name } = parse(args, { name: { type: "string" } }).values;
  const { created, workspace, merged, result } = setup(process.cwd(), name);
  if (created) {
    const { sessions, workspaces, store } = status();
    const n = workspaces.length;
    print(
      `\u0413\u043E\u0442\u043E\u0432\u043E, \u0441\u0435\u0441\u0441\u0438\u0439: ${sessions}, \u0432\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441\u043E\u0432: ${n}, \u0445\u0440\u0430\u043D\u0438\u043B\u0438\u0449\u0435: ${store} / Done, sessions: ${sessions}, workspaces: ${n}, store: ${store}`
    );
  } else {
    if (merged.length) print(`\u041E\u0431\u044A\u0435\u0434\u0438\u043D\u0435\u043D\u043E \u0432 ${workspace} / Merged into ${workspace}: ${merged.join(", ")}`);
    printStatus();
  }
  problems(result).forEach(warn);
  return 0;
}
function runImport(args) {
  parse(args, {});
  const r = importAll();
  if (!r.setup) {
    print(HINT);
    return 0;
  }
  print(
    `\u0418\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E: ${r.imported}, \u0431\u0435\u0437 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439: ${r.unchanged}, \u0438\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u043E: ${r.excluded}, \u043F\u0443\u0441\u0442\u044B\u0445: ${r.empty} / Imported: ${r.imported}, unchanged: ${r.unchanged}, excluded: ${r.excluded}, empty: ${r.empty}`
  );
  problems(r).forEach(warn);
  return 0;
}
function importQuietly(args) {
  try {
    parse(args, { quiet: { type: "boolean" } });
    logErrors(problems(importAll()));
  } catch (e) {
    logErrors([messageOf(e)]);
  }
  return 0;
}
function logErrors(messages) {
  try {
    if (messages.length === 0 || !existsSync3(join6(storeDir(), "config.json"))) return;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    appendFileSync(join6(storeDir(), "import.log"), messages.map((m) => `${now} ${m}
`).join(""), { mode: 384 });
  } catch {
  }
}
function problems({ failed, broken }) {
  const lines = failed.map(({ path, error }) => oneLine2(`${path}: ${error}`));
  return broken ? [...lines, `ckeep: \u043D\u0435\u0447\u0438\u0442\u0430\u0435\u043C\u044B\u0445 \u0441\u0442\u0440\u043E\u043A \u0432 \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442\u0430\u0445: ${broken} / unreadable lines: ${broken}`] : lines;
}
function runStatus(args) {
  parse(args, {});
  printStatus();
  return 0;
}
function printStatus() {
  const s = status();
  if (s.setup) {
    const period = s.sessions ? ` (${localTime(s.oldest)} \u2013 ${localTime(s.newest)})` : "";
    print(`\u0425\u0440\u0430\u043D\u0438\u043B\u0438\u0449\u0435 / Store: ${s.store}, ${size(s.bytes)}`);
    print(`\u0421\u0435\u0441\u0441\u0438\u0439 / Sessions: ${s.sessions}${period}`);
    print("\u0412\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441\u044B / Workspaces:");
    const width = Math.max(0, ...s.workspaces.map((w) => w.name.length));
    for (const { name, sessions } of s.workspaces) print(`  ${name.padEnd(width)}  ${sessions}`);
  } else {
    print(HINT);
  }
  if (s.lastErrors.length) {
    print("\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 \u043E\u0448\u0438\u0431\u043A\u0438 \u0438\u043C\u043F\u043E\u0440\u0442\u0430 / Last import errors:");
    for (const line of s.lastErrors) print(`  ${line.replace(/^\d{4}-\S+Z(?= )/, localTime)}`);
  }
}
function runSearch(args) {
  const { values, positionals } = parse(
    args,
    { workspace: { type: "string" }, all: { type: "boolean" }, since: { type: "string" }, until: { type: "string" } },
    true
  );
  if (values.all && values.workspace !== void 0) {
    throw new Error("ckeep: \u0443\u043A\u0430\u0436\u0438\u0442\u0435 \u0447\u0442\u043E-\u0442\u043E \u043E\u0434\u043D\u043E, --all \u0438\u043B\u0438 --workspace / use either --all or --workspace");
  }
  refresh();
  const scope = values.all ? { all: true } : { workspace: chooseWorkspace(values.workspace) };
  const options = { scope, since: values.since, until: values.until };
  const words = positionals.filter((w) => w.trim());
  const hits = words.length ? search({ ...options, words }) : recent(options);
  if (hits.length) print(hits.map((hit) => renderHit(hit, "all" in scope)).join("\n\n"));
  else if ("all" in scope) print("\u041D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u0432\u043E \u0432\u0441\u0435\u0445 \u0432\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441\u0430\u0445 / Nothing found in all workspaces");
  else print(`\u041D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u0432 ${scope.workspace} / Nothing found in ${scope.workspace}`);
  return 0;
}
function chooseWorkspace(wanted) {
  const config = requireConfig();
  if (wanted === void 0) return workspaceOf(structuredClone(config), process.cwd()).name;
  const found = resolveWorkspace(config, wanted);
  if ("workspace" in found) return found.workspace;
  if (found.candidates.length) {
    throw new Error(`ckeep: \u043F\u043E\u0434\u0445\u043E\u0434\u0438\u0442 \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0432\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441\u043E\u0432 / ambiguous workspace: ${wanted} (${found.candidates.join(", ")})`);
  }
  const known = config.workspaces.map((w) => w.name).join(", ") || "\u2013";
  throw new Error(`ckeep: \u0432\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D / workspace not found: ${wanted}. \u0415\u0441\u0442\u044C / available: ${known}`);
}
function renderHit(hit, withWorkspace) {
  const about = [
    localTime(hit.lastAt),
    hit.sessionId.slice(0, 8),
    ...withWorkspace ? [hit.workspace] : [],
    ...hit.hasHandoff ? ["handoff"] : []
  ];
  return [
    oneLine2(hit.title),
    `  ${about.join(" \xB7 ")}`,
    ...hit.matched.length ? [`  \u0441\u043E\u0432\u043F\u0430\u043B\u043E / matched: ${hit.matched.join(", ")}`] : [],
    ...hit.snippets.map((s) => `  [${s.role}] ${oneLine2(s.text)}`)
  ].join("\n");
}
function runShow(args) {
  const { values, positionals } = parse(args, { handoff: { type: "boolean" } }, true);
  const id = single(positionals, "\u0443\u043A\u0430\u0436\u0438\u0442\u0435 id \u0441\u0435\u0441\u0441\u0438\u0438 / give one session id");
  refresh();
  const card = requireCard(id);
  if (values.handoff) {
    const saved = savedHandoff(card);
    if (!saved) throw new Error(`ckeep: handoff \u043D\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D / no handoff saved: ${id}`);
    print(saved.body);
    if (saved.state === "stale") warn("ckeep: \u043F\u043E\u0441\u043B\u0435 handoff \u0432 \u0441\u0435\u0441\u0441\u0438\u0438 \u0435\u0441\u0442\u044C \u043D\u043E\u0432\u044B\u0435 \u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u044F / the session has newer messages than the handoff");
    return 0;
  }
  const text = readFileSync6(card.path, "utf8");
  const body = text.slice(text.indexOf("\n---\n") + 5).replace(/^# .*\n+/, "");
  const about = [
    `- id: ${card.id}`,
    `- \u0412\u043E\u0440\u043A\u0441\u043F\u0435\u0439\u0441 / Workspace: ${card.workspace}`,
    `- \u0414\u0430\u0442\u044B / Dates: ${localTime(card.started)} \u2013 ${localTime(card.last)}`,
    `- \u0421\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u0439 / Messages: ${card.messages}`,
    ...card.hasHandoff ? [`- Handoff: ckeep show ${card.id.slice(0, 8)} --handoff`] : []
  ];
  const files = card.files.length ? ["", "## \u0424\u0430\u0439\u043B\u044B / Files", ...card.files.map((f) => `- ${oneLine2(f)}`)] : [];
  const dated = body.replace(/^(### \[\w+\]) (\S+)$/gm, (_, role, ts) => `${role} ${localTime(ts)}`);
  print([`# ${oneLine2(card.title)}`, "", ...about, ...files, "", dated.trimEnd()].join("\n"));
  return 0;
}
function runForget(args) {
  const { values, positionals } = parse(args, { yes: { type: "boolean" } }, true);
  const id = single(positionals, "\u0443\u043A\u0430\u0436\u0438\u0442\u0435 id \u0441\u0435\u0441\u0441\u0438\u0438 / give one session id");
  refresh();
  if (!values.yes) {
    const { title: title2, messages: messages2 } = requireCard(id);
    print(`\u0411\u0443\u0434\u0435\u0442 \u0443\u0434\u0430\u043B\u0435\u043D\u0430 \u0441\u0435\u0441\u0441\u0438\u044F / This session will be deleted: ${oneLine2(title2)} (\u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u0439 / messages: ${messages2})`);
    print("\u0412\u0435\u0440\u043D\u0443\u0442\u044C \u0435\u0451 \u0431\u0443\u0434\u0435\u0442 \u043D\u0435\u043B\u044C\u0437\u044F. \u0427\u0442\u043E\u0431\u044B \u0443\u0434\u0430\u043B\u0438\u0442\u044C, \u0434\u043E\u0431\u0430\u0432\u044C\u0442\u0435 --yes / This cannot be undone. Add --yes to delete it");
    return 1;
  }
  const { title, messages } = forget(id);
  print(`\u0423\u0434\u0430\u043B\u0435\u043D\u043E / Deleted: ${oneLine2(title)} (\u0441\u043E\u043E\u0431\u0449\u0435\u043D\u0438\u0439 / messages: ${messages})`);
  return 0;
}
function runExclude(args) {
  const { values, positionals } = parse(args, { yes: { type: "boolean" } }, true);
  const dir = resolve5(single(positionals, "\u0443\u043A\u0430\u0436\u0438\u0442\u0435 \u043F\u0430\u043F\u043A\u0443 / give one folder"));
  refresh();
  if (!values.yes) {
    const { sessions, lost } = previewExclude(dir);
    print(`\u041F\u0430\u043F\u043A\u0430 / Folder: ${dir}`);
    print(
      `\u0411\u0443\u0434\u0435\u0442 \u0443\u0434\u0430\u043B\u0435\u043D\u043E \u0441\u0435\u0441\u0441\u0438\u0439: ${sessions}, \u0438\u0437 \u043D\u0438\u0445 \u0431\u0435\u0437 \u0438\u0441\u0445\u043E\u0434\u043D\u043E\u0433\u043E \u0442\u0440\u0430\u043D\u0441\u043A\u0440\u0438\u043F\u0442\u0430, \u0432\u0435\u0440\u043D\u0443\u0442\u044C \u043D\u0435\u043B\u044C\u0437\u044F: ${lost} / sessions to delete: ${sessions}, of them without a source transcript, cannot be imported again: ${lost}`
    );
    print("\u0427\u0442\u043E\u0431\u044B \u0438\u0441\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043F\u0430\u043F\u043A\u0443, \u0434\u043E\u0431\u0430\u0432\u044C\u0442\u0435 --yes / Add --yes to exclude the folder");
    return 1;
  }
  const deleted = excludeDir(dir);
  print(`\u041F\u0430\u043F\u043A\u0430 \u0438\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u0430, \u0443\u0434\u0430\u043B\u0435\u043D\u043E \u0441\u0435\u0441\u0441\u0438\u0439: ${deleted} / Folder excluded, sessions deleted: ${deleted}: ${dir}`);
  return 0;
}
function afterSetup(command) {
  return (args) => {
    requireConfig();
    return command(args);
  };
}
function refresh() {
  const { failed } = importAll();
  if (failed.length === 0) return;
  const n = failed.length;
  warn(`ckeep: \u043D\u0435 \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E: ${n}, \u043F\u043E\u0434\u0440\u043E\u0431\u043D\u0435\u0435: ckeep import / failed to import: ${n}, details: ckeep import`);
}
function parse(args, options, allowPositionals = false) {
  try {
    return parseArgs({ args, options, allowPositionals });
  } catch (e) {
    throw new Error(`ckeep: \u043D\u0435\u0432\u0435\u0440\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B / invalid arguments: ${messageOf(e)}`, { cause: e });
  }
}
function single(positionals, hint) {
  const [value, ...rest] = positionals;
  if (!value || rest.length) throw new Error(`ckeep: ${hint}`);
  return value;
}
var messageOf = (e) => oneLine2(e instanceof Error ? e.message : String(e));
var oneLine2 = (text) => text.replace(/\s+/g, " ").trim();
var printable = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
var print = (text) => void process.stdout.write(`${printable(text)}
`);
var warn = (text) => void process.stderr.write(`${printable(text)}
`);
function localTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "?";
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
var size = (bytes) => bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`;

// src/app.ts
process.umask(63);
async function run(argv) {
  switch (argv[0]) {
    case "mcp":
      process.stderr.write("ckeep: \u043A\u043E\u043C\u0430\u043D\u0434\u0430 mcp \u0435\u0449\u0451 \u043D\u0435 \u0433\u043E\u0442\u043E\u0432\u0430 / mcp is not implemented yet\n");
      return 1;
    default:
      return runCli(argv);
  }
}
process.exitCode = await run(process.argv.slice(2));
