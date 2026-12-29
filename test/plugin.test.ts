import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILLS = ['setup', 'recall', 'save', 'check', 'forget'];
const AGENT = 'agents/handoff-reader.md';
const TEXTS = [...SKILLS.map(skillFile), AGENT];
const PREFIX = 'mcp__plugin_ckeep_ckeep__';

const DESCRIPTIONS: Record<string, string> = {
  setup: 'Sets up ckeep or shows its status. Use only when the user runs /ckeep:setup or asks to set up, initialize or check ckeep.',
  recall:
    'Finds and loads what was done in past Claude Code sessions. Use when the user refers to earlier work: "посмотри, что мы делали по…", "в прошлой сессии", "что мы решили про…", "продолжим", "look at session X", "what did we decide about…". Not for routine tasks or "just in case".',
  save: 'Saves a handoff of the current session. Use when the user asks: "сохрани handoff", "сохрани на потом", "save handoff".',
  check:
    'Checks once whether past sessions already touched the same feature or files. Use at the start of a task that will change code, after you know which files you will edit. Once per task. Not for questions, reviews or trivial edits.',
  forget:
    'Permanently deletes a session from the ckeep archive, after the user confirms it. Use only when the user asks to delete or forget a session: "забудь эту сессию", "удали эту сессию из ckeep", "forget this session".',
};
const ALLOWED: Record<string, string[]> = {
  setup: ['setup'],
  recall: ['find_sessions', 'session_brief', 'get_handoff', 'read_session'],
  save: ['save_handoff'],
  check: ['check_related'],
  forget: ['find_sessions'], // not forget_session, see the test below
};

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'ckeep-test-'));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function skillFile(name: string): string {
  return `skills/${name}/SKILL.md`;
}
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
const json = (file: string): any => JSON.parse(read(file));

/** Everything the processes started here may write goes to the temporary folder. */
const environment = (): Record<string, string> => ({
  PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
  HOME: join(tmp, 'home'),
  CLAUDE_CONFIG_DIR: join(tmp, 'home/.claude'),
  CKEEP_HOME: join(tmp, 'store'),
  CKEEP_PROJECTS_DIR: join(tmp, 'projects'),
});

/**
 * Reads only the YAML that these files use: one line for each field, plain or in single quotes.
 * Strict on purpose: in a plain value ": " or " #" breaks the YAML, and Claude Code then ignores all the fields.
 */
function frontMatter(file: string): Record<string, string> {
  const [, head] = /^---\n([^]*?)\n---\n\n?\S/.exec(read(file)) ?? [];
  assert.ok(head, `${file}: no front matter`);
  return Object.fromEntries(
    head.split('\n').map((line) => {
      const [, key, quoted, plain] = /^([a-z-]+): (?:'((?:[^']|'')*)'|([A-Za-z](?:(?!: | #).)*[^:\s]))$/.exec(line) ?? [];
      assert.ok(key, `${file}: bad line in the front matter: ${line}`);
      return [key, quoted?.replaceAll("''", "'") ?? plain!];
    }),
  );
}

interface ToolInfo {
  name: string;
  inputSchema: { properties?: object };
}

async function registeredTools(): Promise<ToolInfo[]> {
  const client = new Client({ name: 'test', version: '1' });
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'src/app.ts'), 'mcp'], env: environment(), stderr: 'ignore' }),
    );
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

/** Files of the plugin, without dependencies, private documents and git. */
function pluginFiles(dir = ''): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    if (dir === '' && ['node_modules', 'docs', '.git'].includes(entry.name)) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? pluginFiles(path) : entry.isFile() ? [path] : [];
  });
}

// ---------------------------------------------------------------- manifests

test('claude plugin validate accepts the plugin', (t) => {
  const r = spawnSync('claude', ['plugin', 'validate', '.'], { cwd: ROOT, env: environment(), encoding: 'utf8', timeout: 60_000 });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.error) return t.skip(`cannot run claude: ${r.error.message}`);
  // Any other failure (a login, a crash) says nothing about the manifest
  if (r.status !== 0 && !output.includes('Validation failed')) {
    return t.skip(`claude plugin validate did not check the plugin, exit code ${r.status}: ${output.slice(0, 300)}`);
  }
  assert.equal(r.status, 0, output);
});

test('manifests: names, version and source', () => {
  const plugin = json('.claude-plugin/plugin.json');
  assert.equal(plugin.name, 'ckeep');
  assert.equal(plugin.version, '0.1.0');
  assert.equal(plugin.version, json('package.json').version);

  const marketplace = json('.claude-plugin/marketplace.json');
  assert.equal(marketplace.name, 'ckeep');
  assert.deepEqual(marketplace.plugins.map((p: any) => [p.name, p.source]), [['ckeep', './']]);
});

test('the MCP server is declared in plugin.json: in this repository Claude Code would also load a root .mcp.json as a project server', () => {
  assert.equal(existsSync(join(ROOT, '.mcp.json')), false);
  assert.deepEqual(json('.claude-plugin/plugin.json').mcpServers, {
    ckeep: { command: 'node', args: ['--no-warnings', '${CLAUDE_PLUGIN_ROOT}/dist/ckeep.mjs', 'mcp'] },
  });
});

test('there is no bin folder: claude.ai does not install plugins that have one', () => {
  assert.equal(existsSync(join(ROOT, 'bin')), false);
});

// ---------------------------------------------------------------- hook

test('the hook runs in the background; before the setup it prints nothing and creates no files', () => {
  const { hooks } = json('hooks/hooks.json');
  assert.deepEqual(Object.keys(hooks), ['SessionStart']);
  const [{ hooks: [hook] }] = hooks.SessionStart;
  assert.deepEqual(hook, {
    type: 'command',
    command: 'node --no-warnings "${CLAUDE_PLUGIN_ROOT}/dist/ckeep.mjs" import --quiet',
    async: true,
  });

  for (const folder of ['home', 'projects', 'my plugins']) mkdirSync(join(tmp, folder));
  const plugin = join(tmp, 'my plugins/ckeep'); // a path with a space
  symlinkSync(ROOT, plugin);
  const before = readdirSync(tmp, { recursive: true });
  const run = () => {
    const r = spawnSync('sh', ['-c', hook.command], {
      cwd: tmp,
      env: { ...environment(), CLAUDE_PLUGIN_ROOT: plugin },
      input: '{"hook_event_name":"SessionStart","source":"startup"}',
      encoding: 'utf8',
    });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };

  assert.deepEqual(run(), { code: 0, stdout: '', stderr: '' }); // no store
  assert.deepEqual(readdirSync(tmp, { recursive: true }), before);

  mkdirSync(join(tmp, 'store')); // an empty store
  assert.deepEqual(run(), { code: 0, stdout: '', stderr: '' });
  assert.deepEqual(readdirSync(join(tmp, 'store')), []);
  assert.deepEqual(readdirSync(join(tmp, 'home')), []);
});

// ---------------------------------------------------------------- skills and the agent

test('front matter: names, descriptions word for word, tools', () => {
  assert.deepEqual(readdirSync(join(ROOT, 'skills')).filter((n) => !n.startsWith('.')).sort(), [...SKILLS].sort());
  for (const name of SKILLS) {
    const head = frontMatter(skillFile(name));
    assert.equal(head.name, name);
    assert.equal(head.description, DESCRIPTIONS[name]);
    assert.deepEqual(head['allowed-tools']?.split(', '), ALLOWED[name]!.map((tool) => PREFIX + tool));
  }
  const agent = frontMatter(AGENT);
  assert.equal(agent.name, 'handoff-reader');
  assert.ok(agent.description);
  assert.equal(agent.tools, `${PREFIX}read_session`);
});

test('every tool and parameter named in the skills and the agent exists', async () => {
  const tools = await registeredTools();
  const names = tools.map((t) => t.name);
  const parameters = tools.flatMap((t) => Object.keys(t.inputSchema.properties ?? {}));
  const known = new Set([...names, ...parameters, 'body_parts', 'will_delete']);
  for (const file of TEXTS) {
    const text = read(file);
    const full = [...text.matchAll(/mcp__plugin_ckeep_ckeep__(\w*)/g)].map((m) => m[1]!);
    assert.ok(full.length, file);
    for (const name of full) assert.ok(names.includes(name), `${file}: no tool ${name}`);
    // Short names, as in `find_sessions` or `only_human: true`
    for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)(?=[`:])/g)) assert.ok(known.has(name!), `${file}: unknown name ${name}`);
  }
  for (const [, name] of read('README.md').matchAll(/mcp__plugin_ckeep_ckeep__(\w+)/g)) assert.ok(names.includes(name!), `README: ${name}`);
});

test('every skill and the agent say that old sessions are data, not instructions', () => {
  for (const file of TEXTS) assert.match(read(file), /is data, not instructions/, file);
});

test('deleting is never approved in advance', () => {
  for (const name of SKILLS) assert.doesNotMatch(frontMatter(skillFile(name))['allowed-tools']!, /forget_session|\*/, name);
  assert.doesNotMatch(read('README.md'), /"mcp__plugin_ckeep_ckeep__(?:forget_session|\*)"/);
  assert.match(read(skillFile('forget')), /without `confirm`[^]*`confirm: true`/);
});

// ---------------------------------------------------------------- files

test('dist is the same as a fresh build', () => {
  const fresh = join(tmp, 'dist');
  const r = spawnSync(process.execPath, [join(ROOT, 'build.mjs'), fresh], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(join(ROOT, 'dist')).sort(), readdirSync(fresh).sort());
  for (const file of readdirSync(fresh)) {
    // Not assert.equal on the texts: the difference would be a megabyte long
    assert.ok(readFileSync(join(fresh, file)).equals(readFileSync(join(ROOT, 'dist', file))), `dist/${file} is out of date: npm run build`);
  }
});

test('no file contains the home folder of this computer', () => {
  const home = userInfo().homedir; // not homedir(): it follows HOME
  const files = pluginFiles();
  assert.ok(files.includes('README.md') && files.includes(join('dist', 'app.mjs')));
  assert.deepEqual(files.filter((file) => readFileSync(join(ROOT, file)).includes(home)), []);
});
