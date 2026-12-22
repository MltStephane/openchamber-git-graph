// The list is rebuilt on every change: this keeps the reader where they were, scroll and keyboard focus alike.
// Rows and blocks carry `data-commit`, their controls `data-control`; both survive a rebuild, nodes do not.

type FocusedControl = { commit: string; control: string };

const findCommitNodes = (list: HTMLElement, commit: string): HTMLElement[] =>
  Array.from(list.querySelectorAll<HTMLElement>(`[data-commit="${CSS.escape(commit)}"]`));

const focusedControl = (list: HTMLElement): FocusedControl | null => {
  const { activeElement } = document;
  if (!activeElement || !list.contains(activeElement)) return null;
  const control = activeElement.closest<HTMLElement>('[data-control]')?.dataset.control;
  const commit = activeElement.closest<HTMLElement>('[data-commit]')?.dataset.commit;
  return control !== undefined && commit !== undefined ? { commit, control } : null;
};

const restoreFocus = (list: HTMLElement, { commit, control }: FocusedControl) => {
  const selector = `[data-control="${CSS.escape(control)}"]`;
  for (const node of findCommitNodes(list, commit)) {
    const holder = node.matches(selector) ? node : node.querySelector<HTMLElement>(selector);
    // A control of the SDK kit is inside the element that names it.
    const target = holder?.matches('button, [tabindex]') ? holder : holder?.querySelector<HTMLElement>('button');
    if (target) { target.focus({ preventScroll: true }); return; }
  }
};

/** First commit row still in view and its distance to the top of the list; null at the top, where new commits must show. */
const topCommit = (list: HTMLElement): { commit: string; offset: number } | null => {
  if (list.scrollTop === 0) return null;
  const top = list.getBoundingClientRect().top;
  for (const row of Array.from(list.querySelectorAll<HTMLElement>('.row[data-commit]'))) {
    const { top: rowTop, bottom } = row.getBoundingClientRect();
    if (bottom > top) return { commit: row.dataset.commit ?? '', offset: rowTop - top };
  }
  return null;
};

/** Runs `rebuild` and puts the same commit back at the same height, the focus on the same control. */
export const keepPosition = (list: HTMLElement, rebuild: () => void): void => {
  const focused = focusedControl(list);
  const anchor = topCommit(list);
  rebuild();
  const row = anchor ? findCommitNodes(list, anchor.commit)[0] : undefined;
  if (anchor && row) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.offset;
  if (focused) restoreFocus(list, focused);
};
