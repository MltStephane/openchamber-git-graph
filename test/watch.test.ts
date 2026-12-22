import { describe, expect, test } from 'bun:test';

import { headChange } from '../src/panel/watch.ts';
import type { Head } from '../src/service-contract.ts';

const HEAD: Head = { branch: 'master', sha: 'a'.repeat(40), dirty: false, changes: 0, refs: 'f1', upstream: null };

describe('headChange', () => {
  test('without a previous head, the history is read', () => {
    expect(headChange(null, HEAD)).toBe('history');
  });

  test('moved refs (commit, branch, tag, fetch) reload the history', () => {
    expect(headChange(HEAD, { ...HEAD, refs: 'f2' })).toBe('history');
  });

  test('a moved HEAD reloads the history', () => {
    expect(headChange(HEAD, { ...HEAD, sha: 'b'.repeat(40) })).toBe('history');
  });

  test('a checkout on the same commit reloads the history', () => {
    expect(headChange(HEAD, { ...HEAD, branch: 'feature' })).toBe('history');
    expect(headChange(HEAD, { ...HEAD, branch: null })).toBe('history');
  });

  test('an upstream set, removed or moved reloads the history, which draws it', () => {
    const upstream = { name: 'origin/master', sha: 'c'.repeat(40), ahead: 1, behind: 0 };
    const tracked = { ...HEAD, upstream };
    expect(headChange(HEAD, tracked)).toBe('history');
    expect(headChange(tracked, HEAD)).toBe('history');
    expect(headChange(tracked, { ...HEAD, upstream: { ...upstream, name: 'fork/master' } })).toBe('history');
    expect(headChange(tracked, { ...HEAD, upstream: { ...upstream, sha: 'd'.repeat(40) } })).toBe('history');
    expect(headChange(tracked, { ...HEAD, upstream: { ...upstream, ahead: 2 } })).toBe('history');
    expect(headChange(tracked, { ...HEAD, upstream: { ...upstream, behind: 1 } })).toBe('history');
    expect(headChange(tracked, { ...HEAD, upstream: { ...upstream } })).toBe('none');
  });

  test('working tree changes only redraw the header line', () => {
    expect(headChange(HEAD, { ...HEAD, dirty: true, changes: 2 })).toBe('head');
    expect(headChange({ ...HEAD, dirty: true, changes: 2 }, { ...HEAD, dirty: true, changes: 3 })).toBe('head');
  });

  test('an unchanged repository redraws nothing', () => {
    expect(headChange(HEAD, { ...HEAD })).toBe('none');
  });
});
