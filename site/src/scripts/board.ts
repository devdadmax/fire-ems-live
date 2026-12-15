import { getBoard, type Board } from '../../../src/shared/boards';
import type {
  Call,
  CallCategory,
  FeedStatus,
  LiveMessage,
  WeeklySummary,
} from '../../../src/shared/types';
import { filterCalls, mergeCalls, newCallIds } from '../lib/board-state';
import { CATEGORY_LABELS, describeStatus, formatCallTime, formatHourRange } from '../lib/format';

const VISIBLE_CALLS = 100;
const PING_MS = 30_000;
const MAX_BACKOFF_MS = 60_000;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  // Feed values are always set as text, never as HTML.
  if (props.text !== undefined) node.textContent = props.text;
  return node;
}

function renderCall(call: Call, board: Board, isNew: boolean, now: Date): HTMLLIElement {
  const item = el('li', { className: 'call' });
  item.dataset['category'] = call.category;
  item.dataset['id'] = call.id;
  if (isNew) item.dataset['new'] = 'true';

  const time = el('time', { text: formatCallTime(call.receivedAt, board.timeZone, now) });
  time.dateTime = call.receivedAt;
  item.append(time);

  const body = el('div');
  const type = el('div', { className: 'call-type' });
  if (call.typeSlug) {
    const link = el('a', { text: call.rawType });
    link.href = `/call-types/${call.typeSlug}/`;
    type.append(link);
  } else {
    type.append(call.rawType);
  }
  type.append(el('span', { className: 'badge', text: CATEGORY_LABELS[call.category] }));
  body.append(type, el('div', { className: 'call-meta', text: call.address }));
  if (call.units.length > 0) {
    body.append(el('div', { className: 'call-meta', text: `Units: ${call.units.join(', ')}` }));
  }
  item.append(body);
  return item;
}

function renderSummary(root: HTMLElement, summary: WeeklySummary, board: Board): void {
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const dateFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: board.timeZone,
    month: 'short',
    day: 'numeric',
  });
  const range = q('[data-summary-range]');
  const total = q('[data-summary-total]');
  const hours = q('[data-summary-hours]');
  const peak = q('[data-summary-peak]');
  const mix = q('[data-summary-mix]');
  if (!range || !total || !hours || !peak || !mix) return;

  if (summary.totalCalls === 0) {
    range.textContent = 'No calls stored yet.';
    return;
  }
  const start = summary.earliestCallAt ?? summary.from;
  const partial = Date.parse(start) - Date.parse(summary.from) > 6 * 60 * 60 * 1000;
  range.textContent = partial
    ? `Less than a week of calls is stored so far: ${dateFormat.format(new Date(start))} to ${dateFormat.format(new Date(summary.to))}.`
    : `${dateFormat.format(new Date(summary.from))} to ${dateFormat.format(new Date(summary.to))}, ending at the newest call on this board.`;
  total.textContent = `${summary.totalCalls.toLocaleString('en-US')} calls`;

  const max = Math.max(...summary.byHour, 1);
  hours.replaceChildren(
    ...summary.byHour.map((count, hour) => {
      const bar = el('div');
      bar.style.height = `${(count / max) * 100}%`;
      bar.title = `${formatHourRange(hour)}: ${count} calls`;
      return bar;
    }),
  );
  const busiest = summary.byHour.indexOf(Math.max(...summary.byHour));
  peak.textContent = `Busiest hour: ${formatHourRange(busiest)} local time, with ${summary.byHour[busiest]} calls in this period.`;

  mix.replaceChildren(
    ...summary.byCategory.map(({ category, count }) => {
      const row = el('li');
      row.dataset['category'] = category;
      const bar = el('div', { className: 'bar' });
      bar.style.width = `${Math.max(2, (count / summary.totalCalls) * 100)}%`;
      const track = el('div');
      track.append(bar);
      row.append(
        el('span', { text: CATEGORY_LABELS[category] }),
        track,
        el('span', { className: 'count', text: String(count) }),
      );
      return row;
    }),
  );
}

interface BoardElements {
  root: HTMLElement;
  list: HTMLOListElement;
  statusBox: HTMLElement;
  statusText: HTMLElement;
  dot: HTMLElement;
  filters: HTMLFieldSetElement;
}

export function startBoard(root: HTMLElement): void {
  const board = getBoard(root.dataset['board'] ?? '');
  const list = root.querySelector<HTMLOListElement>('[data-calls]');
  const statusBox = root.querySelector<HTMLElement>('[data-testid="feed-status"]');
  const statusText = root.querySelector<HTMLElement>('[data-status-text]');
  const dot = root.querySelector<HTMLElement>('[data-testid="live-dot"]');
  const filters = root.querySelector<HTMLFieldSetElement>('[data-filters]');
  if (!board || !list || !statusBox || !statusText || !dot || !filters) return;
  runBoard(board, { root, list, statusBox, statusText, dot, filters });
}

function runBoard(board: Board, elements: BoardElements): void {
  const { root, list, statusBox, statusText, dot, filters } = elements;
  let calls: Call[] = [];
  let status: FeedStatus | null = null;
  const hidden = new Set<CallCategory>();

  function renderStatus(): void {
    if (!status) return;
    const message = describeStatus(board, status, new Date());
    statusBox.dataset['tone'] = message.tone;
    statusBox.dataset['state'] = status.state;
    statusText.textContent = message.text;
  }

  function renderCalls(arrivals: ReadonlySet<string> = new Set()): void {
    const now = new Date();
    const visible = filterCalls(calls, hidden);
    if (visible.length === 0) {
      list.replaceChildren(
        el('li', {
          className: 'empty',
          text: calls.length === 0 ? 'No calls yet.' : 'No calls match the selected categories.',
        }),
      );
      return;
    }
    list.replaceChildren(...visible.map((c) => renderCall(c, board, arrivals.has(c.id), now)));
  }

  function setConnected(value: boolean): void {
    dot.dataset['connected'] = String(value);
    dot.title = value ? 'Receiving live updates' : 'Reconnecting for live updates…';
  }

  async function loadSnapshot(): Promise<void> {
    const response = await fetch(`/api/boards/${board.id}/calls?limit=${VISIBLE_CALLS}`);
    if (!response.ok) throw new Error(`calls request failed: ${response.status}`);
    const body = (await response.json()) as { calls: Call[]; status: FeedStatus };
    calls = mergeCalls(calls, body.calls, VISIBLE_CALLS);
    status = body.status;
    renderCalls();
    renderStatus();
  }

  async function loadSummary(): Promise<void> {
    const response = await fetch(`/api/boards/${board.id}/summary`);
    if (response.ok) renderSummary(root, (await response.json()) as WeeklySummary, board);
  }

  function handleMessage(message: LiveMessage): void {
    if (message.board !== board.id) return;
    if (message.type === 'calls') {
      const arrivals = newCallIds(calls, message.calls);
      calls = mergeCalls(calls, message.calls, VISIBLE_CALLS);
      renderCalls(arrivals);
    } else {
      status = message.status;
      renderStatus();
    }
  }

  let backoff = 1000;
  function connect(): void {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/api/boards/${board.id}/live`);
    let ping: ReturnType<typeof setInterval> | undefined;

    socket.addEventListener('open', () => {
      backoff = 1000;
      setConnected(true);
      ping = setInterval(() => socket.send('ping'), PING_MS);
      // Anything published while we were connecting is picked up by a fresh snapshot.
      loadSnapshot().catch(() => undefined);
    });
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return;
      handleMessage(JSON.parse(event.data) as LiveMessage);
    });
    socket.addEventListener('close', () => {
      clearInterval(ping);
      setConnected(false);
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    });
  }

  filters.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    const category = input.value as CallCategory;
    if (input.checked) hidden.delete(category);
    else hidden.add(category);
    renderCalls();
  });

  // Keep "newest call: N min ago" honest between updates.
  setInterval(renderStatus, 30_000);

  loadSnapshot().catch(() => {
    statusBox.dataset['tone'] = 'error';
    statusText.textContent = 'Could not load calls. Retrying when the live connection opens.';
  });
  loadSummary().catch(() => undefined);
  connect();
}
