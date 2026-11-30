// Finds the git repositories under a folder that is not itself inside one (a workspace of several projects).
import { readdir, stat } from 'node:fs/promises';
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

/** Repositories below `root`, sorted by path. Stops descending at a repository; skips hidden folders and `node_modules`. */
export const scanRepos = async (root: string, depth = SCAN_DEPTH): Promise<Repo[]> => {
  const found: Repo[] = [];
  const visit = async (dir: string, level: number): Promise<void> => {
    if (found.length >= REPOS_MAX) return;
    if (await hasGit(dir)) {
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
    const folders = entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const name of folders) await visit(path.join(dir, name), level + 1);
  };
  await visit(root, 0);
  return found;
};
