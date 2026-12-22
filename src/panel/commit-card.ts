// The card shown beside a hovered commit. It runs in its own frame, opened by the host with the row's payload.
import type { HostClient, JsonValue } from '@openchamber/sdk';
import { applyHostReady, mountButton, mountSpinner } from '@openchamber/sdk/ui';

import type { CommitDetails } from '../service-contract.ts';
import { createCommitActions } from './commit-actions.ts';
import { parseCommitCardPayload, splitMessage, type CommitCardPayload } from './commit-card-payload.ts';
import { absoluteDate, relativeDate } from './dates.ts';
import { setLocale, t, type Locale } from './i18n.ts';
import { problemText, toProblem, type Problem } from './problems.ts';
import { createServiceClient } from './service-client.ts';
import { element, refBadge, statsLabel } from './view.ts';

/** Border the host draws around the frame, inside the height it is asked for. */
const FRAME_BORDER = 2;

export const startCommitCard = (host: HostClient, root: HTMLElement, data: JsonValue | undefined): void => {
  const service = createServiceClient(host);
  const actions = createCommitActions(host);
  const payload = parseCommitCardPayload(data);
  const card = root.appendChild(element('article', 'card'));
  let locale: Locale | null = null;
  let details: CommitDetails | null = null;
  let problem: Problem | null = null;
  let mounted: Array<{ dispose: () => void }> = [];

  const close = () => { void host.close().catch(() => undefined); };

  const renderDetails = () => {
    if (problem) {
      const failure = card.appendChild(element('div', 'failure', problemText(problem)));
      failure.setAttribute('role', 'alert');
      return;
    }
    if (!details) {
      if (payload?.directory) mounted.push(mountSpinner(card, { size: 'sm', label: t('card.loading') }));
      return;
    }
    const { body } = splitMessage(details.message);
    if (body) {
      const message = card.appendChild(element('div', 'message', body));
      message.tabIndex = 0;
    }
    const stats = card.appendChild(element('div', 'hint', t('files.count', { count: details.totals.files })));
    stats.append(statsLabel(details.totals));
  };

  const renderActions = ({ hash }: CommitCardPayload) => {
    const footer = card.appendChild(element('div', 'actions'));
    footer.append(element('code', 'hash', hash.slice(0, 7)));
    const copy = mountButton(footer, {
      label: t('card.copy'), variant: 'secondary', size: 'xs',
      onClick: () => actions.copyHash(hash, (copied) => copy.update({ label: t(copied ? 'copy.done' : 'card.copy') })),
    });
    const open = mountButton(footer, {
      label: t('card.openDiff'), variant: 'secondary', size: 'xs',
      onClick: () => { void actions.openCommit(hash).then((opened) => { if (opened) close(); }); },
    });
    mounted.push(copy, open);
    const githubUrl = details?.githubUrl;
    if (!githubUrl) return;
    mounted.push(mountButton(footer, {
      label: t('card.openGithub'), variant: 'secondary', size: 'xs',
      onClick: () => { void actions.openUrl(githubUrl, 'card.openGithubFailed').then((opened) => { if (opened) close(); }); },
    }));
  };

  const render = () => {
    for (const control of mounted) control.dispose();
    mounted = [];
    card.replaceChildren();
    if (!payload || !locale) {
      card.append(element('div', 'failure', t('card.unreadable')));
      return;
    }
    const subject = details ? splitMessage(details.message).subject || payload.subject : payload.subject;
    card.append(element('h1', 'title', subject));
    const author = card.appendChild(element('div', 'by', details?.author ?? payload.author));
    if (details) author.append(element('span', 'email', details.email));
    card.append(element('div', 'when', `${relativeDate(payload.timestamp, locale)} · ${absoluteDate(payload.timestamp, locale)}`));
    if (payload.refs.length > 0) {
      const refs = card.appendChild(element('div', 'refs'));
      refs.append(...payload.refs.map((ref) => refBadge(ref, { tooltip: true })));
    }
    renderDetails();
    renderActions(payload);
  };

  host.onReady((context) => {
    applyHostReady(context, document.documentElement);
    document.body.dataset.surface = context.surface;
    const next = setLocale(context.locale);
    // Theme colours are variables: only another language changes what is written.
    if (next === locale) return;
    locale = next;
    render();
  });

  new ResizeObserver(() => { void host.setHeight(Math.ceil(card.getBoundingClientRect().height) + FRAME_BORDER).catch(() => undefined); }).observe(card);

  if (!payload?.directory) return;
  service.readCommit(payload.directory, payload.hash)
    .then((answer) => { details = answer; }, (error: unknown) => { problem = toProblem(error); })
    .then(render);
};
