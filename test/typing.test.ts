import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ask, find, mend, sentenceAt, trimmed, wholeSentences } from '../src/content/typing';

/** The caret is where the | is. */
const at = (marked: string) => {
  const caret = marked.indexOf('|');
  const all = marked.replace('|', '');
  const found = sentenceAt(all, caret);
  return found && all.slice(...found);
};

test('the sentence at the caret', () => {
  const cases: [string, string | null][] = [
    ['|朝は寒いです。昼は暑いです。', '朝は寒いです。'],
    ['朝は寒|いです。昼は暑いです。', '朝は寒いです。'],
    ['朝は寒いです|。昼は暑いです。', '朝は寒いです。'],
    ['朝は寒いです。昼は|暑いです。', '昼は暑いです。'],
    ['朝は寒いです。昼は暑いです|', '昼は暑いです'],
    ['朝は寒いです|', '朝は寒いです'],
    ['', null], ['|', null], ['  |  ', null],
  ];
  for (const [marked, expected] of cases) assert.equal(at(marked.includes('|') ? marked : `${marked}|`), expected, marked);
});

test('right after a sentence, with or without spaces, it is that sentence', () => {
  for (const marked of ['傘を買った。|', '傘を買った。 |', '傘を買った。　 |', '傘を買った。|駅で忘れた。', '傘を買った。 |駅で忘れた。', '傘を買った。\u{1F600}|', '傘を買った。（|']) assert.equal(at(marked), '傘を買った。', marked);
  assert.equal(at('傘を買った。 駅|で忘れた。'), '駅で忘れた。');
  assert.equal(at('  傘を|買った。  '), '傘を買った。');
});

test('several marks and closing quotes belong to the sentence before them', () => {
  assert.equal(at('本当に？！|うれしい！！'), '本当に？！');
  assert.equal(at('本当に？|！うれしい！！'), '本当に？！');
  assert.equal(at('「本当に？」|と聞いた。'), '「本当に？」');
  assert.equal(at('本当に？！うれしい！|！'), 'うれしい！！');
});

test('a line break ends a sentence', () => {
  assert.equal(at('買い物に行く\n牛乳|を買う\n帰る'), '牛乳を買う');
  assert.equal(at('買い物に行く|\n牛乳を買う'), '買い物に行く');
  assert.equal(at('買い物に行く\n|牛乳を買う'), '牛乳を買う');
  assert.equal(at('買い物に行く。\n|\n牛乳を買う'), null);
  assert.equal(at('\n\n|買い物に行く'), '買い物に行く');
});

/** The selected part is between the brackets. */
const asked = (marked: string) => {
  const start = marked.indexOf('[');
  const end = marked.indexOf(']') - 1;
  const all = marked.replace(/[[\]]/g, '');
  const stretch = trimmed(all, [start, end]);
  return stretch && ask(all, stretch, wholeSentences(all, stretch))?.query;
};

test('a selection comes with its sentence', () => {
  assert.deepEqual(asked('朝は寒い。昼は[暑い]です。夜は涼しい。'), { text: '暑い', sentence: '昼は暑いです。', offset: 2 });
  assert.deepEqual(asked('朝は寒い。[昼は暑いです。 ]夜は涼しい。'), { text: '昼は暑いです。', sentence: '昼は暑いです。', offset: 0 });
  assert.deepEqual(asked('一行目\n二 行[目　で]す\n三行目'), { text: '目で', sentence: '二行目です', offset: 2 });
  assert.deepEqual(asked('彼は[ iPhone 17 を]買った！？はい'), { text: 'iPhone 17を', sentence: '彼はiPhone 17を買った！？', offset: 2 });
  assert.equal(asked('朝は[ ]寒い'), null);
  assert.equal(asked('This is [English] text.'), undefined);
  assert.equal(asked(`[${'長い文'.repeat(201)}]`), undefined);
});

/** Asks about everything and puts the better text in. */
const mended = (all: string, fixed: string) => {
  const { query, at: places } = ask(all, [0, all.length], [0, all.length])!;
  return mend(all, places, query.text, fixed);
};

test('only what is wrong changes, and spaces and line breaks stay', () => {
  assert.equal(mended('私は 学生 てす。', '私は学生です。'), '私は 学生 です。');
  assert.equal(mended('駅に会いました', '駅で会いました。'), '駅で会いました。');
  assert.equal(mended('今日は umbrella を忘れた', '今日は傘を忘れた'), '今日は傘を忘れた');
  assert.equal(mended('とてもとても寒い', 'とても寒い'), 'とても寒い');
  assert.equal(mended('⾏きます', '行きました'), '⾏きました', 'a look-alike that was not wrong stays as it was');
  assert.equal(mended('同じです。', '同じです。'), '同じです。');
});

test('line breaks inside what changes stay where they belong', () => {
  assert.equal(mended('寒いです\n明日も寒い', '寒いです。明日も寒い'), '寒いです。\n明日も寒い');
  assert.equal(mended('寒いです。\nも寒い', '寒いです。明日も寒い'), '寒いです。\n明日も寒い');
  assert.equal(mended('寒いだです\n明日わ寒い', '寒いです明日は寒い'), '寒いです\n明日は寒い');
  assert.equal(mended('寒いでした\n\n明日も寒い', '寒いです明日も寒い'), '寒いです\n\n明日も寒い');
});

test('a text is found again after something before it has changed', () => {
  assert.equal(find('あいう', 'う', 2), 2);
  assert.equal(find('ああいう', 'いう', 1), 2);
  assert.equal(find('うあう', 'う', 1), null, 'it could be either');
  assert.equal(find('あい', 'う', 0), null);
});
