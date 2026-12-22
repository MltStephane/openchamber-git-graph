import { SELECTED_REFS_MAX, type Branch } from '../service-contract.ts';

/** A longer query value is refused by the host; the refs travel in one, separated by line breaks. */
export const SELECTED_REFS_LENGTH_MAX = 2000;

export const canAddBranch = (selection: readonly string[], ref: string): boolean =>
  selection.length < SELECTED_REFS_MAX && [...selection, ref].join('\n').length <= SELECTED_REFS_LENGTH_MAX;

/** The chosen branches that still exist, within what one request can carry. */
export const existingSelection = (chosen: readonly string[], branches: readonly Branch[]): string[] => {
  const existing = new Set(branches.map((branch) => branch.ref));
  return chosen.reduce<string[]>((selection, ref) =>
    (existing.has(ref) && !selection.includes(ref) && canAddBranch(selection, ref) ? [...selection, ref] : selection), []);
};

export const toggleBranch = (selection: readonly string[], ref: string, checked: boolean): string[] => {
  const others = selection.filter((selected) => selected !== ref);
  return checked && canAddBranch(others, ref) ? [...others, ref] : others;
};

export const filterBranches = (branches: readonly Branch[], query: string): Branch[] => {
  const needle = query.trim().toLowerCase();
  return branches.filter((branch) => branch.name.toLowerCase().includes(needle));
};
