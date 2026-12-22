import { describe, expect, test } from 'bun:test';

import type { Commit } from '../src/log-format.ts';
import { withSyncRows } from '../src/panel/sync-rows.ts';
import type { Head } from '../src/service-contract.ts';
import { expectContinuous } from './graph-continuity.test.ts';

const commit = (hash: string, ...parents: string[]): Commit => ({ hash, parents, refs: [], author: '', timestamp: 0, subject: '' });
const head = (ahead: number, behind: number): Head =>
  ({ branch: 'main', sha: 'local', dirty: false, changes: 0, refs: '', upstream: { name: 'origin/main', sha: 'remote', ahead, behind } });
const HISTORY = [commit('other', 'base'), commit('remote', 'base'), commit('local', 'base'), commit('base')];
const hashes = (...args: Parameters<typeof withSyncRows>) => withSyncRows(...args).map((entry) => entry.hash);

describe('withSyncRows', () => {
  test('each row stands right above its tip and leads to it', () => {
    const entries = withSyncRows(HISTORY, head(2, 1), 'all');
    expect(entries.map((entry) => entry.hash)).toEqual(['other', 'incoming', 'remote', 'outgoing', 'local', 'base']);
    expect(entries[1]).toEqual({ kind: 'incoming', hash: 'incoming', parents: ['remote'], count: 1, upstream: 'origin/main' });
    expect(entries[3]).toEqual({ kind: 'outgoing', hash: 'outgoing', parents: ['local'], count: 2, upstream: 'origin/main' });
  });

  test('the graph stays continuous with both rows', () => {
    expectContinuous(withSyncRows(HISTORY, head(2, 1), 'all'));
  });

  test('nothing at 0, without an upstream, a head or a commit', () => {
    const plain = ['other', 'remote', 'local', 'base'];
    expect(hashes(HISTORY, head(0, 0), 'all')).toEqual(plain);
    expect(hashes(HISTORY, { ...head(2, 1), upstream: null }, 'all')).toEqual(plain);
    expect(hashes(HISTORY, null, 'all')).toEqual(plain);
    expect(hashes([], head(2, 1), 'current')).toEqual([]);
  });

  test('an upstream the scope leaves out stands alone on top', () => {
    const current = [commit('local', 'base'), commit('base')];
    for (const scope of ['current', 'selected'] as const) {
      const entries = withSyncRows(current, head(0, 3), scope);
      expect(entries.map((entry) => entry.hash)).toEqual(['incoming', 'local', 'base']);
      expect(entries[0]?.parents).toEqual([]);
    }
  });

  test('a tip further down than what is loaded gets no row', () => {
    expect(hashes([commit('other', 'base')], head(2, 1), 'all')).toEqual(['other']);
    // Incoming commits of a current branch that is not among the selected ones are not about this view either.
    expect(hashes([commit('other', 'base')], head(2, 1), 'selected')).toEqual(['other']);
  });
});
