// Local service started by OpenChamber next to the extension (see GUEST_SERVICES.md in @openchamber/sdk).
// Runs under the app's Node runtime, listens on 127.0.0.1 and is reached only through the host proxy.
// Read-only: git runs through execFile (no shell) with optional locks off, so it never blocks the
// user's own git commands.
import { execFile, type ExecException } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import { BRANCHES_FORMAT, parseBranches, parseSelectedRefs } from './branches.ts';
import { COMMIT_FORMAT, isFullHash, parseCommitFiles, parseCommitMetadata } from './commit-format.ts';
import { githubCommitUrl, parseGithubRemotes } from './github.ts';
import { HISTORY_REF_PATTERNS, HISTORY_REFS, LOG_FORMAT, parseLog, revisionArgs } from './log-format.ts';
import { scanNestedRepos, scanRepos } from './repos.ts';
import {
  LIMIT_MAX, PAGE_SIZE, SELECTED_REFS_MAX, type Branches, type CommitDetails, type Failure, type FailureCode, type Head, type LogPage, type Repos,
  type Scope, type Upstream,
} from './service-contract.ts';
import { findUpstreamSha, parseStatus } from './status-format.ts';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
if (!port || !token) {
  console.error('OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required');
  process.exit(1);
}

const SKIP_MAX = 1_000_000;

type Answer = LogPage | Head | Repos | Branches | CommitDetails | Failure | { ok: true };
type GitFailure = { ok: false; failure: FailureCode; message: string; unknownRevision: boolean };
type GitResult = { ok: true; stdout: string } | GitFailure;
type Reply = { status: number; body: Answer };

const STATUS: Record<FailureCode, number> = {
  'unauthorized': 401,
  'not-found': 404,
  'bad-request': 400,
  'no-directory': 422,
  'not-a-repo': 422,
  'no-commit': 422,
  'no-git': 500,
  'git-failed': 500,
};
const fail = (failure: FailureCode, message: string): Reply => ({ status: STATUS[failure], body: { error: failure, message } });

const json = (res: http.ServerResponse, { status, body }: Reply): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

/** Why git failed; `unknownRevision` tells a repository without commits apart from a real error. */
const classifyGitFailure = (error: ExecException, stderr: string): GitFailure => {
  if (error.code === 'ENOENT') {
    return { ok: false, failure: 'no-git', message: 'git is not installed on the OpenChamber host.', unknownRevision: false };
  }
  if (/not a git repository/i.test(stderr)) {
    return { ok: false, failure: 'not-a-repo', message: 'This folder is not a git repository.', unknownRevision: false };
  }
  const message = String(stderr || error.message).trim().split('\n')[0] ?? '';
  const unknownRevision = /unknown revision|bad revision|ambiguous argument|does not have any commits/i.test(stderr);
  return { ok: false, failure: 'git-failed', message: message || 'git failed.', unknownRevision };
};

const git = (directory: string, args: string[]): Promise<GitResult> => new Promise((resolve) => {
  execFile('git', ['-C', directory, '-c', 'core.quotepath=off', '-c', 'log.showSignature=false', ...args], {
    timeout: 20_000,
    maxBuffer: 32 * 1024 * 1024,
    // GIT_NO_LAZY_FETCH: in a partial clone, reading a commit's files must not download the missing ones.
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' },
  }, (error, stdout, stderr) => {
    resolve(error ? classifyGitFailure(error, stderr) : { ok: true, stdout });
  });
});

/** `dir` must be an absolute path to an existing folder. */
const checkDirectory = async (dir: string): Promise<Reply | null> => {
  if (!path.isAbsolute(dir) || dir.includes('\0')) return fail('bad-request', '`dir` must be an absolute path.');
  try {
    if (!(await stat(dir)).isDirectory()) return fail('no-directory', `${dir} is not a folder.`);
  } catch {
    return fail('no-directory', `${dir} does not exist.`);
  }
  return null;
};

/** `dir` must be an existing folder inside a git work tree (or a bare repository). */
const checkRepository = async (dir: string): Promise<Reply | null> => {
  const problem = await checkDirectory(dir);
  if (problem) return problem;
  const probe = await git(dir, ['rev-parse', '--git-dir']);
  return probe.ok ? null : fail(probe.failure, probe.message);
};

const parseInteger = (value: string | null, fallback: number, max: number, min = 0): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed >= min ? Math.min(parsed, max) : fallback;
};

const parseScope = (value: string | null): Scope => value === 'current' || value === 'selected' ? value : 'all';

/** The requested branches that still exist. */
const existingRefs = async (dir: string, refs: string[]): Promise<{ ok: true; refs: string[] } | GitFailure> => {
  if (refs.length === 0) return { ok: true, refs };
  const listed = await git(dir, ['for-each-ref', '--format=%(refname)', ...refs]);
  if (!listed.ok) return listed;
  // A pattern also matches what is below it (`refs/heads/a` lists `refs/heads/a/b`): only exact names count.
  const existing = new Set(listed.stdout.split('\n'));
  return { ok: true, refs: refs.filter((ref) => existing.has(ref)) };
};

const readLog = async (dir: string, params: URLSearchParams): Promise<Reply> => {
  const limit = parseInteger(params.get('limit'), PAGE_SIZE, LIMIT_MAX, 1);
  const skip = parseInteger(params.get('skip'), 0, SKIP_MAX);
  const scope = parseScope(params.get('scope'));
  let revisions: string[];
  if (scope === 'selected') {
    const requested = parseSelectedRefs(params.get('refs') ?? '');
    if (!requested) return fail('bad-request', `\`refs\` must list at most ${SELECTED_REFS_MAX} full branch names, one per line.`);
    const existing = await existingRefs(dir, requested);
    if (!existing.ok) return fail(existing.failure, existing.message);
    // Without a revision `git log` would read HEAD: nothing selected is an empty history.
    if (existing.refs.length === 0) return { status: 200, body: { commits: [], hasMore: false } };
    revisions = existing.refs;
  } else {
    revisions = revisionArgs(scope);
  }
  // --date-order comes after --topo-order and wins: commits stay in date order while
  // every child still comes before its parents, which is all the lane layout needs.
  const args = ['log', '--topo-order', '--date-order', '--decorate=full', `--format=${LOG_FORMAT}`,
    `--max-count=${limit + 1}`, `--skip=${skip}`];
  const read = (from: string[]) => git(dir, [...args, ...from, '--']);
  let log = await read(revisions);
  // HEAD names no commit yet (a `git init` followed by a fetch): the fetched branches are still a history to show.
  if (!log.ok && log.unknownRevision && scope === 'all') log = await read(HISTORY_REFS);
  if (!log.ok) {
    // A repository without commits has no HEAD yet: that is an empty history, not an error.
    if (log.unknownRevision) return { status: 200, body: { commits: [], hasMore: false } };
    return fail(log.failure, log.message);
  }
  const commits = parseLog(log.stdout);
  const hasMore = commits.length > limit;
  return { status: 200, body: { commits: commits.slice(0, limit), hasMore } };
};

const readHead = async (dir: string): Promise<Reply> => {
  const [branch, sha, status, refs] = await Promise.all([
    git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']),
    git(dir, ['rev-parse', '--verify', '-q', 'HEAD']),
    git(dir, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal']),
    git(dir, ['for-each-ref', '--format=%(objectname) %(refname)', ...HISTORY_REF_PATTERNS]),
  ]);
  const { changes, tracking } = parseStatus(status.ok ? status.stdout : '');
  const upstreamSha = tracking && refs.ok ? findUpstreamSha(refs.stdout, tracking.name) : null;
  const upstream: Upstream | null = tracking && upstreamSha ? { ...tracking, sha: upstreamSha } : null;
  const headSha = sha.ok ? sha.stdout.trim() || null : null;
  // Fingerprint of the visible history: the panel reloads the log only when it changes.
  const fingerprint = createHash('sha1').update(refs.ok ? refs.stdout : '').update(headSha ?? '').digest('hex');
  return {
    status: 200,
    body: {
      branch: branch.ok ? branch.stdout.trim() || null : null,
      sha: headSha,
      dirty: changes > 0,
      changes,
      refs: fingerprint,
      upstream,
    },
  };
};

const readBranches = async (dir: string): Promise<Reply> => {
  const listed = await git(dir, ['for-each-ref', '--sort=-committerdate', `--format=${BRANCHES_FORMAT}`, 'refs/heads', 'refs/remotes']);
  return listed.ok ? { status: 200, body: { branches: parseBranches(listed.stdout) } } : fail(listed.failure, listed.message);
};

/** The commit's page on GitHub, only when a remote-tracking branch of a GitHub remote contains it. A bonus: any failure is null. */
const readGithubUrl = async (dir: string, hash: string): Promise<string | null> => {
  const remotes = await git(dir, ['remote', '-v']);
  if (!remotes.ok) return null;
  for (const github of parseGithubRemotes(remotes.stdout)) {
    const containing = await git(dir, ['for-each-ref', '--count=1', '--format=%(refname)', '--contains', hash, `refs/remotes/${github.remote}/`]);
    if (containing.ok && containing.stdout.trim() !== '') return githubCommitUrl(github, hash);
  }
  return null;
};

const readCommit = async (dir: string, params: URLSearchParams): Promise<Reply> => {
  const hash = params.get('hash') ?? '';
  const requestedParent = params.get('parent');
  if (!isFullHash(hash)) return fail('bad-request', '`hash` must be a full commit hash.');
  if (requestedParent !== null && !isFullHash(requestedParent)) return fail('bad-request', '`parent` must be a full commit hash.');
  const shown = await git(dir, ['show', '--no-patch', `--format=${COMMIT_FORMAT}`, `${hash}^{commit}`, '--']);
  if (!shown.ok) return shown.unknownRevision ? fail('no-commit', `No commit ${hash}.`) : fail(shown.failure, shown.message);
  const metadata = parseCommitMetadata(shown.stdout);
  if (requestedParent !== null && !metadata.parents.includes(requestedParent)) {
    return fail('bad-request', '`parent` must be a parent of the commit.');
  }
  const parent = requestedParent ?? metadata.parents[0] ?? null;
  const [changes, githubUrl] = await Promise.all([
    git(dir, ['diff-tree', '-r', '-M', '--raw', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--no-commit-id',
      ...(parent === null ? ['--root', metadata.hash] : [parent, metadata.hash]), '--']),
    readGithubUrl(dir, metadata.hash),
  ]);
  if (!changes.ok) return fail(changes.failure, changes.message);
  return { status: 200, body: { ...metadata, parent, ...parseCommitFiles(changes.stdout), githubUrl } };
};

/** The repositories to offer for `dir`: itself first when it is inside one, then those found in its subfolders. */
const readRepos = async (dir: string): Promise<Reply> => {
  const inside = await git(dir, ['rev-parse', '--git-dir']);
  if (inside.ok) return { status: 200, body: { repos: [{ path: dir, name: path.basename(dir) }, ...await scanNestedRepos(dir)] } };
  if (inside.failure !== 'not-a-repo') return fail(inside.failure, inside.message);
  return { status: 200, body: { repos: await scanRepos(dir) } };
};

type Route = { handle: (dir: string, params: URLSearchParams) => Promise<Reply>; check: (dir: string) => Promise<Reply | null> };
const ROUTES: Record<string, Route> = {
  '/log': { handle: readLog, check: checkRepository },
  '/head': { handle: readHead, check: checkRepository },
  '/refs': { handle: readBranches, check: checkRepository },
  '/commit': { handle: readCommit, check: checkRepository },
  '/repos': { handle: readRepos, check: checkDirectory },
};

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) {
    json(res, fail('unauthorized', 'Missing or wrong service token.'));
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/health') {
    json(res, { status: 200, body: { ok: true } });
    return;
  }
  const route = ROUTES[url.pathname];
  if (req.method !== 'GET' || !route) {
    json(res, fail('not-found', `No route ${req.method} ${url.pathname}.`));
    return;
  }
  const dir = url.searchParams.get('dir') ?? '';
  void route.check(dir)
    .then((problem) => problem ?? route.handle(dir, url.searchParams))
    .catch((error: unknown) => fail('git-failed', error instanceof Error ? error.message : String(error)))
    .then((reply) => json(res, reply));
});

server.listen(port, '127.0.0.1');
