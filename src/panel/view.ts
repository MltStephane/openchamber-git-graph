import type { ConnectorType, GraphRow } from '../graph.ts';
import type { Ref } from '../log-format.ts';
import { connectorPath, laneColor, lanesBelow, laneX, MAX_LANES, ROW_HEIGHT, type DotKind } from './graph-geometry.ts';
import { t, type MessageKey } from './i18n.ts';

const SVG = 'http://www.w3.org/2000/svg';
const LANE_STROKE = 1.75;
/** The graph column of a filtered list: one dot. */
const DOT_COLUMN_WIDTH = 14;

export const STYLE = `
  html, body { margin: 0; height: 100%; background: transparent; color: var(--oc-fg); font: 12px/1.35 var(--oc-font); }
  body[data-surface="page"] { font-size: 13px; }
  #root { height: 100%; display: flex; flex-direction: column; box-sizing: border-box; }
  button { font: inherit; color: inherit; }
  .toolbar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 8px 8px 6px; }
  .toolbar .search { flex: 1 1 160px; min-width: 120px; }
  .toolbar .repo { flex: 0 1 auto; min-width: 0; max-width: 200px; }
  .toolbar .repo[hidden] { display: none; }
  .headinfo { display: flex; align-items: center; gap: 6px; color: var(--oc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .headinfo .branch { color: var(--oc-fg); font-weight: 600; }
  .headinfo .dirty { color: var(--oc-warning-text); }
  .headinfo .divergence { color: var(--oc-info-text); font-variant-numeric: tabular-nums; }
  .hint { color: var(--oc-muted); font-size: 11px; }
  .hint:empty { display: none; }
  .failure { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; color: var(--oc-error-text); white-space: normal; overflow-wrap: anywhere; }
  .stats { flex: none; display: inline-flex; gap: 5px; font-size: 11px; font-variant-numeric: tabular-nums; }
  .stats .added { color: var(--oc-success-text); }
  .stats .removed { color: var(--oc-error-text); }
  .branches { flex: none; padding: 0 8px 6px; }
  .branches[hidden], .branch-search[hidden] { display: none; }
  .branches summary { cursor: pointer; color: var(--oc-muted); border-radius: 4px; padding: 2px 0; }
  .branches summary:hover { color: var(--oc-fg); }
  .branches summary:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--oc-focus); }
  .branch-search { padding: 4px 0; }
  .branch-options { max-height: 160px; overflow: auto; }
  .branch-options .oc-sdk-check { padding: 2px 4px; }
  .branch-options .oc-sdk-check-label { font-size: 12px; overflow-wrap: anywhere; }
  .branch-options .oc-sdk-check-box { margin-top: 1px; }
  .notice { flex: none; padding: 0 8px; }
  .notice:empty { display: none; }
  .notice > * + * { margin-top: 6px; }
  .list { flex: 1; min-height: 0; overflow: auto; padding: 0 4px 8px; }
  .row { position: relative; display: flex; align-items: center; gap: 8px; height: ${ROW_HEIGHT}px; padding-right: 6px; border-radius: 4px;
    cursor: pointer; white-space: nowrap; }
  .row:hover { background: var(--oc-hover); }
  .row:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--oc-focus); }
  .row.current .subject { font-weight: 600; }
  .sync { display: flex; align-items: center; gap: 8px; height: ${ROW_HEIGHT}px; padding-right: 6px; color: var(--oc-muted); white-space: nowrap; }
  .sync .count { flex: none; font-style: italic; }
  .sync .upstream { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 11px; }
  .graph { flex: none; display: block; overflow: visible; }
  .files { display: flex; gap: 8px; }
  .files .lanes { flex: none; position: relative; }
  .files .lanes svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .files-body { flex: 1; min-width: 0; padding: 2px 6px 6px 0; outline: none; }
  .files .hint { display: flex; align-items: center; gap: 8px; height: 20px; }
  .files .parents { display: flex; align-items: center; gap: 8px; padding: 2px 0; color: var(--oc-muted); font-size: 11px; }
  .file { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%; height: 22px; padding: 0 4px; border-radius: 4px;
    cursor: pointer; white-space: nowrap; }
  .file:hover { background: var(--oc-hover); }
  .file:focus-visible { box-shadow: inset 0 0 0 2px var(--oc-focus); }
  .file .status { flex: none; width: 12px; text-align: center; font-family: var(--oc-mono); font-size: 11px; font-weight: 600; color: var(--oc-info-text); }
  .file .status-A, .file .status-C { color: var(--oc-success-text); }
  .file .status-M { color: var(--oc-warning-text); }
  .file .status-D { color: var(--oc-error-text); }
  .file .name { flex: 0 1 auto; min-width: 40px; overflow: hidden; text-overflow: ellipsis; }
  .file .directory { flex: 1 1000 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--oc-muted); font-size: 11px; }
  .file .binary { flex: none; color: var(--oc-muted); font-size: 11px; }
  .refs { flex: 0 1 auto; min-width: 0; display: flex; gap: 4px; max-width: 45%; overflow: hidden; }
  .subject { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .author, .date { flex: none; color: var(--oc-muted); overflow: hidden; text-overflow: ellipsis; }
  .author { width: 110px; }
  .date { width: 90px; text-align: right; }
  .hash { flex: none; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .copy { all: unset; flex: none; cursor: pointer; font-size: 11px; color: var(--oc-muted); padding: 0 4px; border-radius: 4px;
    visibility: hidden; }
  .row:hover .copy, .row:focus-within .copy, .copy.done { visibility: visible; }
  .copy:hover { color: var(--oc-fg); background: var(--oc-active, var(--oc-hover)); }
  .copy:focus-visible { visibility: visible; box-shadow: 0 0 0 2px var(--oc-focus); }
  .unfold { all: unset; flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; cursor: pointer;
    color: var(--oc-muted); border-radius: 4px; }
  .unfold:hover { color: var(--oc-fg); background: var(--oc-active, var(--oc-hover)); }
  .unfold:focus-visible { box-shadow: 0 0 0 2px var(--oc-focus); }
  body[data-surface="panel"] .author, body[data-surface="panel"] .hash { display: none; }
  /* In 300px the subject needs the room: the date takes only its own, and Copy comes over it on hover. */
  body[data-surface="panel"] .date { width: auto; max-width: 90px; }
  body[data-surface="panel"] .row:hover .date, body[data-surface="panel"] .row:focus-within .date { visibility: hidden; }
  body[data-surface="panel"] .refs { max-width: 38%; }
  body[data-surface="panel"] .copy { position: absolute; right: 32px; padding: 2px 6px;
    background: linear-gradient(var(--oc-hover), var(--oc-hover)), var(--oc-bg); }
  .ref { flex: none; max-width: 160px; overflow: hidden; text-overflow: ellipsis; border-radius: 4px; padding: 0 5px;
    font-size: 10.5px; line-height: 16px; font-weight: 600; border: 1px solid transparent; }
  .ref.current, .ref.head { background: var(--oc-primary); color: var(--oc-primary-fg); }
  .ref.local { border-color: var(--oc-border); color: var(--oc-fg); }
  .ref.remote { background: color-mix(in srgb, var(--oc-info) 16%, transparent); color: var(--oc-info-text); }
  .ref.tag { background: color-mix(in srgb, var(--oc-warning) 16%, transparent); color: var(--oc-warning-text); }
  .footer { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 8px 0; color: var(--oc-muted); }
  .footer:empty { display: none; }
  .sentinel { height: 1px; }
  body[data-surface="popover"], body[data-surface="popover"] #root { height: auto; }
  body[data-surface="popover"] { color: var(--oc-elevated-fg, var(--oc-fg)); }
  .card { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; }
  .card .title { margin: 0; max-height: 72px; overflow: auto; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
  .card .by { font-weight: 500; overflow-wrap: anywhere; }
  .card .email { margin-left: 6px; font-weight: 400; color: var(--oc-muted); }
  .card .when { color: var(--oc-muted); font-size: 11px; }
  .card .refs { max-width: none; flex-wrap: wrap; }
  .card .message { max-height: 160px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
  .card .message:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--oc-focus); border-radius: 4px; }
  .card .hint { display: flex; gap: 8px; }
  .card .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 2px; }
`;

export const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const svgNode = <K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
};

const isCurve = (type: ConnectorType): boolean => type === 'branch-out' || type === 'merge-in';

/** One row of the graph: straight lanes first, curves over them, the dot on top. */
export const drawRowGraph = (row: GraphRow, width: number, dot: DotKind): SVGSVGElement => {
  const svg = svgNode('svg', { width, height: ROW_HEIGHT, class: 'graph', 'aria-hidden': 'true' });
  const visible = (lane: number) => lane < MAX_LANES;
  const ordered = [...row.connectors.filter((c) => !isCurve(c.type)), ...row.connectors.filter((c) => isCurve(c.type))];
  for (const connector of ordered) {
    if (!visible(connector.fromLane) || !visible(connector.toLane)) continue;
    // A curve takes the colour of the lane it comes from (merge-in) or goes to (branch-out).
    const lane = connector.type === 'branch-out' ? connector.toLane : connector.fromLane;
    svg.append(svgNode('path', { d: connectorPath(connector), fill: 'none', stroke: laneColor(lane), 'stroke-width': LANE_STROKE, 'stroke-linecap': 'round' }));
  }
  if (visible(row.lane)) {
    const x = laneX(row.lane);
    const mid = ROW_HEIGHT / 2;
    const color = laneColor(row.lane);
    svg.append(svgNode('circle', dot === 'sync'
      ? { cx: x, cy: mid, r: 4, fill: 'var(--oc-bg)', stroke: color, 'stroke-width': 1.5, 'stroke-dasharray': '2 1.5' }
      : dot === 'merge' ? { cx: x, cy: mid, r: 3.5, fill: 'var(--oc-bg)', stroke: color, 'stroke-width': 2 }
      : { cx: x, cy: mid, r: dot === 'current' ? 5 : 4, fill: color, stroke: 'var(--oc-bg)', 'stroke-width': 1.5 }));
  }
  return svg;
};

/** Filtered view: no lines (they would lie about ancestry), only the dot in its lane colour. */
export const drawDot = (lane: number): SVGSVGElement => {
  const svg = svgNode('svg', { width: DOT_COLUMN_WIDTH, height: ROW_HEIGHT, class: 'graph', 'aria-hidden': 'true' });
  svg.append(svgNode('circle', { cx: 7, cy: ROW_HEIGHT / 2, r: 4, fill: laneColor(lane) }));
  return svg;
};

/** Beside an unfolded block: the lanes going on below `row`, as tall as the block; an empty column without a row. */
export const drawLanes = (row: GraphRow | undefined, width: number): HTMLElement => {
  const column = element('div', 'lanes');
  if (!row) {
    column.style.width = `${DOT_COLUMN_WIDTH}px`;
    return column;
  }
  column.style.width = `${width}px`;
  const svg = svgNode('svg', { 'aria-hidden': 'true' });
  for (const lane of lanesBelow(row)) {
    svg.append(svgNode('line', { x1: laneX(lane), y1: 0, x2: laneX(lane), y2: '100%', stroke: laneColor(lane), 'stroke-width': LANE_STROKE }));
  }
  column.append(svg);
  return column;
};

const CHEVRON_FOLDED = 'M6 4 L10 8 L6 12';
const CHEVRON_UNFOLDED = 'M4 6 L8 10 L12 6';

export const chevronIcon = (): SVGSVGElement => {
  const svg = svgNode('svg', { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  svg.append(svgNode('path', { d: CHEVRON_FOLDED, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  return svg;
};

export const setChevron = (button: HTMLElement, unfolded: boolean): void => {
  button.querySelector('path')?.setAttribute('d', unfolded ? CHEVRON_UNFOLDED : CHEVRON_FOLDED);
};

/** "+12 −3". */
export const statsLabel = ({ insertions, deletions }: { insertions: number; deletions: number }): HTMLElement => {
  const stats = element('span', 'stats');
  stats.append(element('span', 'added', `+${insertions}`), element('span', 'removed', `−${deletions}`));
  return stats;
};

const REF_TITLE: Record<Ref['kind'], MessageKey> = {
  head: 'ref.head',
  local: 'ref.local',
  remote: 'ref.remote',
  tag: 'ref.tag',
};

export const refBadge = (ref: Ref, { tooltip }: { tooltip: boolean }): HTMLElement => {
  const isCurrent = ref.current && ref.kind === 'local';
  const badge = element('span', `ref ${isCurrent ? 'current' : ref.kind}`, isCurrent ? `HEAD → ${ref.name}` : ref.name);
  if (tooltip) badge.title = t('common.labelled', { label: t(isCurrent ? 'ref.current' : REF_TITLE[ref.kind]), value: ref.name });
  return badge;
};
