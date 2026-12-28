import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redact } from '../src/text/redact.ts';

// Secret-looking values are glued from pieces, so that secret scanners do not flag this repository.
const alnum = (length: number) => 'aB3dE6gH9k'.repeat(Math.ceil(length / 10)).slice(0, length);
const PASSWORD = 'hunt' + 'er2!';
const AWS = 'AK' + 'IA' + 'ABCDEFGH23456789';
const GITHUB = 'gh' + 'p_' + alnum(36);
const ANTHROPIC = 'sk' + '-ant-' + 'api03-' + alnum(40) + '-x_y';
const JWT = ['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'JzdWIiOiIxMjM0In0', alnum(20) + '-_'].join('.');
const BEGIN = '-----BE' + 'GIN ';
const END = '-----E' + 'ND ';
const keyBlock = (kind: string, newline = '\n') =>
  [`${BEGIN}${kind}-----`, alnum(64), alnum(64), `${alnum(20)}==`, `${END}${kind}-----`].join(newline);

const check = (cases: [input: string, expected: string][]) => {
  for (const [input, expected] of cases) assert.equal(redact(input), expected);
};
const unchanged = (cases: string[]) => check(cases.map((text) => [text, text]));

test('tokens of known services', () => {
  check([
    [AWS, '[secret:aws]'],
    ['AS' + 'IA' + 'ABCDEFGH23456789', '[secret:aws]'],
    ...['p', 'o', 's', 'u', 'r'].map((c): [string, string] => ['gh' + c + '_' + alnum(36), '[secret:github]']),
    ['gh' + 's_' + '123456_' + JWT, '[secret:github]'],
    ['github' + '_pat_' + alnum(22) + '_' + alnum(59), '[secret:github]'],
    [ANTHROPIC, '[secret:api-key]'],
    ['sk' + '-' + alnum(20), '[secret:api-key]'],
    ['sk' + '-' + 'a'.repeat(20), '[secret:api-key]'],
    ['sk' + '-proj-' + alnum(48), '[secret:api-key]'],
    ['sk' + '_live_' + alnum(24), '[secret:api-key]'],
    ['xo' + 'xb-' + '1234567890-' + alnum(24), '[secret:slack]'],
    ['xo' + 'xp-' + '1234567890-' + alnum(24), '[secret:slack]'],
    ['np' + 'm_' + alnum(36), '[secret:npm]'],
    ['AI' + 'za' + alnum(33) + '_-', '[secret:google]'],
    [JWT, '[secret:jwt]'],
  ]);
});

const hex = (length: number) => '0a1b2c3d4e5f6789'.repeat(Math.ceil(length / 16)).slice(0, length);
/** A key may happen to have no digits. */
const letters = (length: number) => 'aBqdEfgHkjLmnRpstUvWxyzCiDo'.repeat(Math.ceil(length / 27)).slice(0, length);
/** Invented values in the format of each provider. */
const API_KEYS = [
  'sk' + '-proj-' + alnum(48) + '_-' + alnum(20),
  'sk' + '-svcacct-' + alnum(48),
  'sk' + '-admin-' + alnum(48),
  'sk' + '-or-v1-' + hex(64),
  'sk' + '-ant-admin01-' + alnum(40),
  'pp' + 'lx-' + alnum(48),
  'gs' + 'k_' + alnum(52),
  'xa' + 'i-' + alnum(80),
  'h' + 'f_' + alnum(34),
  'r' + '8_' + alnum(37),
  'gl' + 'pat-' + alnum(20),
  'gl' + 'pat-' + alnum(27) + '.01.' + alnum(9),
  'gl' + 'ptt-' + hex(40),
  'do' + 'p_v1_' + hex(64),
  'do' + 'o_v1_' + hex(64),
  'lin' + '_api_' + alnum(40),
  'secret' + '_' + alnum(43),
  'nt' + 'n_' + alnum(46),
  'sntr' + 'ys_' + 'eyJ' + alnum(60) + '=_' + alnum(43),
  'sntr' + 'yu_' + hex(64),
  'ph' + 'c_' + alnum(43),
  'ph' + 'x_' + alnum(43),
  'S' + 'G.' + alnum(20) + '-_.' + alnum(43),
  'r' + 'e_' + alnum(8) + '_' + alnum(24),
  'ke' + 'y-' + hex(32),
  'S' + 'K' + hex(32),
  '123456789' + ':AA' + alnum(33),
  Buffer.from('123456789' + '012345678').toString('base64') + '.' + alnum(6) + '.' + alnum(38),
  Buffer.from('123456789' + '0123456789').toString('base64').replaceAll('=', '') + '.' + alnum(6) + '.' + alnum(38),
  'shp' + 'at_' + hex(32),
  'shp' + 'ss_' + hex(32),
  'shp' + 'ca_' + hex(32),
  'pk' + '_live_' + alnum(24),
  'pk' + '_test_' + alnum(24),
  'rk' + '_live_' + alnum(24),
  'wh' + 'sec_' + alnum(32),
  'sk' + '_' + alnum(28),
  ...['appl', 'goog', 'amzn', 'strp'].map((store) => store + '_' + alnum(27)),
  ...['appl', 'goog', 'amzn', 'strp', 'sk'].map((store) => store + '_' + letters(27)),
  'r' + 'e_' + letters(8) + '_' + letters(24),
  'sb' + 'p_' + hex(40),
  'sb' + '_secret_' + alnum(22) + '_' + alnum(8),
  'sb' + '_publishable_' + alnum(22) + '_' + alnum(8),
  ...['sk', 'pk'].map((kind) => kind + '.' + 'eyJ' + alnum(60) + '.' + alnum(22)),
  'py' + 'pi-AgE' + alnum(120),
  'dckr' + '_pat_' + alnum(27),
  'dp' + '.st.' + alnum(43),
  'dp' + '.st.dev_eu.' + alnum(43),
  'fi' + 'gd_' + alnum(40),
  'ATA' + 'TT3x' + alnum(60) + '=' + hex(8).toUpperCase(),
];

test('API keys of providers', () => {
  const mark = '[secret:api-key]';
  check(API_KEYS.flatMap((key): [string, string][] => [
    [key, mark],
    [`ключ ${key}, дальше`, `ключ ${mark}, дальше`],
    [`{"a": "${key}"}\\n${key}\\n`, `{"a": "${mark}"}\\n${mark}\\n`],
    [`API_KEY=${key}`, `API_KEY=${mark}`],
  ]));
  check([
    ['https://api.telegram.org/bot' + '123456789' + ':AA' + alnum(33) + '/getMe', `https://api.telegram.org/bot${mark}/getMe`],
    ['ya' + '29.' + 'a0' + alnum(60), '[secret:google]'],
  ]);
  // Inside a longer name it is not a prefix. "sk" and "secret" are left out: they have looser rules of their own.
  unchanged(['pp' + 'lx-' + alnum(48), 'gs' + 'k_' + alnum(52), 'h' + 'f_' + alnum(34), 'ph' + 'c_' + alnum(43), 'S' + 'K' + hex(32)].map((key) => `x${key}`));
  unchanged([
    're_render_all_the_components_v2',
    're_RenderAllTheComponentsAgain',
    'pre_' + alnum(24),
    'hf_transformers_model_loader_for_tests',
    'sk_slovak_translation_messages_file',
    'goog_analytics_measurement_identifier',
    ...['appl', 'goog', 'amzn', 'strp', 'sk'].map((store) => `${store}_somethingverylongnamehere`),
    're_validates_somethingverylongnamehere',
    're_validate_somethingverylongnamehere',
    'phc_rounds and gsk_test and xai-models and pplx-online',
    'monkey-' + hex(32),
    'cache-key-' + hex(32),
    'SG.region.name',
    '12345678:some text after a number',
    'MyVeryLongClassNameForServices.method.anotherVeryLongPropertyNameHere12',
    'dp.st.margin and pk.eyJ and pypi-publish',
    'secret_santa_list_for_the_office_party_2026_december',
    'ATATTAGCATTACGGATTACAGATTACAGATTACA',
  ]);
});

test('private keys', () => {
  for (const kind of ['PRIVATE KEY', 'RSA PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']) {
    check([[`до\n${keyBlock(kind)}\nпосле`, 'до\n[secret:private-key]\nпосле']]);
  }
  const block = keyBlock('PRIVATE KEY');
  const removedInDiff = block.replaceAll('\n', '\n-');
  const truncated = [`${BEGIN}PRIVATE KEY-----`, alnum(64), alnum(64)].join('\n');
  check([
    [`{"private_key": "${keyBlock('PRIVATE KEY', '\\n')}\\n"}`, '{"private_key": "[secret:private-key]\\n"}'],
    [`${block}\nтекст\n${block}`, '[secret:private-key]\nтекст\n[secret:private-key]'],
    [removedInDiff, '[secret:private-key]'],
    [`${truncated}\n...\nдальше текст`, '[secret:private-key]\n...\nдальше текст'],
  ]);
  unchanged([
    `ищу ${BEGIN}PRIVATE KEY----- в репозитории, there is nothing`,
    `${BEGIN}PUBLIC KEY-----\n${alnum(64)}\n${END}PUBLIC KEY-----`,
  ]);
});

test('Authorization headers', () => {
  const opaque = 'abc' + 'def123456';
  check([
    [`Authorization: Bearer ${opaque}`, 'Authorization: Bearer [secret:bearer]'],
    [`authorization: bearer ${opaque}`, 'authorization: bearer [secret:bearer]'],
    [`curl -H "Authorization: Bearer ${opaque}" https://x.dev`, 'curl -H "Authorization: Bearer [secret:bearer]" https://x.dev'],
    [`{"Authorization": "Bearer ${opaque}"}`, '{"Authorization": "Bearer [secret:bearer]"}'],
    [`Bearer ${alnum(30)}. Дальше`, 'Bearer [secret:bearer]. Дальше'],
    [`Authorization: Bearer ${JWT}`, 'Authorization: Bearer [secret:jwt]'],
    [`Authorization: Basic ${'dXNlcjpw' + 'YXNz'}=`, 'Authorization: Basic [secret:password]'],
  ]);
  unchanged([
    'Authorization: Bearer $TOKEN',
    'Authorization: Bearer ${token}',
    'Authorization: Bearer <token>',
    'use bearer authentication for internal requests',
  ]);
});

test('passwords in URLs', () => {
  check([
    ['https://user:' + 'pass@host', 'https://user:[secret:password]@host'],
    ['postgres://app:' + 'p@ss@db.local:5432/app', 'postgres://app:[secret:password]@db.local:5432/app'],
    ['redis://:' + 'pass@cache:6379', 'redis://:[secret:password]@cache:6379'],
    [`https://bot:${GITHUB}@github.com/a/b`, 'https://bot:[secret:github]@github.com/a/b'],
  ]);
  unchanged([
    'http://localhost:3000/users/@me',
    'http://localhost:3000?email=me@example.com',
    'postgres://app:${DB_PASSWORD}@db/app',
    'postgres://app:$PASS@db/app',
    'git@github.com:owner/repo.git',
    'https://registry.npmjs.org/@types/node',
  ]);
});

test('name and value: the name stays', () => {
  const v = '[secret:value]';
  check([
    [`DB_PASSWORD=${PASSWORD}`, `DB_PASSWORD=${v}`],
    ['DB_PASSWORD=' + 'qwerty', `DB_PASSWORD=${v}`],
    ['DB_PASSWORD_PROD=' + 'qwerty', `DB_PASSWORD_PROD=${v}`],
    [`export API_KEY="${alnum(12)}" && run`, `export API_KEY="${v}" && run`],
    [`"apiKey": "${alnum(12)}"`, `"apiKey": "${v}"`],
    [`{"api_key":"${alnum(12)}","user":"bob"}`, `{"api_key":"${v}","user":"bob"}`],
    [`{\\"apiKey\\": \\"${alnum(12)}\\", \\"user\\": 1}`, `{\\"apiKey\\": \\"${v}\\", \\"user\\": 1}`],
    [`"password": "a\\"${PASSWORD}"`, `"password": "${v}"`],
    [`const apiKey: string = '${alnum(12)}';`, `const apiKey: string = '${v}';`],
    [`config["secret"] = "${alnum(12)}"`, `config["secret"] = "${v}"`],
    [`password: ${PASSWORD}`, `password: ${v}`],
    [`Password = ${PASSWORD}`, `Password = ${v}`],
    [`clientSecret: ${alnum(12)},`, `clientSecret: ${v},`],
    [`x-api-key: ${alnum(12)}`, `x-api-key: ${v}`],
    [`aws_secret_access_key = ${alnum(20)}/${alnum(19)}`, `aws_secret_access_key = ${v}`],
    [`https://x.dev/?token=${alnum(12)}&password=${alnum(8)}&page=2`, `https://x.dev/?token=${v}&password=${v}&page=2`],
    ['PASSWORD=' + '123456', `PASSWORD=${v}`],
    ['PASSWORD="' + 'correct horse battery"', `PASSWORD="${v}"`],
    ['access_token=' + 'ya' + '29.' + alnum(40), `access_token=${v}`],
    ['Server=db;Pwd=' + 'abc12345;', `Server=db;Pwd=${v};`],
    [`пароль: ${PASSWORD} от базы`, `пароль: ${v} от базы`],
    [`A_TOKEN=${alnum(12)}\\nB_TOKEN=${alnum(12)}`, `A_TOKEN=${v}\\nB_TOKEN=${v}`],
  ]);
});

test('the last word of a name decides', () => {
  const v = '[secret:value]';
  const value = alnum(24);
  const upper = [
    'CLOUDFLARE_API_TOKEN', 'REVENUECAT_ADMIN_KEY', 'POSTHOG_KEY', 'RC_WEBHOOK_SECRET', 'REVENUECAT_WEBHOOK_AUTH', 'SENTRY_DSN',
    'EXPO_UPDATES_PRIVATE_KEY', 'ASC_PRIVATE_KEY', 'APIKEY', 'SMTP_PASS', 'DB_PASSWD', 'DB_PWD', 'AWS_CREDENTIALS', 'APP_CREDENTIAL', 'APK_SIGNATURE',
  ];
  const other = ['openaiApiKey', 'posthogKey', 'webhookAuth', 'dbPass', 'awsCredentials', 'x-api-key', 'service.token', 'app.posthog.key', 'csrfToken', 'nextToken', 'request-signature'];
  check(upper.flatMap((name): [string, string][] => [
    [`${name}=qwertyui`, `${name}=${v}`],
    [`export ${name}='${value}'`, `export ${name}='${v}'`],
  ]));
  check([...upper, ...other].flatMap((name): [string, string][] => [
    [`"${name}": "${value}"`, `"${name}": "${v}"`],
    [`  ${name}: ${value}\n`, `  ${name}: ${v}\n`],
    [`${name} = '${value}'`, `${name} = '${v}'`],
  ]));
  check([
    [`cli --posthog-key ${value} --webhook-auth=${value}`, `cli --posthog-key ${v} --webhook-auth=${v}`],
    [`cli --token --password ${PASSWORD}`, `cli --token --password ${v}`],
    [`key: "${value}"`, `key: "${v}"`],
    // A name that turns out to be harmless does not hide the next one
    [`key: password=${PASSWORD}`, `key: password=${v}`],
    [`"key": "{\\"password\\": \\"${PASSWORD}\\"}"`, `"key": "{\\"password\\": \\"${v}\\"}"`],
    [`cacheKey=token=${value}`, `cacheKey=token=${v}`],
    ['DATABASE_DSN=postgres://app:' + 'pass@db/app', 'DATABASE_DSN=postgres://app:[secret:password]@db/app'],
  ]);
});

test('JSON of a service account', () => {
  const v = '[secret:value]';
  const json = `{"type": "service_account", "private_key": "${keyBlock('PRIVATE KEY', '\\n')}", "client_id": "1"}`;
  check([
    [`GOOGLE_SERVICE_ACCOUNT_JSON='${json}' run`, `GOOGLE_SERVICE_ACCOUNT_JSON='${v}' run`],
    [`PLAY_JSON=${json}\nA=1`, `PLAY_JSON=${v}\nA=1`],
    [`serviceAccountJson: '${json.replaceAll(', ', ',\n')}'`, `serviceAccountJson: '${v}'`],
    [`"serviceAccountJson": "${json.replaceAll('"', '\\"')}"`, `"serviceAccountJson": "${v}"`],
  ]);
  unchanged([`APP_JSON='{"name": "app", "private": true}'`, 'packageJson = { private_key_id: 1 }']);
});

test('names that only look secret', () => {
  const value = alnum(24);
  unchanged([
    ...['AWS_ACCESS_KEY_ID', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'GCP_PROJECT_ID', 'PHONE_NUMBER', 'SECRET_NAME', 'KEY_PATH', 'TOKEN_FILE', 'TOKEN_COUNT', 'TOKEN_LIMIT', 'AUTH_TYPE', 'KEY_PREFIX', 'PUBLIC_KEY', 'CACHE_KEY', 'MONKEY', 'OAUTH']
      .map((name) => `${name}=${value}`),
    'AUTH_URL=https://x.dev/a1',
    ...['keyId', 'apiKeyId', 'primaryKey', 'foreignKey', 'sortKey', 'partitionKey', 'cacheKey', 'storageKey', 'tokenCount', 'monkey', 'hotkey', 'author', 'oauth', 'authority', 'secretary', 'compass', 'bypass', 'keyof']
      .flatMap((name) => [`${name}: '${value}'`, `${name} = ${value}`]),
    "key: 'Enter'",
    'key: "user-settings-2026-12-28"',
    'key: "onboarding.step1.title"',
    '<li key={item.id} />',
    'React key: each item1 needs one',
    'if (event.key === "Enter") return',
    'const key = createKey2(a)',
    'const key = `${a}-${b}`',
    'max_tokens: 1000, tokens: 500',
    'auth: true, auth: "oauth2", requireAuth: false',
    'author: bob12345678901234',
    'signature: string',
    "credentials: 'same-origin'",
    'GOOGLE_APPLICATION_CREDENTIALS=./sa1.json GOOGLE_CREDENTIALS=sa1.json',
    'POSTHOG_KEY=$KEY POSTHOG_KEY=<key> POSTHOG_KEY=${KEY}',
    'cli --key ./server1.key --auth basic --signature v4',
    'KEY=value',
  ]);
});

test('HTTP headers', () => {
  const v = '[secret:value]';
  const token = alnum(20);
  check(['X-API-Key', 'x-goog-api-key', 'api-key', 'apikey', 'X-Auth-Token'].flatMap((name): [string, string][] => [
    [`${name}: ${token}`, `${name}: ${v}`],
    [`curl -H "${name}: ${token}" https://x.dev`, `curl -H "${name}: ${v}" https://x.dev`],
  ]));
  check([
    ['X-Api-Key: ' + 'qwertyuiop', `X-Api-Key: ${v}`],
    [`GET /\nCookie: sid=${token}; theme=dark\nHost: x`, 'GET /\nCookie: [secret:cookie]\nHost: x'],
    [`Set-Cookie: sid=${token}; Path=/; HttpOnly`, 'Set-Cookie: [secret:cookie]'],
    [`curl -H 'cookie: sid=${token}; a=1' https://x.dev`, "curl -H 'cookie: [secret:cookie]' https://x.dev"],
    [`{"Cookie": "sid=${JWT}", "a": 1}`, '{"Cookie": "[secret:cookie]", "a": 1}'],
    [`"-H \\"Cookie: sid=${token}\\" x"`, '"-H \\"Cookie: [secret:cookie]\\" x"'],
  ]);
  unchanged([
    'X-Api-Key: $KEY',
    'X-Api-Key: <key>',
    'X-Api-Key: required',
    'cookie: string',
    'Cookie: the browser sends it',
    'Cookie: sid=$SID; b=${B}',
    'cookieName: sid=1',
  ]);
});

test('parameters and keys in URLs', () => {
  const v = '[secret:value]';
  const names = ['api_key', 'apikey', 'token', 'access_token', 'secret', 'signature', 'sig', 'X-Amz-Signature'];
  check(names.flatMap((name): [string, string][] => [
    [`https://x.dev/a?${name}=qwertyui&b=1`, `https://x.dev/a?${name}=${v}&b=1`],
    [`(https://x.dev/a?b=1&${name}=${alnum(20)}%3D)`, `(https://x.dev/a?b=1&${name}=${v})`],
  ]));
  check([
    [`https://x.dev/?key=${alnum(20)}#a`, `https://x.dev/?key=${v}#a`],
    [`https://x.dev/?key=${hex(32)}`, `https://x.dev/?key=${v}`],
    [`https://${hex(32)}@o1.ingest.sentry.io/2`, `https://${v}@o1.ingest.sentry.io/2`],
    [`SENTRY_DSN=https://${hex(32)}@o1.ingest.sentry.io/2`, `SENTRY_DSN=https://${v}@o1.ingest.sentry.io/2`],
  ]);
  unchanged([
    'https://x.dev/?key=home&sort=1',
    'https://x.dev/?key=user-settings-page',
    'https://x.dev/?token=$TOKEN&secret=${SECRET}&sig={sig}',
    'https://x.dev/?sig=1&design=abcdefgh',
    'https://longusernamewithoutdigits@github.com/a/b',
    'https://bob@github.com/a/b',
  ]);
});

test('command-line flags', () => {
  const v = '[secret:value]';
  const token = alnum(12);
  const flags = ['password', 'token', 'api-key', 'api_key', 'secret', 'access-token', 'auth-token', 'client-secret', 'db-password', 'PassWord'];
  check(flags.flatMap((flag): [string, string][] => [
    [`cli --${flag} ${PASSWORD} --verbose`, `cli --${flag} ${v} --verbose`],
    [`cli --${flag}=${PASSWORD} --verbose`, `cli --${flag}=${v} --verbose`],
    [`cli --${flag} "${token}" run`, `cli --${flag} "${v}" run`],
    [`cli --${flag}='${token}'`, `cli --${flag}='${v}'`],
  ]));
  check([
    ['cli --password ' + 'qwerty', `cli --password ${v}`],
    ['cli --password ' + '123456', `cli --password ${v}`],
    ['cli --password "' + 'correct horse"', `cli --password "${v}"`],
    [`(cli --token ${token}); cli --secret ${token}|cat`, `(cli --token ${v}); cli --secret ${v}|cat`],
    [`cli --token \\\n  --password ${token} \\\n  run`, `cli --token \\\n  --password ${v} \\\n  run`],
    [`{"command": "cli --password ${token}\\ncli --token \\"${token}\\""}`, `{"command": "cli --password ${v}\\ncli --token \\"${v}\\""}`],
    [`cli --token ${GITHUB}`, 'cli --token [secret:github]'],
  ]);
  unchanged([
    'cli --password-file ./x1',
    'cli --token-file /run/token1',
    'docker login --password-stdin',
    'psql --no-password mydb1',
    'cli --password',
    'cli --password\nnext1 line',
    'cli --password --user bob',
    'cli --password | cat',
    'cli --password $VAR --token ${VAR} --secret "$VAR" --api-key="${VAR}"',
    'cli --password=$VAR --token=${VAR} --secret="$VAR"',
    'cli --password "$1" --token $(cat file) --secret "$(cat file)"',
    'cli --token <token> --password [password]',
    'docker build --secret id=npm1,src=.npmrc .',
    'cli --max-tokens 4096 --max-token 4096',
    'the --token flag is required, use --password to log in',
    'флаг --password и --token нужны',
  ]);
});

test('user and password in curl flags', () => {
  const p = '[secret:password]';
  check([
    [`curl -u bob:${PASSWORD} https://x.dev`, `curl -u bob:${p} https://x.dev`],
    [`curl --user bob:${PASSWORD} https://x.dev`, `curl --user bob:${p} https://x.dev`],
    [`curl --user=bob:${PASSWORD}`, `curl --user=bob:${p}`],
    ['curl -su "bob:' + 'pa ss:1" https://x.dev', `curl -su "bob:${p}" https://x.dev`],
    ["curl -u 'bob:" + "qwerty'", `curl -u 'bob:${p}'`],
    [`curl -u $NAME:${PASSWORD}`, `curl -u $NAME:${p}`],
    [`curl -u ${GITHUB}:x-oauth-basic`, 'curl -u [secret:github]:x-oauth-basic'],
  ]);
  unchanged([
    'mysql --user root',
    'curl -u bob https://x.dev',
    'curl -u bob: https://x.dev',
    'curl -u "$NAME:$PASS" -u bob:${PASS}',
    'docker run -u 1000:1000 --user node:node image',
    'sqlmap -u https://x.dev/?id=1',
    'git push -u origin main:main',
  ]);
});

test('user and password glued to -u of curl', () => {
  const p = '[secret:password]';
  check([
    [`curl -ubob:${PASSWORD} https://x.dev`, `curl -ubob:${p} https://x.dev`],
    [`/usr/bin/curl -sSubob:${PASSWORD} https://x.dev`, `/usr/bin/curl -sSubob:${p} https://x.dev`],
    [`curl -u"bob:${'pa ss:1'}" https://x.dev`, `curl -u"bob:${p}" https://x.dev`],
    [`curl -u'bob:${PASSWORD}'`, `curl -u'bob:${p}'`],
    [`curl -H "a; b" \\\n  -ubob:${PASSWORD}`, `curl -H "a; b" \\\n  -ubob:${p}`],
    [`{"command": "curl -ubob:${PASSWORD} https://x.dev"}`, `{"command": "curl -ubob:${p} https://x.dev"}`],
    [`curl -u$NAME:${PASSWORD}`, `curl -u$NAME:${p}`],
  ]);
  unchanged([
    'curl -ubob https://x.dev',
    'curl -ubob: https://x.dev',
    'curl -ubob:$PASS -u"$NAME:$PASS" -ubob:${PASS}',
    'curl -ofub:bar1 https://x.dev', // -o with a file name
    'curl --url:a1 https://x.dev',
    'docker run -u1000:1000 image1',
    'cc -build:output1 -source:main1',
    'curl https://x.dev; tool -unit:test1',
  ]);
});

test('-p of sshpass', () => {
  const v = '[secret:value]';
  check([
    [`sshpass -p ${PASSWORD} ssh -p 22 bob@host1`, `sshpass -p ${v} ssh -p 22 bob@host1`],
    [`sshpass -p${PASSWORD} ssh -p2222 bob@host1`, `sshpass -p${v} ssh -p2222 bob@host1`],
    [`/usr/bin/sshpass -p '${'pa ss 1'}' scp a1 host1:`, `/usr/bin/sshpass -p '${v}' scp a1 host1:`],
    [`sshpass -p"${PASSWORD}" ssh host1`, `sshpass -p"${v}" ssh host1`],
    ['sshpass -p ' + 'qwerty ssh host1', `sshpass -p ${v} ssh host1`],
    ['sshpass -p' + '123456 ssh host1', `sshpass -p${v} ssh host1`],
    [`sshpass -v -P "Enter PIN" -p ${PASSWORD} ssh host1`, `sshpass -v -P "Enter PIN" -p ${v} ssh host1`],
    [`sshpass -vp ${PASSWORD} ssh host1`, `sshpass -vp ${v} ssh host1`],
    [`sshpass \\\n  -p \\\n  ${PASSWORD} ssh host1`, `sshpass \\\n  -p \\\n  ${v} ssh host1`],
    [`{"command": "cd a\\nsshpass -p \\"${PASSWORD}\\" ssh host1"}`, `{"command": "cd a\\nsshpass -p \\"${v}\\" ssh host1"}`],
  ]);
  unchanged([
    'sshpass -f file1 ssh -p 22 host1',
    'sshpass -ffile1 ssh -p2222 host1',
    'sshpass -e ssh -p 22 host1',
    'sshpass -d 3 ssh -p 22 host1',
    'sshpass -p $PASS ssh host1',
    'sshpass -p "$PASS" ssh host1',
    'sshpass -p"${PASS}" ssh host1',
    'sshpass -p <password> ssh host1',
    'sshpass -p "$(cat file1)" ssh host1',
    'sshpass -p',
    'sshpass -p\nnext1 line',
    'the sshpass -p option is not safe',
    'у sshpass -p нужен пароль',
    'brew install sshpass; mkdir -p a1/b1',
  ]);
});

test('-p and -a of database clients', () => {
  const v = '[secret:value]';
  check([
    [`mysql -u root -p${PASSWORD} app`, `mysql -u root -p${v} app`],
    [`mysql -u root -p ${PASSWORD}`, `mysql -u root -p ${v}`],
    ['mysqldump -p' + '123456 app > a.sql', `mysqldump -p${v} app > a.sql`],
    [`/usr/bin/mariadb -p'${PASSWORD}' -e "select 1; select 2"`, `/usr/bin/mariadb -p'${v}' -e "select 1; select 2"`],
    [`mysql -e "select 1; select 2" -p"${PASSWORD}"`, `mysql -e "select 1; select 2" -p"${v}"`],
    [`mysql -h db \\\n  -p${PASSWORD}`, `mysql -h db \\\n  -p${v}`],
    [`psql -p ${PASSWORD}`, `psql -p ${v}`],
    [`redis-cli -h db -a ${PASSWORD} ping`, `redis-cli -h db -a ${v} ping`],
    [`mysql -p${PASSWORD} && mkdir -p a1/b1`, `mysql -p${v} && mkdir -p a1/b1`],
  ]);
  unchanged([
    'serve -p 8080',
    'ssh -p 22 host',
    'mkdir -p a/b',
    'claude -p "hello"',
    'claude -p "hello mysql"',
    'mysql -u root -p',
    'mysql -u root -p < dump1.sql',
    'mysql -u root -p -h db1',
    'mysql -p$PASS -p"$PASS" -p${PASS}',
    'mysql --port 3306 --protocol tcp',
    'psql -p 5432 -h db1; psql -p5432',
    'docker run --name mysql -p 3306:3306 mysql:8',
    'mysql --version\nmkdir -p a1/b1',
    'grep -a pattern1 file',
  ]);
});

test('variables in shell commands', () => {
  check([
    ['export DB_PASSWORD=' + 'qwerty', 'export DB_PASSWORD=[secret:value]'],
    [`API_TOKEN=${alnum(12)} npm run deploy`, 'API_TOKEN=[secret:value] npm run deploy'],
    [`export API_TOKEN='${alnum(12)}'; run`, "export API_TOKEN='[secret:value]'; run"],
    [`{"command": "bash -c \\"DB_PASSWORD=${PASSWORD}\\""}`, '{"command": "bash -c \\"DB_PASSWORD=[secret:value]\\""}'],
  ]);
});

test('ordinary code and prose do not change', () => {
  unchanged([
    '',
    'const token = getToken()',
    'const token = getToken2()',
    'password: string',
    'interface User { password: string; token?: string | null }',
    'DB_PASSWORD: string',
    'type Mutation { login(password: String!): Token }',
    'password: z.string().min(8)',
    'const token = req.headers.token1',
    'const secret = process.env.SECRET2',
    'API_KEY=os.environ["KEY"]',
    'if (token === "expired1") return',
    'items.map(token => token.id1)',
    'token = token2',
    'secret: Uint8Array',
    'typeof token === "string"',
    '{ "password": "string" }',
    "{ type: 'password', name: 'password' }",
    "token = 'comma'",
    '"password": "Введите пароль"',
    '"password": "Пароль"',
    'connect(user=user, password=password)',
    '<Form token={token} />',
    'max_tokens: 4096, tokens: 12345, token: 3600',
    'TOKEN_TTL=3600',
    'TOKEN=$OTHER_TOKEN',
    'TOKEN=${OTHER_TOKEN}',
    'TOKEN=$(cat file)',
    'API_KEY=<your-key>',
    'API_KEY="${KEY}"',
    'DB_PASSWORD=\nNEXT=1',
    'PWD=/Users/someone/app',
    'primaryKey: id12345',
    "fetch(url, { credentials: 'include' })",
    'commit 0123456789abcdef0123456789abcdef01234567',
    '123e4567-e89b-12d3-a456-426614174000',
    'пароль не подошёл',
    'Токен: проверка не прошла, пароль: не подошёл',
    'the password is wrong, the secret: never give up',
    'task-management-system-design-2026',
    'my-task-sk-loading-spinner-container',
    'class="sk-folding-cube-container-inner"',
    'npm_config_registry and npm_lifecycle_event',
    'YXNkZmFzZGZhc2Rm.eyJ',
  ]);
});

test('secrets inside other text', () => {
  check([
    [`${AWS} и ${GITHUB}`, '[secret:aws] и [secret:github]'],
    [`ключ${ANTHROPIC}, потом «${AWS}»`, 'ключ[secret:api-key], потом «[secret:aws]»'],
    [`a\\n${ANTHROPIC}\\n${JWT}`, 'a\\n[secret:api-key]\\n[secret:jwt]'],
    [`-${ANTHROPIC}`, '-[secret:api-key]'],
    [`Ключ ${GITHUB}. Готово`, 'Ключ [secret:github]. Готово'],
    [`GITHUB_TOKEN=${GITHUB}`, 'GITHUB_TOKEN=[secret:github]'],
    [`"apiKey": "${ANTHROPIC}"`, '"apiKey": "[secret:api-key]"'],
  ]);
});

test('a second pass changes nothing', () => {
  const text = [
    AWS, GITHUB, ANTHROPIC, JWT, keyBlock('PRIVATE KEY'), `Authorization: Bearer ${alnum(12)}`,
    'https://user:' + 'pass@host', `DB_PASSWORD=${PASSWORD}`, `"apiKey": "${alnum(12)}"`, `TOKEN=${GITHUB}`,
    `cli --password ${PASSWORD} --token "${alnum(12)}"`, `curl -u bob:${PASSWORD}`, `mysql -p${PASSWORD}`, `redis-cli -a '${PASSWORD}'`,
    `curl -ubob:${PASSWORD}`, `sshpass -p ${PASSWORD} ssh host`, `sshpass -p'${PASSWORD}' ssh host`,
    ...API_KEYS, `POSTHOG_KEY=${alnum(24)}`, `Cookie: a=${alnum(9)}`, `https://x.dev/?sig=${alnum(9)}`, `https://${hex(32)}@x.dev`,
  ].join('\n');
  const once = redact(text);
  assert.equal(once.match(/\[secret:/g)?.length, 22 + API_KEYS.length);
  assert.equal(redact(once), once);
});

test('1 MB takes time in proportion to its length, whatever the text is', () => {
  redact(`warm up ${AWS}`);
  const samples = [
    'const token = getToken(); // обычный текст, password: string\n',
    'a', '-', ' ', '\\', '"', '_', '=', ':', '.', 'a.', 'a-', '0',
    'sk-', 'sk-_', 'sk-a ', 'eyJ', 'eyJ_', 'eyJaaaaaaaa.', 'eyJaaaaaaaa..', 'ghp_', 'ghp_a ', 'npm_', 'AIza', 'xoxb-', 'AKIA',
    '://', '://a:', '://a:b', 'Bearer ', 'Authorization: ', 'Authorization: Bearer a.',
    'password', 'password=', 'password="', 'password="a\\', "token='a token=\"b token=`c ", 'token: string ', 'secret_',
    `${BEGIN}PRIVATE KEY-----\n`, `${BEGIN}PRIVATE KEY-----a`, `DB_PASSWORD=${PASSWORD}\n`,
    '--', ' --', ' --a', '--password ', ' --password "', ' --password \\', ' -u', ' -u a', ' -u a:', ' -u "a:', ' --user ',
    'mysql', 'mysql ', 'mysql -p', 'mysql "', 'mysql \'"', 'mysql -pa;', 'mysql \\\n', 'redis-cli -a ',
    'curl', 'curl ', 'curl -u', 'curl -ua:', 'curl -ua:;', 'curl -s', 'curl "',
    'sshpass', 'sshpass ', 'sshpass -p', 'sshpass -p ', 'sshpass -p a ', 'sshpass -P ', 'sshpass -P "', 'sshpass -v ', 'sshpass \\\n',
    'pplx-', 'gsk_', 'xai-', 'hf_', 'r8_', 'ya29.', 'glpat-', 'dop_v1_', 'lin_api_', 'secret_a ', 'ntn_', 'sntrys_', 'phc_', 'SG.', 'SG.a', 're_', 're_a1A ', 'key-',
    'SK', '12345678:', '123456789', 'MTIz', 'MTIz.', 'shpat_', 'pk_live_', 'whsec_', 'sk_', 'appl_', 'sbp_', 'sb_secret_', 'pk.eyJ', 'pypi-AgE', 'dckr_pat_', 'dp.st.', 'dp.st.a.', 'figd_', 'ATATT3',
    'key', 'key=', 'KEY=', 'A_KEY=', 'key: ', 'key="', "key='key=\"key=`", 'token=', 'TOKEN=', '_KEY', 'aKey:', 'auth=', 'dsn:', 'a.key ', '--key ', '--key=', '--token --token ', 'pass:',
    'A_JSON={', 'A_JSON="{', "A_JSON='{private_key", 'Cookie:', 'Cookie: a', 'Cookie: a=', 'Cookie: a=;\n', '?key=', '&token=', '?a', '?token', '://a1', '://a1@',
  ];
  // The second form has one start and a long tail.
  const texts = samples.flatMap((s) => [s.repeat(Math.ceil(2 ** 20 / s.length)), `password="${s.repeat(Math.ceil(2 ** 20 / s.length))}`]);
  texts.push(`Authorization: Bearer ${'.'.repeat(2 ** 20)}`, `://a:${'b'.repeat(2 ** 20)}`, `mysql ${' -p'.repeat(2 ** 18)}`, `mysql ${'"'.repeat(2 ** 20)}`, `curl ${' -u'.repeat(2 ** 18)}`, `curl -${'s'.repeat(2 ** 20)}`, `sshpass ${' '.repeat(2 ** 20)}`, `sshpass${' -v'.repeat(2 ** 18)}`, `sshpass -${'v'.repeat(2 ** 20)}`, `sshpass -P ${'a'.repeat(2 ** 20)}`, `--${'a-'.repeat(2 ** 19)}`, `${BEGIN}PRIVATE KEY-----${'a'.repeat(2 ** 20)}`);
  const best = (input: string, attempts: number, enough: number) => {
    let ms = Infinity;
    for (let attempt = 0; attempt < attempts && ms >= enough; attempt++) {
      const start = performance.now();
      redact(input);
      ms = Math.min(ms, performance.now() - start);
    }
    return ms;
  };
  for (const text of texts) {
    const ms = best(text, 3, 200);
    if (ms < 200) continue;
    // A busy machine makes everything slower, so the clock alone proves nothing. What must not
    // happen is time growing faster than the text: a quarter of it has to take about a quarter.
    const quarter = Math.max(best(text.slice(0, text.length / 4), 3, 0), 5);
    const again = best(text, 3, 200);
    assert.ok(again < 2000 && again < quarter * 8, `${JSON.stringify(text.slice(0, 40))}: ${again} ms, a quarter takes ${quarter} ms`);
  }
});
