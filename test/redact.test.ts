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
  ].join('\n');
  const once = redact(text);
  assert.equal(once.match(/\[secret:/g)?.length, 18);
  assert.equal(redact(once), once);
});

test('1 MB takes less than 200 ms, whatever the text is', () => {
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
  ];
  // The second form has one start and a long tail.
  const texts = samples.flatMap((s) => [s.repeat(Math.ceil(2 ** 20 / s.length)), `password="${s.repeat(Math.ceil(2 ** 20 / s.length))}`]);
  texts.push(`Authorization: Bearer ${'.'.repeat(2 ** 20)}`, `://a:${'b'.repeat(2 ** 20)}`, `mysql ${' -p'.repeat(2 ** 18)}`, `mysql ${'"'.repeat(2 ** 20)}`, `curl ${' -u'.repeat(2 ** 18)}`, `curl -${'s'.repeat(2 ** 20)}`, `sshpass ${' '.repeat(2 ** 20)}`, `sshpass${' -v'.repeat(2 ** 18)}`, `sshpass -${'v'.repeat(2 ** 20)}`, `sshpass -P ${'a'.repeat(2 ** 20)}`, `--${'a-'.repeat(2 ** 19)}`, `${BEGIN}PRIVATE KEY-----${'a'.repeat(2 ** 20)}`);
  for (const text of texts) {
    // Up to three attempts: other processes on the machine must not fail the test.
    let ms = Infinity;
    for (let attempt = 0; attempt < 3 && ms >= 200; attempt++) {
      const start = performance.now();
      redact(text);
      ms = performance.now() - start;
    }
    assert.ok(ms < 200, `${JSON.stringify(text.slice(0, 40))}: ${ms} ms`);
  }
});
