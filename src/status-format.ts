// How `/head` reads `git status --porcelain=v2 --branch`. No IO.
import type { Upstream } from './service-contract.ts';

export type StatusSummary = {
  changes: number;
  /** Null when the branch follows nothing, or a branch that is gone (git then prints no counts). */
  tracking: Omit<Upstream, 'sha'> | null;
};

const UPSTREAM = '# branch.upstream ';
const COUNTS = /^# branch\.ab \+(\d+) -(\d+)$/;

/** Headers start with `#`; every other line is one changed or untracked path. */
export const parseStatus = (stdout: string): StatusSummary => {
  let changes = 0;
  let name: string | null = null;
  let counts: { ahead: number; behind: number } | null = null;
  for (const line of stdout.split('\n')) {
    if (line === '') continue;
    if (!line.startsWith('#')) { changes += 1; continue; }
    if (line.startsWith(UPSTREAM)) name = line.slice(UPSTREAM.length);
    const match = COUNTS.exec(line);
    if (match) counts = { ahead: Number(match[1]), behind: Number(match[2]) };
  }
  return { changes, tracking: name !== null && counts ? { name, ...counts } : null };
};

/** Where an upstream points, from lines of `%(objectname) %(refname)`; git shortens its name (`origin/main`). */
export const findUpstreamSha = (listing: string, name: string): string | null => {
  const shaByRef = new Map(listing.split('\n').filter(Boolean).map((line): [string, string] => {
    const space = line.indexOf(' ');
    return [line.slice(space + 1), line.slice(0, space)];
  }));
  // An ambiguous short name keeps its namespace (`remotes/origin/main`).
  return shaByRef.get(`refs/remotes/${name}`) ?? shaByRef.get(`refs/heads/${name}`) ?? shaByRef.get(`refs/${name}`) ?? null;
};
