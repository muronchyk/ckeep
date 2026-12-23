import { chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Another folder is used by the test that compares dist/ with a fresh build.
const out = resolve(process.argv[2] ?? fileURLToPath(new URL('dist', import.meta.url)));

const common = {
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'warning',
};

// The launcher targets Node 14 so that an old Node can parse it and reach the version check.
await build({
  ...common,
  entryPoints: ['src/main.ts'],
  outfile: join(out, 'ckeep.mjs'),
  target: 'node14',
  external: ['./app.mjs'],
});
await build({ ...common, entryPoints: ['src/app.ts'], outfile: join(out, 'app.mjs'), target: 'node20' });
chmodSync(join(out, 'ckeep.mjs'), 0o755);
