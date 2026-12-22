/** A piece of a kana sentence: as printed, and as adults write it. Words that are always kana have both the same. */
export type Piece = [printed: string, spelled: string];

const KANJI = /\p{Script=Han}/u;
const HIRAGANA = /\p{Script=Hiragana}/gu;
const LETTER = /[\p{L}\p{N}ー々]/u;
const toHiragana = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** Text for small children: no kanji to show where the words begin. */
export const isAllKana = (text: string) => !KANJI.test(text) && (text.match(HIRAGANA)?.length ?? 0) >= 4;

/**
 * Lines up a list such as "ばしょ=場所" with the sentence it is about. Every letter of the sentence has to be in the list and
 * nothing else, so a wrong answer is dropped and never shown. Null when they do not match.
 */
export function readSpelling(answer: string, sentence: string): Piece[] | null {
  const pieces: Piece[] = [];
  let at = 0;
  const skip = () => {
    const from = at;
    while (at < sentence.length && !LETTER.test(sentence[at])) at++;
    if (at > from) pieces.push([sentence.slice(from, at), sentence.slice(from, at)]);
  };
  for (const line of answer.split('\n')) {
    const [printed, spelled = printed] = line.trim().split('=').map((s) => [...s].filter((c) => LETTER.test(c)).join(''));
    if (!printed) continue;
    skip();
    const from = at;
    // The page can have a space or a line break inside a word.
    for (const letter of printed) {
      while (sentence[at] === ' ') at++;
      if (!sentence.startsWith(letter, at)) return null;
      at += letter.length;
    }
    pieces.push([sentence.slice(from, at), sameSound(printed, spelled) ? spelled : printed]);
  }
  skip();
  return at === sentence.length && pieces.length ? pieces : null;
}

/** 空いてる can stand for あいてる because the kana left in it are there in the same order. */
function sameSound(printed: string, spelled: string): boolean {
  let at = 0;
  const kana = toHiragana(printed);
  for (const letter of toHiragana(spelled)) {
    if (KANJI.test(letter) || letter === '々') continue;
    at = kana.indexOf(letter, at) + 1;
    if (!at) return false;
  }
  return spelled !== '';
}
