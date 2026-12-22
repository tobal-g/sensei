import type { Token } from './tokenizer';

/**
 * Patterns that follow a whole word, looked up by dictionary form. They are checked before the dictionary,
 * because word by word they look like something else.
 */
export const PATTERNS: Record<string, string> = {
  ことがある: 'have done before; sometimes happens',
  ことができる: 'can, be able to',
  ことになる: 'it has been decided that; it turns out that',
  ことにする: 'decide to',
  ようになる: 'come to, reach the point where',
  ようにする: 'make sure to, try to',
  ようと思う: 'be thinking of doing',
  つもり: 'intend to',
  つもりだ: 'intend to',
  はず: 'should be, is expected to',
  はずだ: 'should be, is expected to',
  かもしれない: 'might',
  に違いない: 'must be, no doubt',
  と思う: 'I think that',
  と言う: 'say that',
  という: 'called; that says',
  ために: 'in order to; because of',
  ように: 'so that; like',
  ところだ: 'at the point of doing; just did',
  ばかりだ: 'just did',
  たばかり: 'just did',
  ほうがいい: 'had better',
  方がいい: 'had better',
  前に: 'before; ago; in front',
  後で: 'after doing',
  とき: 'when',
  時: 'when',
  でしょう: 'probably; right?',
  だろう: 'probably; right?',
  んです: 'gives a reason or explains',
  のです: 'gives a reason or explains',
  んだ: 'gives a reason or explains',
  のだ: 'gives a reason or explains',
  んだろう: 'I wonder; it must be that',
  んでしょう: 'I wonder; it must be that',
  そうだ: 'I hear that; looks like',
  ようだ: 'it seems',
  らしい: 'apparently',
  みたい: 'looks like, seems like',
  みたいだ: 'looks like, seems like',
  について: 'about',
  によって: 'depending on; by',
  によると: 'according to',
  にとって: 'for, from the point of view of',
  として: 'as, in the role of',
  じゃない: 'is not',
  ではない: 'is not',
  じゃありません: 'is not',
  ではありません: 'is not',
};

const PARTICLES: Record<string, string> = {
  は: 'topic', が: 'subject', を: 'object', に: 'to, at, in', で: 'at, by, with', と: 'with, and', も: 'also, even',
  の: 'of, \'s', へ: 'toward', から: 'from', まで: 'until, as far as', より: 'than, from', や: 'and, among others',
  か: 'question; or', ね: 'right?', よ: 'emphasis', よね: 'right?', な: 'emphasis', だけ: 'only', しか: 'nothing but', など: 'and so on',
  って: 'quoting; as for', でも: 'even; or something', くらい: 'about', ぐらい: 'about', ほど: 'to the extent of', ずつ: 'each',
};
/** The same sounds mean something else when they join clauses. */
const JOINING: Record<string, string> = {
  が: 'but', と: 'if, when', から: 'because', ので: 'because', のに: 'although', けど: 'but', けれど: 'but', けれども: 'but', し: 'and what\'s more', ば: 'if', なら: 'if',
};

export function particleNote(token: Token): string | null {
  // の after a verb makes it a thing, as in 歌うのが上手. At the end of a sentence it asks or explains.
  if (token.surface_form === 'の' && token.pos === '名詞') return 'makes it a noun';
  if (token.surface_form === 'の' && token.pos_detail_1 === '終助詞') return 'asks or explains softly';
  if (token.pos === '助詞') {
    if (token.pos_detail_1 === '接続助詞') return JOINING[token.surface_form] ?? null;
    return PARTICLES[token.surface_form] ?? JOINING[token.surface_form] ?? null;
  }
  if (token.pos === '助動詞') {
    if (['です', 'だ'].includes(token.basic_form)) {
      if (token.surface_form === 'な') return 'describes the next word';
      if (token.surface_form === 'なら') return 'if';
      if (token.surface_form === 'で') return 'is, and';
      return ['でし', 'だっ'].includes(token.surface_form) ? 'was' : 'is';
    }
  }
  return null;
}

const POS: [RegExp, string][] = [
  [/^v/, 'Verb'], [/^adj-(i|ix)$/, 'い-adjective'], [/^adj-na$/, 'な-adjective'], [/^adj-no$/, 'Noun or の-adjective'], [/^adj/, 'Adjective'],
  [/^adv/, 'Adverb'], [/^(n|n-.*)$/, 'Noun'], [/^pn$/, 'Pronoun'], [/^exp$/, 'Expression'], [/^conj$/, 'Conjunction'], [/^int$/, 'Interjection'],
  [/^prt$/, 'Particle'], [/^(ctr)$/, 'Counter'], [/^num$/, 'Number'], [/^(suf)$/, 'Suffix'], [/^(pref)$/, 'Prefix'], [/^(aux|cop)/, 'Auxiliary'],
];

export function posName(codes: string[], inflected: boolean): string {
  const ordered = inflected ? [...codes].sort((a, b) => Number(!/^(v|adj-i)/.test(a)) - Number(!/^(v|adj-i)/.test(b))) : codes;
  for (const code of ordered) {
    // "vs" marks a noun that turns into a verb with する, and vi/vt only say whether a verb takes an object.
    if (code === 'vs' && !inflected) continue;
    if (code === 'vi' || code === 'vt') continue;
    const match = POS.find(([re]) => re.test(code));
    if (match) return match[1];
  }
  return 'Word';
}
