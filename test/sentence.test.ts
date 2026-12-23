import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedStretch, changes, edits, keep, partOf } from '../src/diff';
import { placesIn } from '../src/ui/sentence-line';
import type { PhraseCard } from '../src/types';
import { loadEngine } from './engine';

const engine = await loadEngine();
const marked = (from: string, to: string) => changes(from, to).map((c) => ({ same: c.text, out: `[-${c.text}]`, in: `[+${c.text}]` })[c.kind]).join('');

test('changes are marked the way a teacher would', () => {
  assert.equal(marked('見てことがある', '見たことがある'), '見[-て][+た]ことがある');
  assert.equal(marked('昨日は暑いでした。', '昨日は暑かったです。'), '昨日は暑[-いでした][+かったです]。');
  assert.equal(marked('何も買いました', '何も買いませんでした'), '何も買いま[+せんで]した');
  assert.equal(marked('駅を本に読んだ', '駅で本を読んだ'), '駅[-を][+で]本[-に][+を]読んだ');
  assert.equal(marked('医者なです', '医者です'), '医者[-な]です');
  assert.equal(marked('散歩をするです。', '散歩をします。'), '散歩を[-するです][+します]。');
  assert.equal(marked('同じ', '同じ'), '同じ');
});

test('only the stretch that changed is replaced', () => {
  for (const [from, to] of [['見てことがある', '見たことがある'], ['駅を本に読んだ', '駅で本を読んだ'], ['医者なです', '医者です'], ['私はに行く', '私は京都に行く'], ['ああ', 'あああ'], ['窓', '戸']]) {
    const { start, end, text } = changedStretch(from, to)!;
    assert.equal(from.slice(0, start) + text + from.slice(end), to);
  }
  assert.equal(changedStretch('同じ', '同じ'), null);
});

test('each change can be made on its own', () => {
  for (const [from, to] of [['公園を遊びて、楽しいでした。', '公園で遊んで、楽しかったです。'], ['駅を本に読んだ', '駅で本を読んだ'], ['私はに行く', '私は京都に行く'], ['窓', '戸'], ['同じ', '同じ']]) {
    let text = from;
    for (const { start, end, text: put } of edits(from, to).reverse()) text = text.slice(0, start) + put + text.slice(end);
    assert.equal(text, to);
  }
  assert.equal(edits('公園を遊びて、楽しいでした。', '公園で遊んで、楽しかったです。').length, 3);
});

test('the part of a corrected sentence that was asked about', () => {
  const part = (sentence: string, text: string, to: string) => partOf(sentence, sentence.indexOf(text), sentence.indexOf(text) + text.length, to);
  assert.equal(part('妹と店で水を飲むました。', '水を飲むました。', '妹と店で水を飲みました。'), '水を飲みました。');
  assert.equal(part('妹に店で水を飲むました。', '水を飲むました。', '妹と店で水を飲みました。'), '水を飲みました。');
  assert.equal(part('駅に寝ました。', '寝ました', '駅で寝ました。'), '寝ました');
  assert.equal(part('駅に寝ました。', '駅に', '駅で寝ました。'), '駅で');
  assert.equal(part('毎朝パン食べます。', '毎朝パン', '毎朝パンを食べます。'), '毎朝パンを', 'the missing word follows the selection');
  assert.equal(part('毎朝パン食べます。', '食べます。', '毎朝パンを食べます。'), '食べます。');
});

test('emoji stay where the learner put them', () => {
  const emoji = /\p{Emoji_Presentation}/gu;
  assert.equal(keep(emoji, '海は楽しいでした\u{1F60A}また行くたい\u{1F60A}\u{1F30A}', '海は楽しかったですまた行きたい'), '海は楽しかったです\u{1F60A}また行きたい\u{1F60A}\u{1F30A}');
  assert.equal(keep(emoji, '\u{1F60A}雨だ', '雨です'), '\u{1F60A}雨です');
  assert.equal(keep(emoji, '\u{1F60A}雨だ', 'また雨です'), '\u{1F60A}また雨です');
  assert.equal(keep(emoji, '寒い\u{1F60A}雨だ', '寒い\u{1F60A}また雨です'), '寒い\u{1F60A}また雨です', 'the correction kept it, so its place is right');
  assert.equal(keep(emoji, '雨だ', '雨です\u{1F60A}'), '雨です', 'and none are added');
});

test('every word of a sentence can be pointed at', () => {
  const words = (text: string) => { const card = engine.lookup({ text, sentence: text, offset: 0, check: true }) as PhraseCard; return placesIn(card.text, card.parts).map((p) => card.text.slice(p.start, p.end)); };
  assert.deepEqual(words('昨日、公園で友達と遊びました。'), ['昨日', '公園で', '友達と', '遊びました']);
  assert.deepEqual(words('今日は umbrella を忘れた'), ['今日は', 'を', '忘れた'], 'a foreign word has no row');
  assert.deepEqual(words('飲む → 飲み + たい (drink)').at(0), '飲む');
  // Printed in kana with spaces, looked up in its normal spelling.
  const parts = [{ text: '森の', reading: 'もりの', gloss: 'forest', notes: [] }, { text: 'クマが', reading: 'くまが', gloss: 'bear', notes: [] }];
  assert.deepEqual(placesIn('もりの クマ が', parts).map((p) => [p.start, p.end]), [[0, 3], [4, 8]]);
  assert.deepEqual(placesIn('そらのクマが', parts).map((p) => p.start), [3], 'a word that is not there is left out');
});

test('a check is about the whole text, with its punctuation', () => {
  const look = (text: string, extra = {}) => engine.lookup({ text, sentence: text, offset: 0, ...extra })!;
  assert.equal(look('食べました。').kind, 'word');
  assert.deepEqual([look('食べました。', { check: true }).kind, look('食べました。', { check: true }).text], ['phrase', '食べました。']);
  assert.equal(look('京都に行きましたか？').text, '京都に行きましたか？');
  assert.equal(look('、', { check: true }), null);
});
