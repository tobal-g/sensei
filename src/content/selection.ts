import { MAX_SELECTION, type Query } from '../types';

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const SENTENCE_END = /[。！？!?\u0001]/;
/** How far to look for the start and end of the sentence. */
export const REACH = 160;
const HARD_BREAK = '\u0001';

/** Reads the selected Japanese and the sentence it is in. Null when it is not Japanese, or is so long that it is probably being copied. */
export function readSelection(selection: Selection): { query: Query; rect: DOMRect } | null {
  if (selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const { before, inside, after } = textAround(range);
  const text = squeeze(inside);
  if (!text || text.length > MAX_SELECTION || !JAPANESE.test(text)) return null;
  const left = squeeze(before);
  const right = squeeze(after);
  if (isChinese(left + text + right)) return null;

  let start = left.length;
  while (start > 0 && !SENTENCE_END.test(left[start - 1])) start--;
  let end = 0;
  while (end < right.length && !SENTENCE_END.test(right[end])) end++;
  if (right[end] && right[end] !== HARD_BREAK) end++;
  const lead = left.slice(start).trimStart();
  const clean = text.replaceAll(HARD_BREAK, '');
  const sentence = SENTENCE_END.test(text.at(-1)!) ? lead + clean : lead + clean + right.slice(0, end).trimEnd();
  const rects = range.getClientRects();
  return { query: { text: clean, sentence, offset: lead.length }, rect: rects.length ? rects[rects.length - 1] : range.getBoundingClientRect() };
}

/** Reads text that comes without its surroundings. */
export function readAlone(raw: string): Query | null {
  const text = squeeze(raw).trim();
  if (!text || text.length > MAX_SELECTION || !JAPANESE.test(text) || isChinese(text)) return null;
  return { text, sentence: text, offset: 0, alone: true };
}

/** Chinese is all kanji. On a page that says it is Chinese, only kana shows that the text is Japanese. */
export const isChinese = (text: string) => /^zh/i.test(document.documentElement.lang) && !KANA.test(text);

/** PDFs often store 行 as the look-alike radical U+2F8F, which no dictionary knows. */
const RADICAL = /[\u2E80-\u2FDF]/g;
/** Line breaks in HTML source mean nothing between Japanese characters. */
export const squeeze = (s: string) => s.replace(RADICAL, (c) => c.normalize('NFKC')).replace(/\s+/g, ' ').replace(/(?<![\w.,!?]) | (?![\w(])/g, '');

/** Walks over text, without furigana, which would double every reading. */
export const readable = (root: Node) => document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
  node instanceof Element && (/^(RT|RP|SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/i.test(node.tagName) || node.getAttribute('aria-hidden') === 'true')
    ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);

/** Finds the block that text directly in an element belongs to. Text of another block is on another line. */
export function blockFinder(): (parent: Element) => Element {
  const blocks = new Map<Element, Element>();
  return (parent) => {
    let block = blocks.get(parent);
    if (!block) {
      block = parent;
      // The PDF text layer places every line by itself, so there the page is the block.
      const page = parent.closest('.textLayer');
      if (page) block = page;
      else while (block.parentElement && /^(inline|contents|ruby)/.test(getComputedStyle(block).display)) block = block.parentElement;
      blocks.set(parent, block);
    }
    return block;
  };
}

/** Text before, inside and after the range. */
function textAround(range: Range) {
  const parts = { before: '', inside: '', after: '' };
  const walker = readable(range.commonAncestorContainer.getRootNode());
  const find = blockFinder();
  const blockOf = (node: Node) => node.parentElement && find(node.parentElement);
  const breaks = (node: Node) => node.nodeName === 'BR' && !node.parentElement?.closest('.textLayer');

  // Find the first piece of text in the selection.
  walker.currentNode = range.startContainer;
  let first: Node | null = range.startContainer;
  if (first.nodeType !== Node.TEXT_NODE) {
    first = range.startContainer.childNodes[range.startOffset] ?? range.startContainer;
    walker.currentNode = first;
    while (first && !(first.nodeType === Node.TEXT_NODE && range.intersectsNode(first))) first = walker.nextNode();
  }
  if (!first) return parts;

  const from = first === range.startContainer ? range.startOffset : 0;
  const home = blockOf(first);
  parts.before = textOf(first).slice(0, from);
  walker.currentNode = first;
  for (let node = walker.previousNode(); node && parts.before.length < REACH; node = walker.previousNode()) {
    if (breaks(node)) break;
    if (node.nodeType !== Node.TEXT_NODE) continue;
    if (blockOf(node) !== home) break;
    parts.before = textOf(node) + parts.before;
  }

  walker.currentNode = first;
  let block = home;
  for (let node: Node | null = first; node && parts.after.length < REACH && parts.inside.length <= MAX_SELECTION * 2; node = walker.nextNode()) {
    const selected = range.intersectsNode(node);
    const add = (s: string, within: boolean) => { if (within) parts.inside += s; else parts.after += s; };
    if (breaks(node)) { if (!selected) break; add(HARD_BREAK, true); continue; }
    if (node.nodeType !== Node.TEXT_NODE) continue;
    if (blockOf(node) !== block) {
      if (!selected) break;
      if (parts.inside) add(HARD_BREAK, true);
      block = blockOf(node);
    }
    const data = textOf(node);
    const start = node === first ? from : 0;
    const stop = node === range.endContainer ? range.endOffset : selected ? data.length : start;
    add(data.slice(start, Math.max(start, stop)), true);
    add(data.slice(Math.max(start, stop)), false);
  }
  return parts;
}

const textOf = (node: Node) => (node as Text).data;
