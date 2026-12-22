import type { HostClient } from '@openchamber/sdk';

import { FILE_STATUSES, type Branches, type CommitDetails, type CommitFile, type Head, type LogPage, type Repos, type Scope, type Upstream } from '../service-contract.ts';

/** A failure the service itself reported, with its own code. */
export class ServiceError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isLogPage = (body: unknown): body is LogPage =>
  isObject(body) && Array.isArray(body.commits) && typeof body.hasMore === 'boolean';

const isRepos = (body: unknown): body is Repos =>
  isObject(body) && Array.isArray(body.repos)
  && body.repos.every((repo) => isObject(repo) && typeof repo.path === 'string' && typeof repo.name === 'string');

const isUpstream = (value: unknown): value is Upstream =>
  isObject(value) && typeof value.name === 'string' && typeof value.sha === 'string'
  && typeof value.ahead === 'number' && typeof value.behind === 'number';

const isHead = (body: unknown): body is Head =>
  isObject(body)
  && (body.branch === null || typeof body.branch === 'string')
  && (body.sha === null || typeof body.sha === 'string')
  && typeof body.dirty === 'boolean'
  && typeof body.changes === 'number'
  && typeof body.refs === 'string'
  && (body.upstream === null || isUpstream(body.upstream));

const isBranches = (body: unknown): body is Branches =>
  isObject(body) && Array.isArray(body.branches)
  && body.branches.every((branch) => isObject(branch) && typeof branch.ref === 'string' && typeof branch.name === 'string'
    && (branch.kind === 'local' || branch.kind === 'remote') && typeof branch.current === 'boolean');

const isNullableString = (value: unknown): value is string | null => value === null || typeof value === 'string';

const isCommitFile = (value: unknown): value is CommitFile =>
  isObject(value) && typeof value.path === 'string' && isNullableString(value.previousPath)
  && FILE_STATUSES.some((status) => status === value.status)
  && typeof value.insertions === 'number' && typeof value.deletions === 'number' && typeof value.binary === 'boolean';

const isCommitDetails = (body: unknown): body is CommitDetails =>
  isObject(body)
  && typeof body.hash === 'string'
  && Array.isArray(body.parents) && body.parents.every((parent) => typeof parent === 'string')
  && isNullableString(body.parent)
  && typeof body.author === 'string' && typeof body.email === 'string' && typeof body.message === 'string'
  && typeof body.timestamp === 'number'
  && Array.isArray(body.files) && body.files.every(isCommitFile)
  && isObject(body.totals) && typeof body.totals.files === 'number'
  && typeof body.totals.insertions === 'number' && typeof body.totals.deletions === 'number'
  && isNullableString(body.githubUrl);

/** The service's routes through the host proxy; every answer is checked against the contract. */
export const createServiceClient = (host: Pick<HostClient, 'serviceRequest'>) => {
  const ask = async (path: string, query: Record<string, string>): Promise<unknown> => {
    const result = await host.serviceRequest({ method: 'GET', path, query });
    let body: unknown;
    try { body = JSON.parse(result.body); } catch { throw new ServiceError('bad-answer', `Unparsable body (HTTP ${result.status})`); }
    if (result.status !== 200) {
      const code = isObject(body) && typeof body.error === 'string' ? body.error : 'http';
      const message = isObject(body) && typeof body.message === 'string' ? body.message : `HTTP ${result.status}`;
      throw new ServiceError(code, message);
    }
    return body;
  };

  /** `refs` names the branches of the `selected` scope; the other scopes ignore it. */
  const readLog = async (dir: string, scope: Scope, limit: number, skip: number, refs: readonly string[] = []): Promise<LogPage> => {
    const query = { dir, scope, limit: String(limit), skip: String(skip) };
    const body = await ask('/log', scope === 'selected' ? { ...query, refs: refs.join('\n') } : query);
    if (!isLogPage(body)) throw new ServiceError('bad-answer', 'Unexpected /log payload');
    return body;
  };

  const readHead = async (dir: string): Promise<Head> => {
    const body = await ask('/head', { dir });
    if (!isHead(body)) throw new ServiceError('bad-answer', 'Unexpected /head payload');
    return body;
  };

  const readRepos = async (dir: string): Promise<Repos> => {
    const body = await ask('/repos', { dir });
    if (!isRepos(body)) throw new ServiceError('bad-answer', 'Unexpected /repos payload');
    return body;
  };

  const readBranches = async (dir: string): Promise<Branches> => {
    const body = await ask('/refs', { dir });
    if (!isBranches(body)) throw new ServiceError('bad-answer', 'Unexpected /refs payload');
    return body;
  };

  /** Compared to `parent`, or to the first parent when null. */
  const readCommit = async (dir: string, hash: string, parent: string | null = null): Promise<CommitDetails> => {
    const body = await ask('/commit', parent === null ? { dir, hash } : { dir, hash, parent });
    if (!isCommitDetails(body)) throw new ServiceError('bad-answer', 'Unexpected /commit payload');
    return body;
  };

  return { readLog, readHead, readRepos, readBranches, readCommit };
};

export type ServiceClient = ReturnType<typeof createServiceClient>;
