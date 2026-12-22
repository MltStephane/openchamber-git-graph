// The changed files unfolded under a commit row: which rows are open, what was read, and the block itself.
import { mountButton, mountSelect, mountSpinner } from '@openchamber/sdk/ui';

import type { Commit } from '../log-format.ts';
import type { CommitDetails, CommitFile } from '../service-contract.ts';
import { t } from './i18n.ts';
import { splitPath } from './paths.ts';
import { problemText, toProblem, type Problem } from './problems.ts';
import { element, statsLabel } from './view.ts';

type Reading = { state: 'loading' } | { state: 'ready'; details: CommitDetails } | { state: 'failed'; problem: Problem };
type Options = {
  readCommit: (hash: string, parent: string | null) => Promise<CommitDetails>;
  openCommit: (hash: string) => void;
};
type Mounted = { dispose: () => void };
type Block = { node: HTMLElement; body: HTMLElement; commit: Commit; mounted: Mounted[] };

export const createCommitFiles = ({ readCommit, openCommit }: Options) => {
  /** Parent each open commit is compared to; null for a root commit. */
  const openParents = new Map<string, string | null>();
  const readings = new Map<string, Reading>();
  const blocks = new Map<string, Block>();

  const readingKey = (hash: string, parent: string | null) => `${hash}:${parent ?? ''}`;

  const read = async (commit: Commit, parent: string | null) => {
    const key = readingKey(commit.hash, parent);
    const pending: Reading = { state: 'loading' };
    readings.set(key, pending);
    paint(commit.hash);
    let answer: Reading;
    try {
      answer = { state: 'ready', details: await readCommit(commit.hash, parent) };
    } catch (error) {
      answer = { state: 'failed', problem: toProblem(error) };
    }
    // A commit never changes, so the history's `generation` does not apply: a reload meanwhile must keep this answer,
    // or the block would load forever. Only a cleared or restarted reading makes it stale.
    if (readings.get(key) !== pending) return;
    readings.set(key, answer);
    paint(commit.hash);
  };

  const readOnce = (commit: Commit, parent: string | null) => {
    const reading = readings.get(readingKey(commit.hash, parent));
    // Unfolding again is a user action: it gives a failed reading another try.
    if (!reading || reading.state === 'failed') void read(commit, parent);
  };

  const disposeMounted = (block: Block) => {
    for (const control of block.mounted.splice(0)) control.dispose();
  };

  const renderFile = (commit: Commit, file: CommitFile): HTMLElement => {
    const { directory, name } = splitPath(file.path);
    const row = element('button', 'file');
    row.type = 'button';
    row.dataset.control = `file:${file.path}`;
    const moved = file.previousPath === null ? file.path : `${file.previousPath} → ${file.path}`;
    row.title = `${t('common.labelled', { label: t(`files.status.${file.status}`), value: moved })}\n${t('files.open')}`;
    row.append(
      element('span', `status status-${file.status}`, file.status),
      element('span', 'name', name),
      element('span', 'directory', directory),
      file.binary ? element('span', 'binary', t('files.binary')) : statsLabel(file),
    );
    row.addEventListener('click', () => openCommit(commit.hash));
    return row;
  };

  const renderParents = (block: Block, parent: string | null) => {
    const { commit } = block;
    if (commit.parents.length < 2) return;
    const holder = block.body.appendChild(element('div', 'parents'));
    holder.dataset.control = 'parent';
    holder.append(element('span', '', t('files.parent')));
    block.mounted.push(mountSelect(holder, {
      value: parent,
      options: commit.parents.map((hash, index) => ({ id: hash, label: t('files.parentOption', { number: index + 1, hash: hash.slice(0, 7) }) })),
      onChange: (next) => {
        openParents.set(commit.hash, next);
        readOnce(commit, next);
        paint(commit.hash);
      },
    }));
  };

  const renderReading = (block: Block, parent: string | null) => {
    const { body, commit, mounted } = block;
    const reading = readings.get(readingKey(commit.hash, parent));
    if (!reading || reading.state === 'loading') {
      mounted.push(mountSpinner(body, { size: 'sm', label: t('files.loading') }));
      return;
    }
    if (reading.state === 'failed') {
      const failure = body.appendChild(element('div', 'failure'));
      failure.setAttribute('role', 'alert');
      failure.dataset.control = 'retry';
      failure.append(element('span', '', problemText(reading.problem)));
      mounted.push(mountButton(failure, { label: t('common.retry'), variant: 'secondary', size: 'xs', onClick: () => { void read(commit, parent); } }));
      return;
    }
    const { files, totals } = reading.details;
    if (totals.files === 0) {
      body.append(element('div', 'hint', t('files.none')));
      return;
    }
    const summary = element('div', 'hint', t('files.count', { count: totals.files }));
    summary.append(statsLabel(totals));
    body.append(summary, ...files.map((file) => renderFile(commit, file)));
    const hidden = totals.files - files.length;
    if (hidden > 0) body.append(element('div', 'hint', t('files.more', { count: hidden })));
  };

  /** Repaints one block in place: the rest of the list, its scroll and the pointer's card do not move. */
  const paint = (hash: string) => {
    const block = blocks.get(hash);
    if (!block) return;
    const { activeElement } = document;
    const focused = activeElement && block.body.contains(activeElement)
      ? activeElement.closest<HTMLElement>('[data-control]')?.dataset.control : undefined;
    disposeMounted(block);
    block.body.replaceChildren();
    const parent = openParents.get(hash) ?? null;
    renderParents(block, parent);
    renderReading(block, parent);
    if (focused === undefined) return;
    // Retry is gone once pressed, and a file may be absent from the other parent: the block itself keeps the place.
    const holder = Array.from(block.body.querySelectorAll<HTMLElement>('[data-control]')).find((node) => node.dataset.control === focused);
    const target = holder?.matches('button') ? holder : holder?.querySelector('button');
    (target ?? block.body).focus({ preventScroll: true });
  };

  /** The block to put after the commit's row, or null when it is folded; `lanes` continues the graph beside the files. */
  const renderBlock = (commit: Commit, lanes: Element): HTMLElement | null => {
    if (!openParents.has(commit.hash)) return null;
    const node = element('div', 'files');
    node.dataset.commit = commit.hash;
    const body = element('div', 'files-body');
    body.tabIndex = -1;
    body.dataset.control = 'files-body';
    node.append(lanes, body);
    blocks.set(commit.hash, { node, body, commit, mounted: [] });
    paint(commit.hash);
    return node;
  };

  /** Folds or unfolds the files under `row`; returns whether they are now shown. */
  const toggle = (commit: Commit, row: HTMLElement, drawLanes: () => Element): boolean => {
    if (openParents.has(commit.hash)) {
      openParents.delete(commit.hash);
      const block = blocks.get(commit.hash);
      if (block) { disposeMounted(block); block.node.remove(); }
      blocks.delete(commit.hash);
      return false;
    }
    const parent = commit.parents[0] ?? null;
    openParents.set(commit.hash, parent);
    readOnce(commit, parent);
    const block = renderBlock(commit, drawLanes());
    if (block) row.after(block);
    return true;
  };

  /** Before the list is rebuilt: the blocks go, what is open and what was read stay. */
  const disposeBlocks = () => {
    for (const block of blocks.values()) disposeMounted(block);
    blocks.clear();
  };

  /** Another repository: nothing of the previous one is kept. */
  const clear = () => {
    disposeBlocks();
    openParents.clear();
    readings.clear();
  };

  return { isOpen: (hash: string) => openParents.has(hash), toggle, renderBlock, disposeBlocks, clear };
};

export type CommitFiles = ReturnType<typeof createCommitFiles>;
