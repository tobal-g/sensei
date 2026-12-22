// Google Docs paints its text on a canvas, so the page has no selection to read. It does hand over the selected text when
// something asks for a copy, and that can be asked for without touching the clipboard. This is not an official interface:
// `npm run e2e -- --google-docs` shows whether it still works.
import type { Query } from '../types';
import { readAlone } from './selection';

const EDITOR = '.kix-appview-editor';
const KEYBOARD_FRAME = 'iframe.docs-texteventtarget-iframe';
/** The pointer is about halfway up the line it is on. */
const HALF_LINE = 14;
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, tr, br';

export interface Point { x: number; y: number }

const isGoogleDocs = location.hostname === 'docs.google.com' && location.pathname.startsWith('/document/');

/** Whether an event happened on the text of a Google Doc. */
export const onDocsText = (event: Event) => isGoogleDocs && event.target instanceof Element && event.target.closest(EDITOR) !== null;

/** Docs sends all typing to a hidden frame, which has its own events. */
export const docsKeyboard = (): Document | null => (isGoogleDocs && document.querySelector<HTMLIFrameElement>(KEYBOARD_FRAME)?.contentDocument) || null;

const typingTarget = (keyboard: Document) => keyboard.querySelector<HTMLElement>('[contenteditable="true"]') ?? keyboard.body;

/** Lets the learner go on typing in the document after a card that had the focus is closed. */
export function focusDocs() {
  const keyboard = docsKeyboard();
  if (keyboard) typingTarget(keyboard).focus({ preventScroll: true });
}

/** The Japanese that was just selected by moving the pointer from one point to another, and where it is. */
export function readDocsSelection(from: Point, to: Point, doubleClick: boolean): { query: Query; rect: DOMRect } | null {
  const query = readAlone(copiedText());
  // Docs treats every Japanese character as a word of its own. One kanji is worth a card, half a verb ending is not.
  if (!query || (doubleClick && /^[\p{Script=Hiragana}\p{Script=Katakana}ー]$/u.test(query.text))) return null;
  const top = Math.min(from.y, to.y) - HALF_LINE;
  const bottom = Math.max(from.y, to.y) + HALF_LINE;
  const left = Math.min(from.x, to.x);
  return { query, rect: new DOMRect(left, top, Math.abs(from.x - to.x), bottom - top) };
}

function copiedText(): string {
  const keyboard = docsKeyboard();
  if (!keyboard) return '';
  const clipboardData = new DataTransfer();
  typingTarget(keyboard).dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
  const html = clipboardData.getData('text/html');
  if (!html) return clipboardData.getData('text/plain');
  // The HTML version keeps list markers out of the text. A parsed document is inert: it runs and loads nothing.
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const block of body.querySelectorAll(BLOCKS)) block.before(' ');
  return body.textContent ?? '';
}
