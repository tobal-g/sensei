import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Passage } from '../src/content/passage';
import { isAllKana, readSpelling } from '../src/spelling';
import type { Box, Card } from '../src/types';
import { loadEngine } from './engine';

const SENTENCE = 'もりの おくへ でかけて、あまいみを さがしました。';
const ANSWER = 'もり=森\nの\nおく=奥\nへ\nでかけて=出かけて\nあまい=甘い\nみ=実\nを\nさがしました=探しました';

test('only text without kanji needs its words worked out', () => {
  assert.ok(isAllKana(SENTENCE));
  assert.ok(!isAllKana('森のおくへでかけて'));
  assert.ok(!isAllKana('ドキドキ'));
});

test('a list of words is used only when it fits the sentence', () => {
  const pieces = readSpelling(ANSWER, SENTENCE)!;
  assert.equal(pieces.map(([printed]) => printed).join(''), SENTENCE);
  assert.deepEqual(pieces.find(([printed]) => printed === 'おく'), ['おく', '奥']);
  assert.equal(readSpelling(ANSWER.replace('へ\n', ''), SENTENCE), null, 'a word is missing');
  assert.equal(readSpelling(`${ANSWER}\nよ`, SENTENCE), null, 'a word was added');
  assert.equal(readSpelling('Sure! Here is the list.', SENTENCE), null);
  assert.deepEqual(readSpelling('いぬ=dog\nだ', 'いぬだ'), [['いぬ', 'いぬ'], ['だ', 'だ']], 'a translation is not a spelling');
  assert.deepEqual(readSpelling('こども=子供たち', 'こども'), [['こども', 'こども']], 'nor is a different word');
});

/** Letters of 10 by 10 in columns from right to left, or in lines. */
const lay = (lines: string[], vertical: boolean) => new Passage(lines.flatMap((line, l) => [...line].map((text, n) => {
  const [across, along] = [l * 14, n * 11];
  return { text, box: (vertical ? [200 - across, along, 210 - across, along + 10] : [along, across, along + 10, across + 10]) as Box };
})).filter((l) => l.text !== ' '), vertical);

test('letters are found by their place, and the sentence around them', () => {
  const bubble = lay(['明日の試合は', '絶対に', '負けないぞ！', 'がんばれ'], true);
  assert.equal(bubble.text, '明日の試合は絶対に負けないぞ！がんばれ');
  assert.equal(bubble.nearest(205, 38), 3);
  assert.equal(bubble.nearest(188, -30), 6);
  const chosen = bubble.select([6, 14], false, null)!;
  assert.deepEqual(chosen.query, { text: '絶対に負けないぞ', sentence: '明日の試合は絶対に負けないぞ！', offset: 6, whole: false });
  assert.equal(bubble.lines([6, 14]).length, 2);
  assert.deepEqual(bubble.lines([0, 6]), [[200, 0, 210, 65]]);
});

test('kana text keeps the spaces of the page', () => {
  assert.equal(lay(['もりの おくへ', 'でかけた'], false).text, 'もりの おくへ でかけた');
});

test('a click on kana finds the word under its normal spelling, and the way back', async () => {
  const engine = await loadEngine();
  const page = lay(['もりの おくへ でかけて、', 'あまいみを さがしました。'], false);
  assert.equal(page.text, 'もりの おくへ でかけて、 あまいみを さがしました。');
  const pieces = readSpelling(ANSWER, page.text)!;
  const at = page.letters.findIndex((l, n) => l.text === 'さ' && page.letters[n + 1].text === 'が');
  const clicked = page.select([at + 2, at + 3], true, pieces)!;
  assert.equal(clicked.query.sentence, '森の奥へ出かけて、甘い実を探しました。');
  const card = engine.lookup(clicked.query)!;
  assert.equal(card.text, '探しました');
  assert.deepEqual(clicked.printed(card), { text: 'さがしました', range: [at, at + 6] });
  const dragged = page.select([0, 5], false, pieces)!;
  assert.equal(dragged.query.text, '森の奥へ'.slice(0, 3), 'whole words, even when a word was cut');
  assert.equal(dragged.printed({ kind: 'phrase', text: '森の奥', parts: [] } as Card).text, 'もりの おく');
});
