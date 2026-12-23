// The AI services that Sensei can use. One is in use at a time, and each keeps its own key and model.
import { AiProblem } from './background/ai/problem';
import type { Settings } from './settings';

declare const __API_BASE__: string;

export type ProviderId = 'claude' | 'chatgpt' | 'openai' | 'gemini' | 'openrouter' | 'own';

interface Provider {
  name: string;
  /** Who answers, for messages about problems. */
  company: string;
  address: string;
  /** Small and quick. The prompts are short, and a card should not keep anyone waiting. */
  model: string;
  /** Where to get a key. */
  keyPage?: string;
}

export const PROVIDERS: Record<ProviderId, Provider> = {
  claude: { name: 'Claude', company: 'Anthropic', address: 'https://api.anthropic.com', model: 'claude-haiku-5-5', keyPage: 'https://platform.claude.com/settings/keys' },
  // The plan decides which models there are, so one is chosen after signing in.
  chatgpt: { name: 'ChatGPT', company: 'ChatGPT', address: 'https://api.openai.com/v1', model: '' },
  openai: { name: 'OpenAI', company: 'OpenAI', address: 'https://api.openai.com/v1', model: 'gpt-6-luna', keyPage: 'https://platform.openai.com/api-keys' },
  gemini: { name: 'Google Gemini', company: 'Google', address: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', keyPage: 'https://aistudio.google.com/apikey' },
  openrouter: { name: 'OpenRouter', company: 'OpenRouter', address: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-haiku-5.5', keyPage: 'https://openrouter.ai/settings/keys' },
  own: { name: 'Another service', company: 'The server', address: '', model: '' },
};

/** Everything a request needs. The key is empty for ChatGPT, whose sign-in is kept elsewhere, and for a server that wants none. */
export interface Connection { id: ProviderId; company: string; address: string; key: string; model: string }

/** The tests put a stand-in in the place of every service. */
export const at = (url: string) => (__API_BASE__ ? url.replace('https:/', __API_BASE__) : url);

/** How to reach a service, or null when something is still missing. Whether someone is signed in to ChatGPT is only known to `ai/chatgpt`. */
export function connectionTo(id: ProviderId, { keys, models, address }: Settings): Connection | null {
  const { company, address: usual, model } = PROVIDERS[id];
  const connection = { id, company, address: id === 'own' ? address : at(usual), key: keys[id] ?? '', model: models[id] || model };
  const ready = id === 'own' ? address && connection.model : id === 'chatgpt' ? connection.model : connection.key;
  return ready ? connection : null;
}

const LOCAL = /^(localhost|127(\.\d+){3}|\[::1\]|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|[^.]+\.local|[^.:]+)$/;

/** Tidies the address of a server. Throws with a message for the settings page when it cannot be used. */
export function readAddress(text: string): string {
  const typed = text.trim();
  const host = typed.match(/^(\[[^\]]*\]|[^:/]*)/)![0];
  const full = typed.includes('://') ? typed : `${LOCAL.test(host) ? 'http' : 'https'}://${typed}`;
  if (!/^https?:/i.test(full) || !URL.canParse(full)) throw new AiProblem('This is not an address. It looks like http://localhost:11434.');
  const url = new URL(full);
  // Selected text and a key would travel in the open.
  if (url.protocol === 'http:' && !LOCAL.test(url.hostname)) throw new AiProblem('A server outside your own network needs an address with https.');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return `${url.origin}${path || '/v1'}`;
}
