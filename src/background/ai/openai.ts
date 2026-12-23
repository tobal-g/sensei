// Services that speak OpenAI's language: its own Responses API, and the older Chat Completions, which nearly everyone else offers too.
import type { Connection } from '../../providers';
import type { Model, Writer } from '.';
import { AiProblem, refused, unreachable } from './problem';

/** Give up after this long without a sign of life. A model on one's own computer may have to be loaded first. */
const PATIENCE = 45_000;
const OWN_PATIENCE = 180_000;
/** Room for thinking as well as a short answer. */
const MOST = 8000;
const CUT_OFF = 'The answer was cut off. Try a shorter selection.';
const LOST = 'The connection was lost before the answer was complete. Try again.';
const declined = (ai: Connection) => new AiProblem(`${ai.company} declined to answer this.`);

const headersFor = ({ key }: Connection) => ({ 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) });
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

/** Sends a request and hands over the events of the answer as they arrive. */
async function* events(ai: Connection, path: string, body: object, signal: AbortSignal): AsyncGenerator<any> {
  const stop = new AbortController();
  const abort = () => stop.abort();
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => { clearTimeout(timer); timer = setTimeout(() => { late = true; abort(); }, ai.id === 'own' ? OWN_PATIENCE : PATIENCE); };
  signal.throwIfAborted();
  signal.addEventListener('abort', abort);
  try {
    wait();
    const reply = await fetch(`${ai.address}${path}`, { method: 'POST', headers: headersFor(ai), body: JSON.stringify(body), signal: stop.signal });
    if (!reply.ok || !reply.body) throw refused(ai, reply.status, parse(await reply.text()));
    const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      wait();
      const lines = (rest + (value ?? '')).split('\n');
      rest = done ? '' : lines.pop()!;
      for (const line of lines) {
        const data = line.match(/^data:\s*(.*?)\s*$/)?.[1];
        if (data === '[DONE]') yield { done: true };
        else if (data) { const event = parse(data); if (event) yield event; }
      }
      if (done) return;
    }
  } catch (error) {
    if (error instanceof AiProblem || signal.aborted) throw error;
    throw late ? new AiProblem(`${ai.company} did not answer in time. Try again.`) : unreachable(ai);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    abort();
  }
}

export const writeWithChat: Writer = async (ai, { system, messages, effort }, signal, onText) => {
  const isRouter = ai.id === 'openrouter';
  let text = '';
  let whole = false;
  for await (const event of events(ai, '/chat/completions', {
    model: ai.model, stream: true, messages: [{ role: 'system', content: system }, ...messages],
    // OpenRouter turns a request down when the credit would not cover the longest possible answer.
    ...(isRouter && { max_tokens: MOST }),
    ...(effort && (isRouter ? { reasoning: { effort } } : { reasoning_effort: effort })),
  }, signal)) {
    if (event.error) throw refused(ai, Number(event.error.code) || 0, event);
    const choice = event.choices?.[0];
    if (choice?.delta?.refusal || choice?.finish_reason === 'content_filter') throw declined(ai);
    if (choice?.finish_reason === 'length') throw new AiProblem(CUT_OFF);
    if (choice?.delta?.content) onText(text += choice.delta.content);
    if (choice?.finish_reason || event.done) whole = true;
  }
  if (!whole) throw new AiProblem(LOST);
  return text;
};

export const writeWithResponses: Writer = async (ai, { system, messages, effort }, signal, onText) => {
  let text = '';
  for await (const event of events(ai, '/responses', {
    model: ai.model, stream: true, store: false, instructions: system, input: messages,
    // A plan does not take a limit.
    ...(ai.id === 'openai' && { max_output_tokens: MOST }),
    ...(effort && { reasoning: { effort } }),
  }, signal)) {
    if (event.type === 'response.output_text.delta') onText(text += event.delta);
    else if (event.type === 'response.refusal.delta') throw declined(ai);
    else if (event.type === 'response.incomplete') throw event.response?.incomplete_details?.reason === 'content_filter' ? declined(ai) : new AiProblem(CUT_OFF);
    else if (event.type === 'response.failed') throw refused(ai, 0, event.response);
    else if (event.type === 'error') throw refused(ai, 0, { error: event.error ?? event });
    else if (event.type === 'response.completed') return text;
  }
  throw new AiProblem(LOST);
};

const ask = (ai: Connection, path: string, options?: RequestInit) => fetch(`${ai.address}${path}`, { headers: headersFor(ai), signal: AbortSignal.timeout(15_000), ...options })
  .catch(() => { throw unreachable(ai); });

export async function get(ai: Connection, path: string): Promise<any> {
  const reply = await ask(ai, path);
  const body = parse(await reply.text());
  if (!reply.ok || !body) throw refused({ ...ai, model: '' }, reply.ok ? 404 : reply.status, body);
  return body;
}

/** Makers of text also list models for pictures, sound and search. */
const OTHER = /embed|image|imagen|veo|sora|dall-e|tts|audio|speech|whisper|transcri|realtime|live|moderation|aqa/i;

export async function serverModels(ai: Connection): Promise<Model[]> {
  // OpenRouter shows its models to everyone, so that says nothing about the key.
  if (ai.id === 'openrouter') await get(ai, '/key');
  if (ai.id === 'own') {
    // Only a request that sends something says where it comes from, and Ollama turns away those from extensions it was not told about.
    // This one asks for nothing, so any other answer is fine.
    const { status } = await ask(ai, '/chat/completions', { method: 'POST', body: '{}' });
    if (status === 401 || status === 403) throw refused({ ...ai, model: '' }, status, undefined);
  }
  const { data } = await get(ai, '/models') as { data?: { id: string; name?: string; architecture?: { output_modalities?: string[] } }[] };
  return (data ?? []).filter((m) => (m.architecture?.output_modalities ? m.architecture.output_modalities.join() === 'text' : !OTHER.test(m.id)))
    .map((m) => ({ id: m.id.replace(/^models\//, ''), name: m.name }));
}
