import { chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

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
  outfile: 'dist/ckeep.mjs',
  target: 'node14',
  external: ['./app.mjs'],
});
await build({ ...common, entryPoints: ['src/app.ts'], outfile: 'dist/app.mjs', target: 'node20' });
chmodSync(new URL('dist/ckeep.mjs', import.meta.url), 0o755);
