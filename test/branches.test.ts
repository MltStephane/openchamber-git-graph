import { describe, expect, test } from 'bun:test';

import { parseBranches, parseSelectedRefs } from '../src/branches.ts';
import { BRANCHES_MAX, SELECTED_REFS_MAX } from '../src/service-contract.ts';

describe('parseBranches', () => {
  test('the current branch first, the others in git order, without remote HEADs', () => {
    expect(parseBranches(' refs/remotes/origin/HEAD\n refs/remotes/origin/main\n*refs/heads/feature/x\n refs/heads/main\n')).toEqual([
      { ref: 'refs/heads/feature/x', name: 'feature/x', kind: 'local', current: true },
      { ref: 'refs/remotes/origin/main', name: 'origin/main', kind: 'remote', current: false },
      { ref: 'refs/heads/main', name: 'main', kind: 'local', current: false },
    ]);
  });

  test('the cap never drops the current branch', () => {
    const many = Array.from({ length: BRANCHES_MAX + 5 }, (_, index) => ` refs/heads/b${index}`);
    const branches = parseBranches([...many, '*refs/heads/main'].join('\n'));
    expect(branches).toHaveLength(BRANCHES_MAX);
    expect(branches[0]?.name).toBe('main');
  });
});

describe('parseSelectedRefs', () => {
  test('full branch names, one per line, without duplicates', () => {
    expect(parseSelectedRefs('refs/heads/a\nrefs/remotes/origin/b\nrefs/heads/a\n')).toEqual(['refs/heads/a', 'refs/remotes/origin/b']);
    expect(parseSelectedRefs('')).toEqual([]);
  });

  test('anything but a branch is refused: tag, short name, option, range, glob', () => {
    for (const ref of ['refs/tags/v1', 'main', 'HEAD', '--all', 'refs/heads/', 'refs/heads/*', 'refs/heads/a b', 'refs/heads/a^', 'refs/heads/a\0']) {
      expect({ ref, parsed: parseSelectedRefs(`refs/heads/ok\n${ref}`) }).toEqual({ ref, parsed: null });
    }
  });

  test('at most SELECTED_REFS_MAX', () => {
    const refs = Array.from({ length: SELECTED_REFS_MAX + 1 }, (_, index) => `refs/heads/b${index}`);
    expect(parseSelectedRefs(refs.slice(1).join('\n'))).toHaveLength(SELECTED_REFS_MAX);
    expect(parseSelectedRefs(refs.join('\n'))).toBeNull();
  });
});
