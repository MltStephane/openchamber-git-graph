import type { HostClient, HostReadyContext } from '@openchamber/sdk';
import { applyHostReady, mountButton, mountSearchField, mountSelect, mountSpinner, mountTabs, type PopoverAnchorHandle } from '@openchamber/sdk/ui';

import { layoutGraph, type GraphLayout, type GraphRow } from '../graph.ts';
import type { Commit } from '../log-format.ts';
import { LIMIT_MAX, PAGE_SIZE, type Branch, type Head, type LogPage, type Repo, type Scope } from '../service-contract.ts';
import { createBranchPicker } from './branch-picker.ts';
import { existingSelection, toggleBranch } from './branch-selection.ts';
import { createCommitActions } from './commit-actions.ts';
import { createCommitFiles } from './commit-files.ts';
import { mountCommitCard, renderCommitRow, renderSyncRow, type RowView } from './commit-row.ts';
import { filterCommits, type FilterResult } from './filter.ts';
import { graphWidth, MAX_LANES } from './graph-geometry.ts';
import { resolveLocale, setLocale, t } from './i18n.ts';
import { keepPosition } from './list-position.ts';
import { createNotice } from './notice.ts';
import { appendPage, reloadCount } from './pages.ts';
import { createPreferences } from './preferences.ts';
import { problemText, toProblem, type Problem } from './problems.ts';
import { pickRepository } from './repos.ts';
import { createServiceClient } from './service-client.ts';
import { withSyncRows, type HistoryEntry } from './sync-rows.ts';
import { headChange } from './watch.ts';
import { element } from './view.ts';

/** The next page is asked for this far before the end of the list. */
const AUTO_LOAD_MARGIN = '0px 0px 400px 0px';
/** The service cannot push: while visible, the panel asks for the head and reloads only what moved. */
const WATCH_INTERVAL = 3000;

/** The panel and the full-screen page. */
export const startHistory = (host: HostClient, root: HTMLElement): void => {
  const service = createServiceClient(host);
  const actions = createCommitActions(host);

  // ----- State -----

  /** The folder OpenChamber has open; `directory` is the repository read inside it (itself, or one of its subfolders). */
  let projectDir: string | null = null;
  let directory: string | null = null;
  /** Repositories found in `projectDir`; null until discovered (or when a retry asks again). */
  let repos: Repo[] | null = null;
  let context: HostReadyContext | null = null;
  let locale = resolveLocale(undefined);
  let scope: Scope = 'all';
  /** The repository whose preferences are applied. */
  let preferencesOf: string | null = null;
  /** A tab was clicked before the repository's preferences were read: they must not undo it. */
  let isScopePicked = false;
  /** Refs chosen for the "Selected" view, as remembered: some may be deleted. `selection` keeps the existing ones. */
  let chosenRefs: string[] = [];
  let branches: Branch[] = [];
  let selection: string[] = [];
  /** The "Selected" tab was just opened: without a selection, it starts from the current branch. */
  let shouldPreselect = false;
  let query = '';
  let commits: Commit[] = [];
  let hasMore = false;
  let head: Head | null = null;
  /** The commits and the rows of what is to push or pull; `layout.rows` follows these, `commitRows` follows `commits`. */
  let entries: HistoryEntry[] = [];
  let layout: GraphLayout = { rows: [], width: 0 };
  let commitRows: GraphRow[] = [];
  let problem: Problem | null = null;
  let loading = false;
  let loadingMore = false;
  /** The last page could not be read: only the button asks again. */
  let hasMoreFailed = false;
  let starting = false;
  let generation = 0;

  const layOut = () => {
    entries = withSyncRows(commits, head, scope);
    layout = layoutGraph(entries);
    commitRows = layout.rows.filter((_, index) => entries[index]?.kind === 'commit');
  };

  const clearCommits = () => { commits = []; hasMore = false; layOut(); };

  /** Forget what was read: another project, a reload or a failed read all start from nothing. */
  const resetHistory = () => { head = null; clearCommits(); };

  // ----- Layout of the page -----

  const toolbar = element('div', 'toolbar');
  const pickerRoot = element('div');
  const noticeRoot = element('div', 'notice');
  const list = element('div', 'list');
  const sentinel = element('div', 'sentinel');
  const footer = element('div', 'footer');
  root.append(toolbar, pickerRoot, noticeRoot, list, footer);

  const repoRoot = toolbar.appendChild(element('div', 'repo'));
  const tabsRoot = toolbar.appendChild(element('div'));
  const searchRoot = toolbar.appendChild(element('div', 'search'));
  const headInfo = toolbar.appendChild(element('div', 'headinfo'));

  const notice = createNotice(noticeRoot, () => { repos = null; void load({ keepCount: false }); });
  const files = createCommitFiles({
    readCommit: (hash, parent) => service.readCommit(directory ?? '', hash, parent),
    openCommit: (hash) => { void actions.openCommit(hash); },
  });

  const tabs = mountTabs(tabsRoot, {
    items: [],
    activeId: scope,
    onChange: (next) => {
      if (next !== 'all' && next !== 'current' && next !== 'selected') return;
      scope = next;
      shouldPreselect = next === 'selected';
      if (preferencesOf !== null && preferencesOf === directory) savePreferences();
      else isScopePicked = true;
      renderScope();
      if (next === 'selected') picker.unfold();
      void load({ keepCount: false });
    },
  });

  const repoSelect = mountSelect(repoRoot, {
    value: null,
    options: [],
    onChange: (next) => {
      if (next === directory) return;
      directory = next;
      isScopePicked = false;
      resetHistory();
      renderRepos();
      void load({ keepCount: false });
    },
  });

  const search = mountSearchField(searchRoot, {
    value: query,
    onChange: (next) => {
      query = next;
      search.update({ value: next });
      renderHistory();
    },
  });

  const picker = createBranchPicker(pickerRoot, (ref, checked) => {
    selection = toggleBranch(selection, ref, checked);
    chosenRefs = selection;
    savePreferences();
    renderScope();
    if (selection.length === 0) clearCommits();
    void load({ keepCount: false });
  });

  // ----- Preferences -----

  const savePreferences = () => {
    if (directory === null) return;
    preferences().write(directory, { scope, branches: chosenRefs })
      .catch(() => host.toast({ kind: 'error', message: t('preferences.saveFailed') }))
      .catch(() => undefined);
  };
  const preferences = () => createPreferences(host.storage, context?.features?.deviceStorage === true);

  /** Applies what is remembered for `dir`, once; false when another load took over meanwhile. */
  const applyPreferences = async (dir: string, isCurrent: () => boolean): Promise<boolean> => {
    if (preferencesOf === dir) return true;
    const remembered = await preferences().read(dir);
    if (!isCurrent()) return false;
    preferencesOf = dir;
    chosenRefs = remembered.branches;
    branches = [];
    selection = [];
    files.clear();
    picker.reset();
    if (isScopePicked) savePreferences();
    else scope = remembered.scope;
    isScopePicked = false;
    if (shouldPreselect) picker.unfold();
    renderScope();
    return true;
  };

  // ----- Loading -----

  /** The first `count` commits, in as many calls as the service's limit needs; null once another load took over. */
  const readCommits = async (dir: string, count: number, isCurrent: () => boolean): Promise<LogPage | null> => {
    // Nothing ticked is an invitation to choose, never a history.
    if (scope === 'selected' && selection.length === 0) return { commits: [], hasMore: false };
    let read = 0;
    let result: LogPage = { commits: [], hasMore: true };
    while (result.hasMore && read < count) {
      const page = await service.readLog(dir, scope, Math.min(count - read, LIMIT_MAX), read, selection);
      if (!isCurrent()) return null;
      if (page.commits.length === 0) return { ...result, hasMore: false };
      read += page.commits.length;
      result = { commits: appendPage(result.commits, page.commits), hasMore: page.hasMore };
    }
    return result;
  };

  /** Re-reads the branches and works out which chosen ones to show. */
  const refreshSelection = async (dir: string, isCurrent: () => boolean): Promise<boolean> => {
    if (scope !== 'selected') return true;
    const answer = await service.readBranches(dir);
    if (!isCurrent()) return false;
    branches = answer.branches;
    selection = existingSelection(chosenRefs, branches);
    const current = branches.find((branch) => branch.current);
    if (shouldPreselect && selection.length === 0 && current) {
      selection = [current.ref];
      chosenRefs = selection;
      savePreferences();
    }
    shouldPreselect = false;
    renderScope();
    return true;
  };

  /** Reload the history; `keepCount` keeps as many commits as are already shown. */
  const load = async ({ keepCount }: { keepCount: boolean }) => {
    const current = ++generation;
    const isCurrent = () => current === generation;
    // A page still on its way belongs to the history this load replaces: its answer is dropped, so the button is free again.
    loadingMore = false;
    if (!projectDir) {
      resetHistory(); problem = { kind: 'no-project' }; loading = false;
      render();
      return;
    }
    const project = projectDir;
    const count = keepCount ? reloadCount(commits.length, hasMore) : PAGE_SIZE;
    loading = true;
    problem = null;
    render();
    try {
      // serviceRequest starts a stopped service itself; this only tells the user why the first load waits.
      starting = (await host.serviceStatus().catch(() => null))?.status !== 'ready';
      if (!isCurrent()) return;
      if (starting) render();
      if (repos === null) {
        const found = await service.readRepos(project);
        if (!isCurrent()) return;
        repos = found.repos;
        directory = pickRepository(repos, directory);
        renderRepos();
      }
      if (!directory) {
        resetHistory();
        problem = { kind: 'not-a-repo', message: 'error.noRepoFound.message' };
        loading = false; starting = false;
        render();
        return;
      }
      const dir = directory;
      if (!await applyPreferences(dir, isCurrent) || !await refreshSelection(dir, isCurrent)) return;
      if (!keepCount && scope === 'selected' && selection.length === 0) picker.unfold();
      // The header line is a bonus; the log reports the real problem.
      const [page, nextHead] = await Promise.all([readCommits(dir, count, isCurrent), service.readHead(dir).catch(() => null)]);
      if (!isCurrent() || !page) return;
      commits = page.commits;
      hasMore = page.hasMore;
      head = nextHead;
      hasMoreFailed = false;
    } catch (error) {
      if (!isCurrent()) return;
      resetHistory();
      problem = toProblem(error);
    }
    loading = false;
    starting = false;
    layOut();
    render();
    // Another history starts from its top; the same one read again stays where the reader was.
    if (!keepCount) list.scrollTop = 0;
  };

  const loadMore = async () => {
    if (!directory || loading || loadingMore || !hasMore) return;
    const current = generation;
    const dir = directory;
    loadingMore = true;
    renderFooter(filterCommits(commits, query));
    try {
      const page = await service.readLog(dir, scope, PAGE_SIZE, commits.length, selection);
      if (current !== generation) return;
      const longer = appendPage(commits, page.commits);
      // A page that brings nothing new would be asked for again at once, forever.
      hasMoreFailed = page.hasMore && longer.length === commits.length;
      commits = longer;
      hasMore = page.hasMore;
      layOut();
    } catch (error) {
      if (current !== generation) return;
      hasMoreFailed = true;
      const failure = toProblem(error);
      void host.toast({ kind: 'error', message: failure.kind === 'error' ? problemText(failure) : t('loadMore.failed') }).catch(() => undefined);
    } finally {
      if (current === generation) loadingMore = false;
    }
    render();
  };

  // ----- Following the end of the list -----

  /** A filter hides what a page brings and a failure would repeat: both leave the next page to the button. */
  const canAutoLoad = () => hasMore && !loading && !loadingMore && !hasMoreFailed && !problem && query.trim() === '';

  const endObserver = new IntersectionObserver((changes) => {
    if (changes.some((change) => change.isIntersecting) && canAutoLoad()) void loadMore();
  }, { root: list, rootMargin: AUTO_LOAD_MARGIN });

  /** An observer only reports changes: observing again asks anew, so a list still too short goes on loading. */
  const watchEnd = () => {
    endObserver.unobserve(sentinel);
    if (canAutoLoad()) endObserver.observe(sentinel);
  };

  // ----- Rendering -----

  const renderHead = () => {
    headInfo.replaceChildren();
    if (!head || problem) return;
    const label = head.branch ?? (head.sha ? t('head.detached', { sha: head.sha.slice(0, 7) }) : t('head.noCommit'));
    const branch = element('span', 'branch', label);
    branch.title = head.sha ?? '';
    headInfo.append(element('span', '', '⎇'), branch);
    if (head.upstream) {
      const { name: upstream, ahead, behind } = head.upstream;
      const divergence = [
        { count: ahead, text: `↑${ahead}`, title: t('head.ahead', { count: ahead, upstream }) },
        { count: behind, text: `↓${behind}`, title: t('head.behind', { count: behind, upstream }) },
      ].filter(({ count }) => count > 0);
      for (const { text, title } of divergence) {
        const arrow = element('span', 'divergence', text);
        arrow.title = title;
        headInfo.append(arrow);
      }
    }
    if (head.dirty) {
      const dirty = element('span', 'dirty', `● ${t('head.changes', { count: head.changes })}`);
      dirty.title = t('head.dirtyTitle');
      headInfo.append(dirty);
    }
  };

  let cards: PopoverAnchorHandle[] = [];

  const renderList = ({ active, matches }: FilterResult) => {
    const hasCard = context?.features?.popovers === true;
    const view: RowView = { locale, filtered: active, width: graphWidth(layout.width), hasCard };
    const shown: Array<{ row: HTMLElement; commit: Commit }> = [];
    const renderCommit = (commit: Commit, graph: GraphRow | undefined): HTMLElement[] => {
      const nodes = renderCommitRow(commit, graph, view, { files, actions });
      if (nodes[0]) shown.push({ row: nodes[0], commit });
      return nodes;
    };
    keepPosition(list, () => {
      for (const card of cards) card.dispose();
      files.disposeBlocks();
      const rows = active
        ? matches.flatMap(({ commit, index }) => renderCommit(commit, commitRows[index]))
        : entries.flatMap((entry, index) => entry.kind === 'commit'
          ? renderCommit(entry.commit, layout.rows[index]) : [renderSyncRow(entry, layout.rows[index], view.width)]);
      if (active && rows.length === 0 && commits.length > 0) rows.push(element('div', 'footer', t('list.noMatch')));
      list.replaceChildren(...rows, sentinel);
    });
    // Mounted once the focus is back: a rebuild must not open the card of the focused row again.
    const dir = directory;
    cards = hasCard && context && dir !== null ? shown.map(({ row, commit }) => mountCommitCard(host, row, commit, dir, context!.surface)) : [];
  };

  const renderFooter = ({ active, matches }: FilterResult) => {
    footer.replaceChildren();
    watchEnd();
    if (commits.length === 0) return;
    const count = active ? t('footer.filtered', { shown: matches.length, count: commits.length })
      : t(hasMore ? 'footer.loaded' : 'footer.commits', { count: commits.length });
    footer.append(element('span', '', count));
    if (layout.width > MAX_LANES) footer.append(element('span', '', `· ${t('footer.hiddenLanes', { count: layout.width - MAX_LANES })}`));
    if (!hasMore) return;
    if (active || hasMoreFailed) {
      const more = footer.appendChild(element('div'));
      mountButton(more, { label: t('footer.loadMore', { count: PAGE_SIZE }), variant: 'secondary', size: 'xs', loading: loadingMore, onClick: () => { void loadMore(); } });
    } else if (loadingMore) {
      mountSpinner(footer, { size: 'sm', label: t('footer.loading') });
    }
  };

  /** The list and its footer show the same filtered set, computed once. */
  const renderHistory = () => {
    const filtered = filterCommits(commits, query);
    renderList(filtered);
    renderFooter(filtered);
  };

  const renderRepos = () => {
    const options = (repos ?? []).map((repo) => ({ id: repo.path, label: repo.name }));
    repoRoot.hidden = options.length < 2;
    repoSelect.update({ value: directory, options });
  };

  const renderScope = () => {
    tabs.update({ activeId: scope });
    picker.setVisible(scope === 'selected');
    picker.update({ branches, selection });
  };

  /** Toolbar controls are mounted once; only a locale change rewrites their texts. */
  const renderLabels = () => {
    renderRepos();
    tabs.update({ items: [
      { id: 'all', label: t('tabs.all') }, { id: 'current', label: t('tabs.current') }, { id: 'selected', label: t('tabs.selected') },
    ] });
    renderScope();
    search.update({ placeholder: t('search.placeholder') });
  };

  const render = () => {
    notice.render({
      loading, starting, problem, projectDir, isListEmpty: commits.length === 0, isSelectionEmpty: scope === 'selected' && selection.length === 0,
    });
    renderHead();
    renderHistory();
  };

  // ----- Host wiring -----

  host.onReady((next) => {
    applyHostReady(next, document.documentElement);
    document.body.dataset.surface = next.surface;
    const isSameView = context !== null && context.features?.popovers === next.features?.popovers;
    context = next;
    const nextLocale = setLocale(next.locale);
    if (isSameView && nextLocale === locale) return;
    locale = nextLocale;
    renderLabels();
    render();
  });

  let directorySeen = false;
  host.onDirectory((next) => {
    if (directorySeen && next === projectDir) return;
    directorySeen = true;
    projectDir = next;
    directory = null;
    repos = null;
    isScopePicked = false;
    renderRepos();
    resetHistory();
    void load({ keepCount: false });
  });

  // ----- Watching -----

  /** Pending tick; undefined while a tick runs, so a tick never overlaps another. */
  let watchTimer: ReturnType<typeof setTimeout> | undefined;

  const scheduleWatch = () => {
    watchTimer = setTimeout(() => { void watch(); }, WATCH_INTERVAL);
  };

  const watch = async () => {
    watchTimer = undefined;
    // A shown problem stops the polling: only "Retry" asks the service again (GUEST_SERVICES.md).
    if (document.visibilityState !== 'hidden' && directory && !problem && !loading && !loadingMore) {
      const current = generation;
      try {
        const next = await service.readHead(directory);
        if (current === generation) {
          const change = headChange(head, next);
          if (change === 'history') void load({ keepCount: true });
          if (change === 'head') { head = next; renderHead(); }
        }
      } catch (error) {
        // Shown as is rather than reloaded, so a failing /head cannot loop: the problem pauses the polling.
        if (current === generation) { problem = toProblem(error); render(); }
      }
    }
    scheduleWatch();
  };

  // Back from the background: read the state now instead of waiting for the next tick.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' || watchTimer === undefined) return;
    clearTimeout(watchTimer);
    void watch();
  });

  scheduleWatch();
};
