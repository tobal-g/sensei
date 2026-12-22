import type { Box, ScannedText } from '../types';
import { around, sizeOf } from './find';

const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WIDE: Record<string, string> = { '!': '！', '?': '？' };
/** Drawings that only look like letters are read with little confidence. */
const SURE = 0.55;

/** What was read, or null when it is not Japanese text of its own. */
export function tidy(letters: (ScannedText['letters'][number] & { sure: number })[], vertical: boolean, maybeFurigana: boolean): ScannedText | null {
  const written = letters.map((l) => l.text).join('');
  if (!JAPANESE.test(written) || (maybeFurigana && KANA.test(written))) return null;
  if (letters.reduce((sum, l) => sum + l.sure, 0) / letters.length < SURE) return null;
  return { vertical, letters: letters.map(({ text, box }) => ({ box, text: text.replace(/[!?]/g, (c) => WIDE[c]) })) };
}

/** Furigana is small and sits right beside or above bigger letters. The reader skips it, but the finder can take it for a line of its own. */
export function besideBigger(group: Box[], others: Box[][]): boolean {
  const box = around(group);
  const size = Math.max(...group.map(sizeOf));
  return others.some((other) => other !== group && other.some((line) => {
    const big = sizeOf(line);
    const reach = size * 0.9;
    return size < big * 0.7 && box[0] < line[2] + reach && box[2] > line[0] - reach && box[1] < line[3] + reach && box[3] > line[1] - reach;
  }));
}
