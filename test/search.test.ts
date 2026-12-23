import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { loadConfig, type Config } from '../src/config.ts';
import { findByName, recent, resolveWorkspace, search, type Hit } from '../src/search.ts';
import { findCard, importAll } from '../src/store.ts';
import { answer, assistant, bash, edit, human, makeSession, plan, setUp, tempEnv } from './helpers.ts';

let tmp: string;
let app: string;
let web: string;

beforeEach(() => {
  tmp = tempEnv();
  app = repo('app');
  web = repo('web');
  setUp();
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function repo(name: string): string {
  const dir = join(tmp, 'w', name);
  mkdirSync(join(dir, '.git'), { recursive: true });
  return dir;
}

const APP = { workspace: 'app' };
const ALL = { all: true } as const;
/** `a` → `aaaaaaaa-0000-4000-8000-000000000000` */
const id = (letter: string) => `${letter.repeat(8)}-0000-4000-8000-000000000000`;
const letters = (hits: Hit[]) => hits.map((h) => h.sessionId[0]).join('');
const letter = (sessionId: string) => sessionId[0];
const find = (...words: string[]) => letters(search({ words, scope: APP, limit: 50 }));
const at = (line: object, timestamp: string) => ({ ...line, timestamp });

/** Invents a session and imports it. */
function session(name: string, lines: object[], o: { cwd?: string; title?: string } = {}): void {
  makeSession({ id: id(name), cwd: o.cwd ?? app, title: o.title ?? 'Untitled', lines });
  assert.deepEqual(importAll().failed, []);
}

/** A session with one message at the given time. */
const dated = (name: string, timestamp: string, text = 'topic') => session(name, [at(human(text), timestamp)]);

/** Sessions of one family have the same uuid in the first line. */
const forked = (line: object) => ({ ...line, uuid: 'shared' });

function addHandoff(name: string): void {
  writeFileSync(findCard(id(name))!.path.replace(/\.md$/, '.handoff.md'), '---\n---\nhandoff');
}

// ---------------------------------------------------------------- words

test('a word matches the beginning of a word, without case', () => {
  session('a', [human('Одна кнопка')]);
  session('b', [human('пять кнопок')]);
  session('c', [human('Кнопки')]);
  session('d', [human('заскнопка')]);
  assert.equal([...find('кноп')].sort().join(''), 'abc');
  assert.equal([...find('КНОП')].sort().join(''), 'abc');
});

test('a word matches a part of camelCase, but not the middle of a word', () => {
  session('a', [human('two buttons')]);
  session('b', [human('see LoadingButton here')]);
  session('c', [human('a rebutton')]);
  session('d', [human('REBUTTON and 2button')]);
  session('e', [human('my_button')]);
  session('f', [human('ПростаяКнопка')]);
  assert.equal([...find('button')].sort().join(''), 'abe');
  assert.equal(find('кнопка'), 'f');
});

test('a later occurrence counts when the first one is inside a word', () => {
  session('a', [human('rebutton, then button')]);
  assert.equal(find('button'), 'a');
});

test('ё is the same as е on both sides, composed or not', () => {
  session('a', [human('Ёлка')]);
  session('b', [human('елка')]);
  session('c', [human('Е\u0308лка')]);
  for (const word of ['елк', 'ёлк', 'Е\u0308ЛК']) assert.equal([...find(word)].sort().join(''), 'abc');
});

test('letters that change length in lower case do not shift the boundaries', () => {
  session('a', [human('İİİİ LoadingButton')]);
  session('b', [human('İİİİ rebutton')]);
  assert.equal(find('button'), 'a');
});

test('a code with a hyphen or a phrase is searched as a whole', () => {
  session('a', [human('done in NR-1782.')]);
  session('b', [human('NR-17 and 1782')]);
  session('c', [human('xNR-1782 is hump, XNR-1782 is not')]);
  session('d', [human('XNR-1782')]);
  assert.equal([...find('nr-1782')].sort().join(''), 'ac');
  assert.equal(find('NR-17 and'), 'b');
});

test('special characters never throw and are taken literally', () => {
  session('a', [human('we use C++ and a.b, also ***')]);
  session('b', [human('we use Cxx and axb')]);
  for (const word of ['"', '*', 'C++', '(', '***', '[a-', '\\', '.*', '$&', '', ' ', '^', '(?:', '\ud800\ud800']) {
    assert.doesNotThrow(() => search({ words: [word], scope: APP }), word);
    assert.doesNotThrow(() => findByName({ name: word, scope: APP }), word);
  }
  assert.equal(find('C++'), 'a');
  assert.equal(find('a.b'), 'a');
  assert.equal(find('***'), 'a');
  assert.equal(find('.*'), '');
});

test('words shorter than 2 characters are skipped, and at most 12 are used', () => {
  session('a', [human('a b w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13')]);
  assert.equal(find('a'), '');
  assert.equal(find(), '');
  const words = ['a', 'b', ...Array.from({ length: 13 }, (_, n) => `w${n + 1}`)];
  assert.deepEqual(search({ words, scope: APP })[0]!.matched, words.slice(2, 14));
  assert.equal(find(...Array.from({ length: 12 }, (_, n) => `zz${n}`), 'w13'), '');
});

test('the same word given twice counts once', () => {
  session('a', [human('Ёлка')]);
  assert.deepEqual(search({ words: ['елк', ' Ёлк ', 'ЕЛК'], scope: APP })[0]!.matched, ['елк']);
});

test('commands are searched, and their snippets are not attributed to the human', () => {
  session('a', [human('go'), bash('terraform apply')]);
  const [hit] = search({ words: ['terraform'], scope: APP });
  assert.deepEqual(hit!.snippets.map(({ role, text }) => ({ role, text })), [{ role: 'assistant', text: 'terraform apply' }]);
});

// ---------------------------------------------------------------- ranking

test('more different words go first, even from different messages', () => {
  session('a', [human('start'), assistant('кнопка'), assistant('loading')]);
  session('b', [human('кнопка кнопка кнопка'), at(assistant('ok'), '2026-12-22T10:00:00Z')], { title: 'Кнопка' });
  const hits = search({ words: ['кноп', 'loading'], scope: APP });
  assert.equal(letters(hits), 'ab');
  assert.deepEqual(hits.map((h) => h.matched), [['кноп', 'loading'], ['кноп']]);
});

test('with equal words a match in the card goes first, then the later session', () => {
  const late = '2026-12-22T10:00:00Z';
  session('a', [human('start'), at(assistant('topic'), late)]);
  session('b', [human('start'), assistant('topic')]);
  session('c', [human('topic')]);
  session('d', [human('start'), plan('topic')]);
  session('e', [human('start'), answer('What?', 'topic'), assistant('x'), assistant('y')]);
  session('f', [human('start')], { title: 'Topic' });
  session('9', [human('start'), human('topic'), at(assistant('ok'), '2026-12-23T10:00:00Z')]); // not the first request
  // e ends at 10:03, d at 10:01, c and f at 10:00
  assert.match(find('topic'), /^ed(cf|fc)9ab$/);
});

test('limit is 5 by default', () => {
  for (const name of 'abcdef') session(name, [human('topic')]);
  assert.equal(search({ words: ['topic'], scope: APP }).length, 5);
  assert.equal(search({ words: ['topic'], scope: APP, limit: 2 }).length, 2);
  assert.equal(recent({ scope: APP }).length, 5);
  assert.equal(recent({ scope: APP, limit: 0 }).length, 0);
});

// ---------------------------------------------------------------- files

test('a word finds a changed file by its name, without the word in the text', () => {
  session('a', [human('go'), edit(join(app, 'src/Button.tsx'))]);
  session('b', [human('go'), edit(join(app, 'src/Rebutton.tsx'))]);
  for (const word of ['Button', 'Button.tsx', 'button.tsx', 'src/Button']) {
    const hits = search({ words: [word], scope: APP });
    assert.equal(letters(hits), 'a', word);
    assert.deepEqual(hits[0]!.files, ['src/Button.tsx']);
    assert.deepEqual(hits[0]!.snippets, []);
  }
});

test('files find the sessions that changed them, also through a worktree', () => {
  const file = join(app, 'src/Button.tsx');
  session('a', [human('go'), edit(file)]);
  session('b', [human('go'), edit(join(app, 'lib/src/Button.tsx'))]);
  session('c', [human('go'), edit(join(web, 'src/Button.tsx'))], { cwd: web });

  const live = join(tmp, 'w', 'app-wt');
  mkdirSync(live);
  writeFileSync(join(live, '.git'), `gitdir: ${join(app, '.git/worktrees/app-wt')}\n`);
  const removed = join(app, '.claude/worktrees/x/src/Button.tsx');
  for (const path of [file, join(live, 'src/Button.tsx'), removed, join(app, 'lib/../src/Button.tsx'), 'src/Button.tsx']) {
    const hits = search({ files: [path], scope: APP });
    assert.equal(letters(hits), 'a', path);
    assert.deepEqual(hits[0]!.matched, [path]);
  }
  assert.equal(letters(search({ files: [file], scope: ALL })), 'a');
  // the same file twice is one match
  assert.deepEqual(search({ files: [file, removed], scope: APP })[0]!.matched, [file]);
  assert.deepEqual(search({ files: [], scope: APP }), []);
});

test('files outside the workspace are found by the absolute path', () => {
  const file = join(tmp, 'elsewhere/x.ts');
  session('a', [human('go'), edit(file)]);
  assert.equal(letters(search({ files: [file], scope: APP })), 'a');
});

test('a matched file counts as one more word', () => {
  const file = join(app, 'src/Button.tsx');
  session('a', [human('loading'), edit(file)]);
  session('b', [human('loading'), at(assistant('ok'), '2026-12-22T10:00:00Z')]);
  const hits = search({ words: ['loading'], files: [file], scope: APP });
  assert.equal(letters(hits), 'ab');
  assert.deepEqual(hits[0]!.matched, ['loading', file]);
});

// ---------------------------------------------------------------- snippets

test('snippets are short, original and cover different words', () => {
  const filler = 'Длинный текст. '.repeat(100);
  session('a', [
    human('Кнопка один'), human('кнопка два'), human('кнопка три'), human('кнопка четыре'),
    assistant(`${filler}LoadingButton🙂 Ёлка${filler}`),
  ]);
  const { snippets } = search({ words: ['кноп', 'button', 'елк'], scope: APP })[0]!;
  assert.equal(snippets.length, 3);
  assert.ok(snippets.every((s) => s.text.length <= 240));
  const long = snippets.filter((s) => s.role === 'assistant');
  assert.equal(long.length, 1);
  assert.match(long[0]!.text, /^….*LoadingButton🙂 Ёлка.*…$/s);
  assert.equal(long[0]!.ts, '2026-12-20T10:04:00.000Z');
  assert.ok(snippets.some((s) => s.text === 'Кнопка один'));
});

test('a snippet never contains half of an emoji', () => {
  for (const shift of ['', 'x']) {
    session('a', [human(`${shift}${'🙂'.repeat(200)} topic ${'🙂'.repeat(200)}`)]);
    rmSync(join(tmp, 'store', 'state.json'), { force: true });
    importAll();
    const { text } = search({ words: ['topic'], scope: APP })[0]!.snippets[0]!;
    assert.ok(Buffer.from(text).toString() === text && text.includes('topic') && text.length <= 240);
  }
});

// ---------------------------------------------------------------- scope

test('other workspaces are searched only on request', () => {
  session('a', [human('topic')], { title: 'Name' });
  session('b', [human('topic')], { cwd: web, title: 'Name' });
  for (const run of [
    (scope: typeof APP | typeof ALL) => search({ words: ['topic'], scope }),
    (scope: typeof APP | typeof ALL) => recent({ scope }),
    (scope: typeof APP | typeof ALL) => findByName({ name: 'name', scope }),
  ]) {
    assert.deepEqual(run(APP).map((h) => h.workspace), ['app']);
    assert.deepEqual(run(ALL).map((h) => h.workspace).sort(), ['app', 'web']);
  }
  assert.deepEqual(search({ words: ['topic'], scope: { workspace: 'nope' } }), []);
});

test('resolveWorkspace: by name, by path, several, none', () => {
  const other = join(tmp, 'w', 'other');
  mkdirSync(join(other, '.git'), { recursive: true });
  const c: Config = {
    autoCheck: true, exclude: [], forgotten: [],
    workspaces: [
      { name: 'app', roots: [app] }, { name: 'Web', roots: [web] },
      { name: 'Twin', roots: ['/x/1'] }, { name: 'twin', roots: ['/x/2'] },
      { name: 'home', roots: [homedir()] },
    ],
  };
  const before = structuredClone(c);
  assert.deepEqual(resolveWorkspace(c, 'app'), { workspace: 'app' });
  assert.deepEqual(resolveWorkspace(c, ' WEB '), { workspace: 'Web' });
  assert.deepEqual(resolveWorkspace(c, 'twin'), { workspace: 'twin' });
  assert.deepEqual(resolveWorkspace(c, 'TWIN'), { candidates: ['Twin', 'twin'] });
  assert.deepEqual(resolveWorkspace(c, app), { workspace: 'app' });
  assert.deepEqual(resolveWorkspace(c, join(app, 'src/deep')), { workspace: 'app' });
  assert.deepEqual(resolveWorkspace(c, join(app, '.claude/worktrees/x')), { workspace: 'app' });
  assert.deepEqual(resolveWorkspace(c, '~'), { workspace: 'home' });
  for (const unknown of [other, 'nope', '', '~/nope']) assert.deepEqual(resolveWorkspace(c, unknown), { candidates: [] }, unknown);
  assert.deepEqual(c, before);
});

// ---------------------------------------------------------------- forks and the current session

test('a fork and the original are one result, the longer one is the main', () => {
  session('a', [forked(human('topic'))]);
  session('b', [forked(human('topic')), assistant('more')]);
  const hits = search({ words: ['topic'], scope: APP });
  assert.equal(letters(hits), 'b');
  assert.deepEqual(hits[0]!.forks.map(letter), ['a']);
});

test('the fork is the main result when only its continuation matches', () => {
  session('a', [forked(human('start')), assistant('1'), assistant('2'), assistant('3')]);
  session('b', [forked(human('start')), assistant('topic')]);
  const hits = search({ words: ['topic', 'start'], scope: APP });
  assert.equal(letters(hits), 'b');
  assert.deepEqual(hits[0]!.forks.map(letter), ['a']);
  assert.deepEqual(search({ words: ['topic'], scope: APP })[0]!.forks.map(letter), ['a']);
});

test('the current session is neither returned nor listed in forks', () => {
  session('a', [forked(human('topic'))], { title: 'Name' });
  session('b', [forked(human('topic')), assistant('more')], { title: 'Name' });
  const exclude = id('b');
  for (const hits of [
    search({ words: ['topic'], scope: APP, exclude }),
    recent({ scope: APP, exclude }),
    findByName({ name: 'Name', scope: APP, exclude }),
  ]) {
    assert.equal(letters(hits), 'a');
    assert.deepEqual(hits[0]!.forks, []);
  }
  assert.deepEqual(findByName({ name: exclude, scope: APP, exclude }), []);
});

// ---------------------------------------------------------------- dates

test('since and until compare with the last message; a bare date is a whole local day', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo'; // UTC+9
  try {
    dated('a', '2026-12-19T14:59:59Z'); // 19th, 23:59:59
    dated('b', '2026-12-19T15:00:00Z'); // 20th, 00:00
    dated('c', '2026-12-20T14:59:59.900Z'); // 20th, 23:59:59.9
    dated('d', '2026-12-20T15:00:00Z'); // 21st, 00:00
    const both = (o: { since?: string; until?: string }) => {
      const found = letters(recent({ scope: APP, ...o }));
      assert.equal(letters(search({ words: ['topic'], scope: APP, ...o })), found);
      return found;
    };
    assert.equal(both({ since: '2026-12-20' }), 'dcb');
    assert.equal(both({ until: '2026-12-20' }), 'cba');
    assert.equal(both({ since: '2026-12-20', until: '2026-12-20' }), 'cb');
    assert.equal(both({ since: '2026-12-20T15:00:00Z' }), 'd');
    assert.equal(both({ until: '2026-12-19T15:00:00Z' }), 'ba');
    assert.equal(both({ until: '2026-12-20T00:00' }), 'ba');
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('an unreadable date is an error, not an ignored filter', () => {
  for (const since of ['yesterday', '2026-02-30', '2026-13-01', '2026']) {
    assert.throws(() => recent({ scope: APP, since }), /неверная дата \/ invalid date/, since);
  }
});

// ---------------------------------------------------------------- recent

test('recent: newest first, without the current one, forks are together', () => {
  session('a', [at(human('x'), '2026-12-18T10:00:00Z')]);
  session('b', [at(forked(human('x')), '2026-12-19T10:00:00Z'), at(assistant('y'), '2026-12-19T10:01:00Z')]);
  session('c', [at(forked(human('x')), '2026-12-20T10:00:00Z')]);
  session('d', [at(human('x'), '2026-12-21T10:00:00Z')]);
  const hits = recent({ scope: APP, exclude: id('d') });
  assert.equal(letters(hits), 'ca');
  assert.deepEqual(hits[0], {
    sessionId: id('c'), workspace: 'app', title: 'Untitled', lastAt: '2026-12-20T10:00:00Z',
    matched: [], snippets: [], files: [], forks: [id('b')], hasHandoff: false,
  });
});

test('recent: on the same day the session with a handoff goes first', () => {
  dated('a', '2026-12-20T10:00:00Z');
  dated('b', '2026-12-20T10:05:00Z');
  dated('c', '2026-12-20T10:10:00Z');
  dated('d', '2026-12-22T10:00:00Z');
  addHandoff('a');
  const hits = recent({ scope: APP });
  assert.equal(letters(hits), 'dacb');
  assert.deepEqual(hits.map((h) => h.hasHandoff), [false, true, false, false]);
});

// ---------------------------------------------------------------- findByName

test('findByName: by id, by its beginning, by title', () => {
  session('a', [human('x')], { title: 'Кнопки: Ёлка' });
  session('b', [human('x')], { title: 'Other' });
  const named = (name: string) => letters(findByName({ name, scope: APP }));
  assert.equal(named(id('a')), 'a');
  assert.equal(named('aaaaaaaa'), 'a');
  assert.equal(named('aaaaaaa'), '');
  assert.equal(named('кнопки: елка'), 'a');
  assert.equal(named('нопки'), 'a');
  assert.equal(named(''), '');
});

test('findByName: two families with one title are both returned, exact titles first', () => {
  session('a', [human('x')], { title: 'B' });
  session('b', [human('x')], { title: 'b' });
  session('c', [human('x'), at(assistant('y'), '2026-12-22T10:00:00Z')], { title: 'Сессия B' });
  session('d', [human('x')], { title: 'Button tab' });
  assert.match(letters(findByName({ name: 'B', scope: APP })), /^(ab|ba)c$/);
});

test('findByName: the named fork is the main result', () => {
  session('a', [forked(human('x'))], { title: 'B' });
  session('b', [forked(human('x')), assistant('y')], { title: 'B (2)' });
  for (const name of [id('a'), 'B']) {
    const hits = findByName({ name, scope: APP });
    assert.equal(letters(hits), 'a');
    assert.deepEqual(hits[0]!.forks.map(letter), ['b']);
  }
});

// ---------------------------------------------------------------- no side effects, speed

test('not set up: an error, and nothing appears on disk', () => {
  rmSync(join(tmp, 'store'), { recursive: true });
  for (const run of [
    () => search({ words: ['topic'], scope: APP }),
    () => search({ scope: APP }),
    () => recent({ scope: APP }),
    () => findByName({ name: 'B', scope: APP }),
  ]) {
    assert.throws(run, { message: 'ckeep: не настроено, запустите /ckeep:setup / not set up, run /ckeep:setup' });
  }
  assert.ok(!readdirSync(tmp).includes('store'));
});

test('searching writes nothing', () => {
  session('a', [human('topic')]);
  const files = () => {
    const store = join(tmp, 'store');
    return readdirSync(store, { recursive: true, encoding: 'utf8' }).sort().map((f) => [f, statSync(join(store, f)).mtimeMs]);
  };
  const before = files();
  search({ words: ['topic'], files: [join(web, 'x.ts')], scope: ALL });
  recent({ scope: ALL });
  findByName({ name: 'topic', scope: ALL });
  resolveWorkspace(loadConfig()!, web);
  assert.deepEqual(files(), before);
});

// Measured on an Apple silicon Mac with Node 22: 0.1–0.2 s.
test('300 sessions of 50 KB: two words in less than 3 seconds', (t) => {
  const text = 'Обсуждаем LoadingButton и загрузку данных, plain english words here. '.repeat(20);
  session('a', Array.from({ length: 36 }, (_, n) => (n % 2 ? assistant(text) : human(text))));
  const { path } = findCard(id('a'))!;
  const [card, log] = [path, path.replace(/\.md$/, '.log.md')].map((p) => readFileSync(p, 'utf8'));
  assert.ok(log!.length > 49_000);
  for (let n = 0; n < 300; n++) {
    const copy = `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const file = path.replace(id('a').slice(0, 8), copy.slice(0, 8));
    writeFileSync(file, card!.replaceAll(id('a'), copy));
    writeFileSync(file.replace(/\.md$/, '.log.md'), n === 250 ? `${log}\nредкость\n` : log!);
  }
  const start = performance.now();
  const hits = search({ words: ['загруз', 'редкост'], scope: APP });
  const ms = performance.now() - start;
  t.diagnostic(`${Math.round(ms)} ms`);
  assert.equal(hits.length, 5);
  assert.equal(hits[0]!.sessionId.slice(0, 8), '00000250');
  assert.ok(ms < 3000, `${ms} ms`);
});
