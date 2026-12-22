import type { Commit } from '../log-format.ts';
import type { Head, Scope } from '../service-contract.ts';

export type CommitEntry = { kind: 'commit'; hash: string; parents: string[]; commit: Commit };
/** Stands in the graph for the commits to push or to pull. */
export type SyncEntry = { kind: 'outgoing' | 'incoming'; hash: string; parents: string[]; count: number; upstream: string };
export type HistoryEntry = CommitEntry | SyncEntry;

/**
 * The commits with one row above HEAD for what is to push and one above the upstream for what is to pull.
 * A tip that is not loaded gets no row, except an upstream the scope leaves out while
 * showing HEAD: its row then stands alone on top. Without HEAD, the view is about other branches.
 */
export const withSyncRows = (commits: readonly Commit[], head: Head | null, scope: Scope): HistoryEntry[] => {
  const entries = commits.map((commit): HistoryEntry => ({ kind: 'commit', hash: commit.hash, parents: commit.parents, commit }));
  if (!head?.upstream || entries.length === 0) return entries;
  const { name: upstream, sha, ahead, behind } = head.upstream;
  const indexOf = (hash: string | null) => entries.findIndex((entry) => entry.hash === hash);
  if (ahead > 0 && head.sha !== null) {
    const tip = indexOf(head.sha);
    if (tip >= 0) entries.splice(tip, 0, { kind: 'outgoing', hash: 'outgoing', parents: [head.sha], count: ahead, upstream });
  }
  if (behind > 0) {
    const tip = indexOf(sha);
    if (tip >= 0) entries.splice(tip, 0, { kind: 'incoming', hash: 'incoming', parents: [sha], count: behind, upstream });
    else if (scope !== 'all' && indexOf(head.sha) >= 0) entries.unshift({ kind: 'incoming', hash: 'incoming', parents: [], count: behind, upstream });
  }
  return entries;
};
