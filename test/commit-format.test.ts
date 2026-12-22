import { describe, expect, test } from 'bun:test';

import { isFullHash, parseCommitFiles, parseCommitMetadata } from '../src/commit-format.ts';
import { COMMIT_FILES_MAX, COMMIT_MESSAGE_MAX } from '../src/service-contract.ts';

const raw = (status: string, ...paths: string[]) => `:100644 100644 aaaaaaa bbbbbbb ${status}\0${paths.join('\0')}\0`;

describe('isFullHash', () => {
  test('40 or 64 lowercase hex characters', () => {
    expect(isFullHash('a'.repeat(40))).toBe(true);
    expect(isFullHash('0'.repeat(64))).toBe(true);
    for (const value of ['', 'a'.repeat(7), 'a'.repeat(41), 'g'.repeat(40), `${'a'.repeat(40)}\n`, '--all']) expect(isFullHash(value)).toBe(false);
  });
});

describe('parseCommitMetadata', () => {
  test('a message keeps its body, and the separator it may contain', () => {
    expect(parseCommitMetadata(['aaa', 'bbb ccc', 'Ada', 'ada@example.com', '1700000000', 'Subject\n\nBody', 'end\n\n'].join('\x1f'))).toEqual({
      hash: 'aaa', parents: ['bbb', 'ccc'], author: 'Ada', email: 'ada@example.com', timestamp: 1700000000, message: 'Subject\n\nBody\x1fend',
    });
  });

  test('a long message is cut, and says so', () => {
    const { message } = parseCommitMetadata(['a', '', '', '', '0', 'x'.repeat(COMMIT_MESSAGE_MAX + 1)].join('\x1f'));
    expect(message).toHaveLength(COMMIT_MESSAGE_MAX);
    expect(message.endsWith('…')).toBe(true);
  });
});

describe('parseCommitFiles', () => {
  test('every status, a rename and a binary file', () => {
    const { files, totals } = parseCommitFiles([
      raw('A', 'new.ts'), raw('M', 'logo.png'), raw('D', 'old\tname\n.ts'), raw('R087', 'src/a.ts', 'src/b c.ts'), raw('T', 'link'),
      '3\t0\tnew.ts\0', '-\t-\tlogo.png\0', '0\t4\told\tname\n.ts\0', '2\t1\t\0src/a.ts\0src/b c.ts\0', '1\t1\tlink\0',
    ].join(''));
    expect(files).toEqual([
      { path: 'new.ts', previousPath: null, status: 'A', insertions: 3, deletions: 0, binary: false },
      { path: 'logo.png', previousPath: null, status: 'M', insertions: 0, deletions: 0, binary: true },
      { path: 'old\tname\n.ts', previousPath: null, status: 'D', insertions: 0, deletions: 4, binary: false },
      { path: 'src/b c.ts', previousPath: 'src/a.ts', status: 'R', insertions: 2, deletions: 1, binary: false },
      { path: 'link', previousPath: null, status: 'T', insertions: 1, deletions: 1, binary: false },
    ]);
    expect(totals).toEqual({ files: 5, insertions: 6, deletions: 6 });
  });

  test('nothing changed', () => {
    expect(parseCommitFiles('')).toEqual({ files: [], totals: { files: 0, insertions: 0, deletions: 0 } });
  });

  test('the files are capped, the totals are not', () => {
    const names = Array.from({ length: COMMIT_FILES_MAX + 10 }, (_, index) => `f${index}`);
    const { files, totals } = parseCommitFiles(names.map((name) => raw('A', name)).join('') + names.map((name) => `1\t0\t${name}\0`).join(''));
    expect(files).toHaveLength(COMMIT_FILES_MAX);
    expect(totals).toEqual({ files: names.length, insertions: names.length, deletions: 0 });
  });
});
