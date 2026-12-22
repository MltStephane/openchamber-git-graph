import { describe, expect, test } from 'bun:test';
import type { JsonValue } from '@openchamber/sdk';

import type { Commit } from '../src/log-format.ts';
import { commitCardPayload, parseCommitCardPayload, splitMessage } from '../src/panel/commit-card-payload.ts';

const COMMIT: Commit = {
  hash: 'a'.repeat(40), parents: [], author: 'Ada', timestamp: 1700000000, subject: 'Fix login',
  refs: [{ name: 'main', kind: 'local', current: true }, { name: 'v1', kind: 'tag', current: false }],
};

describe('commitCardPayload', () => {
  test('survives the trip to the card', () => {
    const payload = commitCardPayload('/repo', COMMIT);
    expect(payload).toEqual({ directory: '/repo', hash: COMMIT.hash, subject: 'Fix login', author: 'Ada', timestamp: 1700000000, refs: COMMIT.refs });
    expect(parseCommitCardPayload(JSON.parse(JSON.stringify(payload)))).toEqual(payload);
  });

  test('stays under the host limit whatever the commit and the path', () => {
    for (const character of ['x', '"', '\u0001', 'é', '😀', '\ud800']) {
      const long = character.repeat(20_000);
      const payload = commitCardPayload(long, {
        ...COMMIT, hash: 'a'.repeat(64), subject: long, author: long, refs: Array.from({ length: 200 }, () => ({ name: long, kind: 'remote', current: false })),
      });
      expect(JSON.stringify(payload).length).toBeLessThan(16_000);
      expect(payload.hash).toBe('a'.repeat(64));
      expect(payload.refs).toHaveLength(20);
      expect(payload.directory).toBeNull();
    }
    expect(JSON.stringify(commitCardPayload('d'.repeat(6990), {
      ...COMMIT, subject: 's'.repeat(9999), author: 'a'.repeat(9999), refs: Array.from({ length: 99 }, () => ({ name: 'r'.repeat(999), kind: 'remote', current: false })),
    })).length).toBeLessThan(16_000);
  });
});

describe('parseCommitCardPayload', () => {
  test('without a commit there is nothing to show', () => {
    const unusable: Array<JsonValue | undefined> = [undefined, null, 'x', [], {}, { hash: 3 }, { hash: '--all' }];
    for (const data of unusable) expect(parseCommitCardPayload(data)).toBeNull();
  });

  test('missing or wrong fields fall back, unusable refs are dropped', () => {
    expect(parseCommitCardPayload({ hash: COMMIT.hash, subject: 1, refs: [{ name: 'x', kind: 'other' }, null, { name: 'y', kind: 'tag' }] }))
      .toEqual({ directory: null, hash: COMMIT.hash, subject: '', author: '', timestamp: 0, refs: [{ name: 'y', kind: 'tag', current: false }] });
  });
});

describe('splitMessage', () => {
  test('the first paragraph is the subject, as in git', () => {
    expect(splitMessage('Fix\nlogin\n\nBecause.\n\nMore.\n')).toEqual({ subject: 'Fix login', body: 'Because.\n\nMore.' });
    expect(splitMessage('Fix')).toEqual({ subject: 'Fix', body: '' });
    expect(splitMessage('')).toEqual({ subject: '', body: '' });
  });
});
