import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { pickRepository } from '../src/panel/repos.ts';
import { scanNestedRepos, scanRepos } from '../src/repos.ts';

const roots: string[] = [];
const workspace = async (folders: string[]): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), 'git-graph-'));
  roots.push(root);
  for (const folder of folders) await mkdir(path.join(root, folder), { recursive: true });
  return root;
};
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe('scanRepos', () => {
  test('finds every repository in subfolders, sorted by path', async () => {
    const root = await workspace(['b/.git', 'a/.git', 'group/c/.git', 'plain']);
    const repos = await scanRepos(root);
    expect(repos.map((repo) => repo.name)).toEqual(['a', 'b', path.join('group', 'c')]);
    expect(repos[0]?.path).toBe(path.join(root, 'a'));
  });

  test('does not descend into a repository, node_modules or hidden folders', async () => {
    const root = await workspace(['a/.git', 'a/nested/.git', 'node_modules/x/.git', '.hidden/y/.git']);
    expect((await scanRepos(root)).map((repo) => repo.name)).toEqual(['a']);
  });

  test('respects the depth limit', async () => {
    const root = await workspace(['1/2/3/4/.git']);
    expect(await scanRepos(root, 3)).toEqual([]);
    expect((await scanRepos(root, 4)).length).toBe(1);
  });

  test('a folder that is a repository itself is the only result', async () => {
    const root = await workspace(['.git', 'sub/.git']);
    expect((await scanRepos(root)).map((repo) => repo.path)).toEqual([root]);
  });

  test('follows symlinks to repositories, and survives a symlink loop', async () => {
    const outside = await workspace(['real/.git']);
    const root = await workspace(['plain']);
    await symlink(path.join(outside, 'real'), path.join(root, 'linked'));
    await symlink(root, path.join(root, 'plain', 'loop'));
    const repos = await scanRepos(root);
    expect(repos.map((repo) => repo.name)).toEqual(['linked']);
    expect(repos[0]?.path).toBe(path.join(root, 'linked'));
  });

  test('no repository gives an empty list', async () => {
    expect(await scanRepos(await workspace(['x', 'y']))).toEqual([]);
  });
});

describe('scanNestedRepos', () => {
  test('lists the repositories below a repository, without the repository itself', async () => {
    const root = await workspace(['.git', 'packages/b/.git', 'a/.git', 'a/inner/.git', 'node_modules/x/.git']);
    const repos = await scanNestedRepos(root);
    expect(repos.map((repo) => repo.name)).toEqual(['a', path.join('packages', 'b')]);
    expect(repos[0]?.path).toBe(path.join(root, 'a'));
  });

  test('a repository without nested ones gives an empty list', async () => {
    expect(await scanNestedRepos(await workspace(['.git', 'src']))).toEqual([]);
  });

  test('a symlink back to the repository is not listed', async () => {
    const root = await workspace(['.git', 'sub']);
    await symlink(root, path.join(root, 'sub', 'self'));
    expect(await scanNestedRepos(root)).toEqual([]);
  });
});

describe('pickRepository', () => {
  const repos = [{ path: '/w/a', name: 'a' }, { path: '/w/b', name: 'b' }];
  test('keeps the previous repository when still listed', () => expect(pickRepository(repos, '/w/b')).toBe('/w/b'));
  test('falls back to the first one', () => expect(pickRepository(repos, '/w/gone')).toBe('/w/a'));
  test('null when empty', () => expect(pickRepository([], null)).toBeNull());
});
