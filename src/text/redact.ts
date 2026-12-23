type Rule = [pattern: RegExp, replacement: string | ((match: string, ...groups: string[]) => string)];

/** Names whose value is secret. Only the end of a name matters: DB_PASSWORD, accessToken, x-api-key, TOKEN_PROD. */
const NAME =
  '((?:password|passwd|passphrase|(?<=[_-])pass|pwd|secret|token|пароль|токен' +
  '|(?:api|access|private|secret|encryption|signing|master|role|auth)[_-]?key)' +
  '(?:_(?:production|prod|staging|dev|test|live|local|old|new)|_?\\d{1,3})?)';
/** What stands between a name and its value: `=`, `": "`, `: string = `, `"] = `. */
const ASSIGN = '((?:\\\\{0,3}["\'`]\\]?)?(?:[ \\t]*:[ \\t]*string(?=[ \\t]*=))?[ \\t]*(?::=|[:=])[ \\t]*)';

const QUOTED = new RegExp(`${NAME}${ASSIGN}(\\\\{0,3}["'\`])((?:(?!\\3)(?:\\\\.|[^\\\\\\n])){1,20000})`, 'gi');
const ENV = new RegExp(`${NAME}(=)((?:(?!\\\\[nrt"'])[^\\s"'\`]){1,20000})`, 'gi');
const BARE = new RegExp(`${NAME}${ASSIGN}([^\\s"'\`&,;|(){}[\\]<>\\\\]{1,20000})([([]?)`, 'gi');

/** An argument in a shell command: either a quote and the text after it, or a word. */
const ARGUMENT =
  '(?:(\\\\{0,3}["\'])((?:(?!\\QUOTE)(?:\\\\.|[^\\\\\\n])){1,20000})|((?:(?!\\\\[nrt"\'])[^\\s"\'`;|&<>()]){1,20000}))';
const argument = (quoteGroup: number) => ARGUMENT.replace('QUOTE', String(quoteGroup));

const FLAG = new RegExp(`((?:(?<![\\w-])|(?<=\\\\[nrt]))--(?!no-)[\\w-]{0,40}?)${NAME}([ \\t]+|=)${argument(4)}`, 'gi');
const USER_FLAG = new RegExp(`((?<![\\w-])(?:-[a-zA-Z]{0,6}u[ \\t]+|--(?:proxy-)?user(?:[ \\t]+|=)))${argument(2)}`, 'g');
/** From the name of a program to the end of its command. Separators inside quotes do not end it. */
const commandOf = (programs: string) =>
  new RegExp(`(?<![\\w-])(?:${programs})(?=[ \\t])(?:\\\\\\r?\\n|(?!\\\\[nr])(?:"[^"\\n]*"|'[^'\\n]*'|[^\\n;|&])){0,20000}`, 'g');
const DB_COMMAND = commandOf('mysql|mysqldump|mysqladmin|mariadb|mariadb-dump|psql|redis-cli');
const DB_PASSWORD_FLAG = new RegExp(`([ \\t]-p[ \\t]*)${argument(2)}`, 'g');
/** Spaces between arguments; a command may continue on the next line. */
const GAP = '(?:[ \\t]|\\\\\\r?\\n){1,100}';
const CURL_COMMAND = commandOf('curl');
/** `-ubob:pass`, `-sSubob:pass`. Only flags without a value may stand before "u": in `-ofub:c` it is part of a file name. */
const CURL_USER_FLAG = new RegExp(`((?<![\\w-])-[0-46afgGiIjJklLMnNOpqRsSvVZ#]{0,10}u)(?![ \\t])${argument(2)}`, 'g');
/** Only before the program that sshpass runs: in `sshpass -e ssh -p 22` the second flag is a port. */
const SSHPASS_FLAG = new RegExp(
  `((?:(?<![\\w-])|(?<=\\\\[nrt]))sshpass` +
    `(?:${GAP}-(?:v{1,5}|P[ \\t]{0,100}(?:"[^"\\n]{0,200}"|'[^'\\n]{0,200}'|[^\\s"'-][^\\s"']{0,200}))){0,5}` +
    `${GAP}-v{0,5}p)((?:${GAP})?)${argument(3)}`,
  'g',
);
const REDIS_PASSWORD_FLAG = new RegExp(`([ \\t]-a[ \\t]+)${argument(2)}`, 'g');

/**
 * Specific formats go first, the general "name = value" goes last.
 * Every pattern must stay linear: a repeated part either cannot start in the middle of itself, or has a length limit.
 */
const RULES: Rule[] = [
  [
    /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:[^-]|-(?!----)){0,50000}-{5,}END [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g,
    '[secret:private-key]',
  ],
  // The same block cut off before its end
  [
    /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY(?: BLOCK)?-----(?:(?:\\[nr]|\s){1,4}[A-Za-z0-9+/=]{40,20000})+/g,
    '[secret:private-key]',
  ],
  [/(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, '[secret:aws]'],
  [/(?:gh[opsur]_[A-Za-z0-9_]{36,}|ghs_\d+_eyJ[\w-]+)(?:\.[\w-]{16,}){0,2}|github_pat_\w{20,}/g, '[secret:github]'],
  [/(?:(?<![A-Za-z0-9]|[A-Za-z0-9]-)|(?<=\\[nrt]))sk-ant-[\w-]{10,}/g, '[secret:api-key]'],
  // Only lowercase words with hyphens are a CSS class, not a key
  [
    /(?:(?<!\w|\w-)|(?<=\\[nrt]))sk-(?=[\w-]{0,100}(?:[0-9A-Z]|[a-z]{20}))[\w-]{20,}/g,
    '[secret:api-key]',
  ],
  [/[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, '[secret:api-key]'],
  [/(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}/g, '[secret:slack]'],
  [/npm_[A-Za-z0-9]{36,}/g, '[secret:npm]'],
  [/AIza[\w-]{35,}/g, '[secret:google]'],
  [/(?:(?<![\w-])|(?<=\\[nrt]))eyJ[\w-]{8,}\.[\w-]*(?:\.[\w-]{4,}){1,3}/g, '[secret:jwt]'],
  [/(\bAuthorization\\?["']?[ \t]*[:=][ \t]*\\?["'`]?Bearer[ \t]+)[\w.~+/=-]{6,}(?<!\.)/gi, '$1[secret:bearer]'],
  [/(\bAuthorization\\?["']?[ \t]*[:=][ \t]*\\?["'`]?Basic[ \t]+)[\w+/=-]{6,}/gi, '$1[secret:password]'],
  [/(\bBearer[ \t]+)(?=[\w.~+/=-]{0,100}\d)[\w.~+/=-]{16,}(?<!\.)/gi, '$1[secret:bearer]'],
  [
    /(:\/\/[^\s/:@[\]"'`<>]*:)(?!\$[{(]|\$\w+@|[<{]|\[secret:)[^\s/?#"'`<>]+(?=@)/g,
    '$1[secret:password]',
  ],
  [
    FLAG,
    (match, dashes, name, separator, quote = '', quoted, word) =>
      isFlagSecret(name!, separator!, quoted, word)
        ? `${dashes}${name}${separator}${quote}[secret:value]`
        : match,
  ],
  [USER_FLAG, hideUserPassword],
  [CURL_COMMAND, (command) => command.replace(CURL_USER_FLAG, hideUserPassword)],
  [
    SSHPASS_FLAG,
    (match, flag, gap, quote = '', quoted, word) =>
      isSshPassword(gap!, quoted, word) ? `${flag}${gap}${quote}[secret:value]` : match,
  ],
  [
    DB_COMMAND,
    (command) =>
      command.replace(
        command.startsWith('redis-cli') ? REDIS_PASSWORD_FLAG : DB_PASSWORD_FLAG,
        (match: string, flag: string, quote = '', quoted?: string, word?: string) =>
          isDbSecret(command, flag, quoted ?? word!) ? `${flag}${quote}[secret:value]` : match,
      ),
  ],
  [
    QUOTED,
    (match, name, assign, quote, value) =>
      (assign === '=' && isEnvSecret(name!, value!)) || isQuotedSecret(name!, value!)
        ? `${name}${assign}${quote}[secret:value]`
        : match,
  ],
  [ENV, (match, name, assign, value) => (isEnvSecret(name!, value!) ? `${name}${assign}[secret:value]` : match)],
  [
    BARE,
    (match, name, assign, value, bracket) => {
      const secret = value!.replace(/[.:]{1,3}$/, ''); // the end of a sentence
      if (bracket || !isBareSecret(name!, secret)) return match;
      return `${name}${assign}[secret:value]${value!.slice(secret.length)}`;
    },
  ],
];

/** Replaces passwords, keys and tokens with marks like [secret:github]. */
export function redact(text: string): string {
  return RULES.reduce(
    (result, [pattern, replacement]) =>
      typeof replacement === 'string' ? result.replace(pattern, replacement) : result.replace(pattern, replacement),
    text,
  );
}

function hideUserPassword(match: string, flag: string, quote = '', quoted?: string, word?: string): string {
  const [, user, password] = /^([^\s:[]+):(.+)$/.exec(quoted ?? word!) ?? [];
  if (!user || !password || isReference(password) || password.startsWith('//')) return match; // -u https://…
  if (user === password || /^\d+:\d+$/.test(`${user}:${password}`)) return match; // docker run -u 1000:1000
  return `${flag}${quote}${user}:[secret:password]`;
}

/** After a space it may also be a sentence about the flag. */
function isSshPassword(gap: string, quoted?: string, word?: string): boolean {
  if (isReference(quoted ?? word!)) return false;
  return quoted !== undefined || !gap || !(word === '\\' || /^[а-яё]+[,.:]?$/i.test(word!) || PROSE.test(word!));
}

function isQuotedSecret(name: string, value: string): boolean {
  if (isReference(value) || isTooPlain(name, value) || TYPE_OR_LABEL.test(value)) return false;
  if (/\s/.test(value)) return /\d/.test(value) && !value.includes('[secret:'); // otherwise a phrase from the interface
  if (/^[А-ЯЁа-яё]+$/.test(value)) return false;
  return !(isToken(name) && /^[^A-Za-z0-9]*$|^[A-Za-z_-]{1,15}$/.test(value)); // token = 'comma'
}

function isFlagSecret(name: string, separator: string, quoted?: string, word?: string): boolean {
  const value = quoted ?? word!;
  if (isReference(value) || isTooPlain(name, value)) return false;
  if (quoted !== undefined || separator === '=') return true;
  // Another flag, the end of a line, usage text, `docker build --secret id=…`, or a sentence about the flag
  return !/^(?:[-\\[#]|id=)/.test(value) && !/^[а-яё]+[,.:]?$/i.test(value) && !PROSE.test(value);
}

const PROSE =
  /^(?:a|an|and|are|argument|as|but|by|can|does|flag|flags|for|from|has|if|in|instead|is|must|on|option|options|or|parameter|should|string|that|the|to|value|was|when|which|will|with|you|your)[,.:]?$/i;

function isDbSecret(command: string, flag: string, value: string): boolean {
  if (isReference(value) || /\s/.test(value)) return false;
  const separate = /[ \t]$/.test(flag);
  if (separate && /^[-\\]/.test(value)) return false; // another flag or the end of a line
  // A port: "psql -p5432", "docker run --name mysql -p 3306:3306"
  return !(/^\d{1,5}(?::\d{1,5})*$/.test(value) && (command.startsWith('psql') || (separate && / -p/.test(flag))));
}

/** NAME=value without spaces is a .env file or a shell, so any text is a value and not a variable. */
function isEnvSecret(name: string, value: string): boolean {
  if (name !== name.toUpperCase()) return false;
  return !isReference(value) && !isTooPlain(name, value) && !/^[A-Za-z_][\w.]*[([]/.test(value);
}

/** Without quotes a value looks the same as a variable or a type, so a digit is required. */
function isBareSecret(name: string, value: string): boolean {
  if (isReference(value) || isTooPlain(name, value)) return false;
  if (!/\d/.test(value) || value.length < 6) return false;
  const isPath = /^[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)+$/.test(value); // req.headers.token1
  if (isPath && !/\w{20}/.test(value)) return false;
  return value.length >= 24 || !/token|passw|pwd|secret|key|sha\d|int\d|base64/i.test(value); // token2, Uint8Array
}

const TYPE_OR_LABEL = /^(?:string|number|text|password|passwd|secret|token|api[_-]?key|required|optional|hidden)$/i;

/** Not the secret itself but where it comes from: a variable, a placeholder, a file, a link, or an existing mark. */
function isReference(value: string): boolean {
  return (
    /^(?:\$[{(]|\$(?:[A-Z_][A-Z0-9_]*|[a-z_]+|\d|)$|<|\{|%[sdv]$|\[secret:|[=>])/.test(value) ||
    /^(?:true|false|null|undefined|none)$/i.test(value) ||
    /^(?:https?:\/\/|~\/|\.{1,2}\/|\/(?:Users|home|etc|var|tmp|opt|usr|run|private)\/)/.test(value)
  );
}

/** Numbers next to "token" are counters and dates; only a password may consist of digits. PWD is also the current folder. */
function isTooPlain(name: string, value: string): boolean {
  if (/pwd$/i.test(name) && value.startsWith('/')) return true;
  return /^[\d.,:_-]+$/.test(value) && (!/pass|pwd|пароль/i.test(name) || value.length < 4);
}

const isToken = (name: string) => /token|токен/i.test(name);
