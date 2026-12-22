// How `/commit` reads what git prints about one commit. No IO.
import { FIELD } from './log-format.ts';
import { COMMIT_FILES_MAX, COMMIT_MESSAGE_MAX, FILE_STATUSES, type CommitDetails, type CommitFile, type FileStatus } from './service-contract.ts';

const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Only a full hash is accepted: an abbreviation or a name could designate another object. */
export const isFullHash = (value: string): boolean => FULL_HASH.test(value);

// hash, parents, author, author email, author date (unix seconds), raw message
export const COMMIT_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%B'].join('%x1f');

export type CommitMetadata = Pick<CommitDetails, 'hash' | 'parents' | 'author' | 'email' | 'timestamp' | 'message'>;

export const parseCommitMetadata = (stdout: string): CommitMetadata => {
  const [hash = '', parents = '', author = '', email = '', timestamp = '0', ...rest] = stdout.split(FIELD);
  // A message that itself contains the separator stays whole.
  const message = rest.join(FIELD).trimEnd();
  return {
    hash,
    parents: parents.split(' ').filter(Boolean),
    author,
    email,
    timestamp: Number.parseInt(timestamp, 10) || 0,
    message: message.length > COMMIT_MESSAGE_MAX ? `${message.slice(0, COMMIT_MESSAGE_MAX - 1)}…` : message,
  };
};

const isFileStatus = (value: string): value is FileStatus => FILE_STATUSES.some((status) => status === value);
const NUMSTAT = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/**
 * `git diff-tree --raw --numstat -z`: every raw record, then every numstat record, all NUL-separated.
 *  - raw:     `:<modes> <hashes> <status><score>` NUL path [NUL new path, for a rename or a copy]
 *  - numstat: `<added> TAB <deleted> TAB <path>`, or an empty path followed by NUL old path NUL new path
 */
export const parseCommitFiles = (stdout: string): Pick<CommitDetails, 'files' | 'totals'> => {
  const tokens = stdout.split('\0');
  const files = new Map<string, CommitFile>();
  const totals = { files: 0, insertions: 0, deletions: 0 };
  let index = 0;
  const next = (): string => tokens[index++] ?? '';
  while (index < tokens.length) {
    const token = next();
    if (token.startsWith(':')) {
      const letter = token.slice(token.lastIndexOf(' ') + 1).charAt(0);
      const first = next();
      const moved = letter === 'R' || letter === 'C';
      const path = moved ? next() : first;
      files.set(path, {
        path, previousPath: moved ? first : null, status: isFileStatus(letter) ? letter : 'M', insertions: 0, deletions: 0, binary: false,
      });
      continue;
    }
    const stats = NUMSTAT.exec(token);
    if (!stats) continue;
    const [, added = '', deleted = '', inlinePath = ''] = stats;
    if (inlinePath === '') next();
    const file = files.get(inlinePath === '' ? next() : inlinePath);
    if (!file) continue;
    file.binary = added === '-';
    file.insertions = Number.parseInt(added, 10) || 0;
    file.deletions = Number.parseInt(deleted, 10) || 0;
    totals.insertions += file.insertions;
    totals.deletions += file.deletions;
  }
  totals.files = files.size;
  return { files: [...files.values()].slice(0, COMMIT_FILES_MAX), totals };
};
