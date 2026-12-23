import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { test } from 'node:test';
import { CARD_SYSTEM, CHECK_SYSTEM, TRANSLATE_SYSTEM, cardPrompt, chatSystem, parseCard, systemFor } from '../src/background/prompts';
import { withoutEmoji } from '../src/emoji';
import { cardKey } from '../src/background/store';
import { correctedParts, sameMeanings, type PhraseCard, type WordCard } from '../src/types';

const card: WordCard = {
  kind: 'word', text: '通って', gap: 'ambiguous', kanji: [],
  candidates: [{ id: 1, lemma: '通う', lemmaReading: 'かよう', reading: 'かよって', pos: 'Verb', form: 'て form', senses: [{ gloss: 'to go to and from' }, { gloss: 'to attend', example: ['父は会社に通っている。', 'x'] }] }],
};

test('reads a full answer and leaves out empty lines', () => {
  assert.deepEqual(parseCard('PICK: 1.2\nMEANING: to go regularly\nINSIGHT: one\nWATCH: -\nEXAMPLE: -\nENGLISH: -', card), { pick: [0, 1], meaning: 'to go regularly', insight: 'one' });
});

test('reads an answer that is still being written', () => {
  assert.deepEqual(parseCard('PICK: 1.2\nMEANING: to go reg', card), { pick: [0, 1], meaning: 'to go reg' });
  assert.deepEqual(parseCard('MEANING: to go\nINSI', card), { meaning: 'to go' });
  assert.deepEqual(parseCard('MEANING:', card), {});
});

test('reads an answer from a model that decorates it', () => {
  assert.deepEqual(parseCard('```\n**PICK:** 1.2\n**MEANING**: to go regularly\n- INSIGHT: **one** thing\n```', card), { pick: [0, 1], meaning: 'to go regularly', insight: 'one thing' });
  assert.deepEqual(parseCard('**PICK:** 1.2\n**MEAN', card), { pick: [0, 1] });
});

test('ignores a pick that does not exist and keeps wrapped lines', () => {
  assert.deepEqual(parseCard('PICK: 4.9\nINSIGHT: first\nsecond line', card), { insight: 'first second line' });
});

const phrase: PhraseCard = {
  kind: 'phrase', text: '角を曲がる',
  parts: [{ text: '角を', reading: 'かどを', gloss: 'corner', notes: ['object'] }, { text: '曲がる', reading: 'まがる', gloss: 'to bend', notes: [] }],
};

test('Haiku sees the word list and corrects the rows that do not fit', () => {
  const query = { text: phrase.text, sentence: phrase.text, offset: 0 };
  assert.match(cardPrompt(phrase, query), /Word list\n1\. 角を: corner \(object\)\n2\. 曲がる: to bend\n/);
  const answer = parseCard('TRANSLATION: Turn the corner.\nWORDS: 2="to turn"; 9=nothing\n', phrase);
  assert.deepEqual(answer, { words: [{ row: 1, text: '曲がる', gloss: 'to turn' }], translation: 'Turn the corner.' });
  assert.deepEqual(correctedParts(phrase.parts, answer.words).map((p) => p.gloss), ['corner', 'to turn']);
  assert.match(chatSystem(phrase, query, answer), /2\. 曲がる: to turn/);
  assert.deepEqual(parseCard('TRANSLATION: one\nWORDS: -\n', phrase), { translation: 'one' });
  assert.deepEqual(parseCard('WORDS: 2=to tu', phrase), {}, 'half a word is not shown');
  assert.equal(correctedParts([phrase.parts[0]], [{ row: 0, text: '曲がる', gloss: 'to turn' }])[0].gloss, 'corner', 'the list has changed since');
});

test('text the learner wrote is checked, text they read is only translated', () => {
  const read = { text: phrase.text, sentence: phrase.text, offset: 0 };
  const mine = { ...read, mine: true };
  assert.equal(systemFor(phrase, read), TRANSLATE_SYSTEM);
  assert.equal(systemFor(phrase, mine), CHECK_SYSTEM);
  assert.equal(systemFor(card, mine), CARD_SYSTEM, 'a single word is still explained');
  assert.match(cardPrompt(phrase, read), /Write: TRANSLATION, WORDS$/);
  assert.match(cardPrompt(phrase, mine), /Write: CHECK, FIXED, WHY, TRANSLATION, WORDS$/);
  assert.notEqual(cardKey(phrase, read), cardKey(phrase, mine));
});

test('reads what is wrong and what is right', () => {
  const own: PhraseCard = { ...phrase, text: '角に曲がる。' };
  const wrong = 'CHECK: wrong\nFIXED: 角を曲がる。\nWHY: The place you turn at takes を.\nTRANSLATION: To turn at the corner.\nWORDS: -\n';
  assert.deepEqual(parseCard(wrong, own), { check: 'wrong', fixed: '角を曲がる。', why: 'The place you turn at takes を.', translation: 'To turn at the corner.' });
  assert.deepEqual(parseCard('CHECK: wrong\nFIXED: 角を', own), { check: 'wrong' }, 'half a correction is not shown');
  assert.deepEqual(parseCard('CHECK: right\nFIXED: -\nWHY: It is fine.\nTRANSLATION: one\n', own), { check: 'right', translation: 'one' });
  assert.deepEqual(parseCard('CHECK: wrong\nFIXED: 角に曲がる\nWHY: No full stop.\n', own), { check: 'right' }, 'punctuation is not a mistake');
  assert.deepEqual(parseCard('CHECK: wrong\nFIXED: -\nWHY: 曲がる takes を.\nTRANSLATION: one\n', own), { check: 'wrong', translation: 'one' }, 'no reason without a correction');
  assert.match(chatSystem(own, { text: own.text, sentence: own.text, offset: 0, mine: true }, parseCard(wrong, own)), /wrote the text themselves[^]*Corrected: 角を曲がる。\nWhy: The place/);
  assert.deepEqual(sameMeanings([{ ...phrase.parts[1] }], [{ ...phrase.parts[1], gloss: 'to turn' }])[0].gloss, 'to turn');
});

test('a correction is about the selected text and keeps its emoji', () => {
  const fix = (text: string, sentence: string, fixed: string) => parseCard(`CHECK: wrong\nFIXED: ${fixed}\n`, { ...phrase, text }, { text, sentence, offset: sentence.indexOf(text), mine: true }).fixed;
  assert.equal(fix('水を飲むました。', '妹と会って、店で水を飲むました。', '水を飲みました。'), '水を飲みました。');
  assert.equal(fix('水を飲むました。', '妹と会って、店で水を飲むました。', '妹と会って、店で水を飲みました。'), '水を飲みました。', 'not the rest of the sentence again');
  assert.equal(fix('水を飲むました', '水を飲むました。', '水を飲みました。'), '水を飲みました', 'the full stop is already there');
  const text = '海は楽しいでした\u{1F60A}また行くたいな\u2757';
  assert.equal(fix(text, text, '海は楽しかったですまた行きたいな'), '海は楽しかったです\u{1F60A}また行きたいな\u2757');
  assert.equal(parseCard('CHECK: wrong\nFIXED: 楽しかった\n', { ...phrase, text: '楽しかった\u{1F60A}' }).check, 'right');
  assert.equal(fix('昨日は友達と海で泳いで、とても疲れるました。', '昨日は友達と海で泳いで、とても疲れるました。', '疲れました。'), undefined, 'most of the text is gone');
  assert.equal(fix('夏休みにmountainに登ります。', '夏休みにmountainに登ります。', '夏休みに山に登ります。'), '夏休みに山に登ります。');
  assert.equal(fix('買いました新しい靴を先週妹と。', '買いました新しい靴を先週妹と。', '先週妹と新しい靴を買いました。'), '先週妹と新しい靴を買いました。', 'words may move');
  assert.equal(fix('わたしはきのうあたらしいくつをかうました', 'わたしはきのうあたらしいくつをかうました', '私は昨日新しい靴を買いました'), '私は昨日新しい靴を買いました');
  assert.equal(fix('雨だった', '雨だった', 'This is fine.'), undefined);
  assert.equal(fix('寒いだ', '外は寒いだ。', '寒いです。'), '寒いです', 'the full stop behind it stays where it is');
});

test('an answer saved for a word everywhere never sees the sentence', () => {
  const prompt = cardPrompt({ ...card, gap: 'no-example' }, { text: '通って', sentence: '秘密の文', offset: 0 });
  assert.doesNotMatch(prompt, /秘密/);
});

test('answers about a word are shared, answers about a sentence are not', () => {
  const at = (sentence: string) => ({ text: '通って', sentence, offset: 0 });
  assert.notEqual(cardKey(card, at('ジムに通って')), cardKey(card, at('学校に通って')));
  const plain: WordCard = { ...card, gap: 'no-example' };
  assert.equal(cardKey(plain, at('ジムに通って')), cardKey({ ...plain, text: '通います' }, at('学校に通います')));
});

test('a word without its sentence is explained by its most common use', () => {
  const prompt = cardPrompt(card, { text: '通って', sentence: '通って', offset: 0, alone: true });
  assert.match(prompt, /not known/);
  assert.doesNotMatch(prompt, /<sentence>/);
});

test('emojis are removed, Japanese symbols are not', () => {
  assert.equal(withoutEmoji('良い\u{1F600} です\u{2764}\uFE0F ㊗ 〜 ★ 〒'), '良い です ㊗ 〜 ★ 〒');
});

test('there are no emojis in the extension or its prompts', () => {
  for (const system of [CARD_SYSTEM, CHECK_SYSTEM, TRANSLATE_SYSTEM]) assert.doesNotMatch(system, /\p{Emoji_Presentation}/u);
  for (const file of [...globSync('src/**/*.{ts,css}'), ...globSync('static/*.{html,css,json}'), ...globSync('*.md')]) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u, file);
  }
});
