import Anthropic from '@anthropic-ai/sdk';
import type { Card, ChatTurn, Explanation, Query } from '../types';
import { readSpelling, type Piece } from '../spelling';
import { withoutEmoji } from '../emoji';
import { SPELL_SYSTEM, cardPrompt, chatSystem, parseCard, systemFor } from './prompts';

declare const __API_BASE__: string;

const MODEL = 'claude-haiku-5-5';

/** A problem worth showing as is. `settings` means the fix is in the settings page. */
export class HaikuError extends Error {
  constructor(message: string, readonly settings = false) { super(message); }
}

const client = (apiKey: string) => new Anthropic({
  apiKey, baseURL: __API_BASE__ || undefined, timeout: 45_000, maxRetries: 1,
  // The key belongs to the person running this extension and never leaves its own background worker.
  dangerouslyAllowBrowser: true,
});

async function stream(apiKey: string, system: string, messages: Anthropic.MessageParam[], signal: AbortSignal, onText: (text: string) => void, effort: 'low' | 'medium' = 'low'): Promise<string> {
  try {
    const run = client(apiKey).messages.stream({
      model: MODEL,
      // Room for Haiku's own thinking as well as a short answer.
      max_tokens: 8000,
      output_config: { effort },
      system, messages,
    }, { signal });
    run.on('text', (_, soFar) => onText(soFar));
    const message = await run.finalMessage();
    if (message.stop_reason === 'refusal') throw new HaikuError('Haiku declined to explain this text.');
    if (message.stop_reason === 'max_tokens') throw new HaikuError('The answer was cut off. Try a shorter selection.');
    return message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  } catch (error) {
    throw readable(error);
  }
}

function readable(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError || error instanceof HaikuError) return error;
  if (error instanceof Anthropic.AuthenticationError) return new HaikuError('Your API key was not accepted.', true);
  if (error instanceof Anthropic.PermissionDeniedError) return new HaikuError('Your API key is not allowed to use Haiku.', true);
  if (error instanceof Anthropic.RateLimitError) return new HaikuError('Too many requests right now. Try again in a moment.');
  if (error instanceof Anthropic.APIConnectionError) return new HaikuError('Could not reach Anthropic. Check your connection.');
  if (error instanceof Anthropic.APIError) {
    const detail = (error.error as { error?: { message?: string } } | undefined)?.error?.message;
    return new HaikuError(detail ? `Anthropic says: ${detail}` : 'Anthropic had a problem. Try again in a moment.');
  }
  return error;
}

export async function explain(apiKey: string, card: Card, query: Query, signal: AbortSignal, onPart: (e: Explanation) => void): Promise<Explanation> {
  const isCheck = card.kind === 'phrase' && query.mine;
  for (let attempt = 1; ; attempt++) {
    const text = await stream(apiKey, systemFor(card, query), [{ role: 'user', content: cardPrompt(card, query) }], signal, (soFar) => onPart(parseCard(soFar, card, query)),
      // A sentence has every word to check, and a wrong correction is worse than a slow one.
      card.kind === 'phrase' ? 'medium' : 'low');
    // Only a line that has ended counts for some of the labels, and now the last one has.
    const explanation = parseCard(`${text}\n`, card, query);
    // Saying that something is wrong without saying what helps nobody.
    if (isCheck ? explanation.check === 'right' || explanation.fixed : explanation.insight || explanation.meaning || explanation.translation) return explanation;
    if (!isCheck || attempt === 2) throw new HaikuError('Haiku\'s answer did not make sense. Try again.');
  }
}

export async function chat(apiKey: string, card: Card, query: Query, explanation: Explanation | undefined, turns: ChatTurn[], signal: AbortSignal, onText: (text: string) => void): Promise<string> {
  const messages = turns.map((t) => ({ role: t.role, content: t.text }));
  const text = withoutEmoji(await stream(apiKey, chatSystem(card, query, explanation), messages, signal, (soFar) => onText(withoutEmoji(soFar)))).trim();
  if (!text) throw new HaikuError('Haiku sent an empty answer. Try again.');
  return text;
}

/** The words in a kana sentence. Null when the answer does not fit the sentence. */
export async function spell(apiKey: string, sentence: string): Promise<Piece[] | null> {
  return readSpelling(await stream(apiKey, SPELL_SYSTEM, [{ role: 'user', content: sentence }], AbortSignal.timeout(20_000), () => {}), sentence);
}

/** Costs nothing: asks for the model's details, which fails if the key is wrong. */
export async function checkKey(apiKey: string): Promise<void> {
  try {
    await client(apiKey).models.retrieve(MODEL);
  } catch (error) {
    throw readable(error);
  }
}
