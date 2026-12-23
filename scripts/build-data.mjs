// Turns JMdict and KANJIDIC2 into the two files the extension searches:
//   data/dict.bin    every entry plus a sorted key index, read with a binary search
//   data/kanji.json  meanings, readings and common words for each kanji
// and downloads the two models that read text in pictures into data/scan/.
// The source files are downloaded once and kept in data/.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const SOURCES = {
  'JMdict_e_examp.gz': 'https://www.edrdg.org/pub/Nihongo/JMdict_e_examp.gz',
  'kanjidic2.xml.gz': 'https://www.edrdg.org/kanjidic/kanjidic2.xml.gz',
};
/** Fixed versions, checked after downloading, so every build reads pictures the same way. */
const READER = 'https://huggingface.co/muscgab/manga-ocr-charspot/resolve/2727722459d7878ea17440ca8e47612179ba47cc/small';
const MODELS = {
  'find.onnx': ['https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx', 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e'],
  'read.onnx': [`${READER}/model_q8_fast.onnx`, '5243890307a9657917bffb42a8151f2c8ab5d4a0114834bb4deeecc2f01e7d32'],
  'letters.json': [`${READER}/vocab.json`, '9f72fc7852b1432bcb61b3b94b2e4cd8abef52b01e9051550a6a3070e2b314d5'],
  'NOTICE.md': [`${READER}/NOTICE.md`, 'df570c570d38f1db402cfcf8ba4817d97b82997e88e2aed1013304e3a8179085'],
};
const MAX_GLOSSES = 4;

async function source(name) {
  const file = path.join(DATA, name);
  if (!existsSync(file)) {
    console.log(`Downloading ${SOURCES[name]}`);
    const res = await fetch(SOURCES[name]);
    if (!res.ok) throw new Error(`${SOURCES[name]} answered ${res.status}`);
    writeFileSync(`${file}.part`, Buffer.from(await res.arrayBuffer()));
    renameSync(`${file}.part`, file);
  }
  return gunzipSync(readFileSync(file)).toString('utf8');
}

async function downloadModels() {
  mkdirSync(path.join(DATA, 'scan'), { recursive: true });
  await Promise.all(Object.entries(MODELS).map(async ([name, [url, sha256]]) => {
    const file = path.join(DATA, 'scan', name);
    if (existsSync(file)) return;
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${url} is not the expected file`);
    writeFileSync(file, name === 'letters.json' ? JSON.stringify(JSON.parse(bytes.toString('utf8')).characters) : bytes);
  }));
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const text = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]);
const all = (xml, re) => [...xml.matchAll(re)].map((m) => text(m[1]));
const isKanji = (c) => /\p{Script=Han}/u.test(c);

/** Lower is more common. 99 means the word is not on any frequency list. */
function rank(xml) {
  const nf = xml.match(/_pri>nf(\d\d)</);
  if (nf) return Number(nf[1]);
  if (/_pri>(ichi1|spec1|news1|gai1)</.test(xml)) return 50;
  if (/_pri>spec2</.test(xml)) return 60;
  return 99;
}

/** The easiest example to read: fewest different kanji, then the lowest share of kanji. */
function easiest(examples) {
  const score = ([ja]) => {
    const kanji = [...ja].filter(isKanji);
    return new Set(kanji).size + kanji.length / [...ja].length;
  };
  return examples.sort((a, b) => score(a) - score(b))[0];
}

function parseEntry(xml, id) {
  const kanji = [];
  const searchOnly = [];
  for (const [, k] of xml.matchAll(/<k_ele>(.*?)<\/k_ele>/gs)) {
    const keb = text(k.match(/<keb>(.*?)<\/keb>/)[1]);
    (/&sK;/.test(k) ? searchOnly : kanji).push(keb);
  }
  const readings = [];
  for (const [, r] of xml.matchAll(/<r_ele>(.*?)<\/r_ele>/gs)) {
    const reb = text(r.match(/<reb>(.*?)<\/reb>/)[1]);
    if (/&sk;/.test(r)) { searchOnly.push(reb); continue; }
    const only = all(r, /<re_restr>(.*?)<\/re_restr>/g);
    readings.push(only.length ? [reb, only] : [reb]);
  }
  const senses = [];
  let pos = [];
  for (const [, s] of xml.matchAll(/<sense>(.*?)<\/sense>/gs)) {
    const own = [...s.matchAll(/<pos>&(.*?);<\/pos>/g)].map((m) => m[1]);
    if (own.length) pos = own;
    const misc = [...s.matchAll(/<misc>&(.*?);<\/misc>/g)].map((m) => m[1]);
    const examples = [...s.matchAll(/<example>(.*?)<\/example>/gs)]
      .map(([, x]) => [
        x.match(/<ex_sent xml:lang="jpn">(.*?)<\/ex_sent>/s),
        x.match(/<ex_sent xml:lang="eng">(.*?)<\/ex_sent>/s),
      ])
      .filter(([ja, en]) => ja && en)
      .map(([ja, en]) => [text(ja[1]), text(en[1])]);
    const sense = { p: pos, g: all(s, /<gloss[^>]*>(.*?)<\/gloss>/gs).slice(0, MAX_GLOSSES) };
    if (misc.length) sense.m = misc;
    if (examples.length) sense.x = easiest(examples);
    senses.push(sense);
  }
  return { everyday: /_pri>ichi1</.test(xml), entry: { i: id, f: rank(xml), k: kanji, r: readings, s: senses }, keys: [...kanji, ...searchOnly, ...readings.map((r) => r[0])] };
}

function pack(parsed) {
  const index = new Map();
  parsed.forEach(({ keys }, n) => {
    for (const key of new Set(keys)) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(n);
    }
  });
  const keys = [...index.keys()].map((key) => ({ key, bytes: Buffer.from(key) })).sort((a, b) => Buffer.compare(a.bytes, b.bytes));

  const records = parsed.map(({ entry }) => Buffer.from(JSON.stringify(entry)));
  const offsets = (buffers) => {
    const out = new Uint32Array(buffers.length + 1);
    buffers.forEach((b, n) => { out[n + 1] = out[n] + b.length; });
    return out;
  };
  const postings = keys.map(({ key }) => index.get(key));
  const postingStart = new Uint32Array(keys.length + 1);
  postings.forEach((p, n) => { postingStart[n + 1] = postingStart[n] + p.length; });

  // Header: magic, entry count, key count. Then five number tables, then the two text blobs.
  const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const flat = Uint32Array.from(postings.flat());
  const keyBytes = keys.map((k) => k.bytes);
  return Buffer.concat([
    bytes(Uint32Array.from([0x31534e53, records.length, keys.length])),
    bytes(offsets(records)), bytes(offsets(keyBytes)), bytes(postingStart), bytes(flat),
    ...keyBytes, ...records,
  ]);
}

function kanjiTable(xml, parsed) {
  const words = new Map();
  // Everyday words first: the frequency list comes from newspapers and puts 勝ち越し ahead of 引っ越す.
  const common = parsed.filter(({ entry }) => entry.f < 99 && entry.k.length)
    .sort((a, b) => Number(b.everyday) - Number(a.everyday) || a.entry.f - b.entry.f).map((p) => p.entry);
  for (const e of common) {
    for (const c of new Set([...e.k[0]].filter(isKanji))) {
      if (!words.has(c)) words.set(c, []);
      const list = words.get(c);
      if (list.length < 3 && e.k[0] !== c) list.push([e.k[0], e.r[0][0], e.s[0].g[0]]);
    }
  }
  const table = {};
  for (const [, x] of xml.matchAll(/<character>(.*?)<\/character>/gs)) {
    const meanings = all(x, /<meaning>(.*?)<\/meaning>/g);
    if (!meanings.length) continue;
    const literal = x.match(/<literal>(.*?)<\/literal>/)[1];
    table[literal] = {
      m: meanings.slice(0, 4),
      on: all(x, /r_type="ja_on"[^>]*>(.*?)</g).slice(0, 4),
      kun: all(x, /r_type="ja_kun"[^>]*>(.*?)</g).filter((r) => !r.startsWith('-') && !r.endsWith('-')).slice(0, 5),
      w: words.get(literal) ?? [],
    };
  }
  return table;
}

mkdirSync(DATA, { recursive: true });
const [jmdict, kanjidic] = await Promise.all([source('JMdict_e_examp.gz'), source('kanjidic2.xml.gz'), downloadModels()]);
const parsed = [...jmdict.matchAll(/<entry>\s*<ent_seq>(\d+)<\/ent_seq>(.*?)<\/entry>/gs)].map((m) => parseEntry(m[2], Number(m[1])));
if (parsed.length < 200_000) throw new Error(`Only ${parsed.length} entries found, JMdict looks incomplete`);
const kanji = kanjiTable(kanjidic, parsed);
if (Object.keys(kanji).length < 5_000) throw new Error('KANJIDIC2 looks incomplete');
writeFileSync(path.join(DATA, 'dict.bin'), pack(parsed));
writeFileSync(path.join(DATA, 'kanji.json'), JSON.stringify(kanji));
console.log(`${parsed.length} words, ${Object.keys(kanji).length} kanji`);
