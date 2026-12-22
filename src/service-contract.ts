// What the local service answers and what the panel expects. Shared so neither side redefines it.
import type { Commit } from './log-format.ts';

/** Commits per page: the first read and each following one. The service's default `limit`. */
export const PAGE_SIZE = 500;
/** The service answers at most this many commits per call; a longer reload reads successive pages. */
export const LIMIT_MAX = 2000;
/** Branches one `/log?scope=selected` accepts. */
export const SELECTED_REFS_MAX = 20;
/** Branches `/refs` lists at most, most recent first. */
export const BRANCHES_MAX = 1000;
/** Files `/commit` lists at most; its totals still cover every file. */
export const COMMIT_FILES_MAX = 300;
/** Characters of a commit message `/commit` sends at most. */
export const COMMIT_MESSAGE_MAX = 8000;

export type Scope = 'all' | 'current' | 'selected';

/** Answer of `/log`: one page of commits, newest first. */
export type LogPage = { commits: Commit[]; hasMore: boolean };

/** The branch the current one follows, and how far apart they are. */
export type Upstream = { name: string; sha: string; ahead: number; behind: number };

/** State of the repository as `/head` reports it; `refs` fingerprints every ref and HEAD. */
export type Head = {
  branch: string | null;
  sha: string | null;
  dirty: boolean;
  changes: number;
  refs: string;
  /** Null without an upstream, or when the followed branch is gone. */
  upstream: Upstream | null;
};

/** A git repository found in the open folder; `name` is its path relative to that folder. */
export type Repo = { path: string; name: string };

/** Answer of `/repos`. */
export type Repos = { repos: Repo[] };

/** A branch the panel can draw; `ref` is its full name. */
export type Branch = { ref: string; name: string; kind: 'local' | 'remote'; current: boolean };

/** Answer of `/refs`: the current branch first, then the most recent ones. */
export type Branches = { branches: Branch[] };

export const FILE_STATUSES = ['A', 'M', 'D', 'R', 'C', 'T'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export type CommitFile = {
  path: string;
  /** Where a renamed or copied file comes from. */
  previousPath: string | null;
  status: FileStatus;
  insertions: number;
  deletions: number;
  binary: boolean;
};

/** Answer of `/commit`: one commit and what it changes compared to `parent` (null for a root commit). */
export type CommitDetails = {
  hash: string;
  parents: string[];
  parent: string | null;
  author: string;
  email: string;
  /** Author date, unix seconds. */
  timestamp: number;
  message: string;
  files: CommitFile[];
  totals: { files: number; insertions: number; deletions: number };
  /** Set only when a github.com remote contains the commit. */
  githubUrl: string | null;
};

export type FailureCode = 'unauthorized' | 'not-found' | 'bad-request' | 'no-directory' | 'no-git' | 'not-a-repo' | 'no-commit' | 'git-failed';

/** Body of every answer that is not a 200. */
export type Failure = { error: FailureCode; message: string };
