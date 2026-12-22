// The list of branches to tick, under the toolbar of the "Selected" view.
import { mountCheckbox, mountSearchField, type CheckboxHandle } from '@openchamber/sdk/ui';

import type { Branch } from '../service-contract.ts';
import { canAddBranch, filterBranches } from './branch-selection.ts';
import { t } from './i18n.ts';
import { element } from './view.ts';

/** Up to this many branches are read at a glance. */
const SEARCH_ABOVE = 12;

export const createBranchPicker = (root: HTMLElement, onToggle: (ref: string, checked: boolean) => void) => {
  let branches: readonly Branch[] = [];
  let selection: readonly string[] = [];
  let query = '';
  let rows: Array<{ branch: Branch; checkbox: CheckboxHandle }> = [];

  const details = root.appendChild(element('details', 'branches'));
  const summary = details.appendChild(element('summary'));
  const searchRoot = details.appendChild(element('div', 'branch-search'));
  const options = details.appendChild(element('div', 'branch-options'));
  options.setAttribute('role', 'group');
  const hint = details.appendChild(element('div', 'hint'));
  details.hidden = true;

  const search = mountSearchField(searchRoot, {
    value: query,
    onChange: (next) => { query = next; search.update({ value: next }); render(); },
  });

  const checkboxProps = (branch: Branch) => {
    const checked = selection.includes(branch.ref);
    return {
      label: branch.current ? t('branches.current', { name: branch.name }) : branch.name,
      checked,
      disabled: !checked && !canAddBranch(selection, branch.ref),
    };
  };

  const rebuild = (visible: readonly Branch[]) => {
    const { activeElement } = document;
    const focused = activeElement && options.contains(activeElement) ? activeElement.closest<HTMLElement>('[data-ref]')?.dataset.ref : undefined;
    const { scrollTop } = options;
    for (const { checkbox } of rows) checkbox.dispose();
    options.replaceChildren();
    rows = visible.map((branch) => {
      const holder = options.appendChild(element('div'));
      holder.dataset.ref = branch.ref;
      const checkbox = mountCheckbox(holder, { ...checkboxProps(branch), onChange: (checked) => onToggle(branch.ref, checked) });
      if (branch.ref === focused) holder.querySelector('button')?.focus({ preventScroll: true });
      return { branch, checkbox };
    });
    options.scrollTop = scrollTop;
  };

  const render = () => {
    summary.textContent = t('branches.summary', { count: selection.length });
    options.setAttribute('aria-label', t('branches.summary', { count: selection.length }));
    const searchable = branches.length > SEARCH_ABOVE;
    searchRoot.hidden = !searchable;
    search.update({ placeholder: t('branches.search') });
    const visible = searchable ? filterBranches(branches, query) : [...branches];
    // The same boxes are updated in place, so ticking one keeps the focus and the scroll.
    const unchanged = visible.length === rows.length && visible.every((branch, index) => rows[index]?.branch.ref === branch.ref);
    if (!unchanged) rebuild(visible);
    else {
      rows = rows.map(({ checkbox }, index) => ({ branch: visible[index]!, checkbox }));
      for (const { branch, checkbox } of rows) checkbox.update(checkboxProps(branch));
    }
    const isFull = branches.some((branch) => !selection.includes(branch.ref) && !canAddBranch(selection, branch.ref));
    hint.textContent = branches.length === 0 ? t('branches.none') : visible.length === 0 ? t('branches.noMatch') : isFull ? t('branches.limit') : '';
  };

  return {
    /** What to list and what is ticked. */
    update: (next: { branches: readonly Branch[]; selection: readonly string[] }) => { ({ branches, selection } = next); render(); },
    /** Texts again, after a locale change. */
    render,
    setVisible: (visible: boolean) => { details.hidden = !visible; },
    unfold: () => { details.open = true; },
    /** Another repository: its branches have nothing to do with the typed filter. */
    reset: () => {
      query = '';
      search.update({ value: '' });
      details.open = false;
      branches = [];
      selection = [];
      render();
    },
  };
};
