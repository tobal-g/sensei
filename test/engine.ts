import { readFileSync } from 'node:fs';
import kuromoji from 'kuromoji';
import { Dictionary } from '../src/engine/dictionary';
import { Engine } from '../src/engine/lookup';
import type { Tokenizer } from '../src/engine/tokenizer';

/** The real engine with the real dictionaries, for tests that run in Node. */
export async function loadEngine(): Promise<Engine> {
  const file = readFileSync('data/dict.bin');
  const dictionary = new Dictionary(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, JSON.parse(readFileSync('data/kanji.json', 'utf8')));
  const tokenizer = await new Promise<Tokenizer>((resolve, reject) =>
    kuromoji.builder({ dicPath: 'node_modules/kuromoji/dict' }).build((error, t) => (error ? reject(error) : resolve(t))));
  return new Engine(dictionary, tokenizer);
}
