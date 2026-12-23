// One way to ask any of the services.
import { connectionTo, type Connection, type ProviderId } from '../../providers';
import type { Settings } from '../../settings';
import { chatgptModels, signedIn, writeWithPlan } from './chatgpt';
import { claudeModels, writeWithClaude } from './claude';
import { serverModels, writeWithChat, writeWithResponses } from './openai';
import { AiProblem } from './problem';

export interface Task {
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** How much to think first. Left out for a model that cannot. */
  effort?: 'low' | 'medium';
}
export type Writer = (ai: Connection, task: Task, signal: AbortSignal, onText: (soFar: string) => void) => Promise<string>;
export interface Model { id: string; name?: string }

const WRITERS: Record<ProviderId, Writer> = {
  claude: writeWithClaude, chatgpt: writeWithPlan, openai: writeWithResponses, gemini: writeWithChat, openrouter: writeWithChat, own: writeWithChat,
};

/** The service in use, or null when it is not ready. */
export async function currentAi(settings: Settings): Promise<Connection | null> {
  const ai = connectionTo(settings.provider, settings);
  return ai?.id === 'chatgpt' && !(await signedIn()) ? null : ai;
}

/** Models that have said they cannot be told how much to think. */
const simple = new Set<string>();
const RETRY_AFTER = 700;

/** The whole answer. `onText` gets everything written so far, each time there is more. */
export async function write(ai: Connection, task: Task, signal: AbortSignal, onText: (soFar: string) => void): Promise<string> {
  const which = `${ai.address} ${ai.model}`;
  let begun = false;
  const more = (soFar: string) => { begun = true; onText(withoutThoughts(soFar)); };
  for (let tries = 1; ; tries++) {
    const effort = simple.has(which) ? undefined : task.effort;
    try {
      return withoutThoughts(await WRITERS[ai.id](ai, { ...task, effort }, signal, more));
    } catch (error) {
      if (!(error instanceof AiProblem) || begun || signal.aborted) throw error;
      const { status, detail } = error;
      if (effort && (status === 400 || status === 422) && (ai.id === 'own' || /reason|effort|think/i.test(detail))) simple.add(which);
      else if (status >= 500 && tries === 1) await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER));
      else throw error;
      if (signal.aborted) throw error;
    }
  }
}

/** Some models on one's own computer write what they think into the answer. */
export const withoutThoughts = (text: string) => text.replace(/^[\s\S]*<\/think>/, '').replace(/<think>[\s\S]*$/, '').trimStart();

/** The models someone can choose from. Costs nothing, and fails when the key or the address is wrong. */
export const listModels = (ai: Connection): Promise<Model[]> => (ai.id === 'claude' ? claudeModels(ai) : ai.id === 'chatgpt' ? chatgptModels(ai) : serverModels(ai));
