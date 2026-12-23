import type { Candidate, Card, Entry, Gap, KanjiInfo, Part, PhraseCard, Query, Sense } from '../types';
import type { Dictionary } from './dictionary';
import { VS, deinflect, matchesClass, type Grammar } from './deinflect';
import { PATTERNS, particleNote, posName } from './grammar';
import { toHiragana, type Token, type Tokenizer } from './tokenizer';

const KANJI = /\p{Script=Han}/u;
/** What comes after a person, and what it adds. */
const PEOPLE: Record<string, string> = { さん: '', さま: 'very polite', 様: 'very polite', ちゃん: 'affectionate', くん: '', 君: '', たち: 'more than one', 達: 'more than one' };
const FOREIGN = /^[\p{Script=Latin}\p{P}\p{S}\s]+$/u;
const EDGE = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;
const MAX_SPAN = 9;
/** JMdict codes for endings, adverbs, pronouns and the like. */
const SMALL_WORDS = new Set(['aux', 'aux-v', 'aux-adj', 'adv', 'conj', 'pn', 'int', 'suf', 'exp', 'cop']);
/** What the tokenizer calls a word, and what JMdict calls it. */
const SAME_KIND: Record<string, string> = { 感動詞: 'int', 副詞: 'adv', 連体詞: 'adj-pn', 接続詞: 'conj' };
/** Everyday words that a voice may read the formal way: 明日 as あす or みょうにち. */
const FORMAL_TOO = /^(明日|昨日|明後日|一昨日|昨夜|一昨年)/;
/** Everyday readings of words that the tokenizer reads as it does inside longer ones. */
const ALONE: Record<string, string> = { 間: 'アイダ', 角: 'カド', 日本: 'ニホン' };
/** Counters whose entries begin with another use. */
const COUNTERS: Partial<Record<string, string>> = { 時: 'o\'clock', 分: 'minutes', 円: 'yen', 年: 'years', 歳: 'years old', 才: 'years old' };
const MAX_CANDIDATES = 5;
const EASY_SENSES = 3;

interface Placed extends Token { at: number }
interface Match { entry: Entry; lemma: string; classes: number; steps: (string | Grammar)[]; suffix?: string }

const isPlain = (step: string | Grammar): step is string => typeof step === 'string';
const hasGrammar = (m: { steps: (string | Grammar)[] }) => !m.steps.every(isPlain);

export class Engine {
  constructor(private readonly dictionary: Dictionary, private readonly tokenizer: Tokenizer) {}

  lookup(query: Query): Card | null {
    const lead = query.text.match(/^[\s\p{P}\p{S}]+/u)?.[0].length ?? 0;
    const inner = query.text.replace(EDGE, '');
    let text = inner;
    if (!text) return null;
    if (query.check) return this.phrase(query);
    const offset = query.offset + lead;
    const inSentence = query.sentence.startsWith(text, offset);
    const tokens = this.place(inSentence ? query.sentence : text);
    let start = inSentence ? offset : 0;
    if (query.whole) {
      const word = this.wordAt(tokens, start);
      if (word) { start = word.at; text = word.surface_form; }
    }
    const token = tokens.find((t) => t.at === start);

    if (!query.whole && [...text].length === 1 && KANJI.test(text)) {
      const info = this.dictionary.kanji(text);
      const aWordHere = token?.surface_form === text && this.dictionary.find(text).some((e) => e.f < 99);
      // Without the sentence it could be part of a longer word, and the kanji card is right either way.
      if (info && (query.alone || !aWordHere)) return { kind: 'kanji', text, kanji: { ...info, words: info.words.map(([word, reading, gloss]) => (this.twoWays(word, reading).twoWays ? [word, reading, gloss, true] : [word, reading, gloss])) } };
    } else {
      text = this.wholeWord(text, start, tokens);
    }
    return this.word(text, token, inSentence && query.sentence !== text)
      ?? (text === inner && !query.whole ? this.phrase(query) : { kind: 'phrase', text, parts: this.parts(this.covering(tokens, start, text)) });
  }

  /** The selection as it is, with its punctuation. */
  private phrase(query: Query): PhraseCard {
    const text = query.text.trim();
    const start = query.offset + query.text.indexOf(text);
    const tokens = query.sentence.startsWith(text, start) ? this.covering(this.place(query.sentence), start, text) : this.place(text);
    return { kind: 'phrase', text, parts: this.parts(tokens) };
  }

  private place(text: string): Placed[] {
    let at = 0;
    return this.tokenizer.tokenize(text).map((t) => {
      const placed = { ...t, at, reading: t.pos === '名詞' && Object.hasOwn(ALONE, t.surface_form) ? ALONE[t.surface_form] : t.reading };
      at += t.surface_form.length;
      return placed;
    });
  }

  /** The sentence's own tokens when they line up with the selection, which reads it better than on its own. */
  private covering(tokens: Placed[], start: number, text: string): Placed[] {
    const inside = tokens.filter((t) => t.at >= start && t.at + t.surface_form.length <= start + text.length);
    return inside.map((t) => t.surface_form).join('') === text ? inside : this.place(text);
  }

  /** The word a position belongs to. て in 行って belongs to 行っ. */
  private wordAt(tokens: Placed[], position: number): Placed | undefined {
    let n = tokens.findIndex((t) => t.at <= position && position < t.at + t.surface_form.length);
    while (n > 0 && (tokens[n].pos === '助動詞' || tokens[n].pos_detail_1 === '接続助詞' || tokens[n].pos_detail_1 === '接尾') && ['動詞', '形容詞', '助動詞'].includes(tokens[n - 1].pos)) n--;
    return tokens[n];
  }

  /** Double-clicking 引っ越して selects only 引っ越し. Grow it to the end of the verb, but not into the grammar after it. */
  private wholeWord(text: string, start: number, tokens: Placed[]): string {
    const first = tokens.findIndex((t) => t.at === start);
    if (first < 0 || !['動詞', '形容詞'].includes(tokens[first].pos)) return text;
    let best = text;
    let span = '';
    for (const t of tokens.slice(first, first + MAX_SPAN)) {
      if (span && !['助動詞', '助詞', '動詞'].includes(t.pos)) break;
      span += t.surface_form;
      if (span.length <= text.length || !span.startsWith(text)) continue;
      if (this.matches(span).some((m) => !hasGrammar(m) && m.steps.length && m.lemma === tokens[first].basic_form)) best = span;
    }
    return best;
  }

  /** Every dictionary word the text could be. */
  private matches(text: string): Match[] {
    const found: Match[] = [];
    for (const d of deinflect(text)) {
      for (const entry of this.dictionary.find(d.lemma)) {
        if (entry.s.some((s) => matchesClass(s.p, d.classes))) found.push({ entry, ...d });
      }
      // 勉強する is stored as the noun 勉強.
      if ((d.classes & VS || d.lemma === text) && d.lemma.length > 2 && d.lemma.endsWith('する')) {
        for (const entry of this.dictionary.find(d.lemma.slice(0, -2))) {
          if (entry.s.some((s) => s.p.includes('vs'))) found.push({ entry, ...d, suffix: 'する' });
        }
      }
    }
    for (const [ending, form] of [['な', 'な'], ['に', 'に']]) {
      if (!text.endsWith(ending) || text.length < 2) continue;
      const lemma = text.slice(0, -1);
      for (const entry of this.dictionary.find(lemma)) {
        if (entry.s.some((s) => s.p.includes('adj-na'))) found.push({ entry, lemma, classes: 0, steps: [form] });
      }
    }
    return found;
  }

  private word(text: string, token: Placed | undefined, hasContext: boolean): Card | null {
    if (Object.hasOwn(PATTERNS, text)) return null;
    let matches = this.matches(text).filter((m) => !hasGrammar(m) && !isGreeting(m, text));
    if (!matches.length) return null;

    const isTokenLemma = (m: Match) => token !== undefined && (m.lemma === token.basic_form || m.entry.k.includes(token.basic_form));
    const reading = toHiragana(token?.surface_form === text ? token.reading ?? '' : '');
    // Even alone, して is する and not the rare noun 仕手.
    const isKanaVerb = token?.pos === '動詞' && !KANJI.test(text);
    const score = (m: Match) =>
      (isTokenLemma(m) ? (hasContext ? 40 : isKanaVerb ? 30 : 0) : 0) + this.fits(m.entry, token) - oddSpelling(m) + (m.steps.length ? 0 : 30) + (reading && m.entry.r.some(([r]) => toHiragana(r) === reading) ? 20 : 0) +
      (this.usuallyKana(m.entry) === !KANJI.test(text) ? 2 : 0) + (KANJI.test(text) ? 0 : this.kanaBonus(m.entry)) + (99 - m.entry.f) / 10;
    matches.sort((a, b) => score(b) - score(a));

    // Rare words and accidental readings such as a bare verb stem only count when nothing better fits.
    const likely = matches.filter((m, n) => n === 0 || (m.entry.f < 99 && (isTokenLemma(m) || !isBareForm(m.steps))));
    const unique = new Map<number, Match>();
    for (const m of likely) if (!unique.has(m.entry.i)) unique.set(m.entry.i, m);
    matches = [...unique.values()].slice(0, MAX_CANDIDATES);

    const candidates = matches.map((m) => { const c = this.candidate(text, m, reading); return { ...c, ...this.twoWays(text, c.reading) }; });
    const [first] = candidates;
    let gap: Gap | null = null;
    if (candidates.length > 1) gap = 'ambiguous';
    else if (first.senses.length > EASY_SENSES) gap = 'many-meanings';
    else if (!first.senses.some((s) => s.example)) gap = 'no-example';
    return { kind: 'word', text, candidates, gap, kanji: this.kanjiIn(first.lemma) };
  }

  /**
   * The frequencies come from newspapers, where そう is more often a surname or a monk than "so". In plain kana, the small
   * words of everyday Japanese are far more likely.
   */
  private kanaBonus(entry: Entry): number {
    if (entry.f >= 99 || !this.usuallyKana(entry)) return 0;
    const { p } = entry.s[0];
    if (p.some((code) => SMALL_WORDS.has(code))) return 12;
    // Newspapers count every なる as 生る "to bear fruit". Words with many meanings are the everyday ones.
    if (p.some((code) => code.startsWith('v'))) return 6 + Math.min(entry.s.length, 5);
    // Some particles also have rare uses, such as こと in commands, which must not beat the common noun.
    return p.includes('prt') ? 4 : p.includes('adj-pn') ? 6 : 0;
  }

  /** The tokenizer knows an adverb, an interjection or an ending such as さん when it sees one. */
  private fits(entry: Entry, token: Token | undefined): number {
    const kind = kindOf(token);
    return kind && (kind === 'adv' ? entry.s.some((s) => s.p.includes(kind)) : entry.s[0].p.includes(kind)) ? 15 : 0;
  }

  private usuallyKana = (entry: Entry) => !entry.k.length || (entry.s[0].m?.includes('uk') ?? false);

  /** Marks a word that a voice could read in another way than here, such as 市場, which is いちば or しじょう. */
  private twoWays(text: string, reading: string): { twoWays?: true } {
    if (!KANJI.test(text)) return {};
    const others = () => this.matches(text).some((m) => m.entry.f < 99 && !isBareForm(m.steps) && toHiragana(this.candidate(text, m, '').reading) !== toHiragana(reading));
    return FORMAL_TOO.test(text) || others() ? { twoWays: true } : {};
  }

  private candidate(text: string, m: Match, tokenReading: string): Candidate {
    const { entry } = m;
    const base = m.suffix ? m.lemma.slice(0, -m.suffix.length) : m.lemma;
    const spelled = entry.k.includes(base) ? base : undefined;
    const readings = entry.r.filter(([, only]) => !only || !spelled || only.includes(spelled)).map(([r]) => r);
    const baseReading = !spelled && entry.r.some(([r]) => r === base) ? base
      : (!m.steps.length && readings.find((r) => toHiragana(r) === tokenReading)) || readings[0] || entry.r[0][0];
    const written = spelled ?? (KANJI.test(base) ? base : this.usuallyKana(entry) ? base : entry.k[0]);
    const lemma = written + (m.suffix ?? '');
    const lemmaReading = baseReading + (m.suffix ?? '');
    const inflected = m.steps.length > 0;
    const forms = tidy(m.steps).filter(isPlain);
    const senses = usable(entry.s, m.classes);
    return {
      id: entry.i, lemma, lemmaReading,
      reading: inflected ? inflectReading(text, m.lemma, lemmaReading) : lemmaReading,
      pos: m.suffix ? 'する verb' : posName(senses[0].p, inflected),
      form: !forms.length ? '' : forms.at(-1) === 'stem' ? forms.join(' + ') : `${forms.join(' + ')} form`,
      senses: senses.map((s) => ({ gloss: s.g.join('; '), example: s.x })),
    };
  }

  private kanjiIn(text: string): KanjiInfo[] {
    return [...new Set([...text].filter((c) => KANJI.test(c)))].slice(0, 5).map((c) => this.dictionary.kanji(c)).filter((k) => k !== null);
  }

  /** A sentence, one word at a time, with the particles and grammar after each word. */
  private parts(tokens: Placed[]): Part[] {
    const parts: Part[] = [];
    for (let i = 0; i < tokens.length;) {
      const token = tokens[i];
      if (token.pos === '記号' || !token.surface_form.trim()) { i++; continue; }
      const counted = this.counted(tokens, i);
      if (counted) { parts.push(counted.part); i += counted.length; continue; }
      // お寿司 is 寿司, said politely.
      if (/^[おご御]$/.test(token.surface_form) && token.pos === '接頭詞' && tokens[i + 1]?.pos === '名詞' && this.longestWord(tokens, i).length === 1) {
        const { part, length } = this.longestWord(tokens, i + 1);
        parts.push({ ...part, text: token.surface_form + part.text, reading: this.read([token]) + part.reading });
        i += 1 + length;
        continue;
      }
      const polite = this.politeVerb(tokens, i);
      if (polite) { parts.push(polite.part); i += polite.length; continue; }
      // 店員さん and 友達たち are one word to a reader.
      if (token.pos_detail_1 === '接尾' && Object.hasOwn(PEOPLE, token.surface_form) && parts.length && tokens[i - 1]?.pos === '名詞') {
        const person = parts.at(-1)!;
        person.text += token.surface_form;
        person.reading += this.read([token]);
        if (PEOPLE[token.surface_form]) person.notes.push(PEOPLE[token.surface_form]);
        i++;
        continue;
      }
      const particle = parts.length && !this.pattern(tokens, i) ? particleNote(token) : null;
      const previous = parts.at(-1);
      const afterForeign = i > 0 && FOREIGN.test(tokens[i - 1].surface_form.trim());
      if (particle && afterForeign) { parts.push({ text: token.surface_form, reading: toHiragana(token.surface_form), gloss: '', notes: [particle] }); i++; continue; }
      if (particle && previous && tokens[i - 1]?.pos !== '記号') {
        previous.text += token.surface_form;
        previous.reading += toHiragana(token.surface_form);
        previous.notes.push(particle);
        i++;
        // でした and だった are one word to a reader.
        if (particle === 'was' && tokens[i]?.surface_form === 'た') { previous.text += 'た'; previous.reading += 'た'; i++; }
        continue;
      }
      const { part, length } = this.pattern(tokens, i) ?? this.longestWord(tokens, i);
      // A word in another language, or a sign that the tokenizer takes for a word. T in Tシャツ is part of a longer one.
      if (!FOREIGN.test(part.text)) parts.push(part);
      i += length;
    }
    return parts;
  }

  /** お持ちします and お帰りになる: what I do for you, and what someone I look up to does. */
  private politeVerb(tokens: Placed[], i: number): { part: Part; length: number } | null {
    const [first, stem, next] = tokens.slice(i, i + 3);
    if (first?.pos !== '接頭詞' || !/^[おご御]$/.test(first.surface_form) || !stem || !next || !(stem.pos === '動詞' || stem.pos === '名詞')) return null;
    const respectful = next.surface_form === 'に' && tokens[i + 3]?.basic_form === 'なる';
    if (!respectful && !(next.basic_form === 'する' && next.pos === '動詞')) return null;
    const rest = this.longestWord(tokens, i + (respectful ? 3 : 2));
    const length = (respectful ? 3 : 2) + rest.length;
    const gloss = stem.pos === '名詞' ? this.longestWord(tokens, i + 1).part.gloss
      : this.dictionary.find(stem.basic_form).filter((e) => e.s[0].p.some((p) => p.startsWith('v'))).sort((a, b) => a.f - b.f)[0]?.s[0].g[0] ?? '';
    const all = tokens.slice(i, i + length);
    const note = respectful ? `${first.surface_form}〜になる: respectful, they do` : `${first.surface_form}〜する: humble, I do for you`;
    return { part: { text: all.map((t) => t.surface_form).join(''), reading: this.read(all), gloss, notes: [note, ...rest.part.notes] }, length };
  }

  private span(tokens: Placed[], i: number, length: number): string | null {
    const slice = tokens.slice(i, i + length);
    return slice.length < length || slice.some((t) => t.pos === '記号') ? null : slice.map((t) => t.surface_form).join('');
  }

  /** 三冊 and 二十三歳 are one word to a reader: a number and what is counted. */
  private counted(tokens: Placed[], i: number): { part: Part; length: number } | null {
    let end = i;
    while (tokens[end]?.pos_detail_1 === '数') end++;
    const counter = tokens[end];
    if (end === i || counter?.pos_detail_1 !== '接尾') return null;
    const number = tokens.slice(i, end).map((t) => t.surface_form).join('');
    const text = number + counter.surface_form;
    const usual = COUNTERS[counter.surface_form];
    // 一人 and 二十歳 have entries of their own.
    if (!usual && this.dictionary.find(text).some((e) => e.f < 99)) return null;
    const read = this.read([counter]);
    const senses = this.dictionary.find(counter.surface_form).filter((e) => e.r.some(([r]) => toHiragana(r) === read)).flatMap((e) => usable(e.s, 0));
    const counts = usual ?? (senses.find((s) => s.p.includes('ctr')) ?? senses.find((s) => s.p.some((p) => p.endsWith('suf'))) ?? senses[0])?.g[0];
    return { part: { text, reading: this.read(tokens.slice(i, end + 1)), gloss: number !== '何' ? String(numberIn(number) ?? number) : /^[時月日年分]$/.test(counter.surface_form) ? 'what' : 'how many', notes: counts ? [counts] : [] }, length: end + 1 - i };
  }

  /** A grammar pattern such as ことになりました, which only counts after another word. */
  private pattern(tokens: Placed[], i: number): { part: Part; length: number } | null {
    if (i === 0 || tokens[i - 1].pos === '記号' || tokens[i].pos_detail_1 === '接尾') return null;
    for (let length = Math.min(MAX_SPAN, tokens.length - i); length > 0; length--) {
      const text = this.span(tokens, i, length);
      // 静かなところだ is a place. Only after a verb is it a point in time.
      const before = tokens[i - 1];
      if (!text || (text.startsWith('ところ') && (!['動詞', '助動詞'].includes(before.pos) || before.surface_form === 'な'))) continue;
      // ところでした is ところだ, only polite and past.
      const copula = text.match(/^(.+)(です|でした|だった)$/);
      if (copula && !Object.hasOwn(PATTERNS, text) && Object.hasOwn(PATTERNS, `${copula[1]}だ`)) {
        return { part: { text, reading: this.read(tokens.slice(i, i + length)), gloss: PATTERNS[`${copula[1]}だ`], notes: copula[2] === 'です' ? [] : ['past'] }, length };
      }
      const hit = deinflect(text).find((d) => !hasGrammar(d) && Object.hasOwn(PATTERNS, d.lemma));
      if (hit) return { part: { text, reading: this.read(tokens.slice(i, i + length)), gloss: PATTERNS[hit.lemma], notes: notesFor(hit.steps) }, length };
    }
    return null;
  }

  private longestWord(tokens: Placed[], i: number): { part: Part; length: number } {
    const token = tokens[i];
    const functional = token.pos === '助詞' || token.pos === '助動詞';
    for (let length = functional ? 1 : Math.min(MAX_SPAN, tokens.length - i); length > 0; length--) {
      const text = this.span(tokens, i, length);
      if (!text) continue;
      const last = tokens[i + length - 1];
      const candidates = this.matches(text).filter((m) => {
        if (length === 1) return !hasGrammar(m);
        if (isGreeting(m, text)) return false;
        const sameWord = m.lemma === token.basic_form || (m.suffix !== undefined && m.lemma === token.surface_form + m.suffix);
        // よう in ような only says what something is like. It is not the noun 陽 "the positive".
        if (sameWord) return (m.steps.length > 0 || m.suffix !== undefined) && !(token.pos_detail_1 === '非自立' && m.steps.at(-1) === 'な');
        // A longer word in the dictionary, such as 一緒に or 気になる. It has to be a known one, so particles are not swallowed by chance.
        if (['助詞', '助動詞'].includes(last.pos) && !m.steps.length && text.length <= 2) return false;
        // Set phrases that are verbs, such as 写真を撮る, take the same grammar as any other verb.
        if (hasGrammar(m) && m.lemma.length > 3 && m.entry.s[0].p.includes('exp')) return true;
        if (hasGrammar(m) || isBareForm(m.steps) || m.steps.at(-1) === 'な') return false;
        return m.entry.f < 99 || m.entry.s[0].p.includes('adj-pn') || (m.entry.s[0].p.includes('exp') && text.length > 3);
      });
      if (!candidates.length) continue;
      const read = this.read(tokens.slice(i, i + length));
      // 遅く is "late" and 早く is "early" when they say how something is done, though 遅い starts with "slow".
      const isAdverb = length === 1 && token.pos === '形容詞' && text.endsWith('く');
      const score = (m: Match) => (m.lemma === token.basic_form ? 40 : 0) + (m.steps.length ? 0 : 20) +
        (isAdverb && !m.steps.length && m.entry.s[0].p.includes('adv') ? 25 : 0) +
        (m.entry.r.some(([r]) => toHiragana(r) === read) ? 20 : 0) + (this.usuallyKana(m.entry) === !KANJI.test(text) ? 2 : 0) +
        (KANJI.test(text) ? 0 : this.kanaBonus(m.entry)) + (length === 1 ? this.fits(m.entry, token) : 0) - oddSpelling(m) + (99 - m.entry.f) / 10 - m.steps.length;
      const best = candidates.sort((a, b) => score(b) - score(a))[0];
      const senses = usable(best.entry.s, best.classes);
      const kind = length === 1 ? kindOf(token) : null;
      const sense = senses.find((s) => kind && s.p.includes(kind)) ?? senses[0];
      // A single kana that is left over is a sound, not a noun that is normally written with a kanji.
      const leftOver = text.length === 1 && !KANJI.test(text) && !this.usuallyKana(best.entry);
      // よう after a verb, as in 忘れないよう, is not the noun 陽.
      const isYou = text === 'よう' && token.pos_detail_1 === '非自立';
      // The tokenizer reads 一人 letter by letter, as いちにん.
      const known = length === 1 || best.steps.length || best.suffix;
      const reading = known ? read : best.entry.r[0][0];
      return {
        part: { text, reading, ...this.twoWays(text, reading), gloss: isYou ? 'so that; like' : leftOver ? '' : sense.g[0], notes: [...(best.suffix ? ['する: do'] : []), ...notesFor(best.steps)] },
        length,
      };
    }
    return { part: { text: token.surface_form, reading: this.read([token]), gloss: token.pos_detail_1 === '固有名詞' ? 'a name' : '', notes: [] }, length: 1 };
  }

  private read = (tokens: Token[]) => tokens.map((t) => toHiragana(t.reading ?? t.surface_form)).join('');
}

/** 虹 is a rainbow. Some people also write it for 二次, which the dictionary lists only so that it can be found. */
const oddSpelling = ({ entry, lemma, suffix }: Match) => {
  const base = suffix ? lemma.slice(0, -suffix.length) : lemma;
  return KANJI.test(base) && !entry.k.includes(base) ? 25 : 0;
};

/** 今日は is an old spelling of こんにちは, but nearly always it is きょう and は. */
const isGreeting = (m: Match, text: string) => /^今[日晩]は$/.test(text) && m.entry.s[0].p.includes('int');

/** 二十三 -> 23. Null for anything it does not know, such as 数 in 数人. */
function numberIn(text: string): number | null {
  const digits = text.normalize('NFKC');
  if (/^\d+$/.test(digits)) return Number(digits);
  let total = 0, part = 0, digit = 0;
  for (const c of digits) {
    const value = '〇一二三四五六七八九'.indexOf(c);
    const unit = { 十: 10, 百: 100, 千: 1000 }[c];
    if (value >= 0) digit = digit * 10 + value;
    else if (unit) { part += (digit || 1) * unit; digit = 0; }
    else if (c === '万') { total += (part + digit || 1) * 10_000; part = digit = 0; }
    else return null;
  }
  return total + part + digit;
}

const kindOf = (token: Token | undefined) => (!token ? null : token.pos_detail_1 === '接尾' ? 'suf' : SAME_KIND[token.pos] ?? null);

/** Leaves out meanings no longer in use, unless there is nothing else. */
function usable(senses: Sense[], classes: number): Sense[] {
  const fitting = senses.filter((s) => matchesClass(s.p, classes) || s.p.includes('vs'));
  const current = fitting.filter((s) => !s.m?.some((m) => ['arch', 'obs', 'rare'].includes(m)));
  return current.length ? current : fitting.length ? fitting : senses;
}

/** A bare stem or command is a common accident: 引っ越し is a noun far more often than half a verb. */
const isBareForm = (steps: (string | Grammar)[]) => steps.at(-1) === 'stem' || steps.at(-1) === 'command';

/** Drops steps that the next one already says, and settles られる after a causative. */
function tidy(steps: (string | Grammar)[]): (string | Grammar)[] {
  return steps.flatMap((step, n) => {
    const next = steps[n + 1];
    if (step === 'negative' && next && !isPlain(next) && next.name.startsWith('な')) return [];
    if (step === 'て' && n < steps.length - 1) return [];
    if (step === 'passive or potential' && steps[n - 1] === 'causative') return ['passive'];
    return [step];
  });
}

/** Notes for a breakdown row. Politeness changes nothing in the meaning, so it is left out. */
function notesFor(steps: (string | Grammar)[]): string[] {
  return tidy(steps).flatMap((step) => {
    if (!isPlain(step)) return [`${step.name}: ${step.note}`];
    if (step === 'て' || step === 'polite て') return ['and then'];
    if (['polite', 'stem', 'adverb', 'に', 'な', 'noun'].includes(step)) return [];
    return [step.replace('polite ', '')];
  });
}

/** ひっこす + 引っ越して -> ひっこして. 来る is the one verb whose stem is read differently in each form. */
export function inflectReading(text: string, lemma: string, lemmaReading: string): string {
  let shared = 0;
  while (shared < text.length && text[shared] === lemma[shared]) shared++;
  const tail = lemma.slice(shared);
  const ending = text.slice(shared);
  if (lemma.endsWith('来る') && lemmaReading.endsWith('くる')) {
    const sound = /^(ない|なか|な|られ|させ|よう|い|ず)/.test(ending) ? 'こ' : /^れば/.test(ending) ? 'く' : 'き';
    return lemmaReading.slice(0, -2) + sound + ending;
  }
  return lemmaReading.endsWith(tail) ? lemmaReading.slice(0, lemmaReading.length - tail.length) + ending : lemmaReading;
}

