// What stands above the list when there is no history to show, or when reading it failed.
import { mountBanner, mountEmpty, mountSpinner } from '@openchamber/sdk/ui';

import { t } from './i18n.ts';
import type { Problem } from './problems.ts';

export type NoticeState = {
  loading: boolean;
  /** The local service is being started. */
  starting: boolean;
  isListEmpty: boolean;
  /** The "Selected" view without any branch ticked. */
  isSelectionEmpty: boolean;
  problem: Problem | null;
  projectDir: string | null;
};

export const createNotice = (root: HTMLElement, onRetry: () => void) => {
  let mounted: { dispose: () => void } | null = null;

  const mountProblem = (problem: Problem, projectDir: string | null) => {
    const retry = { label: t('common.retry'), onClick: onRetry };
    switch (problem.kind) {
      case 'no-project':
        return mountEmpty(root, { title: t('empty.noProject.title'), body: t('empty.noProject.body') });
      case 'not-a-repo':
        return mountEmpty(root, { title: t('error.notARepo.title'), body: `${projectDir ?? ''}\n${t(problem.message)}`, action: retry });
      case 'no-service':
        return mountBanner(root, { tone: 'warning', title: t('error.noService.title'), body: t('error.noService.body'), action: retry });
      case 'error': {
        const message = t(problem.message);
        const body = problem.detail ? `${message}\n${problem.detail}` : message;
        return mountBanner(root, { tone: 'error', title: t(problem.title, problem.params), body, action: retry });
      }
    }
  };

  const mountState = ({ loading, starting, isListEmpty, isSelectionEmpty, problem, projectDir }: NoticeState) => {
    if (loading && isListEmpty) return mountSpinner(root, { label: t(starting ? 'notice.starting' : 'notice.reading') });
    if (problem) return mountProblem(problem, projectDir);
    if (loading || !isListEmpty || !projectDir) return null;
    return isSelectionEmpty
      ? mountEmpty(root, { title: t('empty.noSelection.title'), body: t('empty.noSelection.body') })
      : mountEmpty(root, { title: t('empty.noCommits.title'), body: t('empty.noCommits.body') });
  };

  return {
    render: (state: NoticeState) => {
      mounted?.dispose();
      root.replaceChildren();
      mounted = mountState(state);
    },
  };
};
