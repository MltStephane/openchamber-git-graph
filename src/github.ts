// Which remotes are GitHub repositories, read from `git remote -v`. No IO and no network.
// A remote URL may carry credentials: only the owner and the repository name are ever taken out of it.

export type GithubRemote = { remote: string; owner: string; repository: string };

const REPOSITORY = String.raw`([\w.-]+)/([\w.-]+?)(?:\.git)?/?$`;
const URL_FORMS = [
  new RegExp(String.raw`^https://(?:[^/@]*@)?github\.com(?::443)?/${REPOSITORY}`, 'i'),
  new RegExp(String.raw`^(?:[^/@:]+@)?github\.com:/?${REPOSITORY}`, 'i'),
  new RegExp(String.raw`^ssh://(?:[^/@]+@)?github\.com(?::\d+)?/${REPOSITORY}`, 'i'),
  new RegExp(String.raw`^ssh://(?:[^/@]+@)?ssh\.github\.com:443/${REPOSITORY}`, 'i'),
];
const isDots = (name: string): boolean => /^\.+$/.test(name);

export const parseGithubUrl = (url: string): Omit<GithubRemote, 'remote'> | null => {
  for (const form of URL_FORMS) {
    const [, owner, repository] = form.exec(url) ?? [];
    if (owner && repository && !isDots(owner) && !isDots(repository)) return { owner, repository };
  }
  return null;
};

/** GitHub remotes of `git remote -v` (fetch URLs), `origin` first. */
export const parseGithubRemotes = (stdout: string): GithubRemote[] => {
  const remotes = stdout.split('\n').flatMap((line): GithubRemote[] => {
    // A partial clone appends its filter: "origin	url (fetch) [blob:none]".
    const [, remote, url] = /^(\S+)\t(.+) \(fetch\)/.exec(line) ?? [];
    const github = url === undefined ? null : parseGithubUrl(url);
    return remote !== undefined && github ? [{ remote, ...github }] : [];
  });
  return [...remotes.filter(({ remote }) => remote === 'origin'), ...remotes.filter(({ remote }) => remote !== 'origin')];
};

export const githubCommitUrl = ({ owner, repository }: GithubRemote, hash: string): string =>
  `https://github.com/${owner}/${repository}/commit/${hash}`;
