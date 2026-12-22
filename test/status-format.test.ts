import { describe, expect, test } from 'bun:test';

import { findUpstreamSha, parseStatus } from '../src/status-format.ts';

const HEADERS = ['# branch.oid aaa', '# branch.head main'];

describe('parseStatus', () => {
  test('counts and upstream name, headers left out of the changes', () => {
    expect(parseStatus([...HEADERS, '# branch.upstream origin/main', '# branch.ab +2 -13', '1 .M N... 100644 100644 100644 a a f', '? #new'].join('\n')))
      .toEqual({ changes: 2, tracking: { name: 'origin/main', ahead: 2, behind: 13 } });
  });

  test('no upstream, or an upstream that is gone (no counts), tracks nothing', () => {
    expect(parseStatus(HEADERS.join('\n'))).toEqual({ changes: 0, tracking: null });
    expect(parseStatus([...HEADERS, '# branch.upstream origin/gone', '? new', ''].join('\n'))).toEqual({ changes: 1, tracking: null });
  });

  test('a stash header is not a change', () => {
    expect(parseStatus('# stash 3\n').changes).toBe(0);
  });
});

describe('findUpstreamSha', () => {
  const LISTING = 'aaa refs/heads/main\nbbb refs/remotes/origin/main\nccc refs/heads/origin/main\nddd refs/heads/base\n';

  test('a remote-tracking branch wins over a local one of the same name', () => {
    expect(findUpstreamSha(LISTING, 'origin/main')).toBe('bbb');
    expect(findUpstreamSha(LISTING, 'base')).toBe('ddd');
    expect(findUpstreamSha(LISTING, 'remotes/origin/main')).toBe('bbb');
  });

  test('an unknown name points nowhere', () => {
    expect(findUpstreamSha(LISTING, 'main2')).toBeNull();
    expect(findUpstreamSha('', 'main')).toBeNull();
  });
});
