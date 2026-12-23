import { changes, type Change } from '../diff';
import { toHiragana } from '../engine/tokenizer';
import type { Part } from '../types';
import { h, mixed } from './dom';
import { Speaker, beside, spoken } from './voice';

/** Passing over other words on the way to somewhere must not flicker through all of them. */
const POINTING = 70;

interface Shown {
  text: string;
  parts: Part[];
  /** What the text was before it was corrected. The changes are marked. */
  original?: string;
  /** Leave out what was taken away, and only mark what is new. */
  onlyNew?: boolean;
  /** The same in its normal spelling, which a voice reads better than kana. */
  spelled?: string;
}

export interface Place { start: number; end: number; part: Part }

/** Finds the words of the list in the text, in order. Text printed in kana is matched by how it is read. A word that is not there is left out. */
export function placesIn(text: string, parts: Part[]): Place[] {
  // Picture books put spaces inside and between words.
  const letters = [...text.matchAll(/\S/g)];
  const plain = letters.map((m) => m[0]).join('');
  const places: Place[] = [];
  let from = 0;
  for (const part of parts) {
    const find = (all: string, word: string) => (word ? all.indexOf(word.replace(/\s/g, ''), from) : -1);
    let at = find(plain, part.text);
    let { length } = part.text.replace(/\s/g, '');
    if (at < 0) { at = find(toHiragana(plain), toHiragana(part.reading)); ({ length } = part.reading); }
    if (at < 0 || !length) continue;
    from = at + length;
    places.push({ start: letters[at].index, end: letters[from - 1].index + 1, part });
  }
  return places;
}

/** A sentence whose words show their meaning when they are pointed at. */
export class SentenceLine {
  readonly line = h('p', { class: 'sentence', lang: 'ja' });
  /** The word that is pointed at. */
  readonly box = h('div', { class: 'word' });
  private drawn = '';
  private words: { element: HTMLElement; place: Place }[] = [];
  /** The word that the box is about. The list can change while it is said. */
  private inBox?: string;
  /** A click keeps a word open, so the pointer can go elsewhere. */
  private pinned = false;
  private timer?: number;
  private readonly speaker: Speaker;
  private readonly wordSpeaker: Speaker;

  constructor(onProblem: (problem: string) => void) {
    this.speaker = new Speaker(onProblem);
    this.wordSpeaker = new Speaker(onProblem);
    this.box.setAttribute('role', 'status');
    // On the way to the box the pointer may pass other words, and what is in use must not change then.
    this.box.addEventListener('click', () => { this.pinned = true; });
    this.line.addEventListener('pointerover', (event) => this.point(this.wordAt(event)));
    this.line.addEventListener('pointerleave', () => clearTimeout(this.timer));
    this.line.addEventListener('focusin', (event) => { const n = this.wordAt(event); if (n >= 0 && !this.pinned) this.open(n); });
    this.line.addEventListener('click', (event) => this.pin(this.wordAt(event)));
    this.line.addEventListener('keydown', (event) => {
      if ((event.key !== 'Enter' && event.key !== ' ') || this.wordAt(event) < 0) return;
      event.preventDefault();
      this.pin(this.wordAt(event));
    });
  }

  show(shown: Shown) {
    const now = JSON.stringify(shown);
    if (now === this.drawn) return;
    // Redrawing for nothing would close the word that is open.
    const kept = this.inBox;
    this.drawn = now;
    const places = placesIn(shown.text, shown.parts);
    this.words = places.map((place) => ({ place, element: h('span', { class: 'touch', tabIndex: 0 }) }));
    for (const { element } of this.words) element.setAttribute('role', 'button');
    const marks: Change[] = shown.original === undefined ? [{ kind: 'same', text: shown.text }] : changes(shown.original, shown.text);
    const pieces = this.pieces(marks.filter((m) => !(shown.onlyNew && m.kind === 'out')));
    const last = pieces.at(-1);
    this.speaker.text = shown.spelled ?? shown.text;
    this.line.replaceChildren(...(typeof last === 'string' ? [...pieces.slice(0, -1), ...beside(last, this.speaker)] : [...pieces, this.speaker.button]));
    const again = kept === undefined ? -1 : this.words.findIndex((w) => w.place.part.text === kept);
    // The text of a correction comes first and its words a moment later. Until then, what is open stays open.
    if (again >= 0 || kept === undefined || shown.parts.length) this.open(again);
  }

  /** Puts every piece of text in its word, and what was taken out where it used to be. */
  private pieces(marks: Change[]): (Node | string)[] {
    const nodes: (Node | string)[] = [];
    let at = 0;
    let n = 0;
    for (const { kind, text } of marks) {
      if (kind === 'out') {
        const inside = this.words[n] && this.words[n].place.start < at;
        const gone = h('del', {}, text);
        if (inside) this.words[n].element.append(gone); else nodes.push(gone);
        continue;
      }
      for (let rest = text; rest;) {
        const word = this.words[n];
        const inside = word !== undefined && at >= word.place.start;
        if (inside && at === word.place.start) nodes.push(word.element);
        const piece = rest.slice(0, (inside ? word.place.end : word?.place.start ?? Infinity) - at);
        const node = kind === 'in' ? h('ins', {}, piece) : piece;
        if (inside) word.element.append(node); else nodes.push(node);
        at += piece.length;
        rest = rest.slice(piece.length);
        if (inside && at === word.place.end) n++;
      }
    }
    return nodes;
  }

  private wordAt(event: Event): number {
    return this.words.findIndex((w) => event.target instanceof Node && w.element.contains(event.target));
  }

  private point(n: number) {
    clearTimeout(this.timer);
    if (n < 0 || this.pinned) return;
    this.timer = window.setTimeout(() => this.open(n), POINTING);
  }

  /** Keeps a word open and says it. Clicking next to the words lets go of it. */
  private pin(n: number) {
    clearTimeout(this.timer);
    this.pinned = n >= 0;
    if (n < 0) return;
    this.open(n);
    this.wordSpeaker.toggle();
  }

  private open(n: number) {
    const part = this.words[n]?.place.part;
    if (part?.text !== this.inBox) this.wordSpeaker.quiet();
    this.inBox = part?.text;
    if (n < 0) this.pinned = false;
    for (const [i, { element }] of this.words.entries()) element.classList.toggle('open', i === n);
    if (!part) { this.box.replaceChildren(); return; }
    const reading = part.reading === part.text ? null : h('span', { class: 'reading', lang: 'ja' }, part.reading);
    this.wordSpeaker.text = spoken(part.text, part, part.notes.length > 0);
    this.box.replaceChildren(h('div', {},
      h('p', {}, h('span', { class: 'part-text', lang: 'ja' }, part.text), reading ? ' ' : '', reading ?? ''),
      h('p', {}, part.gloss || (part.notes.length ? '' : 'Not in the dictionary'), part.gloss && part.notes.length ? ' ' : '',
        part.notes.length ? h('span', { class: 'note' }, ...mixed(`(${part.notes.join('; ')})`)) : null)), this.wordSpeaker.button);
  }
}
