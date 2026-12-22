import type { Request } from '../messages';
import type { LookupReply, Query } from '../types';
import { CardView } from '../ui/card-view';
import css from '../ui/card.css';
import frame from './frame.css';
import { docsKeyboard, focusDocs, onDocsText, readDocsSelection, type Point } from './google-docs';
import { readSelection } from './selection';

const WIDTH = 372;
const GAP = 10;
const MARGIN = 8;
/** Haiku starts only when the selection has stayed the same this long. */
const SETTLE = 400;
const KEYBOARD_PAUSE = 300;
const WARM_EVERY = 20_000;

/** Shows a card whenever Japanese text is selected on this page. */
export function lookUpOnSelect() {
  let host: HTMLElement | undefined;
  let view: CardView | undefined;
  let shown = '';
  let latest = 0;
  let warmed = 0;
  let keyTimer: number | undefined;
  /** Where the pointer went down on the text of a Google Doc. */
  let docsStart: Point | undefined;
  let docsWatched: Document | undefined;

  // After an update the old script stays in open tabs, cut off from the extension.
  const connected = () => Boolean(chrome.runtime?.id);
  const isOurs = (event: Event) => host !== undefined && event.composedPath().includes(host);

  function close() {
    latest++;
    const focused = host !== undefined && document.activeElement === host;
    view?.destroy();
    host?.remove();
    host = view = undefined;
    shown = '';
    if (focused) focusDocs();
  }

  async function check(fromKeyboard: boolean, doubleClick = false) {
    if (!connected()) return;
    const selection = document.getSelection();
    const read = selection && readSelection(selection);
    if (!read) {
      // Clicking elsewhere closes the card, unless that would throw away a chat in progress.
      if (selection?.isCollapsed && !fromKeyboard && !view?.chatting) close();
      return;
    }
    if (doubleClick) read.query.whole = true;
    const id = JSON.stringify(read.query);
    if (id === shown) return;
    await open(read, id);
  }

  async function checkDocs(from: Point, to: Point, doubleClick: boolean) {
    if (!connected()) return;
    const read = readDocsSelection(from, to, doubleClick);
    if (read) await open(read, '');
    else if (!view?.chatting) close();
  }

  async function open(read: { query: Query; rect: DOMRect }, id: string) {
    const turn = ++latest;
    const reply = await chrome.runtime.sendMessage<Request, LookupReply | null>({ to: 'background', type: 'lookup', query: read.query }).catch(() => null);
    if (turn !== latest) return;
    close();
    if (reply) { shown = id; show(read.query, reply, read.rect); }
  }

  function show(query: Query, reply: LookupReply, rect: DOMRect) {
    host = document.createElement('sensei-card');
    // The page's own styles must not reach the card's outer element.
    host.style.cssText = 'all: initial !important; position: fixed !important; inset: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; overflow: visible !important; z-index: 2147483647 !important;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = css + frame;
    view = new CardView(query, reply, { settle: SETTLE, onClose: close });
    shadow.append(style, view.element);
    // Keys typed in the chat are not shortcuts for the page.
    for (const type of ['keydown', 'keyup', 'keypress'] as const) shadow.addEventListener(type, (event) => {
      if (type === 'keydown' && (event as KeyboardEvent).key === 'Escape') close();
      event.stopPropagation();
    });
    document.documentElement.append(host);
    place(host, view.element, rect);
    // The top layer keeps the card above dialogs and menus.
    if ('popover' in host) { host.popover = 'manual'; host.showPopover(); }
  }

  function warm() {
    if (!connected() || Date.now() - warmed < WARM_EVERY) return;
    warmed = Date.now();
    void chrome.runtime.sendMessage<Request>({ to: 'background', type: 'warm' }).catch(() => {});
  }
  document.addEventListener('selectstart', warm);
  const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && view) close(); };
  document.addEventListener('pointerdown', (event) => {
    docsStart = event.button === 0 && onDocsText(event) ? { x: event.clientX, y: event.clientY } : undefined;
    if (!docsStart) return;
    warm();
    const keyboard = docsKeyboard();
    if (keyboard && keyboard !== docsWatched) { docsWatched = keyboard; keyboard.addEventListener('keydown', onEscape, true); }
  }, true);
  // Pointer events do not count clicks, mouse events do.
  let clicks = 0;
  document.addEventListener('mousedown', (event) => { clicks = event.detail; }, true);
  document.addEventListener('pointerup', (event) => {
    if (event.button !== 0 || isOurs(event)) return;
    // The selection settles just after the pointer is released. Chrome can hold back an ordinary timer for 50 ms here.
    const doubleClick = clicks === 2;
    const from = docsStart;
    const to = { x: event.clientX, y: event.clientY };
    void scheduler.postTask(() => (from ? checkDocs(from, to, doubleClick) : check(false, doubleClick)), { priority: 'user-blocking' });
  }, true);
  document.addEventListener('keyup', (event) => {
    const editing = event.target instanceof HTMLElement && event.target.isContentEditable;
    if (!event.shiftKey || isOurs(event) || editing || !event.key.startsWith('Arrow')) return;
    clearTimeout(keyTimer);
    keyTimer = window.setTimeout(() => void check(true), KEYBOARD_PAUSE);
  }, true);
  document.addEventListener('keydown', onEscape, true);
}

/** Below the selection when there is room, otherwise above. It grows away from the selection, so it never covers it. */
function place(host: HTMLElement, card: HTMLElement, rect: DOMRect) {
  const { innerWidth, innerHeight } = window;
  const width = Math.min(WIDTH, innerWidth - MARGIN * 2);
  const below = innerHeight - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  const goesBelow = below >= 340 || below >= above;
  const set = (name: string, value: number) => host.style.setProperty(name, `${Math.round(value)}px`, 'important');
  set('width', width);
  set('left', Math.min(Math.max(MARGIN, rect.left), innerWidth - width - MARGIN));
  if (goesBelow) set('top', Math.max(MARGIN, rect.bottom + GAP));
  else set('bottom', Math.max(MARGIN, innerHeight - rect.top + GAP));
  card.style.maxHeight = `${Math.max(180, Math.min(560, goesBelow ? below : above))}px`;
}
