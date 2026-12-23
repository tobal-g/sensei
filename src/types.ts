/** One meaning of a word, as stored in dict.bin. */
export interface Sense {
  /** Part-of-speech codes from JMdict, such as "v5s" or "adj-i". */
  p: string[];
  /** English glosses. */
  g: string[];
  /** Usage codes from JMdict, such as "uk" (usually written in kana) or "arch". */
  m?: string[];
  /** One example: Japanese, English. */
  x?: [string, string];
}

export interface Entry {
  i: number;
  /** Frequency rank: lower is more common, 99 is unranked. */
  f: number;
  k: string[];
  /** Readings, each with the spellings it is limited to, if any. */
  r: [string, string[]?][];
  s: Sense[];
}

export interface KanjiInfo {
  char: string;
  meanings: string[];
  on: string[];
  kun: string[];
  /** Common words: spelling, reading, first gloss, and whether the spelling can be read in another way too. */
  words: [string, string, string, true?][];
}

/** A dictionary word that the selected text could be. */
export interface Candidate {
  id: number;
  lemma: string;
  lemmaReading: string;
  /** How the selected text itself is read. */
  reading: string;
  /** The spelling can be read in another way too, so a voice needs the reading. */
  twoWays?: true;
  pos: string;
  /** The form it is in, such as "て form". Empty for the dictionary form. */
  form: string;
  senses: { gloss: string; example?: [string, string] }[];
}

/** One row of a sentence breakdown. */
export interface Part {
  text: string;
  reading: string;
  /** The spelling can be read in another way too, so a voice needs the reading. */
  twoWays?: true;
  gloss: string;
  notes: string[];
}

/** Why the dictionary alone is not enough. */
export type Gap = 'many-meanings' | 'no-example' | 'ambiguous';

export interface WordCard { kind: 'word'; text: string; candidates: Candidate[]; gap: Gap | null; kanji: KanjiInfo[] }
export interface KanjiCard { kind: 'kanji'; text: string; kanji: KanjiInfo }
export interface PhraseCard { kind: 'phrase'; text: string; parts: Part[] }
export type Card = WordCard | KanjiCard | PhraseCard;

/** What was selected and the sentence around it. */
export interface Query {
  text: string;
  sentence: string;
  offset: number;
  /** Set for a double-click, which asks about the word under the pointer even though Chrome often selects only a piece of it. */
  whole?: boolean;
  /** Set when the page does not give the sentence around the text, as in Google Docs. */
  alone?: boolean;
  /** Set when the text is somewhere the learner can type. It is probably their own, so mistakes in it are pointed out. */
  mine?: boolean;
  /** Set when they asked for a check, which is about the whole text even when it is a single word. */
  check?: boolean;
}

/** What became of putting a correction in the place of the original. `copied` means it is on the clipboard, ready to be pasted over the selection. */
export type Replaced = 'replaced' | 'ready' | 'copied' | 'failed';
/** Puts a corrected text in the place of the one a card is about. */
export type Replace = (fixed: string) => Promise<Replaced>;

/** The AI's part of a card. Fields arrive one by one while it writes. */
export interface Explanation {
  /** Which candidate and sense fit the sentence, both counted from 0. */
  pick?: [number, number];
  /** Rows of the word list whose meaning is another one in this sentence. The text guards against a list that has changed since. */
  words?: { row: number; text: string; gloss: string }[];
  meaning?: string;
  insight?: string;
  watch?: string;
  example?: string;
  exampleEnglish?: string;
  translation?: string;
  /** For text the learner can edit. `unnatural` is right, but not what people say. */
  check?: 'right' | 'unnatural' | 'wrong';
  /** The better text. Always there when `check` is not `right`. */
  fixed?: string;
  why?: string;
  /** The words of the better text, from the dictionary. */
  fixedParts?: Part[];
}

/** The word list with the AI's corrections for this sentence. */
export const correctedParts = (parts: Part[], words: Explanation['words'] = []): Part[] =>
  parts.map((part, row) => ({ ...part, gloss: words.find((w) => w.row === row && w.text === part.text)?.gloss ?? part.gloss }));

/** Words that were already in another list keep the meaning they have there. */
export const sameMeanings = (parts: Part[], others: Part[]): Part[] =>
  parts.map((part) => ({ ...part, gloss: others.find((o) => o.text === part.text)?.gloss ?? part.gloss }));

export interface ChatTurn { role: 'user' | 'assistant'; text: string }

/** Whether the AI starts by itself, waits for a click, is not needed, or is not connected. */
export type ExplainMode = 'auto' | 'ask' | 'none' | 'no-ai';

export interface LookupReply { card: Card; mode: ExplainMode; explanation?: Explanation; chat: ChatTurn[]; canChat: boolean; signedOut?: boolean }

/** Selections longer than this wait for a click before anything is sent to the AI. */
export const AUTO_LIMIT = 100;
/** Selections longer than this are treated as copying, not as a question. */
export const MAX_SELECTION = 600;

/** Left, top, right, bottom. */
export type Box = [number, number, number, number];

/** Text found in a picture: a speech bubble, a paragraph or a sound effect. */
export interface ScannedText {
  /** In reading order. */
  letters: { text: string; box: Box }[];
  vertical: boolean;
}
