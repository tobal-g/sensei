import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KanjiCard, PhraseCard, WordCard } from '../src/types';
import { bestVoice, spoken } from '../src/ui/voice';
import { loadEngine } from './engine';

const engine = await loadEngine();
const look = (text: string, extra = {}) => engine.lookup({ text, sentence: text, offset: 0, ...extra })!;
const voices = (...names: string[]) => names.map((name) => ({ name, lang: name.startsWith('Samantha') ? 'en-US' : 'ja-JP', localService: !name.startsWith('Google') }));
const best = (...names: string[]) => bestVoice(voices(...names))?.name;

test('the best Japanese voice of this computer speaks', () => {
  assert.equal(best('Samantha', 'Eddy (Japanese (Japan))', 'Kyoko', 'Grandma (Japanese (Japan))'), 'Kyoko');
  assert.equal(best('Kyoko', 'Kyoko (Enhanced)', 'O-Ren'), 'Kyoko (Enhanced)');
  assert.equal(best('Kyoko', 'Kyoko (mejorada)', 'Otoya (prémium)'), 'Otoya (prémium)', 'names are in the language of the Mac');
  assert.equal(best('Eddy (japonés (Japón))', 'Microsoft Haruka'), 'Microsoft Haruka');
  assert.equal(best('Eddy (japonés (Japón))'), 'Eddy (japonés (Japón))', 'better than nothing');
  assert.equal(best('Samantha', 'Google 日本語'), undefined, 'that one sends the text to Google');
  assert.equal(bestVoice([{ name: 'Kyoko', lang: 'ja_JP', localService: true }])?.name, 'Kyoko');
});

test('a voice gets the reading only when the spelling is not enough', () => {
  const word = (text: string) => { const c = (look(text) as WordCard).candidates[0]; return spoken(text, c, c.pos === 'Particle'); };
  // With the kanji it knows the melody of a word, which kana do not tell: 橋 and 箸 are both はし.
  assert.deepEqual(['橋', '雨', '学校', '食べました', '東京'].map(word), ['橋', '雨', '学校', '食べました', '東京']);
  assert.equal(word('明日'), 'あした');
  assert.match(word('市場'), /^(いちば|しじょう)$/);
  assert.match(word('行った'), /^(いった|おこなった)$/);
  const { parts } = look('明日は市場で橋の本を買います。') as PhraseCard;
  assert.deepEqual(parts.map((p) => spoken(p.text, p, p.notes.length > 0)).slice(0, 3), ['あしたは', `${parts[1].reading}`, '橋の']);
  assert.notEqual(parts[1].reading, parts[1].text);
});

test('particles by themselves are said the way they are read', () => {
  assert.deepEqual(['は', 'へ', 'を', '歯'].map((text) => spoken(text, { reading: text }, true)), ['わ', 'え', 'を', '歯']);
  assert.equal(spoken('は', { reading: 'は' }, false), 'は');
});

test('the common words of a kanji can be said too', () => {
  const { kanji } = look('市', { alone: true }) as KanjiCard;
  assert.ok(kanji.words.length);
  for (const [word, reading, , twoWays] of kanji.words) if (word === '市場') assert.ok(twoWays && reading);
});
