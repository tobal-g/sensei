/**
 * Works backwards from the form on the page to the dictionary form:
 * 引っ越しました -> 引っ越す (polite past), 行ってみたい -> 行く (てみる, たい).
 */

export const V1 = 1, V5 = 2, VK = 4, VS = 8, ADJ = 16;
const TE = 32;

/** A grammar pattern worth explaining, as opposed to a plain verb form. */
export interface Grammar { name: string; note: string }

export interface Deinflection {
  lemma: string;
  /** Word classes the lemma may have. 0 means the text is already as written in the dictionary. */
  classes: number;
  /** From the dictionary form outwards: plain forms such as "causative", and grammar patterns. */
  steps: (string | Grammar)[];
}

interface Rule { from: string; to: string; needs: number; gives: number; form?: string; grammar?: Grammar }

const rules: Rule[] = [];
/** `needs` is the class the inflected text itself must have; 0 means nothing may follow it. */
const add = (from: string, to: string, needs: number, gives: number, form?: string, grammar?: Grammar) =>
  rules.push({ from, to, needs, gives, form, grammar });

const g = (name: string, note: string): Grammar => ({ name, note });

/** Everything that attaches to a verb stem. `a i e o te ta` are the stem's endings for this verb class. */
function verb(to: string, gives: number, s: { a: string; i: string; ba: string; o: string; te: string; ta: string; command: string[] }) {
  add(`${s.a}ない`, to, ADJ, gives, 'negative');
  add(`${s.a}ず`, to, 0, gives, 'negative (ず)');
  add(`${s.a}ずに`, to, 0, gives, undefined, g('ずに', 'without doing'));
  add(`${s.a}ぬ`, to, 0, gives, 'negative (ぬ)');
  add(`${s.i}ます`, to, 0, gives, 'polite');
  add(`${s.i}ました`, to, 0, gives, 'polite past');
  add(`${s.i}ません`, to, 0, gives, 'polite negative');
  add(`${s.i}ませんでした`, to, 0, gives, 'polite past negative');
  add(`${s.i}ましょう`, to, 0, gives, 'polite "let\'s"');
  add(`${s.i}ませんか`, to, 0, gives, undefined, g('ませんか', 'won\'t you? (an invitation)'));
  add(`${s.i}まして`, to, 0, gives, 'polite て');
  add(`${s.i}たい`, to, ADJ, gives, undefined, g('たい', 'want to'));
  add(`${s.i}たがる`, to, V5, gives, undefined, g('たがる', 'someone else wants to'));
  add(`${s.i}なさい`, to, 0, gives, undefined, g('なさい', 'firm instruction'));
  add(`${s.i}ながら`, to, 0, gives, undefined, g('ながら', 'while doing'));
  add(`${s.i}そう`, to, 0, gives, undefined, g('そう', 'looks like it will'));
  add(`${s.i}すぎる`, to, V1, gives, undefined, g('すぎる', 'too much'));
  add(`${s.i}過ぎる`, to, V1, gives, undefined, g('すぎる', 'too much'));
  add(`${s.i}やすい`, to, ADJ, gives, undefined, g('やすい', 'easy to'));
  add(`${s.i}にくい`, to, ADJ, gives, undefined, g('にくい', 'hard to'));
  add(`${s.i}始める`, to, V1, gives, undefined, g('始める', 'start doing'));
  add(`${s.i}終わる`, to, V5, gives, undefined, g('終わる', 'finish doing'));
  add(`${s.i}続ける`, to, V1, gives, undefined, g('続ける', 'keep doing'));
  if (s.i) add(s.i, to, 0, gives, 'stem');
  add(s.ba, to, 0, gives, 'ば');
  add(s.o, to, 0, gives, '"let\'s"');
  add(s.te, to, TE, gives, 'て');
  add(s.ta, to, 0, gives, 'past');
  add(`${s.ta}ら`, to, 0, gives, undefined, g('たら', 'if, when'));
  add(`${s.ta}り`, to, 0, gives, undefined, g('たり', 'things like doing'));
  for (const c of s.command) add(c, to, 0, gives, 'command');
}

// う-verbs: ending, then its あ い え お sounds, then て and た.
for (const [u, a, i, e, o, te, ta] of [
  ['う', 'わ', 'い', 'え', 'お', 'って', 'った'], ['く', 'か', 'き', 'け', 'こ', 'いて', 'いた'],
  ['ぐ', 'が', 'ぎ', 'げ', 'ご', 'いで', 'いだ'], ['す', 'さ', 'し', 'せ', 'そ', 'して', 'した'],
  ['つ', 'た', 'ち', 'て', 'と', 'って', 'った'], ['ぬ', 'な', 'に', 'ね', 'の', 'んで', 'んだ'],
  ['ぶ', 'ば', 'び', 'べ', 'ぼ', 'んで', 'んだ'], ['む', 'ま', 'み', 'め', 'も', 'んで', 'んだ'],
  ['る', 'ら', 'り', 'れ', 'ろ', 'って', 'った'],
]) {
  verb(u, V5, { a, i, ba: `${e}ば`, o: `${o}う`, te, ta, command: [e] });
  add(`${e}る`, u, V1, V5, 'potential');
  add(`${a}れる`, u, V1, V5, 'passive');
  add(`${a}せる`, u, V1, V5, 'causative');
  if (u !== 'す') add(`${a}される`, u, V1, V5, 'causative-passive');
}
// る-verbs drop る.
verb('る', V1, { a: '', i: '', ba: 'れば', o: 'よう', te: 'て', ta: 'た', command: ['ろ'] });
add('られる', 'る', V1, V1, 'passive or potential');
add('れる', 'る', V1, V1, 'potential');
add('させる', 'る', V1, V1, 'causative');
add('', 'る', 0, V1, 'stem');
// 行く is a う-verb with its own て and た.
for (const iku of ['行', 'い']) {
  add(`${iku}って`, `${iku}く`, TE, V5, 'て');
  add(`${iku}った`, `${iku}く`, 0, V5, 'past');
  add(`${iku}ったら`, `${iku}く`, 0, V5, undefined, g('たら', 'if, when'));
  add(`${iku}ったり`, `${iku}く`, 0, V5, undefined, g('たり', 'things like doing'));
}
// 来る and する change their stems.
for (const [dictionary, ki, ko, ku] of [['来る', '来', '来', '来'], ['くる', 'き', 'こ', 'く']]) {
  verb(dictionary, VK, { a: ko, i: ki, ba: `${ku}れば`, o: `${ko}よう`, te: `${ki}て`, ta: `${ki}た`, command: [`${ko}い`] });
  add(`${ko}られる`, dictionary, V1, VK, 'passive or potential');
  add(`${ko}させる`, dictionary, V1, VK, 'causative');
}
verb('する', VS, { a: 'し', i: 'し', ba: 'すれば', o: 'しよう', te: 'して', ta: 'した', command: ['しろ', 'せよ'] });
add('される', 'する', V1, VS, 'passive');
add('させる', 'する', V1, VS, 'causative');
add('できる', 'する', V1, VS, 'potential');
add('出来る', 'する', V1, VS, 'potential');

// A few polite verbs have い before ます where others have り.
for (const stem of ['いらっしゃ', 'おっしゃ', '仰', 'くださ', '下さ', 'なさ', 'ござ']) {
  for (const [ending, form] of [['ます', 'polite'], ['ました', 'polite past'], ['ません', 'polite negative'], ['ませんでした', 'polite past negative'], ['まして', 'polite て']]) add(`${stem}い${ending}`, `${stem}る`, 0, V5, form);
}

// Negatives behave like い-adjectives.
add('なければならない', 'ない', ADJ, ADJ, undefined, g('なければならない', 'have to'));
add('なければなりません', 'ない', 0, ADJ, undefined, g('なければならない', 'have to'));
add('なければいけない', 'ない', ADJ, ADJ, undefined, g('なければいけない', 'have to'));
add('なければいけません', 'ない', 0, ADJ, undefined, g('なければいけない', 'have to'));
add('なくてはいけない', 'ない', ADJ, ADJ, undefined, g('なくてはいけない', 'have to'));
add('なくてはならない', 'ない', ADJ, ADJ, undefined, g('なくてはならない', 'have to'));
for (const short of ['なきゃ', 'なくちゃ', 'ないと']) for (const rest of ['いけない', 'ならない', 'だめ', 'いけません', 'なりません']) add(short + rest, 'ない', 0, ADJ, undefined, g(short + rest, 'have to'));
add('なきゃ', 'ない', 0, ADJ, undefined, g('なきゃ', 'casual, have to'));
add('なくちゃ', 'ない', 0, ADJ, undefined, g('なくちゃ', 'casual, have to'));
add('なくてもいい', 'ない', ADJ, ADJ, undefined, g('なくてもいい', 'don\'t have to'));
add('ないで', 'ない', TE, ADJ, undefined, g('ないで', 'without doing; don\'t'));
// い-adjectives.
add('くない', 'い', ADJ, ADJ, 'negative');
add('かった', 'い', 0, ADJ, 'past');
add('かったら', 'い', 0, ADJ, undefined, g('たら', 'if, when'));
add('くて', 'い', TE, ADJ, 'て');
add('く', 'い', 0, ADJ, 'adverb');
add('ければ', 'い', 0, ADJ, 'ば');
add('さ', 'い', 0, ADJ, 'noun');
add('そう', 'い', 0, ADJ, undefined, g('そう', 'looks'));
add('すぎる', 'い', V1, ADJ, undefined, g('すぎる', 'too'));
add('くなる', 'い', V5, ADJ, undefined, g('くなる', 'become'));
add('くありません', 'い', 0, ADJ, 'polite negative');
add('いです', 'い', 0, ADJ);
add('かったです', 'い', 0, ADJ, 'past');

// What can follow て. Each has a で twin for verbs such as 読んで.
const afterTe: [string[], number, string | undefined, Grammar | undefined][] = [
  [['いる', 'る'], V1, 'ている', undefined],
  [['います'], 0, 'ています', undefined],
  [['みる', '見る'], V1, undefined, g('てみる', 'try doing, to see how it is')],
  [['しまう'], V5, undefined, g('てしまう', 'end up doing; do completely')],
  [['おく', '置く'], V5, undefined, g('ておく', 'do ahead of time')],
  [['ある'], V5, undefined, g('てある', 'has been done and stays that way')],
  [['くる', '来る'], VK, undefined, g('てくる', 'come to; do and come back')],
  [['いく', '行く'], V5, undefined, g('ていく', 'go on doing; do and go')],
  [['くれる'], V1, undefined, g('てくれる', 'someone does it for me')],
  [['もらう'], V5, undefined, g('てもらう', 'have someone do it')],
  [['あげる'], V1, undefined, g('てあげる', 'do it for someone')],
  [['いただく'], V5, undefined, g('ていただく', 'humble, have someone do it')],
  [['ほしい', '欲しい'], ADJ, undefined, g('てほしい', 'want someone to do')],
  [['ください', '下さい'], 0, undefined, g('てください', 'please do')],
  [['から'], 0, undefined, g('てから', 'after doing')],
  [['も'], 0, undefined, g('ても', 'even if')],
  [['もいい', 'もいいです'], 0, undefined, g('てもいい', 'it is okay to')],
  [['もいいですか', 'もいい？'], 0, undefined, g('てもいいですか', 'may I?')],
  [['はいけない', 'はいけません', 'はだめ', 'はだめです'], 0, undefined, g('てはいけない', 'must not')],
];
for (const [endings, needs, form, grammar] of afterTe) {
  for (const ending of endings) for (const te of ['て', 'で']) add(te + ending, te, needs, TE, form, grammar);
}
for (const [short, te] of [['ちゃう', 'て'], ['じゃう', 'で']]) add(short, te, V5, TE, undefined, g(short, 'casual てしまう, end up doing'));
for (const [short, te] of [['とく', 'て'], ['どく', 'で']]) add(short, te, V5, TE, undefined, g(short, 'casual ておく, do ahead of time'));

const byLastCharacter = new Map<string, Rule[]>();
for (const rule of rules) {
  const last = rule.from.at(-1) ?? '';
  byLastCharacter.set(last, [...(byLastCharacter.get(last) ?? []), rule]);
}

const MAX_STEPS = 7;

/** Every dictionary form the text could come from, starting with the text itself. Most are not real words: check them against the dictionary. */
export function deinflect(text: string): Deinflection[] {
  const results: (Deinflection & { depth: number })[] = [{ lemma: text, classes: 0, steps: [], depth: 0 }];
  const seen = new Set<string>();
  for (let n = 0; n < results.length; n++) {
    const current = results[n];
    if (current.depth === MAX_STEPS) continue;
    const start = current.depth === 0;
    for (const last of start ? [current.lemma.at(-1) ?? '', ''] : [current.lemma.at(-1) ?? '']) {
      for (const rule of byLastCharacter.get(last) ?? []) {
        if (!start && !(rule.needs & current.classes)) continue;
        if (!current.lemma.endsWith(rule.from)) continue;
        const lemma = current.lemma.slice(0, current.lemma.length - rule.from.length) + rule.to;
        // One character is only a verb on its own when it is する, 来る or 行く, which keep two.
        if (lemma.length < 2) continue;
        const step = rule.form ?? rule.grammar;
        const steps = step ? [step, ...current.steps] : current.steps;
        const key = `${lemma}|${rule.gives}|${steps.map((x) => (typeof x === 'string' ? x : x.name))}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ lemma, classes: rule.gives, steps, depth: current.depth + 1 });
      }
    }
  }
  return results.map(({ depth: _, ...rest }) => rest);
}

/** Whether a dictionary part of speech belongs to the classes a rule produced. */
export function matchesClass(pos: string[], classes: number): boolean {
  if (classes === 0) return true;
  return pos.some((p) =>
    (classes & V1 && p.startsWith('v1')) || (classes & V5 && p.startsWith('v5')) || (classes & VK && p === 'vk') ||
    (classes & VS && (p === 'vs-i' || p === 'vs-s' || p === 'vs')) || (classes & ADJ && (p === 'adj-i' || p === 'adj-ix')));
}

