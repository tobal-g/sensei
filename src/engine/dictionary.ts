import type { Entry, KanjiInfo } from '../types';

const MAGIC = 0x31534e53;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type RawKanji = Record<string, { m: string[]; on: string[]; kun: string[]; w: [string, string, string][] }>;

/** Read-only view over dict.bin (see scripts/build-data.mjs for the layout). Nothing is parsed until it is asked for. */
export class Dictionary {
  private readonly entryAt: Uint32Array;
  private readonly keyAt: Uint32Array;
  private readonly postingAt: Uint32Array;
  private readonly postings: Uint32Array;
  private readonly keyBytes: Uint8Array;
  private readonly entryBytes: Uint8Array;
  private readonly keyCount: number;

  constructor(buffer: ArrayBuffer, private readonly kanjiTable: RawKanji) {
    const [magic, entries, keys] = new Uint32Array(buffer, 0, 3);
    if (magic !== MAGIC) throw new Error('dict.bin is not a Shisho dictionary');
    let at = 12;
    const table = (length: number) => {
      const view = new Uint32Array(buffer, at, length);
      at += length * 4;
      return view;
    };
    this.keyCount = keys;
    this.entryAt = table(entries + 1);
    this.keyAt = table(keys + 1);
    this.postingAt = table(keys + 1);
    this.postings = table(this.postingAt[keys]);
    this.keyBytes = new Uint8Array(buffer, at, this.keyAt[keys]);
    this.entryBytes = new Uint8Array(buffer, at + this.keyAt[keys]);
  }

  /** Every entry written or read exactly like this. */
  find(key: string): Entry[] {
    const n = this.search(encoder.encode(key));
    if (n < 0) return [];
    return [...this.postings.subarray(this.postingAt[n], this.postingAt[n + 1])].map((id) =>
      JSON.parse(decoder.decode(this.entryBytes.subarray(this.entryAt[id], this.entryAt[id + 1]))) as Entry);
  }

  kanji(char: string): KanjiInfo | null {
    const k = Object.hasOwn(this.kanjiTable, char) ? this.kanjiTable[char] : undefined;
    return k ? { char, meanings: k.m, on: k.on, kun: k.kun, words: k.w } : null;
  }

  private search(target: Uint8Array): number {
    let low = 0;
    let high = this.keyCount - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const order = this.compare(mid, target);
      if (order === 0) return mid;
      if (order < 0) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }

  private compare(n: number, target: Uint8Array): number {
    const start = this.keyAt[n];
    const length = this.keyAt[n + 1] - start;
    const shared = Math.min(length, target.length);
    for (let i = 0; i < shared; i++) {
      const difference = this.keyBytes[start + i] - target[i];
      if (difference) return difference;
    }
    return length - target.length;
  }
}
