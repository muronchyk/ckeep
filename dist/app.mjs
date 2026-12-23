// src/app.ts
process.umask(63);
var USAGE = `ckeep \u2013 \u0430\u0440\u0445\u0438\u0432 \u0441\u0435\u0441\u0441\u0438\u0439 Claude Code / archive of Claude Code sessions

  ckeep setup [--name <\u0438\u043C\u044F/name>]            \u043D\u0430\u0441\u0442\u0440\u043E\u0438\u0442\u044C \u0438 \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0432\u0441\u0451 / set up and import everything
  ckeep import [--quiet]                     \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u043D\u043E\u0432\u043E\u0435 / import what is new
  ckeep search [<\u0441\u043B\u043E\u0432\u0430/words>] [--workspace <\u0438\u043C\u044F/name>] [--all] [--since <\u0434\u0430\u0442\u0430/date>] [--until <\u0434\u0430\u0442\u0430/date>]
                                             \u043D\u0430\u0439\u0442\u0438 \u0441\u0435\u0441\u0441\u0438\u0438 / find sessions
  ckeep show <id> [--handoff]                \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0441\u0435\u0441\u0441\u0438\u044E / show a session
  ckeep forget <id> --yes                    \u0443\u0434\u0430\u043B\u0438\u0442\u044C \u0441\u0435\u0441\u0441\u0438\u044E / delete a session
  ckeep exclude <\u043F\u0430\u043F\u043A\u0430/folder>               \u0438\u0441\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u043F\u0430\u043F\u043A\u0443 / exclude a folder
  ckeep status                               \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 / status
`;
async function run(argv) {
  const command = argv[0];
  switch (command) {
    case void 0:
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(USAGE);
      return 0;
    default:
      process.stderr.write(USAGE);
      return 1;
  }
}
process.exitCode = await run(process.argv.slice(2));
