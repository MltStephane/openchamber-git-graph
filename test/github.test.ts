import { describe, expect, test } from 'bun:test';

import { githubCommitUrl, parseGithubRemotes, parseGithubUrl } from '../src/github.ts';

describe('parseGithubUrl', () => {
  test('https, scp-like and ssh forms', () => {
    for (const url of [
      'https://github.com/ada/graph', 'https://github.com/ada/graph.git', 'https://github.com/ada/graph/', 'https://GitHub.com/ada/graph.git',
      'https://ada:s3cret@github.com/ada/graph.git', 'https://token@github.com/ada/graph', 'git@github.com:ada/graph.git',
      'ssh://git@github.com/ada/graph.git', 'ssh://git@github.com:22/ada/graph', 'ssh://git@ssh.github.com:443/ada/graph.git',
    ]) expect({ url, parsed: parseGithubUrl(url) }).toEqual({ url, parsed: { owner: 'ada', repository: 'graph' } });
  });

  test('dots in a repository name are kept', () => {
    expect(parseGithubUrl('git@github.com:ada/graph.github.io.git')?.repository).toBe('graph.github.io');
  });

  test('any other host or path is refused', () => {
    for (const url of [
      'https://gitlab.com/ada/graph', 'https://github.com.evil.io/ada/graph', 'https://evil.io/github.com/ada/graph', 'https://evilgithub.com/ada/graph',
      'git@github.example.com:ada/graph.git', 'https://github.com/ada', 'https://github.com/ada/graph/tree/main', 'https://github.com/ada/..',
      'https://evil.io/x@github.com/ada/graph', '/srv/git/graph.git', 'http://github.com/ada/graph',
    ]) expect({ url, parsed: parseGithubUrl(url) }).toEqual({ url, parsed: null });
  });
});

describe('parseGithubRemotes', () => {
  test('origin first, fetch URLs only, no credentials kept', () => {
    const remotes = parseGithubRemotes([
      'fork\thttps://bob:s3cret@github.com/bob/graph.git (fetch)', 'fork\thttps://github.com/pushed/elsewhere.git (push)',
      'lab\tgit@gitlab.com:ada/graph.git (fetch)', 'origin\tgit@github.com:ada/graph.git (fetch) [blob:none]', '',
    ].join('\n'));
    expect(remotes).toEqual([
      { remote: 'origin', owner: 'ada', repository: 'graph' }, { remote: 'fork', owner: 'bob', repository: 'graph' },
    ]);
    expect(githubCommitUrl(remotes[1]!, 'abc')).toBe('https://github.com/bob/graph/commit/abc');
  });
});
