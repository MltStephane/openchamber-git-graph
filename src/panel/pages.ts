import type { Commit } from '../log-format.ts';
import { PAGE_SIZE } from '../service-contract.ts';

/** Adds a page to the loaded commits, dropping what is already there in case history moved between the two reads. */
export const appendPage = (commits: readonly Commit[], page: readonly Commit[]): Commit[] => {
  const known = new Set(commits.map((commit) => commit.hash));
  return [...commits, ...page.filter((commit) => !known.has(commit.hash))];
};

/**
 * Commits a reload reads to show at least what is shown. A history read to its end is read a page further,
 * or each new commit would push the oldest one out.
 */
export const reloadCount = (shown: number, hasMore: boolean): number => {
  if (shown === 0) return PAGE_SIZE;
  return hasMore ? Math.max(PAGE_SIZE, shown) : shown + PAGE_SIZE;
};
