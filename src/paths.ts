import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export function storeDir(): string {
  return process.env.CKEEP_HOME || join(homedir(), '.ckeep');
}

export function projectsDir(): string {
  return process.env.CKEEP_PROJECTS_DIR || join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');
}

/** The folder itself, then its parents up to the root of the disk. */
export function ancestors(dir: string): string[] {
  const parent = dirname(dir);
  return parent === dir ? [dir] : [dir, ...ancestors(parent)];
}

/**
 * Maps a path inside a git worktree to the same path in the main repository.
 * Other paths are returned unchanged. Does not run git.
 */
export function mainPath(p: string): string {
  if (!isAbsolute(p)) return p;
  for (const dir of ancestors(p)) {
    const git = join(dir, '.git');
    if (isDirectory(git)) break; // an ordinary repository
    const repo = worktreeRepo(git);
    if (repo) return join(repo, relative(dir, p));
  }
  return withoutWorktreeFolder(p);
}

/** The main repository named in the .git file of a worktree. In submodules this file points to .git/modules instead. */
function worktreeRepo(gitFile: string): string | null {
  let text: string;
  try {
    text = readFileSync(gitFile, 'utf8');
  } catch {
    return null;
  }
  const gitdir = /^gitdir: (.+?)\s*$/m.exec(text)?.[1];
  if (!gitdir) return null;
  return /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(dirname(gitFile), gitdir))?.[1] || null;
}

/** For worktrees that are already removed: <repo>/.claude/worktrees/<name>/… → <repo>/… */
function withoutWorktreeFolder(p: string): string {
  const match = /^(.+?)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(.*)$/s.exec(p);
  return match ? withoutWorktreeFolder(match[1]! + match[2]!) : p;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
