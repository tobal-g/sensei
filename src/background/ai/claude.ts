import Anthropic from '@anthropic-ai/sdk';
import type { Connection } from '../../providers';
import type { Model, Writer } from '.';
import { AiProblem, refused, unreachable } from './problem';

const client = ({ key, address }: Connection) => new Anthropic({
  apiKey: key, baseURL: address, timeout: 45_000, maxRetries: 0,
  // The key belongs to the person running this extension and never leaves its own background worker and settings page.
  dangerouslyAllowBrowser: true,
});

function readable(ai: Connection, error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) return error;
  if (error instanceof Anthropic.APIConnectionError) return unreachable(ai);
  if (error instanceof Anthropic.APIError) return refused(ai, error.status ?? 0, error.error);
  return error;
}

export const writeWithClaude: Writer = async (ai, { system, messages, effort }, signal, onText) => {
  try {
    const run = client(ai).messages.stream({
      model: ai.model,
      // Room for thinking as well as a short answer.
      max_tokens: 8000,
      ...(effort && { output_config: { effort } }),
      system, messages,
    }, { signal });
    run.on('text', (_, soFar) => onText(soFar));
    const message = await run.finalMessage();
    if (message.stop_reason === 'refusal') throw new AiProblem('Claude declined to answer this.');
    if (message.stop_reason === 'max_tokens') throw new AiProblem('The answer was cut off. Try a shorter selection.');
    return message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  } catch (error) {
    throw readable(ai, error);
  }
};

export async function claudeModels(ai: Connection): Promise<Model[]> {
  try {
    const { data } = await client(ai).models.list({ limit: 100 });
    return data.map((m) => ({ id: m.id, name: m.display_name }));
  } catch (error) {
    throw readable(ai, error);
  }
}
