type Rule = [pattern: RegExp, replacement: string | ((match: string, ...groups: string[]) => string)];

/** Names whose value is secret. Only the end of a name matters: DB_PASSWORD, accessToken, x-api-key, TOKEN_PROD. */
const NAME =
  '((?:password|passwd|passphrase|(?<=[_-])pass|pwd|secret|token|пароль|токен' +
  '|(?:api|access|private|secret|encryption|signing|master|role|auth)[_-]?key)' +
  '(?:_(?:production|prod|staging|dev|test|live|local|old|new)|_?\\d{1,3})?)';
/** What stands between a name and its value: `=`, `": "`, `: string = `, `"] = `. */
const ASSIGN = '((?:\\\\{0,3}["\'`]\\]?)?(?:[ \\t]*:[ \\t]*string(?=[ \\t]*=))?[ \\t]*(?::=|[:=])[ \\t]*)';

const QUOTED = new RegExp(`${NAME}${ASSIGN}(\\\\{0,3}["'\`])((?:(?!\\3)(?:\\\\.|[^\\\\\\n])){1,20000})`, 'gi');
const ENV = new RegExp(`${NAME}(=)((?:(?!\\\\[nrt])[^\\s"'\`]){1,20000})`, 'gi');
const BARE = new RegExp(`${NAME}${ASSIGN}([^\\s"'\`&,;|(){}[\\]<>\\\\]{1,20000})([([]?)`, 'gi');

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

function isQuotedSecret(name: string, value: string): boolean {
  if (isReference(value) || isTooPlain(name, value) || TYPE_OR_LABEL.test(value)) return false;
  if (/\s/.test(value)) return /\d/.test(value) && !value.includes('[secret:'); // otherwise a phrase from the interface
  if (/^[А-ЯЁа-яё]+$/.test(value)) return false;
  return !(isToken(name) && /^[^A-Za-z0-9]*$|^[A-Za-z_-]{1,15}$/.test(value)); // token = 'comma'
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
    /^(?:\$[{(]|\$(?:[A-Z_][A-Z0-9_]*|[a-z_]+)$|<|\{|%[sdv]$|\[secret:|[=>])/.test(value) ||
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
