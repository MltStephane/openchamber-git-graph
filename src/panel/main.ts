import { connectHost } from '@openchamber/sdk';

import { startCommitCard } from './commit-card.ts';
import { startHistory } from './history.ts';
import { STYLE } from './view.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');
const style = document.createElement('style');
style.textContent = STYLE;
document.head.append(style);

// The host opens a hover card by loading this same page again: only the first snapshot tells which one this is.
let started = false;
host.onReady((context) => {
  if (started) return;
  started = true;
  if (context.surface === 'popover') startCommitCard(host, root, context.popover?.data);
  else startHistory(host, root);
});
