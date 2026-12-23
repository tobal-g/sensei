import type { Request } from '../messages';
import type { LookupReply, Query, Replace } from '../types';
import { CardView } from '../ui/card-view';
import css from '../ui/card.css';
import frame from './frame.css';
import { docsKeyboard, focusDocs, onDocsText, readDocsSelection, typedInDocs, type Point } from './google-docs';
import { isTyping, tapListener } from './scan-key';
import { readPictures, type Cards } from './scanner';
import { readSelection } from './selection';
import { readTyped, type Typed } from './typing';

const WIDTH = 372;
const GAP = 10;
const MARGIN = 8;
/** The AI starts only when the selection has stayed the same this long. */
const SETTLE = 400;
const KEYBOARD_PAUSE = 300;
const WARM_EVERY = 20_000;
const NOTE_TIME = 4000;
const isDocs = location.hostname === 'docs.google.com';
/** How often to look for the frame that Google Docs types in. It is made after the page, and can get the keyboard without a click. */
const FIND_DOCS_KEYBOARD = 1000;
/** This script runs in that frame too, but the page around it hears its keys. */
const isDocsKeyboard = window.frameElement?.classList.contains('docs-texteventtarget-iframe') ?? false;

/** Where a card belongs. */
export interface Spot {
  rect: DOMRect;
  /** Stay clear of all of this when there is room to its left or right. */
  beside?: DOMRect;
  /** The text as it is on the page, when the card is about another spelling of it. */
  printed?: string;
  /** Puts a correction in the place of the text. */
  replace?: Replace;
  /** They pressed the key to have this text checked. */
  asked?: boolean;
  /** The text in the field they are typing in. */
  typed?: Typed;
}

/** Shows a card whenever Japanese text is selected on this page, or checked while it is being written. */
export function lookUpOnSelect() {
  let host: HTMLElement | undefined;
  let view: CardView | undefined;
  let spot: Spot | undefined;
  let note: HTMLElement | undefined;
  let noteTimer: number | undefined;
  let shown = '';
  let latest = 0;
  let warmed = 0;
  let keyTimer: number | undefined;
  /** Where the pointer went down on the text of a Google Doc. */
  let docsStart: Point | undefined;
  /** Everything the pointer went down on. */
  let pressed: EventTarget[] = [];

  // After an update the old script stays in open tabs, cut off from the extension.
  const connected = () => Boolean(chrome.runtime?.id);
  const isOurs = (event: Event) => host !== undefined && event.composedPath().includes(host);
  /** Text in pictures has its own way of being selected. */
  const isScanned = (event: Event) => event.target instanceof Element && event.target.localName === 'sensei-scan';

  /** `replaced` when another card takes its place at once. */
  function close(replaced = false) {
    latest++;
    const focused = host !== undefined && document.activeElement === host;
    const typed = spot?.typed;
    view?.destroy();
    host?.remove();
    host = view = spot = undefined;
    shown = '';
    dropNote();
    if (focused) { focusDocs(); typed?.focus(); }
    if (!replaced) cards.onClose?.();
  }

  async function check(fromKeyboard: boolean, doubleClick = false) {
    if (!connected()) return;
    const typed = readTyped(false);
    const selection = document.getSelection();
    const read = typed ?? (selection && readSelection(selection));
    if (!read) {
      // Clicking elsewhere closes the card, unless that would throw away a chat in progress.
      if (selection?.isCollapsed && !fromKeyboard && !view?.chatting) close();
      return;
    }
    // A button above a field leaves the text in it selected.
    if (typed && !fromKeyboard && !typed.isIn(pressed)) return;
    if (doubleClick) read.query.whole = true;
    const id = typed?.id ?? JSON.stringify(read.query);
    if (id === shown) return;
    await open(read.query, (reply) => (typed ? spotOf(typed, reply) : read), id);
  }

  const spotOf = (typed: Typed, reply: LookupReply): Spot => ({ rect: typed.rect, replace: typed.replacing(reply.card.text), typed });

  /** Checks the sentence the caret is in, or what is selected. Asking again closes the card. */
  async function checkTyped() {
    const typed = connected() ? readTyped(true) : null;
    if (!typed) return;
    if (typed.id === shown) close();
    else await open(typed.query, (reply) => ({ ...spotOf(typed, reply), asked: true }), typed.id);
  }

  async function checkTypedInDocs() {
    if (!connected()) return;
    const turn = ++latest;
    if (await chrome.runtime.sendMessage<Request, boolean>({ to: 'background', type: 'is-off' }).catch(() => true) || turn !== latest) return;
    const typed = await typedInDocs().catch(() => null);
    if (turn !== latest || !typed) return;
    if (!('query' in typed)) { say('Select the sentence to check it here.', typed.rect); return; }
    const id = JSON.stringify(typed.query);
    if (id === shown) close();
    else await open(typed.query, () => ({ rect: typed.rect, replace: typed.replace, asked: true }), id);
  }

  async function checkDocs(from: Point, to: Point, doubleClick: boolean) {
    if (!connected()) return;
    const read = readDocsSelection(from, to, doubleClick);
    if (read) await open(read.query, () => read);
    else if (!view?.chatting) close();
  }

  async function open(query: Query, spotFor: (reply: LookupReply) => Spot, id = ''): Promise<LookupReply | null> {
    const turn = ++latest;
    const reply = await chrome.runtime.sendMessage<Request, LookupReply | null>({ to: 'background', type: 'lookup', query }).catch(() => null);
    if (turn !== latest) return null;
    close(reply !== null);
    if (reply) { shown = id; show(query, reply, spotFor(reply)); }
    return reply;
  }

  function show(query: Query, reply: LookupReply, at: Spot) {
    spot = at;
    view = new CardView(query, reply, { settle: SETTLE, onClose: () => close(), printed: at.printed, replace: at.replace, asked: at.asked });
    const layer = layerWith('sensei-card', view.element);
    host = layer.host;
    // Keys typed in the chat are not shortcuts for the page.
    for (const type of ['keydown', 'keyup', 'keypress'] as const) layer.shadow.addEventListener(type, (event) => {
      if (type === 'keydown' && (event as KeyboardEvent).key === 'Escape' && !(event as KeyboardEvent).isComposing) close();
      event.stopPropagation();
    });
    put(host, view.element, at);
  }

  /** One line in the place of a card, until the next key or click. */
  function say(text: string, rect: DOMRect) {
    close();
    const line = document.createElement('p');
    line.className = 'card';
    line.style.cssText = 'width: fit-content; margin: 0; padding: 8px 12px;';
    line.setAttribute('role', 'status');
    line.textContent = text;
    note = layerWith('sensei-note', line).host;
    note.style.setProperty('pointer-events', 'none', 'important');
    put(note, line, { rect });
    noteTimer = window.setTimeout(dropNote, NOTE_TIME);
  }
  function dropNote() {
    clearTimeout(noteTimer);
    note?.remove();
    note = undefined;
  }

  function warm() {
    if (!connected() || Date.now() - warmed < WARM_EVERY) return;
    warmed = Date.now();
    void chrome.runtime.sendMessage<Request>({ to: 'background', type: 'warm' }).catch(() => {});
  }
  document.addEventListener('selectstart', warm);
  const onKey = (event: KeyboardEvent) => {
    dropNote();
    // While a word is being composed, Escape is for the Japanese keyboard.
    if (event.key !== 'Escape' || !view || event.isComposing) return;
    // Escape can also close what they are writing in, such as a reply.
    if (spot?.typed) { event.preventDefault(); event.stopImmediatePropagation(); }
    close();
  };
  document.addEventListener('pointerdown', (event) => {
    dropNote();
    pressed = event.composedPath();
    docsStart = event.button === 0 && onDocsText(event) ? { x: event.clientX, y: event.clientY } : undefined;
    if (!docsStart) return;
    warm();
    hearDocs();
  }, true);
  // Pointer events do not count clicks, mouse events do.
  let clicks = 0;
  document.addEventListener('mousedown', (event) => { clicks = event.detail; }, true);
  document.addEventListener('pointerup', (event) => {
    if (event.button !== 0 || isOurs(event) || isScanned(event)) return;
    // The selection settles just after the pointer is released. Chrome can hold back an ordinary timer for 50 ms here.
    const doubleClick = clicks === 2;
    const from = docsStart;
    const to = { x: event.clientX, y: event.clientY };
    void scheduler.postTask(() => (from ? checkDocs(from, to, doubleClick) : check(false, doubleClick)), { priority: 'user-blocking' });
  }, true);
  document.addEventListener('keyup', (event) => {
    if (!event.shiftKey || isOurs(event) || isTyping(event) || !event.key.startsWith('Arrow')) return;
    clearTimeout(keyTimer);
    keyTimer = window.setTimeout(() => void check(true), KEYBOARD_PAUSE);
  }, true);
  document.addEventListener('keydown', onKey, true);

  /** Once the text has changed, the card is about an old sentence. Some editors only tell by the key. */
  const onTyped = (event: Event) => { if (spot?.typed && !view?.chatting && !isOurs(event) && !spot.typed.isThere) close(); };
  document.addEventListener('input', onTyped, true);
  document.addEventListener('keyup', onTyped, true);
  if (!isDocsKeyboard) tapListener((event) => isTyping(event) && !isOurs(event), () => void checkTyped())(window);

  /** Docs does not say what its text is now, so any change closes a card about their own text. */
  const onDocsKey = (event: KeyboardEvent) => { if (event.isTrusted && spot?.replace && !view?.chatting && changesText(event)) close(); };
  const hearDocsTap = tapListener(() => true, () => void checkTypedInDocs());
  function hearDocs() {
    const keyboard = connected() && docsKeyboard()?.defaultView;
    if (!keyboard) return;
    keyboard.addEventListener('keydown', onKey, true);
    keyboard.addEventListener('keydown', onDocsKey, true);
    hearDocsTap(keyboard);
  }
  if (isDocs) { hearDocs(); setInterval(hearDocs, FIND_DOCS_KEYBOARD); }

  const cards: Cards = { get isOpen() { return view !== undefined; }, isOurs, close, open };
  readPictures(cards);
}

const changesText = ({ key, metaKey, ctrlKey }: KeyboardEvent) => (metaKey || ctrlKey ? /^[vxyz]$/i.test(key) : key.length === 1 || /^(Enter|Backspace|Delete|Process)$/.test(key));

/** An element of our own, which the page's styles do not reach. */
function layerWith(name: string, content: HTMLElement) {
  const host = document.createElement(name);
  // The page's own styles must not reach the outer element either.
  host.style.cssText = 'all: initial !important; position: fixed !important; inset: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; overflow: visible !important; z-index: 2147483647 !important;';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = css + frame;
  shadow.append(style, content);
  return { host, shadow };
}

function put(host: HTMLElement, content: HTMLElement, spot: Spot) {
  document.documentElement.append(host);
  place(host, content, spot);
  // The top layer keeps it above dialogs and menus.
  if ('popover' in host) { host.popover = 'manual'; host.showPopover(); }
}

/** Below the selection when there is room, otherwise above. It grows away from the selection, so it never covers it. */
function place(host: HTMLElement, card: HTMLElement, { rect, beside }: Spot) {
  const { innerWidth, innerHeight } = window;
  const width = Math.min(WIDTH, innerWidth - MARGIN * 2);
  const set = (name: string, value: number) => host.style.setProperty(name, `${Math.round(value)}px`, 'important');
  set('width', width);

  const right = beside && innerWidth - beside.right - GAP - MARGIN >= width;
  if (beside && (right || beside.left - GAP - MARGIN >= width)) {
    const top = Math.max(MARGIN, Math.min(rect.top, innerHeight - ROOM));
    set('left', right ? beside.right + GAP : beside.left - GAP - width);
    set('top', top);
    card.style.maxHeight = `${Math.max(180, Math.min(TALLEST, innerHeight - top - MARGIN))}px`;
    return;
  }
  const below = innerHeight - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  const goesBelow = below >= ROOM || below >= above;
  set('left', Math.min(Math.max(MARGIN, rect.left), innerWidth - width - MARGIN));
  if (goesBelow) set('top', Math.max(MARGIN, rect.bottom + GAP));
  else set('bottom', Math.max(MARGIN, innerHeight - rect.top + GAP));
  card.style.maxHeight = `${Math.max(180, Math.min(TALLEST, goesBelow ? below : above))}px`;
}
/** Enough height for most cards. */
const ROOM = 340;
const TALLEST = 560;
