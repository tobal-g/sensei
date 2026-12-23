// What the learner writes in text fields and editors: reading the sentence at the caret, and putting a better one in its place.
import { changedStretch, changes, edits } from '../diff';
import { MAX_SELECTION, type Query, type Replace, type Replaced } from '../types';
import { JAPANESE, REACH, SENTENCE_END, blockFinder, isChinese, readable, squeeze } from './selection';

/** From and up to, but not including, counted in characters of everything in the field. */
export type Stretch = [start: number, end: number];

// Finding and mending text. Nothing in this part touches the page.

/** The end of a sentence: all of its marks, and the quotes and brackets they close. */
const ENDING = new RegExp(`(?:${SENTENCE_END.source})+[」』）)】”’]*`, 'g');
const WORDS = /[\p{L}\p{N}]/u;

/** The sentence the caret is in. Before the first word of a sentence, that is still the one before it on the same line. */
export function sentenceAt(all: string, caret: number): Stretch | null {
  const line = all.slice(0, caret).lastIndexOf('\n') + 1;
  const text = all.slice(line).split('\n', 1)[0];
  const ends = [...text.matchAll(ENDING)].map((m) => line + m.index + m[0].length);
  let found: Stretch | null = null;
  let start = line;
  for (const end of [...ends, line + text.length]) {
    // Emoji and spaces between sentences are not a sentence.
    if (WORDS.test(all.slice(start, end))) {
      if (found && !WORDS.test(all.slice(start, caret))) break;
      found = [start, end];
    }
    start = end;
  }
  return found && trimmed(all, found);
}

/** A stretch without the spaces and line breaks at its ends. */
export function trimmed(all: string, [start, end]: Stretch): Stretch | null {
  while (start < end && /\s/.test(all[start])) start++;
  while (start < end && /\s/.test(all[end - 1])) end--;
  return start < end ? [start, end] : null;
}

/** A stretch with the rest of the sentences it begins and ends in. */
export function wholeSentences(all: string, [start, end]: Stretch): Stretch {
  const ends = (n: number) => all[n] === '\n' || SENTENCE_END.test(all[n]);
  let from = start;
  while (from > Math.max(0, start - REACH) && !ends(from - 1)) from--;
  let to = end;
  if (!ends(end - 1)) {
    while (to < Math.min(all.length, end + REACH) && !ends(to)) to++;
    while (to < all.length && SENTENCE_END.test(all[to])) to++;
  }
  return [from, to];
}

/** What to ask about a stretch of a text, and where each character of its sentence is in that text. */
export function ask(all: string, [start, end]: Stretch, [from, to]: Stretch): { query: Query; at: number[] } | null {
  const sentence = squeeze(all.slice(from, to));
  const at: number[] = [];
  // Squeezing only leaves out white space, and makes one space of what it keeps.
  for (let n = from; n < to && at.length < sentence.length; n++) if (!/\s/.test(all[n]) || sentence[at.length] === ' ') at.push(n);
  const offset = at.findIndex((n) => n >= start);
  const text = sentence.slice(offset, at.findLastIndex((n) => n < end) + 1);
  if (offset < 0 || text.length > MAX_SELECTION || !JAPANESE.test(text)) return null;
  return { query: { text, sentence, offset }, at };
}

/** The original with the changes that make `fixed` out of `text`. The spaces and line breaks that `text` leaves out stay where they were. */
export function mend(all: string, at: number[], text: string, fixed: string): string {
  let made = '';
  let next = 0;
  /** What stands between the last character and the next one. */
  let gap = '';
  let last = '';
  for (const { kind, text: run } of changes(text, fixed)) {
    if (kind === 'in') {
      // At a line break, a mark belongs to the line above it, and so does what takes the place of words there. Other words begin the line below.
      const above = last === 'out' || !gap.includes('\n') || /\p{P}$/u.test(run);
      made += above ? run + gap : gap + run;
      gap = '';
    } else {
      // The space before a word in another language is only there because of that word.
      if (!(kind === 'out' && /^[\w]/.test(run) && /^ +$/.test(gap))) made += gap;
      gap = '';
      for (const end = next + run.length; next < end; next++) {
        const between = next + 1 < at.length ? all.slice(at[next] + 1, at[next + 1]) : '';
        if (kind === 'same') { made += gap + all[at[next]]; gap = between; } else if (between.includes('\n')) gap += between;
      }
    }
    last = kind;
  }
  return made + gap;
}

/** Where a text is, when it may have moved. Null when it is gone, or when it could be any of several. */
export function find(all: string, part: string, start: number): number | null {
  if (all.startsWith(part, start)) return start;
  const first = all.indexOf(part);
  return first >= 0 && all.indexOf(part, first + 1) < 0 ? first : null;
}

// Fields

/** A text field, or an editor such as the one for a mail. */
interface Field {
  readonly element: HTMLElement;
  /** Whether they can change what is in it. */
  readonly isOwn: boolean;
  /** Everything in it. Every line break is \n, also where an editor makes one with a new element. */
  text(): string;
  /** The same number twice when it is only a caret. Null when it is not in the field. */
  selection(): Stretch | null;
  /** Gives it the keyboard too. */
  select(stretch: Stretch): void;
  /** The selection, as events about typing give it. Text fields leave it out. */
  targets(): StaticRange[];
  /** The last line of a stretch, on the screen. */
  rect(stretch: Stretch): DOMRect;
  /** Whether a line break can be typed like any other character. */
  readonly takesLines: boolean;
  /** Whether all of a stretch looks the same, so nothing is lost when it is typed anew. */
  isEven(stretch: Stretch): boolean;
  /** Whether typing over a stretch takes away nothing but words. */
  isText(stretch: Stretch): boolean;
}

/** A password that is shown is in an ordinary field. */
const isPassword = ({ autocomplete, name, id }: HTMLInputElement) => /passw(or)?d/i.test(`${autocomplete} ${name} ${id}`);

/** The field with the keyboard. Passwords, addresses and numbers are never read. */
function currentField(): Field | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (element instanceof HTMLTextAreaElement) return textField(element);
  if (element instanceof HTMLInputElement) return /^(text|search)$/.test(element.type) && !isPassword(element) ? textField(element) : null;
  if (!(element instanceof HTMLElement) || !element.isContentEditable) return null;
  while (element.parentElement?.isContentEditable) element = element.parentElement;
  return editor(element as HTMLElement);
}

function textField(element: HTMLTextAreaElement | HTMLInputElement): Field {
  return {
    element,
    isOwn: !element.readOnly && !element.disabled,
    text: () => element.value,
    selection: () => [element.selectionStart ?? 0, element.selectionEnd ?? 0],
    select([start, end]) { element.focus({ preventScroll: true }); element.setSelectionRange(start, end); },
    targets: () => [],
    rect: (stretch) => rectInField(element, stretch),
    takesLines: true,
    isEven: () => true,
    isText: () => true,
  };
}

/** What decides where each character of a text field goes. */
const LAYOUT = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-feature-settings', 'letter-spacing', 'word-spacing', 'line-height', 'text-indent', 'text-transform', 'text-align',
  'direction', 'writing-mode', 'tab-size', 'word-break', 'line-break', 'overflow-wrap', 'white-space', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'];

/** A text field does not say where its text is, so the same text is laid out once more in a hidden element in the same place. */
function rectInField(element: HTMLTextAreaElement | HTMLInputElement, [start, end]: Stretch): DOMRect {
  const field = element.getBoundingClientRect();
  const isLine = element instanceof HTMLInputElement;
  const style = getComputedStyle(element);
  const [top, right, left] = [style.borderTopWidth, style.borderRightWidth, style.borderLeftWidth].map(parseFloat);
  // Only a text area can have a scroll bar, and only there does the client width include the padding.
  const box = { left: field.left + left - element.scrollLeft, top: field.top + top - element.scrollTop, width: isLine ? element.offsetWidth - left - right : element.clientWidth };
  const host = document.createElement('div');
  host.style.cssText = `all: initial !important; position: fixed !important; visibility: hidden !important; left: ${box.left}px !important; top: ${box.top}px !important; width: ${box.width}px !important;`;
  // The page's own styles must not reach the copy.
  const copy = document.createElement('div');
  for (const name of LAYOUT) copy.style.setProperty(name, style.getPropertyValue(name));
  copy.style.boxSizing = 'border-box';
  if (isLine) copy.style.whiteSpace = 'pre';
  const text = document.createTextNode(element.value);
  copy.append(text);
  host.attachShadow({ mode: 'closed' }).append(copy);
  document.documentElement.append(host);
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  const line = [...range.getClientRects()].at(-1) ?? field;
  host.remove();
  // What has been scrolled out of the field is at its edge.
  const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
  const x = within(line.left, field.left, field.right);
  const y = isLine ? field.top : within(line.top, field.top, field.bottom);
  return new DOMRect(x, y, within(line.right, field.left, field.right) - x, isLine ? field.height : within(line.bottom, field.top, field.bottom) - y);
}

/** What is lost when someone types over it: pictures, links, and what an editor has put in as one piece, such as a name in a mail. */
const OBJECTS = 'img, picture, video, audio, canvas, svg, math, iframe, object, embed, input, button, select, textarea, hr, table, a, [contenteditable="false"], [aria-hidden="true"]';

/** A piece of text in an editor, or an element that makes a line break. */
interface Piece { node: Node; start: number; end: number }

function editor(element: HTMLElement): Field {
  const root = element.getRootNode() as Document | (ShadowRoot & { getSelection?: () => Selection | null });
  const selected = () => root.getSelection?.() ?? document.getSelection()!;
  const rangeOf = ([start, end]: Stretch) => {
    const { pieces } = readEditor(element);
    const range = document.createRange();
    const [from, to] = [pointBefore(pieces, start), pointAfter(pieces, end)];
    // A caret goes after the character before it, which is how text gets the look of what it follows.
    const only = start === end ? to ?? from : null;
    range.setStart(...(only ?? from ?? [element, 0]));
    range.setEnd(...(only ?? to ?? [element, element.childNodes.length]));
    return range;
  };
  /** The elements that begin or end in a stretch. */
  const elementsIn = (stretch: Stretch) => {
    const range = rangeOf(stretch);
    const { commonAncestorContainer: home } = range;
    return range.collapsed || !(home instanceof Element) ? [] : [...home.querySelectorAll('*')].filter((e) => range.intersectsNode(e));
  };
  return {
    element,
    isOwn: true,
    // Editors differ in what they make of one.
    takesLines: false,
    text: () => readEditor(element).text,
    selection() {
      const selection = selected();
      if (!selection.rangeCount) return null;
      const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0);
      if (!element.contains(startContainer) || !element.contains(endContainer)) return null;
      const read = readEditor(element);
      return [read.offsetOf(startContainer, startOffset), read.offsetOf(endContainer, endOffset)];
    },
    select(stretch) {
      element.focus({ preventScroll: true });
      const { startContainer, startOffset, endContainer, endOffset } = rangeOf(stretch);
      selected().setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
    },
    targets: () => [new StaticRange(selected().getRangeAt(0))],
    rect(stretch) {
      const range = rangeOf(stretch);
      return [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect();
    },
    isEven: (stretch) => elementsIn(stretch).length === 0,
    isText(stretch) {
      const [start, end] = stretch;
      return elementsIn(stretch).every((e) => !e.matches(OBJECTS) && getComputedStyle(e).userSelect !== 'none')
        && readEditor(element).pieces.every((p) => p.end <= start || p.start >= end || p.node.parentElement?.isContentEditable);
    },
  };
}

/** Everything in an editor as one text, with where each piece of it is. */
function readEditor(element: HTMLElement) {
  const pieces: Piece[] = [];
  const blockOf = blockFinder();
  const styles = new Map<Element, CSSStyleDeclaration>();
  const walker = readable(element);
  let text = '';
  let block: Element | null = null;
  const add = (node: Node, written: string) => { pieces.push({ node, start: text.length, end: text.length + written.length }); text += written; };
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!parent || (node.nodeType !== Node.TEXT_NODE && node.nodeName !== 'BR')) continue;
    if (!styles.has(parent)) styles.set(parent, getComputedStyle(parent));
    const { whiteSpace, userSelect } = styles.get(parent)!;
    // This is how editors show a hint while there is nothing in them.
    if (userSelect === 'none') continue;
    if (blockOf(parent) !== block && text) text += '\n';
    block = blockOf(parent);
    if (node.nodeName === 'BR') add(node, '\n');
    // Elsewhere a line break in the source is only a space. Editors also turn spaces into another kind and back.
    else add(node, (node as Text).data.replace(/^(pre|break)/.test(whiteSpace) ? /\u00a0/g : /[\u00a0\n]/g, ' '));
  }

  /** Counts up to a place in the page. */
  function offsetOf(container: Node, offset: number): number {
    const inside = container.nodeType === Node.TEXT_NODE && pieces.find((p) => p.node === container);
    if (inside) return inside.start + offset;
    const place = document.createRange();
    place.setStart(container, offset);
    const before = pieces.findLast((p) => place.comparePoint(p.node, 0) < 0);
    const after = pieces.find((p) => place.comparePoint(p.node, 0) >= 0);
    const home = container instanceof Element ? container : container.parentElement;
    if (before && (!after || (home && blockOf(before.node.parentElement!) === blockOf(home)))) return before.end;
    return after?.start ?? 0;
  }
  return { text, pieces, offsetOf };
}

type Point = [Node, number];
const indexOf = (node: Node) => [...node.parentNode!.childNodes].indexOf(node as ChildNode);

/** The place in the page right before a character. */
function pointBefore(pieces: Piece[], n: number): Point | null {
  const piece = pieces.find((p) => n < p.end);
  if (!piece) return null;
  return piece.node instanceof Text ? [piece.node, Math.max(0, n - piece.start)] : [piece.node.parentNode!, indexOf(piece.node)];
}

/** The place in the page right after the character before `n`, unless that one is a line break. */
function pointAfter(pieces: Piece[], n: number): Point | null {
  const piece = pieces.find((p) => p.start < n && n <= p.end);
  return piece?.node instanceof Text ? [piece.node, n - piece.start] : null;
}

// The two together

/** Editors read the selection again a moment after it has changed, and only then know what to type over. */
const NOTICE = 40;
const noticed = () => new Promise((resolve) => setTimeout(resolve, NOTICE));

/** Japanese in a field, and what can be done with it. */
export class Typed {
  readonly rect: DOMRect;
  /** What the field may hold at this place while the card is right about it. */
  private texts: string[];
  private changing = false;

  constructor(private readonly field: Field, private readonly all: string, readonly query: Query, private readonly at: number[], private readonly stretch: Stretch, private readonly isSentence: boolean) {
    this.rect = field.rect(stretch);
    this.texts = [all.slice(...stretch)];
  }

  /** Tells it from the same words in another place. */
  get id(): string { return JSON.stringify([this.query, this.stretch]); }

  /** Whether the card is still about what is in the field. A sentence that has become longer is another one. */
  get isThere(): boolean {
    if (this.changing) return true;
    if (!this.field.element.isConnected) return false;
    const all = this.field.text();
    return this.texts.some((text) => {
      const start = find(all, text, this.stretch[0]);
      if (start === null) return false;
      const now = this.isSentence ? sentenceAt(all, start + text.length) : null;
      // A correction can be two sentences, so this one may begin later.
      return now === null || (now[0] >= start && now[1] === start + text.length);
    });
  }

  focus() { this.field.element.focus({ preventScroll: true }); }

  /** Whether an event went through the field. */
  isIn(path: EventTarget[]): boolean { return path.includes(this.field.element); }

  /** For the text of the card, which is the whole word after a double-click on a part of it. */
  replacing(text: string): Replace | undefined {
    const { sentence, offset } = this.query;
    const first = sentence.startsWith(text, offset) ? offset : sentence.indexOf(text, Math.max(0, offset - text.length + 1));
    if (!this.field.isOwn || first < 0) return undefined;
    const at = this.at.slice(first, first + text.length);
    return async (fixed) => {
      this.changing = true;
      try { return await this.put([at[0], at.at(-1)! + 1], mend(this.all, at, text, fixed)); } finally { this.changing = false; }
    };
  }

  private async put([start, end]: Stretch, made: string): Promise<Replaced> {
    const { field } = this;
    const original = this.all.slice(start, end);
    const place = find(field.text(), original, start);
    // There is nothing left to put it in the place of.
    if (place === null) { field.element.focus({ preventScroll: true }); return copy(made); }
    const result = await typeOver(field, [place, place + original.length], made);
    const [before, after] = [this.all.slice(this.stretch[0], start), this.all.slice(end, this.stretch[1])];
    const now = before + made + after;
    this.texts = result === 'done' ? [now] : [this.texts[0], now];
    if (result === 'done') return 'replaced';
    const again = result === 'untouched' ? find(field.text(), original, start) : null;
    // Pasting over a picture would take it away.
    const over: Stretch | null = again !== null && field.isText([again, again + original.length]) ? [again, again + original.length] : null;
    if (over) field.select(over);
    else {
      field.element.focus({ preventScroll: true });
      // Whatever is still selected would be gone with the next key.
      const caret = field.selection()?.[1];
      if (caret !== undefined) field.select([caret, caret]);
    }
    const answer = copy(made);
    return over && answer === 'copied' ? 'ready' : answer;
  }
}

/** An editor gets this long to show what was typed, and is asked this often whether it has. */
const PATIENCE = 300;
const MOMENT = 20;

/** Changes no more than it has to, so the look of the rest stays. */
async function typeOver(field: Field, [start, end]: Stretch, made: string): Promise<'done' | 'untouched' | 'changed'> {
  const all = field.text();
  const original = all.slice(start, end);
  const whole = changedStretch(original, made);
  const over = (edit: { start: number; end: number }): Stretch => [start + edit.start, start + edit.end];
  // In one go when that loses nothing, because then one undo brings the original back.
  const steps = !whole ? [] : field.isEven(over(whole)) ? [whole] : edits(original, made);
  if (!steps.every((edit) => field.isText(over(edit)) && (field.takesLines || !`${all.slice(...over(edit))}${edit.text}`.includes('\n')))) return 'untouched';
  const done: Step[] = [];
  // From the end, so the places of the others stay right.
  for (const edit of steps.reverse()) {
    const step = await typeOne(field, done.at(-1)?.after ?? all, over(edit), edit.text);
    if (step) done.push(step);
    if (!step?.worked) return await takeBack(field, done) ? 'untouched' : 'changed';
  }
  field.select([start + made.length, start + made.length]);
  return 'done';
}

/** One thing that was typed, with everything in the field before and after it. */
interface Step { before: string; after: string; over: Stretch; text: string; byPage: boolean; worked: boolean }

/** Types over one stretch. Null when it did not get to typing. */
async function typeOne(field: Field, before: string, over: Stretch, text: string): Promise<Step | null> {
  field.select(over);
  await noticed();
  const ready = field.selection();
  // Without the keyboard, the text would go somewhere else.
  if (field.text() !== before || currentField()?.element !== field.element || ready?.[0] !== over[0] || ready[1] !== over[1]) return null;
  const byPage = type(field, text);
  const wanted = before.slice(0, over[0]) + text + before.slice(over[1]);
  for (let waited = 0; ; waited += MOMENT) {
    const after = field.text();
    // Some pages write marks in their own way.
    const worked = after === wanted || (waited >= PATIENCE && after !== before && letters(after) === letters(wanted));
    if (worked || waited >= PATIENCE) return { before, after, over, text, byPage, worked };
    await new Promise((resolve) => setTimeout(resolve, MOMENT));
  }
}
const letters = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '');

/** Takes back what was typed, the last step first. Stops, and says so, when anything else would be lost with it. */
async function takeBack(field: Field, steps: Step[]): Promise<boolean> {
  for (const { before, after, over: [start, end], text, byPage } of steps.reverse()) {
    if (field.text() === before) continue;
    if (field.text() !== after) return false;
    if (byPage) {
      // Chrome does not know of this step, so its undo would take back something the learner typed.
      const typed: Stretch = [start, start + text.length];
      if (after.slice(...typed) !== text || (await typeOne(field, after, typed, before.slice(start, end)))?.after !== before) return false;
    } else {
      document.execCommand('undo');
      await noticed();
      if (field.text() === before) continue;
      if (field.text() !== after) document.execCommand('redo');
      return false;
    }
  }
  return true;
}

/** Types over the selection, or deletes it. Setting the text would be simpler, but pages only notice typing. True when the page did it itself. */
function type(field: Field, text: string): boolean {
  // Chrome leaves this event out here. Some editors do the typing themselves when they hear it, and stop it to say so.
  const event = new InputEvent('beforeinput', { inputType: text ? 'insertText' : 'deleteContentBackward', data: text || null, targetRanges: field.targets(), bubbles: true, cancelable: true, composed: true });
  if (!field.element.dispatchEvent(event)) return true;
  document.execCommand(text ? 'insertText' : 'delete', false, text);
  return false;
}

/** Works on pages without https too, unlike the newer way to copy. */
function copy(text: string): Replaced {
  let copied = false;
  const give = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text);
    event.preventDefault();
    event.stopImmediatePropagation();
    copied = true;
  };
  window.addEventListener('copy', give, true);
  document.execCommand('copy');
  window.removeEventListener('copy', give, true);
  return copied ? 'copied' : 'failed';
}

/** What is selected where they can type. With `check` also just the sentence the caret is in, and only in their own text. */
export function readTyped(check: boolean): Typed | null {
  const field = currentField();
  const selected = field?.selection();
  if (!field || !selected || (check && !field.isOwn)) return null;
  const isCaret = selected[0] === selected[1];
  if (isCaret && !check) return null;
  const all = field.text();
  const stretch = isCaret ? sentenceAt(all, selected[0]) : trimmed(all, selected);
  const asked = stretch && ask(all, stretch, isCaret ? stretch : wholeSentences(all, stretch));
  if (!asked || isChinese(asked.query.sentence)) return null;
  if (field.isOwn) asked.query.mine = true;
  if (check) asked.query.check = true;
  return new Typed(field, all, asked.query, asked.at, stretch, isCaret);
}
