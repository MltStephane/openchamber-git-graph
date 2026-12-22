// What the user can do with a commit, from its row or from its hover card. Failures are toasts.
import { HostRequestError, type HostClient } from '@openchamber/sdk';

import { t, type MessageKey } from './i18n.ts';

const openCommitFailure = (error: unknown): string => {
  if (!(error instanceof HostRequestError)) return t('commit.openFailed');
  if (error.code === 'NOT_FOUND') return t('commit.notFound');
  if (error.code === 'UNSUPPORTED') return t('commit.unsupported');
  return t('common.labelled', { label: error.code, value: error.message });
};

export const createCommitActions = (host: Pick<HostClient, 'openCommit' | 'openUrl' | 'writeClipboard' | 'toast'>) => {
  const fail = (message: string) => { void host.toast({ kind: 'error', message }).catch(() => undefined); };

  /** Resolves to whether the diff opened. */
  const openCommit = (hash: string): Promise<boolean> =>
    host.openCommit(hash).then(() => true, (error: unknown) => { fail(openCommitFailure(error)); return false; });

  const openUrl = (url: string, failure: MessageKey): Promise<boolean> =>
    host.openUrl(url).then(() => true, () => { fail(t(failure)); return false; });

  /** `showCopied` turns the button's confirmation on, then off. */
  const copyHash = (hash: string, showCopied: (copied: boolean) => void): void => {
    void host.writeClipboard(hash).then(() => {
      showCopied(true);
      setTimeout(() => showCopied(false), 1200);
    }, () => fail(t('copy.failed')));
  };

  return { openCommit, openUrl, copyHash };
};

export type CommitActions = ReturnType<typeof createCommitActions>;
