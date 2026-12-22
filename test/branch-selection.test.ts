import { describe, expect, test } from 'bun:test';

import { canAddBranch, existingSelection, filterBranches, SELECTED_REFS_LENGTH_MAX, toggleBranch } from '../src/panel/branch-selection.ts';
import { SELECTED_REFS_MAX, type Branch } from '../src/service-contract.ts';

const branch = (name: string): Branch => ({ ref: `refs/heads/${name}`, name, kind: 'local', current: false });
const refs = (count: number) => Array.from({ length: count }, (_, index) => `refs/heads/b${index}`);

describe('existingSelection', () => {
  test('a deleted branch is ignored, the order of choice is kept', () => {
    expect(existingSelection(['refs/heads/b', 'refs/heads/gone', 'refs/heads/a', 'refs/heads/b'], [branch('a'), branch('b')]))
      .toEqual(['refs/heads/b', 'refs/heads/a']);
    expect(existingSelection(['refs/heads/gone'], [branch('a')])).toEqual([]);
  });
});

describe('limits', () => {
  test('one branch more than the service accepts cannot be ticked', () => {
    expect(canAddBranch(refs(SELECTED_REFS_MAX - 1), 'refs/heads/x')).toBe(true);
    expect(canAddBranch(refs(SELECTED_REFS_MAX), 'refs/heads/x')).toBe(false);
    expect(toggleBranch(refs(SELECTED_REFS_MAX), 'refs/heads/x', true)).toEqual(refs(SELECTED_REFS_MAX));
  });

  test('the joined names stay within one query value', () => {
    const first = `refs/heads/${'a'.repeat(1000)}`;
    const room = SELECTED_REFS_LENGTH_MAX - first.length - 1;
    expect(canAddBranch([first], 'x'.repeat(room))).toBe(true);
    expect(canAddBranch([first], 'x'.repeat(room + 1))).toBe(false);
  });
});

describe('toggleBranch', () => {
  test('ticks and unticks, never twice the same', () => {
    expect(toggleBranch(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleBranch(['a', 'b'], 'a', false)).toEqual(['b']);
    expect(toggleBranch(['a'], 'a', true)).toEqual(['a']);
  });
});

describe('filterBranches', () => {
  test('case-insensitive on the name; blank keeps everything', () => {
    const branches = [branch('Feature/login'), branch('main')];
    expect(filterBranches(branches, ' LOGIN ')).toEqual([branches[0]!]);
    expect(filterBranches(branches, ' ')).toEqual(branches);
  });
});
