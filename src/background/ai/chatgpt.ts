// Using someone's ChatGPT plan, the way OpenAI describes it for open-source apps: https://developers.openai.com/siwc/token-sharing-open-source
import { at, type Connection } from '../../providers';
import type { Model, Writer } from '.';
import { get, writeWithResponses } from './openai';
import { AiProblem } from './problem';

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const PLAN = 'chatgpt.tokens.use.direct';
const TOKENS = '/api/accounts/oauth/token';
/** Stands for "not registered yet". Every person's Shisho is registered with OpenAI at the first sign-in. */
const NEW_CLIENT = 'dynamic_agent_client';
const EARLY = 120_000;
const TOO_OLD = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

/** OpenAI asks apps to keep these out of the browser's storage, so they are only in memory and are gone when Chrome quits. */
interface Session { access: string; refresh: string; expires: number; client: string; id: string; email: string }
/** Not secret. It is kept, so that signing in again does not register Shisho once more. */
interface Registration { host: string; client?: string; subject?: string; declined?: boolean }

const readSession = async () => (await chrome.storage.session.get('chatgpt')).chatgpt as Session | undefined;
const saveSession = (chatgpt: Session) => chrome.storage.session.set({ chatgpt });
const dropSession = () => chrome.storage.session.remove('chatgpt');
export async function readRegistration(): Promise<Registration> {
  const saved = (await chrome.storage.local.get('chatgptClient')).chatgptClient as Registration | undefined;
  return saved ?? { host: `urn:uuid:${crypto.randomUUID()}` };
}
const saveRegistration = (chatgptClient: Registration) => chrome.storage.local.set({ chatgptClient });

export const signedIn = async () => Boolean(await readSession());
export const accountName = async () => (await readSession())?.email ?? '';

const askTokens = (body: Record<string, string>) => fetch(at(ISSUER + TOKENS), { method: 'POST', body: new URLSearchParams({ ...body, resource: RESOURCE }) })
  .catch(() => { throw new AiProblem('Could not reach OpenAI. Check your connection.'); });
interface Tokens { access_token: string; refresh_token: string; id_token?: string; expires_in: number; scope?: string }

/** What the sign-in page needs to know, and what to do with its answer. `another` is for signing in with an account Shisho does not know. */
export async function planSignIn(another: boolean) {
  const saved = await readRegistration();
  const known = another ? { host: saved.host } as Registration : saved;
  // The same computer keeps its number, also when this sign-in is not finished.
  await saveRegistration(saved);
  const nonce = crypto.randomUUID();
  return {
    page: at(`${ISSUER}/api/accounts/authorize`), callback: 'http://127.0.0.1', path: '/auth/callback',
    ask: {
      client_id: known.client ?? NEW_CLIENT, ...(!known.client && { agent_name_hint: 'Japanese Shisho' }), ext_agent_host_id: known.host,
      response_type: 'code', scope: `openid profile email offline_access resource.invoke ${PLAN}`, resource: RESOURCE, nonce,
      ...(known.declined && { prompt: 'consent' }),
    },
    async finish(answer: URLSearchParams, redirect: string, verifier: string) {
      const issuer = answer.get('iss');
      const client = answer.get('client_id') ?? known.client;
      if (!client || client === NEW_CLIENT || (known.client && client !== known.client) || (issuer && issuer !== ISSUER)) throw new AiProblem('The answer from OpenAI does not fit this sign-in. Try again.');
      const reply = await askTokens({ grant_type: 'authorization_code', client_id: client, code: answer.get('code') ?? '', code_verifier: verifier, redirect_uri: redirect });
      if (!reply.ok) throw new AiProblem('OpenAI did not complete the sign-in. Try again.');
      const tokens = await reply.json() as Tokens;
      const person = await readIdToken(tokens.id_token ?? '', client, nonce);
      if (known.subject && person.sub !== known.subject) throw new AiProblem('That is another ChatGPT account. To use it, click "Use another account".');
      const allowed = (tokens.scope ?? '').split(' ').includes(PLAN);
      await saveRegistration({ host: known.host, client, subject: person.sub, ...(!allowed && { declined: true }) });
      if (!allowed) throw new AiProblem('Shisho was not allowed to use your ChatGPT plan. Sign in again and allow it, or use another service.');
      await saveSession({ access: tokens.access_token, refresh: tokens.refresh_token, expires: Date.now() + tokens.expires_in * 1000, client, id: tokens.id_token!, email: person.email ?? '' });
    },
  };
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const readPart = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64(part)));

/** Makes sure that OpenAI wrote this, for this Shisho and for this sign-in. */
async function readIdToken(token: string, client: string, nonce: string): Promise<{ sub: string; email?: string }> {
  try {
    const [head, body, signature] = token.split('.');
    const { keys } = await (await fetch(at(`${ISSUER}/.well-known/jwks.json`))).json() as { keys: (JsonWebKey & { kid: string })[] };
    const { kid, alg } = readPart(head);
    const jwk = keys.find((k) => k.kid === kid);
    if (alg !== 'RS256' || !jwk) throw new Error('unknown key');
    const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e }, rsa, false, ['verify']);
    if (!await crypto.subtle.verify(rsa, key, fromBase64(signature), new TextEncoder().encode(`${head}.${body}`))) throw new Error('wrong signature');
    const claims = readPart(body);
    if (claims.iss !== ISSUER || ![claims.aud].flat().includes(client) || claims.nonce !== nonce || !(claims.exp * 1000 > Date.now() - 60_000) || !claims.sub) throw new Error('wrong claims');
    return claims;
  } catch { throw new AiProblem('The sign-in could not be verified. Try again.'); }
}

/** A token that still works. A refresh token can be used once, so only one part of the extension may do this at a time. */
const accessToken = (refused?: string) => navigator.locks.request('chatgpt', async (): Promise<string> => {
  const session = await readSession();
  if (!session) throw new AiProblem('Sign in to ChatGPT again.', 'settings');
  if (session.access !== refused && session.expires - EARLY > Date.now()) return session.access;
  const reply = await askTokens({ grant_type: 'refresh_token', client_id: session.client, refresh_token: session.refresh });
  if (reply.ok) {
    const tokens = await reply.json() as Tokens;
    await saveSession({ ...session, access: tokens.access_token, refresh: tokens.refresh_token ?? session.refresh, id: tokens.id_token ?? session.id, expires: Date.now() + tokens.expires_in * 1000 });
    return tokens.access_token;
  }
  const { error } = await reply.json().catch(() => ({})) as { error?: string | { code?: string } };
  if (!TOO_OLD.has(typeof error === 'string' ? error : error?.code ?? '')) throw new AiProblem('OpenAI could not renew the sign-in right now. Try again in a moment.');
  await dropSession();
  throw new AiProblem('Sign in to ChatGPT again.', 'settings');
});

/** Runs a request with a working token, and once more with a new one when the first is turned down. */
async function withToken<T>(ai: Connection, action: (ai: Connection) => Promise<T>): Promise<T> {
  const key = await accessToken();
  try {
    return await action({ ...ai, key });
  } catch (error) {
    if (!(error instanceof AiProblem) || error.status !== 401) throw error;
    return action({ ...ai, key: await accessToken(key) });
  }
}

export const writeWithPlan: Writer = (ai, task, signal, onText) => withToken(ai, (own) => writeWithResponses(own, task, signal, onText));

export const chatgptModels = (ai: Connection) => withToken(ai, async (own): Promise<Model[]> => {
  const { models } = await get(own, '/models') as { models?: { slug: string; display_name?: string; visibility?: string }[] };
  return (models ?? []).filter((m) => m.visibility === 'list').map((m) => ({ id: m.slug, name: m.display_name }));
});

/** Ends the sign-in here and at OpenAI. False when OpenAI could not be told. */
export async function signOut(): Promise<boolean> {
  const session = await readSession();
  await dropSession();
  if (!session) return true;
  const body = new URLSearchParams({ token: session.refresh, token_type_hint: 'refresh_token', client_id: session.client });
  for (let tries = 0; tries < 2; tries++) if (await fetch(at(`${ISSUER}/api/accounts/oauth/revoke`), { method: 'POST', body }).then((r) => r.ok, () => false)) return true;
  return false;
}
