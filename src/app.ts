import { runCli } from './cli.ts';

process.umask(0o077);

/** Returns the exit code. */
async function run(argv: string[]): Promise<number> {
  switch (argv[0]) {
    case 'mcp':
      process.stderr.write('ckeep: команда mcp ещё не готова / mcp is not implemented yet\n');
      return 1;
    default:
      return runCli(argv);
  }
}

// Not process.exit(): it could cut off output that is still being written.
process.exitCode = await run(process.argv.slice(2));
