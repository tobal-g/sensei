import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PhraseCard, WordCard } from '../src/types';
import { inflectReading } from '../src/engine/lookup';
import { loadEngine } from './engine';

const engine = await loadEngine();
const look = (text: string, sentence = text, whole = false) => engine.lookup({ text, sentence, offset: sentence.indexOf(text), whole });
const word = (text: string, sentence?: string, whole?: boolean) => {
  const card = look(text, sentence, whole);
  assert.equal(card?.kind, 'word', `${text} should be a word, got ${JSON.stringify(card)}`);
  return card as WordCard;
};
const phrase = (text: string, sentence?: string) => {
  const card = look(text, sentence);
  assert.equal(card?.kind, 'phrase', `${text} should be a phrase, got ${JSON.stringify(card)}`);
  return (card as PhraseCard).parts;
};

test('verb and adjective forms lead back to the dictionary form', () => {
  const cases: [string, string, string, string][] = [
    ['引っ越します', '引っ越す', 'polite form', 'ひっこします'], ['引っ越しました', '引っ越す', 'polite past form', 'ひっこしました'],
    ['食べない', '食べる', 'negative form', 'たべない'], ['食べなかった', '食べる', 'negative + past form', 'たべなかった'],
    ['読んでいる', '読む', 'ている form', 'よんでいる'], ['書かれた', '書く', 'passive + past form', 'かかれた'],
    ['歩かせる', '歩く', 'causative form', 'あるかせる'], ['泳いで', '泳ぐ', 'て form', 'およいで'], ['死んだ', '死ぬ', 'past form', 'しんだ'],
    ['来ない', '来る', 'negative form', 'こない'], ['来ました', '来る', 'polite past form', 'きました'],
    ['勉強して', '勉強する', 'て form', 'べんきょうして'], ['高かった', '高い', 'past form', 'たかかった'], ['新しくない', '新しい', 'negative form', 'あたらしくない'],
    ['静かな', '静か', 'な form', 'しずかな'],
  ];
  for (const [text, lemma, form, reading] of cases) {
    const [c] = word(text).candidates;
    assert.deepEqual([c.lemma, c.form, c.reading], [lemma, form, reading], text);
  }
});

test('a word the dictionary fully covers needs nothing more', () => {
  const card = word('引っ越して', '来年、友達と引っ越して、新しいカフェをしてみたいです');
  assert.equal(card.gap, null);
  assert.equal(card.candidates[0].senses[0].gloss, 'to move (house); to change residence');
  assert.deepEqual(card.kanji.map((k) => k.char), ['引', '越']);
});

test('the sentence decides between words that look the same', () => {
  assert.equal(word('通って', 'ジムに通ってみたいです').candidates[0].lemma, '通う');
  assert.equal(word('通って', 'ジムに通ってみたいです').gap, 'ambiguous');
  assert.equal(word('行って', '学校に行って勉強した').candidates[0].reading, 'いって');
  assert.equal(word('上手', '彼は日本語が上手です').candidates[0].reading, 'じょうず');
  assert.ok(word('はし', 'はしで食べる').candidates.length > 1);
});

test('in plain kana, everyday words come before rare ones', () => {
  const first = (text: string) => word(text).candidates[0].senses[0].gloss;
  assert.match(first('たい'), /want to do/);
  assert.match(first('ここ'), /here/);
  assert.match(first('から'), /from/);
  assert.match(first('どう'), /how/);
  assert.match(first('くれる'), /to give/);
  assert.match(first('ある'), /to be/);
  assert.match(first('なりました'), /to become/);
  assert.match(first('いました'), /to be \(of animate/);
  assert.match(first('して'), /to do/);
  assert.match(first('こと'), /thing/);
  assert.match(first('だけ'), /only/);
  assert.match(first('はし'), /bridge/);
  assert.match(first('はな'), /flower/);
  assert.ok(word('そう').candidates.some((c) => /in that way/.test(c.senses.map((s) => s.gloss).join())));
});

test('small words in a sentence keep their everyday meaning', () => {
  const glosses = (sentence: string) => Object.fromEntries(phrase(sentence).map((p) => [p.text, p.gloss]));
  const singer = glosses('魚屋さんと鳥のような声の歌手は有名になりました');
  assert.match(singer['魚屋さんと'], /^fish/, 'さん belongs to the person before it');
  assert.match(singer['ような'], /^like/);
  assert.match(singer['なりました'], /^to become/);
  assert.match(glosses('子がいました')['いました'], /^to be/);
  assert.match(glosses('うん、おいしい')['うん'], /^yes/);
  assert.match(glosses('空に虹が出た')['虹が'], /^rainbow/);
  assert.match(glosses('何をしているんだろう')['んだろう'], /^I wonder/);
  assert.equal(glosses('わっせわっせ')['せ'], '');
  assert.match(glosses('雨が降ったような気がする')['ような気がする'], /^I feel/);
  assert.match(glosses('先生は何時にいらっしゃいますか')['いらっしゃいますか'], /^to come/);
  assert.match(glosses('お荷物をお持ちしましょうか')['お持ちしましょうか'], /^to hold/);
  assert.match(glosses('先生はお帰りになりました')['お帰りになりました'], /^return/);
  assert.match(glosses('毎日起きなきゃいけない')['起きなきゃいけない'], /^to get up/);
});

test('a sentence shows the word that is meant, with its grammar', () => {
  const rows = (sentence: string) => phrase(sentence).map((p) => `${p.text}: ${p.gloss}${p.notes.length ? ` (${p.notes.join('; ')})` : ''}`);
  // 今日は is also an old spelling of こんにちは.
  assert.deepEqual(rows('今日は早く帰っちゃった'), ['今日は: today (topic)', '早く: early', '帰っちゃった: to return (ちゃう: casual てしまう, end up doing; past)']);
  assert.deepEqual(rows('今晩は寒い')[0], '今晩は: tonight (topic)');
  assert.deepEqual(rows('今日は'), ['今日は: today (topic)']);
  assert.deepEqual(rows('肉はあまり食べない')[1], 'あまり: (not) very');
  assert.deepEqual(rows('結婚する前に'), ['結婚する: marriage (する: do)', '前に: before; ago; in front']);
  assert.deepEqual(rows('歌うのが好き')[0], '歌うのが: to sing (makes it a noun; subject)');
  assert.deepEqual(rows('もう寝たの')[1], '寝たの: to sleep (lying down) (past; asks or explains softly)');
  assert.deepEqual(rows('窓を閉めてもいいですか')[1], '閉めてもいいですか: to close (てもいいですか: may I?)');
  assert.deepEqual(rows('お風呂に入ってもいいですか'), ['お風呂に入ってもいいですか: to take a bath (てもいいですか: may I?)']);
  assert.deepEqual(rows('転ぶところだった')[1], 'ところだった: at the point of doing; just did (past)');
  assert.equal(rows('忘れないようメモする')[1], 'よう: so that; like');
  assert.match(rows('静かなところだった')[1], /^ところだった: place/);
});

test('numbers and polite words are read as one word', () => {
  const row = (sentence: string, n = 0) => { const p = phrase(sentence)[n]; return [p.text, p.reading, p.gloss, p.notes.join('; ')]; };
  assert.deepEqual(row('六時に会う'), ['六時に', 'ろくじに', '6', 'o\'clock; to, at, in']);
  assert.deepEqual(row('彼は二十三歳だ', 1), ['二十三歳だ', 'にじゅうさんさいだ', '23', 'years old; is']);
  assert.deepEqual(row('一万五千円でした'), ['一万五千円でした', 'いちまんごせんえんでした', '15000', 'yen; was']);
  assert.deepEqual(row('本を三冊読む', 1), ['三冊', 'さんさつ', '3', 'counter for books']);
  assert.deepEqual(row('一人で食べる'), ['一人で', 'ひとりで', 'alone', '']);
  assert.deepEqual(row('お寿司を食べる'), ['お寿司を', 'おすしを', 'sushi', 'object']);
});

test('gaps in the dictionary are named', () => {
  assert.equal(word('来て', '日本に来て三年です').gap, 'many-meanings');
  const none = word('引っ越し祝い');
  assert.equal(none.gap, 'no-example');
});

test('grammar is recognised before the dictionary', () => {
  const [, , , , , last] = phrase('来年、友達と引っ越して、新しいカフェをしてみたいです');
  assert.equal(last.text, 'してみたいです');
  assert.deepEqual(last.notes.map((n) => n.split(':')[0]), ['てみる', 'たい']);
  assert.deepEqual(phrase('引っ越してから')[0].notes, ['てから: after doing']);
  assert.match(phrase('来月、東京に引っ越すことになりました。').at(-1)!.gloss, /it has been decided/);
  assert.match(phrase('薬を飲まなければなりません').at(-1)!.notes[0], /have to/);
  assert.deepEqual(phrase('食べさせられたくなかった')[0].notes, ['causative', 'passive', 'たい: want to', 'negative', 'past']);
});

test('particles stay with their word', () => {
  assert.deepEqual(phrase('友達と一緒に料理のクラスに行ってみたい').map((p) => p.text), ['友達と', '一緒に', '料理の', 'クラスに', '行ってみたい']);
  assert.deepEqual(phrase('近くの友達の家').map((p) => p.text), ['近くの', '友達の', '家']);
  assert.deepEqual(phrase('昨日は寒かったから、家にいました').map((p) => p.notes.at(-1)), ['topic', 'because', 'to, at, in', 'past']);
});

// The card shows the whole sentence. This is about the words that can be pointed at, and a word in another language is not one.
test('no Japanese in a sentence is lost or repeated', () => {
  for (const s of ['彼女は日本語が話せるようになったので、とても嬉しそうだった。', 'すみません、このバスは駅まで行きますか。', '毎朝六時に起きて、コーヒーを飲みながら新聞を読みます。',
    '明日雨が降ったら、試合は中止になるかもしれない。', '日本に行ったことがありますか。', 'もっと早く寝ればよかったのに。', '窓を開けてもいいですか？', '田中さんはAppleで働いているそうです。',
    'お金がなくて、何も買えなかった。', 'この漢字の読み方を教えてください。', '電車が遅れたせいで会議に間に合わなかった。', '私にとって家族は一番大切なものです。']) {
    assert.equal(phrase(s).map((p) => p.text).join(''), s.replace(/[、。？A-Za-z]/g, ''), s);
  }
});

test('a single kanji, unless it is the word there', () => {
  assert.equal(look('越', '友達と引っ越して')?.kind, 'kanji');
  assert.equal(look('春', '春に引っ越して')?.kind, 'word');
  assert.equal(look('通', 'ジムに通って')?.kind, 'kanji');
});

test('a single kanji without its sentence always gets the kanji card', () => {
  assert.equal(engine.lookup({ text: '春', sentence: '春', offset: 0, alone: true })?.kind, 'kanji');
});

test('a double-click finds the whole word', () => {
  assert.equal(word('通', 'ジムに通ってみたいです', true).text, '通って');
  assert.equal(word('って', 'ジムに行ってみたいです', true).text, '行って');
  assert.equal(word('引っ越し', '友達と引っ越して、', true).text, '引っ越して');
  assert.equal(word('友', '友達の家', true).text, '友達');
});

test('odd selections do not break it', () => {
  for (const s of ['。', '   ', '「」', 'ー']) assert.doesNotThrow(() => look(s));
  assert.equal(word('「引っ越します」').text, '引っ越します');
  assert.ok(phrase('𠮷野家に行く').length);
  assert.ok(phrase('駅の近くに引っ越したらてから').length);
  for (const s of ['constructor', '__proto__', 'toString']) assert.doesNotThrow(() => look(s));
});

test('readings follow the form', () => {
  assert.equal(inflectReading('持って来なかった', '持って来る', 'もってくる'), 'もってこなかった');
  assert.equal(inflectReading('来れば', '来る', 'くる'), 'くれば');
});
