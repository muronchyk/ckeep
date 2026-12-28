# ckeep

A Claude Code plugin that keeps your sessions as Markdown files in `~/.ckeep` and brings a past session into the current one when you ask.

[Русская версия](README.ru.md)

## Why

Claude Code starts every session from scratch. What you decided last week sits in a transcript you can't search, and by default Claude Code deletes transcripts after 30 days. If you work in several projects, their histories are mixed together.

ckeep copies each session into plain files, one folder per workspace, and gives Claude tools to search and read them. A new session still starts clean: past work shows up only when you ask for it, or when the check before a code change finds something relevant.

## What you can ask

- "Look at what we did on the buttons." Claude finds the session, shows a short summary and offers the full handoff.
- "Let's continue." Claude loads the last saved handoff or lists recent sessions to choose from.
- "Save a handoff." Claude writes down the goal, the decisions and their reasons, your requirements, the files and what is left.
- "Forget this session." Claude deletes it from the archive after you confirm.

Before a task that changes code, Claude also checks once whether earlier sessions touched the same files or topic. If it finds nothing, it says nothing.

Claude searches the current workspace only. To look elsewhere, name the workspace: "see how we did this in web".

## Install

You need Node 20 or newer and macOS or Linux.

```bash
claude plugin marketplace add muronchyk/ckeep
claude plugin install ckeep@ckeep
```

Then run this once in Claude Code:

```
/ckeep:setup
```

It creates `~/.ckeep` and imports all your past sessions. After that, new sessions and new workspaces are picked up in the background. Until you run it, the plugin writes nothing to disk.

Restart any sessions that were open before you installed the plugin. Do the same after updating it.

## Where the data lives

```
~/.ckeep/
  config.json                        settings
  state.json                         import cache, safe to delete
  app/                               a workspace
    2026-01-15-ab12cd34.md           card: title, dates, first request, plans, files
    2026-01-15-ab12cd34.log.md       the conversation
    2026-01-15-ab12cd34.handoff.md   saved handoff, if any
  web/
```

These are ordinary files. You can read them, copy them and back them up. There is no database. Set `CKEEP_HOME` to use another folder.

## Workspaces

A workspace is the git repository you started Claude in, named after its folder. A git worktree belongs to its main repository. Without git, the workspace is the folder itself.

To keep several repositories in one workspace, run `/ckeep:setup` in their common parent folder.

## Terminal

Installing the plugin does not add a `ckeep` command. Run it with Node, or make an alias:

```bash
alias ckeep='node "<plugin folder>/dist/ckeep.mjs"'
```

| Command | What it does |
|---|---|
| `ckeep setup [--name <name>]` | Set up and import everything. Run again to see the status |
| `ckeep search [<words>]` | Find sessions in the current workspace. Without words, the latest ones |
| `ckeep show <id> [--handoff]` | Show a card or a saved handoff |
| `ckeep forget <id> --yes` | Delete a session |
| `ckeep exclude <folder> --yes` | Stop archiving a folder and delete its sessions |
| `ckeep status` | Session counts, workspaces, recent import errors |

`search` also takes `--workspace <name>`, `--all`, `--since <date>` and `--until <date>`. A word matches from its beginning, so leave the ending off: `button` finds "buttons" and "LoadingButton".

## What is stored

ckeep stores the conversation text, session titles, paths of changed files, commands that were run (first 500 characters), your answers to Claude's questions, approved plans, final reports of agents and saved handoffs.

It does not store tool output, file contents, images, the model's reasoning or the internal conversations of agents.

The plugin sends nothing over the network and never calls a model itself.

Known formats of keys, tokens and passwords are replaced with marks like `[secret:github]` during import. This cannot catch everything, and the archive holds your conversations in full, so never put `~/.ckeep` in a public repository.

## Permissions

The skills pre-approve the tools they need. If Claude Code still asks, add the rules to `~/.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "mcp__plugin_ckeep_ckeep__setup",
      "mcp__plugin_ckeep_ckeep__find_sessions",
      "mcp__plugin_ckeep_ckeep__session_brief",
      "mcp__plugin_ckeep_ckeep__get_handoff",
      "mcp__plugin_ckeep_ckeep__read_session",
      "mcp__plugin_ckeep_ckeep__save_handoff",
      "mcp__plugin_ckeep_ckeep__check_related"
    ]
  }
}
```

`forget_session` is left out on purpose because it deletes a session for good.

## Keep transcripts longer

When the rules for parsing or masking change, ckeep rebuilds its files from the original transcripts. It can't do that for a transcript Claude Code has already deleted. Raising the retention period in `~/.claude/settings.json` helps:

```json
{
  "cleanupPeriodDays": 365
}
```

## Limits

- Search matches the beginnings of words. Claude picks word forms, synonyms and translations, and can miss. If it does, give it another word, a file name or the session title.
- The check before a code change is an instruction to Claude, so it can be skipped.
- Files changed by shell commands may be missing from the list of changed files. The commands themselves are kept.
- The transcript format is internal to Claude Code and may change. Import errors show up in `ckeep status`.
- The archive is not synced between computers.
- Windows is untested.

## License

MIT. Written by Viktar Muronchyk. Licenses of the bundled libraries are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
