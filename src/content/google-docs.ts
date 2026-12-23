// Google Docs paints its text on a canvas, so the page has no selection to read. It does hand over the selected text when
// something asks for a copy, and that can be asked for without touching the clipboard. In the same way it takes made-up arrow
// keys and pastes for real ones. This is not an official interface: `npm run e2e -- --google-docs` shows whether it still works.
import { changedStretch } from '../diff';
import type { Query, Replace } from '../types';
import { readAlone, SENTENCE_END } from './selection';
import { ask, mend, trimmed } from './typing';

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

/** The last text that was selected with the pointer, and how far the document was scrolled then. */
let pointed: { text: string; rect: DOMRect; scroll: number } | undefined;
const scrolled = () => document.querySelector(EDITOR)?.scrollTop ?? 0;

/** The Japanese that was just selected by moving the pointer from one point to another, and where it is. */
export function readDocsSelection(from: Point, to: Point, doubleClick: boolean): { query: Query; rect: DOMRect; replace?: Replace } | null {
  const selected = copied();
  const query = selected && readAlone(selected.text);
  // Docs treats every Japanese character as a word of its own. One kanji is worth a card, half a verb ending is not.
  if (!query || (doubleClick && /^[\p{Script=Hiragana}\p{Script=Katakana}ー]$/u.test(query.text))) return null;
  if (editable()) query.mine = true;
  const top = Math.min(from.y, to.y) - HALF_LINE;
  const bottom = Math.max(from.y, to.y) + HALF_LINE;
  const left = Math.min(from.x, to.x);
  const rect = new DOMRect(left, top, Math.abs(from.x - to.x), bottom - top);
  pointed = { text: selected.text, rect, scroll: scrolled() };
  return { query, rect, replace: selected.objects ? undefined : replacing(selected.text) };
}

/** Without `replace` when there is a picture or a table in the text, which would be lost. */
export interface TypedInDocs { query: Query; rect: DOMRect; replace?: Replace }

/**
 * The sentence at the caret, or the selected text if there is any. Only where the caret is when Docs does not hand over the text.
 * There is no waiting in here: while the paragraph is selected, a letter the learner types would replace it.
 */
export async function typedInDocs(): Promise<TypedInDocs | { rect: DOMRect } | null> {
  const keyboard = docsKeyboard();
  // The keyboard can also be in the title, a comment or a search box.
  if (!keyboard || document.activeElement !== keyboard.defaultView?.frameElement) return null;
  const selected = copied();
  const rect = (selected && pointedAt(selected.text)) ?? caret() ?? (selected || editable() ? middle() : null);
  if (!rect) return null;
  const text = selected ? selected.text : sentenceAtCaret();
  if (text === null) return { rect };
  const query = readAlone(text);
  return query && { query: { ...query, mine: true, check: true }, rect, replace: selected?.objects ? undefined : replacing(text) };
}

/** Documents that are only for reading have none of these. Without any menu there is no telling, and most documents people have open are their own. */
function editable(): boolean {
  const shown = (id: string) => { const e = document.getElementById(id); return e !== null && getComputedStyle(e).display !== 'none'; };
  return !shown('docs-file-menu') || ['docs-insert-menu', 'docs-format-menu', 'docs-toolbar'].some(shown);
}

/** Where the caret is. Other people in the document have a caret too, but theirs does not blink. */
function caret(): DOMRect | null {
  const own = document.querySelector('.docs-text-ui-cursor-blink .kix-cursor-caret') ?? document.querySelector('.kix-cursor-caret');
  const rect = own?.getBoundingClientRect();
  return rect?.height ? rect : null;
}

function pointedAt(text: string): DOMRect | null {
  if (pointed?.text !== text) return null;
  const { rect, scroll } = pointed;
  return new DOMRect(rect.x, rect.y + scroll - scrolled(), rect.width, rect.height);
}

function middle(): DOMRect {
  const box = (document.querySelector(EDITOR) ?? document.documentElement).getBoundingClientRect();
  return new DOMRect(box.x + box.width / 2, box.y + box.height / 3, 0, 0);
}

interface Copied {
  /** With a line break between paragraphs, but not before the first and after the last. */
  text: string;
  /** The selection starts or ends with the end of a line. */
  opens: boolean;
  closes: boolean;
  /** There is something in it that is not text. */
  objects: boolean;
  /** Nothing but text in one paragraph, so plain text can take its place. */
  plain: boolean;
  /** Parts of it look different. */
  mixed: boolean;
}

/** What is selected in the document. Null when nothing is, or when Docs does not tell. */
function copied(): Copied | null {
  const keyboard = docsKeyboard();
  if (!keyboard) return null;
  const clipboardData = new DataTransfer();
  typingTarget(keyboard).dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
  const plain = clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
  const html = clipboardData.getData('text/html');
  if (!plain && !html) return null;
  // The HTML version keeps list markers out of the text.
  const body = parsed(html);
  const looks = new Set([...body?.querySelectorAll('span') ?? []].filter((s) => s.textContent).map((s) => s.style.cssText + (s.closest('a')?.href ?? '')));
  const objects = Boolean(body?.querySelector('img, table, hr'));
  for (const block of body?.querySelectorAll(BLOCKS) ?? []) block.before('\n');
  const text = tidy(body?.textContent ?? plain);
  return { text, opens: plain.startsWith('\n'), closes: plain.endsWith('\n'), objects, plain: !objects && !text.includes('\n'), mixed: looks.size > 1 };
}

/** A parsed document is inert: it runs and loads nothing. An error must not get out of here, because the selection still has to be undone after reading it. */
function parsed(html: string): HTMLElement | null {
  try { return html ? new DOMParser().parseFromString(html, 'text/html').body : null; } catch { return null; }
}

/** Docs writes a space at an edge as one that does not break. */
const tidy = (text: string) => text.replaceAll('\u00a0', ' ').replace(/\n+/g, '\n').replace(/^\n|\n$/g, '');

const KEYS = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, z: 90 };
type Key = keyof typeof KEYS;
const isMac = /Mac/.test(navigator.userAgent);
const SHIFT = { shiftKey: true };
/** With the up and down arrows: to the start and the end of the paragraph. */
const PARAGRAPH = { shiftKey: true, altKey: isMac, ctrlKey: !isMac };
const COMMAND = { metaKey: isMac, ctrlKey: !isMac };

/** Presses a key in the document. Docs has acted on it by the time this returns. */
function press(key: Key, modifiers: KeyboardEventInit = {}, times = 1) {
  const keyboard = docsKeyboard();
  if (!keyboard) return;
  const target = typingTarget(keyboard);
  const init = { key, code: key === 'z' ? 'KeyZ' : key, keyCode: KEYS[key], which: KEYS[key], bubbles: true, cancelable: true, ...modifiers };
  for (let n = 0; n < times; n++) target.dispatchEvent(new KeyboardEvent('keydown', init));
}

/** How many times an arrow key has to be pressed to get past a text. */
const steps = (text: string) => [...new Intl.Segmenter('ja').segment(text)].length;

/** What is next to the caret. Shift with the other arrow undoes this exactly, also when it took in more than a letter, as at the edge of a table cell. */
function nextTo(arrow: Key, other: Key): Copied | null {
  press(arrow, SHIFT);
  const seen = copied();
  if (seen) press(other, SHIFT);
  return seen;
}

/** The paragraph up to the caret, or from there. An arrow puts the caret back, but it would move the caret if nothing was selected. */
function paragraph(arrow: Key, back: Key): Copied | null {
  press(arrow, PARAGRAPH);
  const seen = copied();
  if (seen) press(back);
  if (seen && copied()) press(back);
  return seen;
}

/** Whether Docs takes these keys and hands over what they select. Back one letter and forth again leaves the caret alone, whatever the answer. */
function answers(): boolean {
  press('ArrowLeft', SHIFT);
  const letter = copied();
  press('ArrowRight', SHIFT);
  // At the start of the document there was no way back, so now the first letter is selected.
  const first = copied();
  if (first) press('ArrowLeft', SHIFT);
  return Boolean(letter ?? first);
}

/** From the start of the line to the caret. At the start of a paragraph the key takes in the paragraph before it, which does not count. */
function textBefore(): string {
  const letter = nextTo('ArrowLeft', 'ArrowRight');
  const all = letter?.plain ? paragraph('ArrowUp', 'ArrowRight') : null;
  if (!letter || !all || all.closes || !all.text.endsWith(letter.text)) return '';
  return all.text.split('\n').at(-1)!;
}

/** From the caret to the end of the line. */
function textAfter(): string {
  const letter = nextTo('ArrowRight', 'ArrowLeft');
  const all = letter?.plain ? paragraph('ArrowDown', 'ArrowLeft') : null;
  if (!letter || !all || all.opens || !all.text.startsWith(letter.text)) return '';
  return all.text.split('\n')[0];
}

const END = `${SENTENCE_END.source}+[」』）)”"]*`;
const NOT_END = `(?:(?!${SENTENCE_END.source}).)`;
const SENTENCES = new RegExp(`${NOT_END}+(?:${END})?`, 'g');
const REST = new RegExp(`^${NOT_END}*(?:${END})?`);
const FINISHED = new RegExp(`${END}$`);

/** The sentence the caret is in, or right behind. Null when Docs does not hand it over. */
function sentenceAtCaret(): string | null {
  if (!answers()) return null;
  const said = textBefore().match(SENTENCES)?.findLast((s) => s.trim()) ?? '';
  return (FINISHED.test(said) ? said : said + REST.exec(textAfter())![0]).trim();
}

/** Selects a text in the line the caret is in: the one at the caret, or else the only one. When that does not work the caret stays where it is. */
function find(text: string, onlyAtCaret = false): boolean {
  if (!text || !answers()) return false;
  const before = textBefore();
  const line = before + textAfter();
  const start = placeOf(text, line, before.length, onlyAtCaret);
  if (start < 0) return false;
  const end = start + text.length;
  const forward = end >= before.length;
  const away = steps(forward ? line.slice(before.length, end) : line.slice(end, before.length));
  press(forward ? 'ArrowRight' : 'ArrowLeft', {}, away);
  press('ArrowLeft', SHIFT, steps(text));
  if (isSelected(text)) return true;
  if (copied()) press('ArrowRight');
  press(forward ? 'ArrowLeft' : 'ArrowRight', {}, away);
  return false;
}

function placeOf(text: string, line: string, caret: number, onlyAtCaret: boolean): number {
  if (line.slice(0, caret).endsWith(text)) return caret - text.length;
  const here = line.lastIndexOf(text, caret);
  if (here >= 0 && here + text.length >= caret) return here;
  const first = line.indexOf(text);
  return onlyAtCaret || first !== line.lastIndexOf(text) ? -1 : first;
}

/** Whether exactly this is selected, without the end of the paragraph. */
function isSelected(text: string): boolean {
  const now = copied();
  return now !== null && now.text === text && !now.opens && !now.closes;
}

/** Puts the caret before the first letter that is selected. The end of the paragraph before it can be selected too. */
function toStart() {
  const opens = copied()?.opens;
  press('ArrowLeft');
  if (opens) press('ArrowRight');
}

/** The same for a text of several paragraphs. A copy of those does not tell whether the end of the last one is selected, so the keys are counted. */
function selectParagraphs(text: string): boolean {
  if (copied()?.text !== text) return false;
  toStart();
  press('ArrowRight', SHIFT, steps(text));
  return copied()?.text === text;
}

/** Selects a text again from where the selection starts. False when there is something in it that is not text, which takes a few steps more. */
function selectFromStart(text: string): boolean {
  toStart();
  press('ArrowRight', SHIFT, steps(text));
  if (isSelected(text)) return true;
  for (let more = 0; more < 5 && !isSelected(text); more++) press('ArrowRight', SHIFT);
  return false;
}

/** Makes sure that exactly the original is selected before anything is put in its place. */
function selectAgain(original: string): boolean {
  const now = copied();
  if (!now) return find(original);
  // A triple click also takes the end of the paragraph. Without it the next paragraph would move up.
  return now.text === original && (now.closes || now.opens) ? selectFromStart(original) : isSelected(original);
}

/** Puts a correction in the place of the original, or on the clipboard when Docs does not take it. */
const replacing = (original: string): Replace => async (fixed) => {
  focusDocs();
  const wanted = mended(original, fixed.trim());
  if (!original.includes('\n') && !wanted.includes('\n') && selectAgain(original) && await overwrite(original, wanted)) return 'replaced';
  // Pasting over the end of a paragraph would join it with the next one.
  const ready = original.includes('\n') ? selectParagraphs(original) : isSelected(original);
  // What is still selected would be gone with the next key.
  if (!ready && copied()) press('ArrowRight');
  // Chrome lets a page write to the clipboard for a few seconds after a click, which is much longer than this took.
  return navigator.clipboard.writeText(wanted).then(() => (ready ? 'ready' as const : 'copied' as const), () => 'failed' as const);
};

/** The question about a text leaves out its spaces and line breaks, so the answer does too. */
function mended(original: string, fixed: string): string {
  const own = trimmed(original, [0, original.length]);
  const asked = own && ask(original, own, own);
  return asked ? original.slice(0, own[0]) + mend(original, asked.at, asked.query.text, fixed) + original.slice(own[1]) : fixed;
}

/** The part of a text that changes, and what is around it. */
interface Stretch { before: string; from: string; to: string; after: string }

/** The original is selected before this, and again after it when it did not work. When it did, the caret is behind the new text. */
async function overwrite(original: string, wanted: string): Promise<boolean> {
  let part: Stretch = { before: '', from: original, to: wanted, after: '' };
  // Plain text takes on the look of what it replaces, so only a text of many looks has something to lose.
  if (copied()?.mixed) {
    part = stretch(original, wanted) ?? part;
    if (!selectFromStart(original)) return false;
    press('ArrowLeft');
    press('ArrowRight', {}, steps(part.before));
    press('ArrowRight', SHIFT, steps(part.from));
  }
  if (isSelected(part.from) && await paste(part)) { press('ArrowRight', {}, steps(part.after)); return true; }
  if (isSelected(part.from)) {
    press('ArrowLeft');
    press('ArrowLeft', {}, steps(part.before));
    press('ArrowRight', SHIFT, steps(original));
  } else if (!copied() && !find(original, true)) {
    // The old text is gone and the new text is not there. Only this paste can have done that, so it is taken back.
    press('z', COMMAND);
    if (!isSelected(original)) { if (copied()) press('ArrowRight'); find(original, true); }
  }
  return false;
}

/** It always has a letter to select and a letter to paste, because only that can be checked. */
function stretch(original: string, wanted: string): Stretch | null {
  const change = changedStretch(original, wanted);
  if (!change) return null;
  let { start, end, text } = change;
  if (start === end || !text) {
    const last = [...original.slice(0, start)].at(-1);
    const next = [...original.slice(end)][0] ?? '';
    if (last) { start -= last.length; text = last + text; } else { end += next.length; text += next; }
  }
  return { before: original.slice(0, start), from: original.slice(start, end), to: text, after: original.slice(end) };
}

/** Docs gets this long to put in what is pasted, and is asked this often whether it has. */
const PATIENCE = 300;
const MOMENT = 25;

/** Pastes over what is selected. False when it did not arrive. */
async function paste({ before, to }: Stretch): Promise<boolean> {
  const keyboard = docsKeyboard();
  if (!keyboard) return false;
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', to);
  typingTarget(keyboard).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  for (let waited = 0; ; waited += MOMENT) {
    // As long as something is selected, it is the old text.
    if (!copied() && isBeforeCaret(before + to)) return true;
    if (waited >= PATIENCE) return false;
    await new Promise((resolve) => setTimeout(resolve, MOMENT));
  }
}

function isBeforeCaret(text: string): boolean {
  press('ArrowLeft', SHIFT, steps(text));
  const seen = copied();
  if (seen) press('ArrowRight');
  return seen?.text === text;
}
