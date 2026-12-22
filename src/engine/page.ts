import kuromoji from 'kuromoji';
import type { EngineRequest, Request } from '../messages';
import { Dictionary } from './dictionary';
import { Engine } from './lookup';
import { readPictures } from './scan';
import type { Tokenizer } from './tokenizer';

async function load(): Promise<Engine> {
  const get = async (name: string) => {
    const response = await fetch(chrome.runtime.getURL(`data/${name}`));
    if (!response.ok) throw new Error(`Could not read ${name}`);
    return response;
  };
  const [words, kanji, tokenizer] = await Promise.all([
    get('dict.bin').then((r) => r.arrayBuffer()),
    get('kanji.json').then((r) => r.json()),
    new Promise<Tokenizer>((resolve, reject) => kuromoji.builder({ dicPath: 'data/tokenizer' }).build((error, t) => (error ? reject(error) : resolve(t)))),
  ]);
  return new Engine(new Dictionary(words, kanji), tokenizer);
}

const engine = load();
engine.catch((error) => console.error('The dictionary did not load', error));

chrome.runtime.onMessage.addListener((message: EngineRequest | Request, _sender, reply) => {
  if (message.to !== 'engine') return;
  engine.then((e) => reply({ card: e.lookup(message.query) })).catch((error) => reply({ error: String(error) }));
  return true;
});

readPictures();
