import type { Card, ChatTurn, Explanation, Query } from '../types';
import type { Piece } from '../spelling';
import { PROMPT_VERSION } from './prompts';

/** Saved answers and chats. They stay in this browser profile. */
type StoreName = 'answers' | 'chats';

let opening: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    // The name from before version 1.7. With another one, everything that was saved would be gone.
    const request = indexedDB.open('sensei', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('answers'); request.result.createObjectStore('chats'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = undefined; reject(request.error); };
  }));
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await open()).transaction(store, mode);
  return new Promise((resolve, reject) => {
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/** Answers about a word itself are shared by every page. Answers about a sentence belong to that sentence. */
export function cardKey(card: Card, query: Query): string {
  if (card.kind === 'kanji') return `kanji|${card.text}`;
  if (card.kind === 'word' && (card.gap === null || card.gap === 'no-example')) return `word|${card.candidates[0].id}|${card.candidates[0].lemma}`;
  return `${card.kind === 'phrase' && query.mine ? 'check' : 'sentence'}|${card.text}|${query.sentence}`;
}

const answerKey = (key: string) => `${PROMPT_VERSION}|${key}`;
export const savedAnswer = (key: string) => run<Explanation | undefined>('answers', 'readonly', (s) => s.get(answerKey(key)));
export const saveAnswer = (key: string, explanation: Explanation) => run('answers', 'readwrite', (s) => s.put(explanation, answerKey(key)));
const spellingKey = (sentence: string) => answerKey(`spelling|${sentence}`);
export const savedSpelling = (sentence: string) => run<Piece[] | undefined>('answers', 'readonly', (s) => s.get(spellingKey(sentence)));
export const saveSpelling = (sentence: string, pieces: Piece[]) => run('answers', 'readwrite', (s) => s.put(pieces, spellingKey(sentence)));
/** Answers from earlier prompts are never shown again. Chats have no version and stay. */
export const dropOldAnswers = () => Promise.all([IDBKeyRange.upperBound(answerKey(''), true), IDBKeyRange.lowerBound(answerKey('\uffff'))].map((old) => run('answers', 'readwrite', (s) => s.delete(old))));
export const savedChat = async (key: string) => (await run<ChatTurn[] | undefined>('chats', 'readonly', (s) => s.get(key))) ?? [];
export const saveChat = (key: string, turns: ChatTurn[]) => run('chats', 'readwrite', (s) => s.put(turns, key));

export async function countSaved(): Promise<{ answers: number; chats: number }> {
  const [answers, chats] = await Promise.all((['answers', 'chats'] as const).map((name) => run(name, 'readonly', (s) => s.count())));
  return { answers, chats };
}
export const clearSaved = () => Promise.all((['answers', 'chats'] as const).map((name) => run(name, 'readwrite', (s) => s.clear())));
