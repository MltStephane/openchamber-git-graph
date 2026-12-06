// Finds the git repositories under a folder: a workspace of several projects, or a repository that holds others
// (submodules, linked worktrees, clones kept inside it).
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { Repo } from './service-contract.ts';

export const SCAN_DEPTH = 3;
export const REPOS_MAX = 100;
const SKIPPED = new Set(['node_modules']);

const hasGit = async (dir: string): Promise<boolean> => {
  try {
    await stat(path.join(dir, '.git'));
    return true;
  } catch {
    return false;
  }
};

/** A folder, or a symlink that points to one. */
const isFolder = async (dir: string, entry: Dirent): Promise<boolean> => {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try {
    return (await stat(path.join(dir, entry.name))).isDirectory();
  } catch {
    return false;
  }
};

/** Follows symlinks, listing a target once. Stops descending at a repository; skips hidden folders and `node_modules`. */
const scan = async (root: string, depth: number, rootIsListed: boolean): Promise<Repo[]> => {
  const found: Repo[] = [];
  const seen = new Set<string>();
  const visit = async (dir: string, level: number): Promise<void> => {
    if (found.length >= REPOS_MAX) return;
    const real = await realpath(dir).catch(() => dir);
    if (seen.has(real)) return;
    seen.add(real);
    if ((level > 0 || rootIsListed) && await hasGit(dir)) {
      found.push({ path: dir, name: path.relative(root, dir) || path.basename(dir) });
      return;
    }
    if (level >= depth) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const candidates = entries.filter((entry) => !entry.name.startsWith('.') && !SKIPPED.has(entry.name));
    const kept = await Promise.all(candidates.map(async (entry) => (await isFolder(dir, entry)) ? entry.name : null));
    const folders = kept.filter((name): name is string => name !== null).sort();
    for (const name of folders) await visit(path.join(dir, name), level + 1);
  };
  await visit(root, 0);
  return found;
};

/** Repositories in `root` and below, sorted by path: `root` alone when it is one, since the scan stops at a repository. */
export const scanRepos = (root: string, depth = SCAN_DEPTH): Promise<Repo[]> => scan(root, depth, true);

/** Repositories strictly below `root`, sorted by path, for a `root` that is already shown as a repository itself. */
export const scanNestedRepos = (root: string, depth = SCAN_DEPTH): Promise<Repo[]> => scan(root, depth, false);
