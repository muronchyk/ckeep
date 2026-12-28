type Rule = [pattern: RegExp, replacement: string | ((match: string, ...groups: string[]) => string)];

/** The start of a token: not in the middle of a word. In JSON text a word may follow a written `\n`. */
const START = '(?:(?<![A-Za-z0-9_]|[A-Za-z0-9]-)|(?<=\\\\[nrt]))';

/** Not a lowercase word: there is a digit, or both upper and lower case. A random key may have no digits. */
const NOT_A_WORD = '(?:(?=[A-Za-z]{0,60}\\d)|(?=[a-z]{0,60}[A-Z])(?=[A-Z]{0,60}[a-z]))';

/** Keys of providers with a known prefix. Where the prefix looks like a word, the length, a digit or mixed case is what tells a key. */
const API_KEY = new RegExp(
  `${START}(?:${[
    'pplx-[A-Za-z0-9]{32,}', // Perplexity
    'gsk_[A-Za-z0-9]{32,}', // Groq
    'xai-[A-Za-z0-9]{40,}', // xAI
    'hf_[A-Za-z0-9]{30,}', // Hugging Face
    'r8_[A-Za-z0-9]{32,}', // Replicate
    'glpat-[\\w-]{20,}(?:\\.[0-9a-z]{2}\\.\\w{7,})?|glptt-[0-9a-f]{40}', // GitLab
    'do[opr]_v1_[0-9a-f]{64}', // DigitalOcean
    'lin_api_[A-Za-z0-9]{32,}', // Linear
    '(?:secret_[A-Za-z0-9]{43}|ntn_[A-Za-z0-9]{40})[A-Za-z0-9]*', // Notion
    'sntrys_[\\w+/=]{40,}|sntryu_[0-9a-f]{64}', // Sentry
    'ph[cx]_[A-Za-z0-9]{32,}', // PostHog
    'SG\\.[\\w-]{22}\\.[\\w-]{43}', // SendGrid
    `re_(?:[A-Za-z0-9]{8}_${NOT_A_WORD}[A-Za-z0-9]{20,}|(?=\\w{0,60}\\d)(?=\\w{0,60}[A-Z])\\w{20,})`, // Resend
    'key-[0-9a-f]{32}(?!\\w)', // Mailgun
    'SK[0-9a-f]{32}(?!\\w)', // Twilio
    '(?:[MNO][DTjz][AEIMQUYcgk][w-z0-5]){5}[\\w-]{2,8}\\.[\\w-]{6}\\.[\\w-]{27,}', // Discord: the first part is a number in base64
    'shp(?:at|ss|ca|pa)_[0-9a-fA-F]{32}', // Shopify
    '[prs]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/=]{24,}', // Stripe
    `(?:sk|appl|goog|amzn|strp)_${NOT_A_WORD}[A-Za-z0-9]{20,}`, // RevenueCat
    'sbp_[0-9a-f]{40}|sb_(?:secret|publishable)_[\\w-]{20,}', // Supabase
    '[ps]k\\.eyJ[\\w-]{16,}\\.[\\w-]{16,}', // Mapbox
    'pypi-AgE[\\w-]{50,}', // PyPI
    'dckr_[po]at_[\\w-]{20,}', // Docker Hub
    'dp\\.(?:st|pt|ct|sa)\\.(?:[a-z0-9_-]{2,35}\\.)?[A-Za-z0-9]{40,}', // Doppler
    'figd_[\\w-]{30,}', // Figma
    'ATATT3[\\w=-]{30,}', // Atlassian
  ].join('|')})`,
  'g',
);
/** In URLs the word "bot" stands right before the token. */
const TELEGRAM_TOKEN = new RegExp(`(?:${START}|(?<=\\bbot))\\d{8,10}:[\\w-]{35}(?![\\w-])`, 'g');

/** The last word of a name. Whether the whole name is secret is decided by `strengthOf`. */
const NAME =
  '((?:password|passwd|passphrase|pass|pwd|secret|token|key|auth|credentials?|dsn|signature|пароль|токен)' +
  '(?:_(?:production|prod|staging|dev|test|live|local|old|new)|_?\\d{1,3})?)' +
  '(?=[\\s"\'`\\]\\\\:=])(?<=([\\w.$а-яё-]{0,80}))';
/** What stands between a name and its value: `=`, `": "`, `: string = `, `"] = `. */
const ASSIGN = '((?:\\\\{0,3}["\'`]\\]?)?(?:[ \\t]*:[ \\t]*string(?=[ \\t]*=))?[ \\t]*(?::=|[:=])[ \\t]*)';
const ASSIGNMENT = new RegExp(NAME + ASSIGN, 'gi');
const FLAG = new RegExp(`(?:(?<![\\w-])|(?<=\\\\[nrt]))--(?!no-)[\\w-]{0,40}?${NAME}([ \\t]+|=)`, 'gi');

const QUOTED = /(\\{0,3}["'`])((?:(?!\1)(?:\\.|[^\\\n])){1,20000})/y;
/**
 * Unquoted values are read twice: the start is enough to decide, and only a secret is read to its end.
 * Otherwise `token=token=token=…` would be read again and again.
 */
const unquoted = (char: string) => ({ start: new RegExp(`${char}{1,64}`, 'y'), whole: new RegExp(`${char}{1,20000}`, 'y') });
const ENV_VALUE = unquoted('(?:(?!\\\\[nrt"\'])[^\\s"\'`])');
const SHELL_WORD = unquoted('(?:(?!\\\\[nrt"\'])[^\\s"\'`;|&<>()])');
const BARE_VALUE = unquoted('[^\\s"\'`&,;|(){}[\\]<>\\\\]');

const JSON_ASSIGNMENT = new RegExp(`(?:_JSON|[a-z]Json)${ASSIGN}(?=\\\\{0,3}["'\`]?\\{)`, 'g');
const JSON_QUOTED = /(\\{0,3}["'`])((?:(?!\1)(?:\\[^]|[^\\])){1,20000})/y;

const COOKIE =
  /((?<![\w-])(?:Set-)?Cookie\\{0,3}["'`]?[ \t]{0,20}:[ \t]{0,20}\\{0,3}["'`]?)(?=[^\s=;,"'`(){}[\]]{1,200}=)((?:(?!\\[nrt"'])[^"'`\n]){1,20000})/gi;
const URL_PARAMETER =
  /([?&#](?:[\w.-]{0,40}(?:api[_-]?key|token|secret|signature|password)|sig|key)=)([^\s&#"'`<>()[\]\\]{1,20000})/gi;

/** An argument in a shell command: either a quote and the text after it, or a word. */
const ARGUMENT =
  '(?:(\\\\{0,3}["\'])((?:(?!\\QUOTE)(?:\\\\.|[^\\\\\\n])){1,20000})|((?:(?!\\\\[nrt"\'])[^\\s"\'`;|&<>()]){1,20000}))';
const argument = (quoteGroup: number) => ARGUMENT.replace('QUOTE', String(quoteGroup));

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
  [API_KEY, '[secret:api-key]'],
  [TELEGRAM_TOKEN, '[secret:api-key]'],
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
  // Sentry DSN and the like: a key instead of a user name
  [/(:\/\/)(?=[A-Za-z]{0,200}\d)[A-Za-z0-9]{20,200}(?=@)/g, '$1[secret:value]'],
  [COOKIE, (match, name, value) => (isCookie(value!) ? `${name}[secret:cookie]` : match)],
  [
    URL_PARAMETER,
    (match, name, value) => {
      const isSecret = /^.key=$/i.test(name!) ? /^(?=.*\d).{16,}$/.test(value!) : value!.length >= 6;
      return isSecret && !isReference(value!) ? `${name}[secret:value]` : match;
    },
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
];

/** Replaces passwords, keys and tokens with marks like [secret:github]. */
export function redact(text: string): string {
  let result = RULES.reduce(
    (t, [pattern, replacement]) =>
      typeof replacement === 'string' ? t.replace(pattern, replacement) : t.replace(pattern, replacement),
    text,
  );
  if (result.includes('private_key')) result = hideValues(result, JSON_ASSIGNMENT, findServiceAccount);
  result = hideValues(result, FLAG, findFlagValue);
  result = hideValues(result, ASSIGNMENT, findAssignedValue);
  return result.replace(GOOGLE_ACCESS_TOKEN, '[secret:google]');
}

/** After the names, because `access_token=ya29.…` is already covered by its name. */
const GOOGLE_ACCESS_TOKEN = new RegExp(`${START}ya29\\.(?:[a-z]\\.)?[\\w-]{20,}`, 'g');

type Range = [from: number, to: number];

/**
 * Finds names with `head` and hides the values that `find` returns.
 * If there is no secret after a name, the search goes on right after the name: its value may contain another one.
 */
function hideValues(text: string, head: RegExp, find: (text: string, at: number, match: RegExpExecArray) => Range | null): string {
  let result = '';
  let done = 0;
  head.lastIndex = 0;
  for (let match = head.exec(text); match; match = head.exec(text)) {
    const range = find(text, head.lastIndex, match);
    if (!range) continue;
    result += `${text.slice(done, range[0])}[secret:value]`;
    done = head.lastIndex = range[1];
  }
  return result + text.slice(done);
}

function readAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** The range of an unquoted value, if its start looks like a secret. */
function findUnquoted(text: string, at: number, value: ReturnType<typeof unquoted>, isSecret: (start: string) => boolean): Range | null {
  const start = readAt(value.start, text, at)?.[0];
  if (!start || !isSecret(start)) return null;
  return [at, at + readAt(value.whole, text, at)![0].length];
}

function findAssignedValue(text: string, at: number, match: RegExpExecArray): Range | null {
  const [, name = '', id = '', assign = ''] = match;
  const strength = strengthOf(name, id);
  if (!strength) return null;
  const isEnv = assign === '=' && name === name.toUpperCase();
  const isEnvValue = (value: string) => isEnv && (strength === 'sure' || strength === 'env') && isEnvSecret(name, value);

  const quoted = readAt(QUOTED, text, at);
  if (quoted) {
    const [whole, quote = '', value = ''] = quoted;
    const isSecret = isEnvValue(value) || (strength === 'sure' ? isQuotedSecret(name, value) : isRandom(strength, value));
    return isSecret ? [at + quote.length, at + whole.length] : null;
  }

  const env = isEnv ? findUnquoted(text, at, ENV_VALUE, isEnvValue) : null;
  if (env) return env;
  const isHeader = /^x-/i.test(id) && assign.includes(':');
  const range = findUnquoted(text, at, BARE_VALUE, (start) => {
    const value = withoutFullStop(start);
    if (/[([]/.test(text[at + start.length] ?? '')) return false; // a call or an index
    if (strength !== 'sure') return isRandom(strength, value);
    return isBareSecret(name, value) || (isHeader && isHeaderSecret(name, value));
  });
  return range && [at, at + withoutFullStop(text.slice(...range)).length];
}

const withoutFullStop = (value: string) => value.replace(/(?<![.:])[.:]{1,3}$/, '');

function findFlagValue(text: string, at: number, match: RegExpExecArray): Range | null {
  const [, name = '', id = '', separator = ''] = match;
  const strength = strengthOf(name, id);
  if (!strength) return null;
  const isSecret = (value: string, isQuoted: boolean) =>
    strength === 'sure' ? isFlagSecret(name, separator, isQuoted ? value : undefined, value) : isRandom(strength, value);

  const quoted = readAt(QUOTED, text, at);
  if (quoted) {
    const [whole, quote = '', value = ''] = quoted;
    return !quote.endsWith('`') && isSecret(value, true) ? [at + quote.length, at + whole.length] : null;
  }
  return findUnquoted(text, at, SHELL_WORD, (value) => isSecret(value, false));
}

/** The whole JSON is hidden: besides the key it names the account. */
function findServiceAccount(text: string, at: number): Range | null {
  const quoted = readAt(JSON_QUOTED, text, at);
  if (quoted) {
    const [whole, quote = '', value = ''] = quoted;
    return /private_key\\{0,3}["']/.test(value) ? [at + quote.length, at + whole.length] : null;
  }
  const line = text.slice(at, at + 5000).split('\n', 1)[0]!;
  return /private_key\\{0,3}["']/.test(line) ? [at, at + line.lastIndexOf('}') + 1 || at + line.length] : null;
}

/**
 * How much a name says about its value:
 * - sure: "password", "token", "api_key"; an ordinary check of the value is enough;
 * - env: POSTHOG_KEY; in NAME=value it is a secret, elsewhere the value must look random;
 * - weak: posthogKey, auth, signature; the value must look random;
 * - key: just "key", which is a common word in code, so the check is the strictest.
 */
type Strength = 'sure' | 'env' | 'weak' | 'key';

function strengthOf(name: string, id: string): Strength | null {
  const before = id.slice(0, id.length - name.length).replace(/^[-.$]{1,80}/, '');
  const isWord = before === '' || /[^A-Za-z0-9]$/.test(before) || (/^[A-Z]/.test(name) && /[a-z0-9]$/.test(before));
  if (/^pass(?!w|p)/i.test(name)) return isWord && before !== '' ? 'sure' : null; // not "compass" and not "tests pass: 5"
  if (/^key/i.test(name)) {
    if (SECRET_KEY.test(before)) return 'sure';
    if (ORDINARY_KEY.test(before)) return null;
    if (before === '') return 'key';
  } else if (!/^(?:auth|cred|dsn|sign)/i.test(name)) return 'sure';
  if (!isWord) return null; // monkey, oauth
  return /[A-Z0-9]_$/.test(before) && name === name.toUpperCase() ? 'env' : 'weak';
}

const SECRET_KEY = /(?:api|access|private|secret|encryption|signing|master|role|auth|admin)[._-]?$/i;
/** Keys of databases, caches and events. A public key is not a secret either. */
const ORDINARY_KEY =
  /(?:primary|foreign|sort|partition|cache|storage|public|query|group|unique|composite|object|hot|map|row|column|lookup|translation|i18n|index|dedupe|idempotency|event|item|section|route|path|file|react)[._-]?$/i;

/** For names that are often harmless: the value itself must look like a generated one. */
function isRandom(strength: Strength, value: string): boolean {
  if (!/\d/.test(value) || /\s/.test(value) || isReference(value) || /^[a-z][\w+.-]{0,20}:\/\//i.test(value) || isFileName(value)) return false;
  const parts = value.slice(0, 1000).match(/[A-Za-z0-9]{12,}/g)?.filter((part) => /\d/.test(part) && /[A-Za-z]/.test(part)) ?? [];
  if (strength === 'key') return parts.some((p) => p.length >= 20 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d.*\d/.test(p));
  return value.length >= 16 && parts.some((part) => !/^[A-Za-z]+\d{1,4}$/.test(part)); // not "someIdentifier2"
}

const isFileName = (value: string) => /\.(?:json|pem|p8|p12|key|crt|cer|txt|ya?ml)$/i.test(value);

function isHeaderSecret(name: string, value: string): boolean {
  return value.length >= 8 && !isReference(value) && !isTooPlain(name, value) && !TYPE_OR_LABEL.test(value) && /^[!-~]+$/.test(value);
}

/** At least one `name=value` where the value is not a variable. It may be hidden already, for example as a JWT. */
function isCookie(value: string): boolean {
  if (value.includes('[secret:')) return true;
  return value.split(';').some((pair) => pair.includes('=') && !isReference(pair.slice(pair.indexOf('=') + 1).trim()));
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
  if (/^(?:key|auth|cred|dsn|sign)/i.test(name) && (/^[a-z][\w+.-]{0,20}:\/\//i.test(value) || isFileName(value))) return false;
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
