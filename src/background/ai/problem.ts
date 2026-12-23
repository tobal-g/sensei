import type { Fix } from '../../messages';
import type { Connection } from '../../providers';

/** A problem worth showing as is. `fix` says where it can be solved. */
export class AiProblem extends Error {
  constructor(message: string, readonly fix?: Fix, readonly status = 0, readonly detail = '') { super(message); }
}

interface Reply { error?: string | { message?: string; code?: string | number; type?: string; metadata?: { limit_source?: string } }; detail?: unknown; message?: string }

/** Turns the answer of a service that refused into words that help. Every service has its own way of saying the same few things. */
export function refused(ai: Connection, status: number, body: unknown): AiProblem {
  // Google puts the error of a stream in a list.
  const reply = (Array.isArray(body) ? body[0] : body) as Reply | null | undefined;
  const error = typeof reply?.error === 'object' ? reply.error : undefined;
  const code = String(error?.code ?? error?.type ?? '');
  const detail = String(typeof reply?.error === 'string' ? reply.error : error?.message ?? reply?.detail ?? reply?.message ?? '').trim();
  const say = (message: string, fix?: Fix) => new AiProblem(message, fix, status || Number(code) || 0, detail);
  const { id, company, model } = ai;

  if (code === 'subscription_sharing_usage_limit_exceeded') return say('You have reached a limit of your ChatGPT plan, or the one set for Shisho.', 'usage');
  if (code === 'subscription_sharing_user_not_eligible') return say('OpenAI does not allow this account to be used in other apps. It works with ChatGPT Plus and Pro.', 'settings');
  if (id === 'chatgpt' && status === 503) return say('Your ChatGPT plan cannot be used right now. Try again in a moment.');
  if (id === 'own' && status === 403 && !ai.key) return say('The server does not let Shisho in. The settings show how to allow it in Ollama.', 'settings');
  if (status === 401 || /valid api key|api key not valid/i.test(detail)) {
    if (id === 'chatgpt') return say('ChatGPT did not accept the sign-in. Sign in again.', 'settings');
    if (id === 'own') return say(ai.key ? 'The server did not accept this key.' : 'The server asks for a key.', 'settings');
    return say(`Your ${company} key was not accepted.${id === 'gemini' ? ' A new key can take a minute to work.' : ''}`, 'settings');
  }
  if (error?.metadata?.limit_source === 'openrouter_key_limit') return say('Your OpenRouter key has reached its spending limit.', 'settings');
  if (status === 402 || code === 'insufficient_quota') return say(`Your ${company} account has no credit left.`);
  if (status === 404 || code === 'model_not_found') return say(model ? `${company} has no model called ${model}.` : 'There is no AI at this address.', 'settings');
  if (status === 403) return say(detail ? `${company} says: ${short(detail)}` : `${company} does not allow this with ${model || 'this account'}.`, 'settings');
  if (status === 429) return say(/quota|free|per.day|daily/i.test(detail) ? `The free requests to ${company} are used up for now. Try again later.` : 'Too many requests right now. Try again in a moment.');
  return say(detail && status < 500 ? `${company} says: ${short(detail)}` : `${company} had a problem. Try again in a moment.`);
}

const short = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}...` : text);

export const unreachable = ({ id, company, address }: Connection) => (id === 'own'
  ? new AiProblem(`Nothing answers at ${new URL(address).host}. Is it running?`, 'settings')
  : new AiProblem(`Could not reach ${company}. Check your connection.`));
