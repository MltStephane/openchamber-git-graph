// The branches the user can pick, and the ones a request names. No IO: `service.ts` runs git.
import { refFromFullName } from './log-format.ts';
import { BRANCHES_MAX, SELECTED_REFS_MAX, type Branch } from './service-contract.ts';

/** `*` marks the branch checked out in this work tree. */
export const BRANCHES_FORMAT = '%(HEAD)%(refname)';

/** Output of `git for-each-ref --format=BRANCHES_FORMAT`; the current branch goes first, the order is otherwise kept. */
export const parseBranches = (stdout: string): Branch[] => {
  const branches = stdout.split('\n').filter(Boolean).flatMap((line): Branch[] => {
    const ref = line.slice(1);
    const parsed = refFromFullName(ref);
    if (!parsed || (parsed.kind !== 'local' && parsed.kind !== 'remote')) return [];
    return [{ ref, name: parsed.name, kind: parsed.kind, current: line.startsWith('*') }];
  });
  return [...branches.filter((branch) => branch.current), ...branches.filter((branch) => !branch.current)].slice(0, BRANCHES_MAX);
};

// The characters git refuses in a ref name; without them a name is neither an option, a range nor a glob.
const BRANCH_REF = /^refs\/(?:heads|remotes)\/[^\x00-\x20\x7f~^:?*[\\]+$/;

export const isBranchRef = (ref: string): boolean => BRANCH_REF.test(ref);

/** The refs named by `/log?refs=`, one per line, without duplicates; null when the list is not acceptable. */
export const parseSelectedRefs = (value: string): string[] | null => {
  const refs = [...new Set(value.split('\n').filter(Boolean))];
  return refs.length <= SELECTED_REFS_MAX && refs.every(isBranchRef) ? refs : null;
};
