import type { EngineRequest, PageRequest, PortReply, PortRequest, Request } from '../messages';
import { connectionTo } from '../providers';
import { readSettings, type Settings } from '../settings';
import { AUTO_LIMIT, MAX_SELECTION, correctedParts, sameMeanings, type Card, type ExplainMode, type LookupReply, type Query } from '../types';
import { isAllKana, type Piece } from '../spelling';
import { currentAi } from './ai';
import { AiProblem } from './ai/problem';
import { chat, explain, spell } from './explain';
import { readScreen } from './scan';
import { cardKey, dropOldAnswers, saveAnswer, saveChat, saveSpelling, savedAnswer, savedChat, savedSpelling } from './store';

const ENGINE_PAGE = 'engine.html';
const MAX_QUESTION = 2000;

// Web pages share a process with content scripts, so those never get to read the keys.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

let settings: Promise<Settings> | undefined;
const currentSettings = () => (settings ??= readSettings());
chrome.storage.onChanged.addListener(() => { settings = undefined; });

// The dictionaries live in a hidden page that stays open, because this worker is stopped after 30 idle seconds.
let starting: Promise<void> | undefined;
function startEngine(): Promise<void> {
  return (starting ??= (async () => {
    const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] });
    if (open.length) return;
    await chrome.offscreen.createDocument({
      url: ENGINE_PAGE, reasons: ['WORKERS' as chrome.offscreen.Reason], justification: 'Keeps the Japanese dictionary in memory so lookups are instant.',
    });
  })().catch((error) => { starting = undefined; throw error; }));
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  void startEngine();
  if (reason === 'update') void dropOldAnswers();
  if (reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => void startEngine());

async function lookUp(query: Query): Promise<Card | null> {
  const request: EngineRequest = { to: 'engine', query };
  await startEngine();
  const reply = await chrome.runtime.sendMessage<EngineRequest, { card: Card | null } | { error: string }>(request);
  if ('error' in reply) throw new Error(reply.error);
  return reply.card;
}

/** Content scripts run inside web pages, so nothing they send is taken as given. */
function checked(query: unknown): Query | null {
  const { text, sentence, offset, whole, alone, mine, check } = (query ?? {}) as Partial<Query>;
  if (typeof text !== 'string' || typeof sentence !== 'string' || !Number.isInteger(offset)) return null;
  if (!text.trim() || text.length > MAX_SELECTION || sentence.length > MAX_SELECTION * 2) return null;
  return { text, sentence, offset: offset as number, whole: whole === true, alone: alone === true, mine: mine === true, check: check === true };
}

function modeFor(card: Card, ready: boolean, { autoExplain }: Settings): ExplainMode {
  if (card.kind === 'kanji' || (card.kind === 'word' && !card.gap)) return 'none';
  if (!ready) return 'no-ai';
  return autoExplain && card.text.length <= AUTO_LIMIT ? 'auto' : 'ask';
}

const isOff = (url: string | undefined, { offSites }: Settings) => {
  try { return url !== undefined && offSites.includes(new URL(url).hostname); } catch { return false; }
};

async function answerLookup(query: Query, tabUrl: string | undefined): Promise<LookupReply | null> {
  const s = await currentSettings();
  if (isOff(tabUrl, s)) return null;
  const card = await lookUp(query);
  if (!card) return null;
  const key = cardKey(card, query);
  const [explanation, turns, ai] = await Promise.all([savedAnswer(key), savedChat(key), currentAi(s)]);
  // The sign-in to ChatGPT ends when Chrome quits, and then it helps to know that this is all that is missing.
  return { card, mode: explanation ? 'none' : modeFor(card, ai !== null, s), explanation, chat: turns, canChat: ai !== null, signedOut: !ai && connectionTo(s.provider, s)?.id === 'chatgpt' };
}

const spelling = new Map<string, Promise<Piece[] | null>>();
/** How a kana sentence is normally written. Null without an AI, or when it should not start by itself. */
async function spellOut(sentence: unknown, tabUrl: string | undefined): Promise<Piece[] | null> {
  const s = await currentSettings();
  if (typeof sentence !== 'string' || sentence.length > AUTO_LIMIT || !isAllKana(sentence) || isOff(tabUrl, s)) return null;
  const saved = await savedSpelling(sentence);
  const ai = await currentAi(s);
  if (saved || !ai || !s.autoExplain) return saved ?? null;
  let asking = spelling.get(sentence);
  if (!asking) {
    asking = spell(ai, sentence);
    spelling.set(sentence, asking);
    asking.then((pieces) => pieces && saveSpelling(sentence, pieces)).catch(() => {}).finally(() => spelling.delete(sentence));
  }
  return asking;
}

chrome.runtime.onMessage.addListener((message: Request | EngineRequest | PageRequest, sender, reply) => {
  if (message.to !== 'background' || sender.id !== chrome.runtime.id) return;
  if (message.type === 'warm') { void startEngine(); return; }
  if (message.type === 'open-settings') { void chrome.runtime.openOptionsPage(); return; }
  if (message.type === 'scan-event' || message.type === 'scan-state') {
    // Frames cannot talk to each other directly. Events go up to the page, and its state goes to all frames.
    const passed: PageRequest = message.type === 'scan-event' ? { to: 'page', type: 'scan-event', event: message.event } : { to: 'page', type: 'scan-state', on: message.on };
    if (sender.tab?.id !== undefined) void chrome.tabs.sendMessage(sender.tab.id, passed, message.type === 'scan-event' ? { frameId: 0 } : {}).catch(() => {});
    return;
  }
  if (message.type === 'is-off') { void currentSettings().then((s) => reply(isOff(sender.tab?.url, s))); return true; }
  if (message.type === 'spell') {
    // Without the spelling the card still works, just less well, so a problem here is not shown.
    spellOut(message.sentence, sender.tab?.url).then(reply, () => reply(null));
    return true;
  }
  const query = checked(message.query);
  if (!query) { reply(null); return; }
  answerLookup(query, sender.tab?.url).then(reply, (error) => { console.error('Lookup failed', error); reply(null); });
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'scan') { readScreen(port, startEngine, async (url) => isOff(url, await currentSettings())); return; }
  const stop = new AbortController();
  port.onDisconnect.addListener(() => stop.abort());
  const send = (message: PortReply) => { if (!stop.signal.aborted) port.postMessage(message); };
  port.onMessage.addListener((request: PortRequest) => {
    const work = port.name === 'chat' ? answerQuestion(request, stop.signal, send) : answerCard(request, stop.signal, send);
    work.catch((error) => {
      if (stop.signal.aborted) return;
      const known = error instanceof AiProblem;
      if (!known) console.error('Request failed', error);
      send({ type: 'error', message: known ? error.message : 'Something went wrong. Try again.', fix: known ? error.fix : undefined });
    });
  });
});

async function prepare(request: PortRequest) {
  const query = checked(request.query);
  const ai = await currentAi(await currentSettings());
  if (!ai) throw new AiProblem('Connect an AI first.', 'settings');
  const card = query && await lookUp(query);
  if (!query || !card) throw new AiProblem('There is nothing to explain here.');
  return { query, ai, card, key: cardKey(card, query) };
}

async function answerCard(request: PortRequest, signal: AbortSignal, send: (m: PortReply) => void) {
  const { query, ai, card, key } = await prepare(request);
  const saved = await savedAnswer(key);
  const explanation = saved ?? await explain(ai, card, query, signal, (part) => send({ type: 'explanation', explanation: part, done: false }));
  if (!saved) {
    const { fixed } = explanation;
    // The better text has other words, so it needs a word list of its own. Without one it is still worth showing.
    const better = fixed ? await lookUp({ text: fixed, sentence: fixed, offset: 0, check: true }).catch(() => null) : null;
    if (better?.kind === 'phrase' && card.kind === 'phrase') explanation.fixedParts = sameMeanings(better.parts, correctedParts(card.parts, explanation.words));
    await saveAnswer(key, explanation);
  }
  send({ type: 'explanation', explanation, done: true });
}

async function answerQuestion(request: PortRequest, signal: AbortSignal, send: (m: PortReply) => void) {
  const question = 'question' in request && typeof request.question === 'string' ? request.question.trim().slice(0, MAX_QUESTION) : '';
  if (!question) return;
  const { query, ai, card, key } = await prepare(request);
  const [explanation, earlier] = await Promise.all([savedAnswer(key), savedChat(key)]);
  const turns = [...earlier, { role: 'user' as const, text: question }];
  const text = await chat(ai, card, query, explanation, turns, signal, (soFar) => send({ type: 'chat', text: soFar, done: false }));
  await saveChat(key, [...turns, { role: 'assistant', text }]);
  send({ type: 'chat', text, done: true });
}
