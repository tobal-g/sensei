import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutThoughts } from '../src/background/ai';
import { refused } from '../src/background/ai/problem';
import { PROVIDERS, connectionTo, readAddress, type Connection, type ProviderId } from '../src/providers';

test('tidies the address of a server', () => {
  for (const [typed, address] of [
    ['http://localhost:11434', 'http://localhost:11434/v1'], ['localhost:1234', 'http://localhost:1234/v1'], [' http://127.0.0.1:8080/ ', 'http://127.0.0.1:8080/v1'],
    ['192.168.1.20:11434', 'http://192.168.1.20:11434/v1'], ['http://studio.local:1234/v1/', 'http://studio.local:1234/v1'], ['http://[::1]:11434', 'http://[::1]:11434/v1'],
    ['api.example.com', 'https://api.example.com/v1'], ['https://api.example.com/openai/v1/chat/completions', 'https://api.example.com/openai/v1'],
  ]) assert.equal(readAddress(typed), address);
});

test('a key never travels in the open to a server elsewhere', () => {
  for (const typed of ['http://api.example.com/v1', 'http://10.evil.example', 'http://127.0.0.1.example.com', 'http://8.8.8.8:80', 'http://172.32.0.1']) assert.throws(() => readAddress(typed), /https/, typed);
  for (const typed of ['', 'http://', 'not an address', 'ftp://localhost']) assert.throws(() => readAddress(typed), typed);
});

const ai = (id: ProviderId, key = 'k'): Connection => ({ id, company: PROVIDERS[id].company, address: 'http://x', key, model: 'm-1' });
const says = (id: ProviderId, status: number, body: unknown, key?: string) => { const { message, fix } = refused(ai(id, key), status, body); return fix ? `${message} [${fix}]` : message; };

test('says what went wrong, whichever way a service puts it', () => {
  assert.equal(says('openai', 401, { error: { message: 'Incorrect API key provided: sk-abc', code: 'invalid_api_key' } }), 'Your OpenAI key was not accepted. [settings]');
  assert.match(says('gemini', 400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]), /^Your Google key was not accepted\..*\[settings\]$/);
  assert.equal(says('openai', 429, { error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } }), 'Your OpenAI account has no credit left.');
  assert.equal(says('openrouter', 402, { error: { message: 'Insufficient credits', code: 402 } }), 'Your OpenRouter account has no credit left.');
  assert.match(says('openrouter', 429, { error: { message: 'Rate limit exceeded: free-models-per-day', code: 429 } }), /free requests/);
  assert.match(says('gemini', 429, [{ error: { message: 'You exceeded your current quota', code: 429 } }]), /free requests/);
  assert.match(says('chatgpt', 429, { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } }), /limit of your ChatGPT plan.*\[usage\]/);
  assert.match(says('chatgpt', 403, { detail: 'nope', error: { code: 'subscription_sharing_user_not_eligible' } }), /Plus and Pro/);
  assert.match(says('own', 403, undefined, ''), /allow it in Ollama\. \[settings\]/);
  assert.equal(says('own', 404, { error: { message: 'model not found' } }), 'The server has no model called m-1. [settings]');
  assert.equal(says('claude', 529, { error: { message: 'Overloaded' } }), 'Anthropic had a problem. Try again in a moment.');
  assert.equal(says('openai', 0, { error: { message: 'Something', code: 'server_error' } }), 'OpenAI says: Something');
});

test('leaves out what a model thinks', () => {
  assert.equal(withoutThoughts('<think>\nPICK: 1.1 or 1.2'), '');
  assert.equal(withoutThoughts('<think>\nPICK: 1.1 or 1.2</think>\n\nPICK: 1.2'), 'PICK: 1.2');
  assert.equal(withoutThoughts('well, 1.2</think>PICK: 1.2'), 'PICK: 1.2');
});

test('a service is ready once it has what it needs', () => {
  const settings = { provider: 'claude', keys: { openai: 'k' }, models: {}, address: '', autoExplain: true, offSites: [] } as const;
  assert.equal(connectionTo('claude', { ...settings, offSites: [] }), null);
  assert.equal(connectionTo('openai', { ...settings, offSites: [] })?.model, PROVIDERS.openai.model);
  assert.equal(connectionTo('own', { ...settings, offSites: [], address: 'http://localhost:1/v1' }), null);
  assert.equal(connectionTo('own', { ...settings, offSites: [], address: 'http://localhost:1/v1', models: { own: 'm' } })?.key, '');
});
