// One line of the list: a commit with its controls and its hover card, or the row standing for commits to push or pull.
import type { HostClient, HostReadyContext } from '@openchamber/sdk';
import { mountPopoverAnchor, type PopoverAnchorHandle } from '@openchamber/sdk/ui';

import type { GraphRow } from '../graph.ts';
import type { Commit } from '../log-format.ts';
import type { CommitActions } from './commit-actions.ts';
import { commitCardPayload } from './commit-card-payload.ts';
import type { CommitFiles } from './commit-files.ts';
import { absoluteDate, relativeDate } from './dates.ts';
import { dotKind } from './graph-geometry.ts';
import { t, type Locale } from './i18n.ts';
import type { SyncEntry } from './sync-rows.ts';
import { chevronIcon, drawDot, drawLanes, drawRowGraph, element, refBadge, setChevron } from './view.ts';

export type RowView = {
  locale: Locale;
  /** A filtered list draws dots only: lines would lie about ancestry. */
  filtered: boolean;
  /** Width of the graph column. */
  width: number;
  /** Whether the host opens hover cards; the native tooltip replaces them otherwise. */
  hasCard: boolean;
};

export const renderCommitRow = (
  commit: Commit, graph: GraphRow | undefined, view: RowView, { files, actions }: { files: CommitFiles; actions: CommitActions },
): HTMLElement[] => {
  const dot = dotKind(commit);
  const row = element('div', dot === 'current' ? 'row current' : 'row');
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.dataset.commit = commit.hash;
  row.dataset.control = 'row';
  if (!view.hasCard) row.title = `${commit.hash}\n${commit.author} — ${absoluteDate(commit.timestamp, view.locale)}\n${commit.subject}`;
  if (graph) row.append(view.filtered ? drawDot(graph.lane) : drawRowGraph(graph, view.width, dot));
  if (commit.refs.length > 0) {
    const refs = element('span', 'refs');
    for (const ref of commit.refs) refs.append(refBadge(ref, { tooltip: !view.hasCard }));
    row.append(refs);
  }

  const copy = element('button', 'copy', t('copy.label'));
  copy.type = 'button';
  copy.title = t('copy.title', { hash: commit.hash });
  copy.dataset.control = 'copy';
  copy.addEventListener('click', (event) => {
    event.stopPropagation();
    actions.copyHash(commit.hash, (copied) => {
      copy.textContent = t(copied ? 'copy.done' : 'copy.label');
      copy.classList.toggle('done', copied);
    });
  });
  copy.addEventListener('keydown', (event) => event.stopPropagation());

  const lanes = () => drawLanes(view.filtered ? undefined : graph, view.width);
  const unfold = element('button', 'unfold');
  unfold.type = 'button';
  unfold.dataset.control = 'unfold';
  unfold.append(chevronIcon());
  const paintUnfold = (open: boolean) => {
    unfold.setAttribute('aria-expanded', String(open));
    unfold.setAttribute('aria-label', t(open ? 'files.hide' : 'files.show'));
    unfold.title = t(open ? 'files.hide' : 'files.show');
    setChevron(unfold, open);
  };
  paintUnfold(files.isOpen(commit.hash));
  unfold.addEventListener('click', (event) => {
    event.stopPropagation();
    paintUnfold(files.toggle(commit, row, lanes));
  });
  unfold.addEventListener('keydown', (event) => event.stopPropagation());

  row.append(
    element('span', 'subject', commit.subject),
    element('span', 'author', commit.author),
    element('span', 'date', relativeDate(commit.timestamp, view.locale)),
    element('span', 'hash', commit.hash.slice(0, 7)),
    copy,
    unfold,
  );
  row.addEventListener('click', () => { void actions.openCommit(commit.hash); });
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void actions.openCommit(commit.hash); }
  });
  const block = files.isOpen(commit.hash) ? files.renderBlock(commit, lanes()) : null;
  return block ? [row, block] : [row];
};

export const renderSyncRow = (entry: SyncEntry, graph: GraphRow | undefined, width: number): HTMLElement => {
  const row = element('div', 'sync');
  if (graph) row.append(drawRowGraph(graph, width, 'sync'));
  row.append(element('span', 'count', t(entry.kind === 'outgoing' ? 'sync.outgoing' : 'sync.incoming', { count: entry.count })));
  row.append(element('span', 'upstream', entry.upstream));
  row.title = t(entry.kind === 'outgoing' ? 'head.ahead' : 'head.behind', { count: entry.count, upstream: entry.upstream });
  return row;
};

/** Fits the three actions on one line in every language. */
const CARD_WIDTH = 384;
/** Before the card measures itself. */
const CARD_HEIGHT = 170;
/** Part of a page row the card stands clear of when the keyboard opens it. */
const KEYBOARD_ANCHOR_WIDTH = 240;

/** Opens the commit's card while the pointer or the keyboard focus rests on its row. */
export const mountCommitCard = (
  host: HostClient, row: HTMLElement, commit: Commit, directory: string, surface: HostReadyContext['surface'],
): PopoverAnchorHandle => {
  const getData = () => commitCardPayload(directory, commit);
  const size = { width: CARD_WIDTH, height: CARD_HEIGHT };
  if (surface !== 'page') return mountPopoverAnchor(row, { host, getData, ...size, side: 'left' });

  // A page row is as wide as the window: anchored to all of it, the card would cover the list. It goes beside the pointer.
  let pointerX: number | null = null;
  const follow = (event: PointerEvent) => { pointerX = event.clientX; };
  const forget = () => { pointerX = null; };
  row.addEventListener('pointerenter', follow);
  row.addEventListener('pointermove', follow);
  row.addEventListener('pointerleave', forget);
  const anchor = mountPopoverAnchor(row, {
    host: {
      openPopover: (request) => host.openPopover({
        ...request,
        anchor: pointerX === null
          ? { ...request.anchor, width: Math.min(request.anchor.width, KEYBOARD_ANCHOR_WIDTH) }
          : { ...request.anchor, x: pointerX, width: 1 },
      }),
      closePopover: host.closePopover,
      setPopoverAnchorActive: host.setPopoverAnchorActive,
      onPopoverClosed: host.onPopoverClosed,
    },
    getData, ...size, side: 'right',
  });
  return {
    dispose: () => {
      anchor.dispose();
      row.removeEventListener('pointerenter', follow);
      row.removeEventListener('pointermove', follow);
      row.removeEventListener('pointerleave', forget);
    },
  };
};
