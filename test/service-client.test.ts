import { describe, expect, test } from 'bun:test';
import type { GuestRequest } from '@openchamber/sdk';

import { createServiceClient, ServiceError } from '../src/panel/service-client.ts';
import type { CommitDetails, CommitFile } from '../src/service-contract.ts';

const COMMIT = { hash: 'a'.repeat(40), parents: [], refs: [], author: 'Ada', timestamp: 1700000000, subject: 'Initial commit' };
const HEAD = { branch: 'master', sha: 'a'.repeat(40), dirty: false, changes: 0, refs: 'f1', upstream: null };

/** A host whose service always sends the same answer, recording what was asked. */
const fakeHost = (status: number, body: string) => {
  const requests: GuestRequest[] = [];
  const client = createServiceClient({
    serviceRequest: async (request) => { requests.push(request); return { status, body }; },
  });
  return { client, requests };
};

const rejection = async (promise: Promise<unknown>): Promise<ServiceError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ServiceError) return error;
    throw error;
  }
  throw new Error('Expected a rejection');
};

describe('readLog', () => {
  test('a valid page is returned as is, asked with GET and string query values', async () => {
    const { client, requests } = fakeHost(200, JSON.stringify({ commits: [COMMIT], hasMore: true }));
    expect(await client.readLog('/repo', 'current', 5, 10)).toEqual({ commits: [COMMIT], hasMore: true });
    expect(requests).toEqual([{ method: 'GET', path: '/log', query: { dir: '/repo', scope: 'current', limit: '5', skip: '10' } }]);
  });

  test('the chosen branches travel one per line, for the selected scope only', async () => {
    const { client, requests } = fakeHost(200, JSON.stringify({ commits: [], hasMore: false }));
    await client.readLog('/repo', 'selected', 5, 0, ['refs/heads/a', 'refs/remotes/origin/b']);
    await client.readLog('/repo', 'all', 5, 0, ['refs/heads/a']);
    expect(requests.map(({ query }) => query?.refs)).toEqual(['refs/heads/a\nrefs/remotes/origin/b', undefined]);
  });

  test('a failure reported by the service keeps its code and message', async () => {
    const { client } = fakeHost(422, JSON.stringify({ error: 'not-a-repo', message: 'This folder is not a git repository.' }));
    const error = await rejection(client.readLog('/repo', 'all', 5, 0));
    expect(error.code).toBe('not-a-repo');
    expect(error.message).toBe('This folder is not a git repository.');
  });

  test('a failure without a usable body is an HTTP error', async () => {
    const { client } = fakeHost(502, '{}');
    const error = await rejection(client.readLog('/repo', 'all', 5, 0));
    expect(error.code).toBe('http');
    expect(error.message).toBe('HTTP 502');
  });

  test('a body that is not JSON is a bad answer, whatever the status', async () => {
    expect((await rejection(fakeHost(200, '<html>').client.readLog('/repo', 'all', 5, 0))).code).toBe('bad-answer');
    expect((await rejection(fakeHost(500, 'Internal error').client.readLog('/repo', 'all', 5, 0))).code).toBe('bad-answer');
  });

  test('a page without commits or with a non-boolean hasMore is a bad answer', async () => {
    expect((await rejection(fakeHost(200, JSON.stringify({ hasMore: false })).client.readLog('/repo', 'all', 5, 0))).code).toBe('bad-answer');
    expect((await rejection(fakeHost(200, JSON.stringify({ commits: [], hasMore: 'yes' })).client.readLog('/repo', 'all', 5, 0))).code).toBe('bad-answer');
  });
});

describe('readHead', () => {
  test('a valid head is returned as is, asked with GET', async () => {
    const { client, requests } = fakeHost(200, JSON.stringify(HEAD));
    expect(await client.readHead('/repo')).toEqual(HEAD);
    expect(requests).toEqual([{ method: 'GET', path: '/head', query: { dir: '/repo' } }]);
  });

  test('a detached HEAD or an empty repository has null branch and sha', async () => {
    const detached = { ...HEAD, branch: null };
    expect(await fakeHost(200, JSON.stringify(detached)).client.readHead('/repo')).toEqual(detached);
    const empty = { ...HEAD, branch: null, sha: null };
    expect(await fakeHost(200, JSON.stringify(empty)).client.readHead('/repo')).toEqual(empty);
  });

  test('a failure reported by the service keeps its code and message', async () => {
    const { client } = fakeHost(401, JSON.stringify({ error: 'unauthorized', message: 'Missing or wrong service token.' }));
    const error = await rejection(client.readHead('/repo'));
    expect(error.code).toBe('unauthorized');
    expect(error.message).toBe('Missing or wrong service token.');
  });

  test('an upstream is returned as is, and refused when incomplete', async () => {
    const tracked = { ...HEAD, upstream: { name: 'origin/master', sha: 'b'.repeat(40), ahead: 2, behind: 1 } };
    expect(await fakeHost(200, JSON.stringify(tracked)).client.readHead('/repo')).toEqual(tracked);
    const incomplete = { ...HEAD, upstream: { name: 'origin/master', ahead: 2, behind: 1 } };
    expect((await rejection(fakeHost(200, JSON.stringify(incomplete)).client.readHead('/repo'))).code).toBe('bad-answer');
  });

  test('a head without refs or with a wrong field type is a bad answer', async () => {
    const { refs: _refs, ...withoutRefs } = HEAD;
    expect((await rejection(fakeHost(200, JSON.stringify(withoutRefs)).client.readHead('/repo'))).code).toBe('bad-answer');
    expect((await rejection(fakeHost(200, JSON.stringify({ ...HEAD, changes: '2' })).client.readHead('/repo'))).code).toBe('bad-answer');
    expect((await rejection(fakeHost(200, 'null').client.readHead('/repo'))).code).toBe('bad-answer');
  });
});

describe('readBranches', () => {
  test('a valid list is returned as is, anything else is a bad answer', async () => {
    const branches = [{ ref: 'refs/heads/main', name: 'main', kind: 'local', current: true }];
    const { client, requests } = fakeHost(200, JSON.stringify({ branches }));
    expect(await client.readBranches('/repo')).toEqual({ branches } as never);
    expect(requests).toEqual([{ method: 'GET', path: '/refs', query: { dir: '/repo' } }]);
    const tag = { branches: [{ ...branches[0], kind: 'tag' }] };
    expect((await rejection(fakeHost(200, JSON.stringify(tag)).client.readBranches('/repo'))).code).toBe('bad-answer');
  });
});

describe('readCommit', () => {
  const HASH = 'a'.repeat(40);
  const PARENT = 'b'.repeat(40);
  const FILE: CommitFile = { path: 'src/a.ts', previousPath: null, status: 'M', insertions: 1, deletions: 2, binary: false };
  const DETAILS: CommitDetails = {
    hash: HASH, parents: [PARENT], parent: PARENT, author: 'Ada', email: 'ada@example.com', timestamp: 1, message: 'Fix',
    files: [FILE], totals: { files: 1, insertions: 1, deletions: 2 }, githubUrl: null,
  };

  test('the parent is asked for only when there is one to compare to', async () => {
    const { client, requests } = fakeHost(200, JSON.stringify(DETAILS));
    expect(await client.readCommit('/repo', HASH, PARENT)).toEqual(DETAILS);
    await client.readCommit('/repo', HASH);
    expect(requests.map(({ query }) => query)).toEqual([{ dir: '/repo', hash: HASH, parent: PARENT }, { dir: '/repo', hash: HASH }]);
  });

  test('an unknown file status or missing totals is a bad answer', async () => {
    const unknownStatus = { ...DETAILS, files: [{ ...FILE, status: 'X' }] };
    expect((await rejection(fakeHost(200, JSON.stringify(unknownStatus)).client.readCommit('/repo', HASH))).code).toBe('bad-answer');
    const { totals: _totals, ...withoutTotals } = DETAILS;
    expect((await rejection(fakeHost(200, JSON.stringify(withoutTotals)).client.readCommit('/repo', HASH))).code).toBe('bad-answer');
  });
});
