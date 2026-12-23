import { changes, type Change } from '../diff';
import { toHiragana } from '../engine/tokenizer';
import type { Part } from '../types';
import { h, mixed } from './dom';

/** Passing over other words on the way to somewhere must not flicker through all of them. */
const POINTING = 70;

interface Shown {
  text: string;
  parts: Part[];
  /** What the text was before it was corrected. The changes are marked. */
  original?: string;
  /** Leave out what was taken away, and only mark what is new. */
  onlyNew?: boolean;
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
  private pointed = -1;
  /** A click keeps a word open, so the pointer can go elsewhere. */
  private pinned = false;
  private timer?: number;

  constructor() {
    this.box.setAttribute('role', 'status');
    this.line.addEventListener('pointerover', (event) => this.point(this.wordAt(event)));
    this.line.addEventListener('pointerleave', () => clearTimeout(this.timer));
    this.line.addEventListener('focusin', (event) => { if (!this.pinned) this.open(this.wordAt(event)); });
    this.line.addEventListener('click', (event) => this.pin(this.wordAt(event)));
    this.line.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this.pin(this.wordAt(event));
    });
  }

  show(shown: Shown) {
    const now = JSON.stringify(shown);
    if (now === this.drawn) return;
    // Redrawing for nothing would close the word that is open.
    const kept = this.words[this.pointed]?.place.part.text;
    this.drawn = now;
    const places = placesIn(shown.text, shown.parts);
    this.words = places.map((place) => ({ place, element: h('span', { class: 'touch', tabIndex: 0 }) }));
    for (const { element } of this.words) element.setAttribute('role', 'button');
    const marks: Change[] = shown.original === undefined ? [{ kind: 'same', text: shown.text }] : changes(shown.original, shown.text);
    this.line.replaceChildren(...this.pieces(marks.filter((m) => !(shown.onlyNew && m.kind === 'out'))));
    this.open(kept === undefined ? -1 : this.words.findIndex((w) => w.place.part.text === kept));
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

  private pin(n: number) {
    if (n < 0) return;
    clearTimeout(this.timer);
    this.pinned = !(this.pinned && n === this.pointed);
    this.open(n);
  }

  private open(n: number) {
    this.pointed = n;
    if (n < 0) this.pinned = false;
    for (const [i, { element }] of this.words.entries()) element.classList.toggle('open', i === n);
    const part = this.words[n]?.place.part;
    if (!part) { this.box.replaceChildren(); return; }
    const reading = part.reading === part.text ? null : h('span', { class: 'reading', lang: 'ja' }, part.reading);
    this.box.replaceChildren(
      h('p', {}, h('span', { class: 'part-text', lang: 'ja' }, part.text), reading ? ' ' : '', reading ?? ''),
      h('p', {}, part.gloss || (part.notes.length ? '' : 'Not in the dictionary'), part.gloss && part.notes.length ? ' ' : '',
        part.notes.length ? h('span', { class: 'note' }, ...mixed(`(${part.notes.join('; ')})`)) : null));
  }
}
