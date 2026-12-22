import { isAllKana, type Piece } from '../spelling';
import type { Box, Card, Query, ScannedText } from '../types';
import { SENTENCE_END } from './selection';

/** From and up to, but not including, counted in letters of the text. */
export type Range = [number, number];

/** A sentence whose words have been given their normal spelling. */
interface Spelled { text: string; pieces: { printed: Range; spelled: Range; isWord: boolean }[] }

/** What to look up, and how to find the answer again in the picture. */
export interface Selected { query: Query; printed(card: Card): { range: Range; text: string } }

/** Text read from a picture, with the place of every letter. */
export class Passage {
  readonly text: string;
  /** Without kanji or, often, spaces, so the words have to be worked out first. */
  readonly allKana: boolean;
  /** The letter each character of the text belongs to. A space belongs to the letter before it. */
  private readonly letterOf: number[] = [];

  constructor(readonly letters: ScannedText['letters'], readonly vertical: boolean) {
    this.allKana = isAllKana(letters.map((l) => l.text).join(''));
    let text = '';
    letters.forEach((letter, n) => {
      const written = letter.text + (this.allKana && n < letters.length - 1 && this.gapAfter(n) ? ' ' : '');
      for (let i = 0; i < written.length; i++) this.letterOf.push(n);
      text += written;
    });
    this.text = text;
  }

  /** Picture books put a space or a new line between words, which helps to find them. */
  private gapAfter(n: number): boolean {
    const [a, b] = [this.letters[n].box, this.letters[n + 1].box];
    const size = Math.max(a[2] - a[0], a[3] - a[1]);
    const [start, end] = this.vertical ? [1, 3] : [0, 2];
    return b[start] - a[end] > size * 0.6 || b[start] < a[start];
  }

  /** The letter at or closest to a point. */
  nearest(x: number, y: number): number {
    let best = 0;
    let least = Infinity;
    this.letters.forEach(({ box: [left, top, right, bottom] }, n) => {
      const away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)) + Math.hypot((left + right) / 2 - x, (top + bottom) / 2 - y) / 1000;
      if (away < least) { least = away; best = n; }
    });
    return best;
  }

  /** The sentence around some letters, as a range of the text. */
  sentence([first, end]: Range): Range {
    let from = this.letterOf.indexOf(first);
    let to = this.letterOf.lastIndexOf(end - 1) + 1;
    while (from > 0 && !SENTENCE_END.test(this.text[from - 1])) from--;
    while (this.text[from] === ' ') from++;
    if (!SENTENCE_END.test(this.text[to - 1])) while (to < this.text.length && !SENTENCE_END.test(this.text[to - 1])) to++;
    return [from, to];
  }

  /** `word` asks for the whole word the letter is in. */
  select(letters: Range, word: boolean, pieces: Piece[] | null): Selected | null {
    const [start, stop] = this.sentence(letters);
    const sentence = this.text.slice(start, stop).trimEnd();
    const from = this.letterOf.indexOf(letters[0]) - start;
    const to = this.letterOf.lastIndexOf(letters[1] - 1) + 1 - start;
    const printed = ([a, b]: Range) => {
      const text = sentence.slice(a, b);
      return { text: text.trim(), range: [this.letterOf[start + a], this.letterOf[start + b - 1] + 1] as Range };
    };
    /** Where the card's text is around the selection. It can be longer when a whole word was asked for. */
    const locate = (text: string, all: string, [a, b]: Range): Range => {
      for (let at = Math.min(a, all.length - text.length); at >= 0; at--) if (at + text.length > a && all.startsWith(text, at)) return [at, at + text.length];
      return [a, b];
    };

    const spelled = pieces && spell(pieces);
    const chosen = spelled?.pieces.filter((p) => p.isWord && p.printed[0] < to && p.printed[1] > from);
    if (spelled && chosen?.length) {
      const range: Range = [chosen[0].spelled[0], chosen.at(-1)!.spelled[1]];
      return {
        query: { text: spelled.text.slice(...range), sentence: spelled.text, offset: range[0], whole: word },
        printed: (card) => {
          const [a, b] = locate(card.text, spelled.text, range);
          const covered = spelled.pieces.filter((p) => p.spelled[0] < b && p.spelled[1] > a);
          return printed(covered.length ? [covered[0].printed[0], covered.at(-1)!.printed[1]] : [from, to]);
        },
      };
    }
    const text = sentence.slice(from, to).trimEnd();
    return text ? { query: { text, sentence, offset: from, whole: word }, printed: (card) => printed(locate(card.text, sentence, [from, from + text.length])) } : null;
  }

  /** The letters as a few long boxes, one for each line or column. */
  lines([first, end]: Range = [0, this.letters.length]): Box[] {
    const lines: Box[] = [];
    let last: Box | undefined;
    const [side, far] = this.vertical ? [0, 2] : [1, 3];
    for (const { box } of this.letters.slice(first, end)) {
      const line = lines.at(-1);
      const middle = (box[side] + box[far]) / 2;
      const forward = last && (this.vertical ? box[1] >= last[1] : box[0] >= last[0]);
      if (line && forward && middle > line[side] && middle < line[far]) {
        for (const n of [0, 1]) line[n] = Math.min(line[n], box[n]);
        for (const n of [2, 3]) line[n] = Math.max(line[n], box[n]);
      } else lines.push([...box]);
      last = box;
    }
    return lines;
  }
}

function spell(pieces: Piece[]): Spelled {
  const result: Spelled = { text: '', pieces: [] };
  let at = 0;
  for (const [printed, word] of pieces) {
    const spelled = word.replaceAll(' ', '');
    result.pieces.push({
      printed: [at, at + printed.length], spelled: [result.text.length, result.text.length + spelled.length], isWord: /[\p{L}\p{N}]/u.test(spelled),
    });
    at += printed.length;
    result.text += spelled;
  }
  return result;
}
