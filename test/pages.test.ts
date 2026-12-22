import { describe, expect, test } from 'bun:test';

import type { Commit } from '../src/log-format.ts';
import { appendPage, reloadCount } from '../src/panel/pages.ts';
import { splitPath } from '../src/panel/paths.ts';
import { LIMIT_MAX, PAGE_SIZE } from '../src/service-contract.ts';

const commit = (hash: string): Commit => ({ hash, parents: [], refs: [], author: '', timestamp: 0, subject: '' });

describe('appendPage', () => {
  test('a commit already loaded is not added twice', () => {
    expect(appendPage([commit('a'), commit('b')], [commit('b'), commit('c')]).map(({ hash }) => hash)).toEqual(['a', 'b', 'c']);
  });
});

describe('reloadCount', () => {
  test('a history shown to its end keeps its oldest commit when new ones arrive', () => {
    expect(reloadCount(1312, false)).toBeGreaterThan(1312);
    expect(reloadCount(3, false)).toBeGreaterThan(3);
  });

  test('otherwise what is shown, a page at least, past the limit of one call', () => {
    expect(reloadCount(0, false)).toBe(PAGE_SIZE);
    expect(reloadCount(PAGE_SIZE, true)).toBe(PAGE_SIZE);
    expect(reloadCount(LIMIT_MAX + PAGE_SIZE, true)).toBe(LIMIT_MAX + PAGE_SIZE);
  });
});

describe('splitPath', () => {
  test('file name and folder', () => {
    expect(splitPath('src/panel/view.ts')).toEqual({ directory: 'src/panel', name: 'view.ts' });
    expect(splitPath('README.md')).toEqual({ directory: '', name: 'README.md' });
  });
});
