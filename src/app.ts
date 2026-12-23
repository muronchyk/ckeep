process.umask(0o077);

const USAGE = `ckeep – архив сессий Claude Code / archive of Claude Code sessions

  ckeep setup [--name <имя/name>]            настроить и импортировать всё / set up and import everything
  ckeep import [--quiet]                     импортировать новое / import what is new
  ckeep search [<слова/words>] [--workspace <имя/name>] [--all] [--since <дата/date>] [--until <дата/date>]
                                             найти сессии / find sessions
  ckeep show <id> [--handoff]                показать сессию / show a session
  ckeep forget <id> --yes                    удалить сессию / delete a session
  ckeep exclude <папка/folder>               исключить папку / exclude a folder
  ckeep status                               состояние / status
`;

/** Returns the exit code. */
async function run(argv: string[]): Promise<number> {
  const command = argv[0];
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(USAGE);
      return 0;
    default:
      process.stderr.write(USAGE);
      return 1;
  }
}

// Not process.exit(): it could cut off output that is still being written.
process.exitCode = await run(process.argv.slice(2));

export {}; // top-level await needs a module
