import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { test } from 'node:test';
import { CARD_SYSTEM, cardPrompt, chatSystem, parseCard, withoutEmoji } from '../src/background/prompts';
import { cardKey } from '../src/background/store';
import { correctedParts, type PhraseCard, type WordCard } from '../src/types';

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
  const answer = parseCard('WORDS: 2="to turn"; 9=nothing\nINSIGHT: one', phrase);
  assert.deepEqual(answer, { words: [{ row: 1, text: '曲がる', gloss: 'to turn' }], insight: 'one' });
  assert.deepEqual(correctedParts(phrase.parts, answer.words).map((p) => p.gloss), ['corner', 'to turn']);
  assert.match(chatSystem(phrase, query, answer), /2\. 曲がる: to turn/);
  assert.deepEqual(parseCard('WORDS: -\nINSIGHT: one', phrase), { insight: 'one' });
  assert.deepEqual(parseCard('WORDS: 2=to tu', phrase), {}, 'half a word is not shown');
  assert.equal(correctedParts([phrase.parts[0]], [{ row: 0, text: '曲がる', gloss: 'to turn' }])[0].gloss, 'corner', 'the list has changed since');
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
  assert.doesNotMatch(CARD_SYSTEM, /\p{Emoji_Presentation}/u);
  for (const file of [...globSync('src/**/*.{ts,css}'), ...globSync('static/*.{html,css,json}'), ...globSync('*.md')]) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u, file);
  }
});
