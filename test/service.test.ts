// The real service, over HTTP, against a real repository in a temporary folder.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Branches, CommitDetails, Failure, Head, LogPage } from '../src/service-contract.ts';

const TOKEN = 'test-token';
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com',
};
// Set when the tests run from a git hook: they would point at the wrong repository.
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete (GIT_ENV as NodeJS.ProcessEnv)[name];

let root = '';
let repo = '';
let port = 0;
let service: ChildProcess;
let clock = 1_700_000_000;
const hashes = { root: '', rename: '', side: '', merge: '', pushed: '', incoming: '', outgoing: '' };

const git = (...args: string[]): string => {
  clock += 60;
  const date = `${clock} +0000`;
  return execFileSync('git', ['-C', repo, ...args], { env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: ['ignore', 'pipe', 'pipe'] })
    .toString().trim();
};
const write = (file: string, content: string | Uint8Array) => writeFileSync(path.join(repo, file), content);
const commit = (...messages: string[]): string => {
  git('add', '-A');
  git('commit', '-q', ...messages.flatMap((message) => ['-m', message]));
  return git('rev-parse', 'HEAD');
};

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No port'))));
  });
});

const ask = async <Body>(route: string, query: Record<string, string> = {}): Promise<{ status: number; body: Body }> => {
  const response = await fetch(`http://127.0.0.1:${port}${route}?${new URLSearchParams({ dir: repo, ...query })}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  return { status: response.status, body: await response.json() as Body };
};

beforeAll(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'git-graph-')));
  repo = path.join(root, 'work');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '--bare', path.join(root, 'origin.git')], { env: GIT_ENV });
  git('init', '-q', '-b', 'main');

  write('old name.txt', 'a\nb\nc\nd\ne\nf\n');
  write('logo.bin', new Uint8Array([0, 1, 2]));
  hashes.root = commit('Root');

  mkdirSync(path.join(repo, 'docs'));
  renameSync(path.join(repo, 'old name.txt'), path.join(repo, 'docs/é new.txt'));
  write('docs/é new.txt', 'a\nb\nc\nd\ne\nf\ng\n');
  write('logo.bin', new Uint8Array([0, 9, 9, 9]));
  hashes.rename = commit('Rename', 'With a body.');

  git('checkout', '-q', '-b', 'side');
  write('side.txt', 'side\n');
  hashes.side = commit('Side');
  git('checkout', '-q', 'main');
  write('main.txt', 'main\n');
  commit('Main');
  git('merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
  hashes.merge = git('rev-parse', 'HEAD');
  hashes.pushed = hashes.merge;

  git('remote', 'add', 'origin', path.join(root, 'origin.git'));
  git('push', '-q', '-u', 'origin', 'main');
  // The remote gets one commit the local branch does not have, then the local branch two of its own.
  git('checkout', '-q', '-b', 'elsewhere');
  write('remote.txt', 'remote\n');
  hashes.incoming = commit('Incoming');
  git('push', '-q', 'origin', 'elsewhere:main');
  git('checkout', '-q', 'main');
  write('one.txt', '1\n');
  commit('Outgoing 1');
  write('two.txt', '2\n');
  hashes.outgoing = commit('Outgoing 2');
  git('branch', 'sidecar/nested', 'side');
  // Everything is pushed: from here the remote only has to look like GitHub.
  git('remote', 'set-url', 'origin', 'https://ada:s3cret@github.com/ada/graph.git');

  port = await freePort();
  service = spawn(process.execPath, [path.join(import.meta.dir, '../src/service.ts')], {
    env: { ...GIT_ENV, OPENCHAMBER_SERVICE_PORT: String(port), OPENCHAMBER_SERVICE_TOKEN: TOKEN }, stdio: 'inherit',
  });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await ask('/health').then(({ status }) => status === 200, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error('The service did not start');
}, 30_000);

afterAll(() => {
  service?.kill();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('/head', () => {
  test('how far the branch and its upstream are apart, and where the upstream is', async () => {
    const { body } = await ask<Head>('/head');
    expect(body).toMatchObject({ branch: 'main', sha: hashes.outgoing, dirty: false, changes: 0 });
    expect(body.upstream).toEqual({ name: 'origin/main', sha: hashes.incoming, ahead: 2, behind: 1 });
  });

  test('changes are counted, a branch without upstream has none', async () => {
    write('untracked.txt', 'x');
    write('one.txt', 'changed\n');
    git('symbolic-ref', 'HEAD', 'refs/heads/no-upstream');
    git('update-ref', 'refs/heads/no-upstream', hashes.outgoing);
    try {
      expect((await ask<Head>('/head')).body).toMatchObject({ branch: 'no-upstream', dirty: true, changes: 2, upstream: null });
    } finally {
      git('symbolic-ref', 'HEAD', 'refs/heads/main');
      git('update-ref', '-d', 'refs/heads/no-upstream');
      rmSync(path.join(repo, 'untracked.txt'));
      write('one.txt', '1\n');
    }
  });
});

describe('/refs', () => {
  test('the current branch first, then local and remote ones by date', async () => {
    const { body } = await ask<Branches>('/refs');
    expect(body.branches[0]).toEqual({ ref: 'refs/heads/main', name: 'main', kind: 'local', current: true });
    expect(body.branches.map(({ ref }) => ref).slice(1, 3).sort()).toEqual(['refs/heads/elsewhere', 'refs/remotes/origin/main']);
    expect(body.branches.filter(({ current }) => current)).toHaveLength(1);
  });
});

describe('/log?scope=selected', () => {
  const subjects = async (...refs: string[]) => {
    const { status, body } = await ask<LogPage>('/log', { scope: 'selected', refs: refs.join('\n') });
    expect(status).toBe(200);
    return body.commits.map(({ subject }) => subject);
  };

  test('only what the chosen branches reach', async () => {
    expect(await subjects('refs/heads/side')).toEqual(['Side', 'Rename', 'Root']);
    expect(await subjects('refs/heads/side', 'refs/remotes/origin/main')).toEqual(['Incoming', 'Merge side', 'Main', 'Side', 'Rename', 'Root']);
  });

  test('a deleted branch is ignored, a longer name does not stand for it', async () => {
    expect(await subjects('refs/heads/gone', 'refs/heads/side')).toEqual(['Side', 'Rename', 'Root']);
    expect(await subjects('refs/heads/sidecar')).toEqual([]);
  });

  test('none left is an empty history, never HEAD', async () => {
    expect((await ask<LogPage>('/log', { scope: 'selected', refs: 'refs/heads/gone' })).body).toEqual({ commits: [], hasMore: false });
    expect((await ask<LogPage>('/log', { scope: 'selected' })).body).toEqual({ commits: [], hasMore: false });
  });

  test('anything but branches is refused', async () => {
    for (const refs of ['--all', 'HEAD', 'refs/tags/v1', Array.from({ length: 21 }, (_, index) => `refs/heads/b${index}`).join('\n')]) {
      const { status, body } = await ask<Failure>('/log', { scope: 'selected', refs });
      expect({ status, error: body.error }).toEqual({ status: 400, error: 'bad-request' });
    }
  });
});

describe('/commit', () => {
  const read = (hash: string, parent?: string) => ask<CommitDetails>('/commit', parent === undefined ? { hash } : { hash, parent });

  test('a rename and a binary file, with the whole message', async () => {
    const { body } = await read(hashes.rename);
    expect(body).toMatchObject({
      hash: hashes.rename, parents: [hashes.root], parent: hashes.root, author: 'Ada', email: 'ada@example.com', message: 'Rename\n\nWith a body.',
    });
    expect(body.files).toEqual([
      { path: 'docs/é new.txt', previousPath: 'old name.txt', status: 'R', insertions: 1, deletions: 0, binary: false },
      { path: 'logo.bin', previousPath: null, status: 'M', insertions: 0, deletions: 0, binary: true },
    ]);
    expect(body.totals).toEqual({ files: 2, insertions: 1, deletions: 0 });
  });

  test('a root commit adds all its files', async () => {
    const { body } = await read(hashes.root);
    expect(body.parent).toBeNull();
    expect(body.files.map(({ path: file, status }) => [status, file])).toEqual([['A', 'logo.bin'], ['A', 'old name.txt']]);
  });

  test('a merge is compared to its first parent, or to the one asked for', async () => {
    const first = (await read(hashes.merge)).body;
    expect(first.parents).toHaveLength(2);
    expect(first.parent).toBe(first.parents[0]!);
    expect(first.files.map(({ path: file }) => file)).toEqual(['side.txt']);
    const second = (await read(hashes.merge, hashes.side)).body;
    expect(second.parent).toBe(hashes.side);
    expect(second.files.map(({ path: file }) => file)).toEqual(['main.txt']);
  });

  test('a hash or a parent that is not acceptable is refused', async () => {
    const refused: Array<Record<string, string>> = [
      { hash: hashes.merge.slice(0, 10) }, { hash: 'HEAD' }, { hash: '--all' }, {},
      { hash: hashes.merge, parent: 'HEAD' }, { hash: hashes.merge, parent: hashes.root },
    ];
    for (const query of refused) {
      const { status, body } = await ask<Failure>('/commit', query);
      expect({ query, status, error: body.error }).toEqual({ query, status: 400, error: 'bad-request' });
    }
  });

  test('an unknown commit, or an object that is not one, is no commit', async () => {
    for (const hash of ['1'.repeat(40), git('rev-parse', `${hashes.root}:logo.bin`)]) {
      const { status, body } = await ask<Failure>('/commit', { hash });
      expect({ status, error: body.error }).toEqual({ status: 422, error: 'no-commit' });
    }
  });

  test('a GitHub address only for what the remote contains, without its credentials', async () => {
    const pushed = await read(hashes.pushed);
    expect(pushed.body.githubUrl).toBe(`https://github.com/ada/graph/commit/${hashes.pushed}`);
    expect(JSON.stringify(pushed.body)).not.toContain('s3cret');
    expect((await read(hashes.outgoing)).body.githubUrl).toBeNull();
  });
});
