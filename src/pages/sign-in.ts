import { AiProblem } from '../background/ai/problem';
import { at } from '../providers';

interface SignIn {
  page: string;
  /** The address that the sign-in page sends the answer to, without its port. */
  callback: string;
  path: string;
  /** The name of the parameter for that address. */
  returnTo?: string;
  ask: Record<string, string>;
  finish(answer: URLSearchParams, redirect: string, verifier: string): Promise<void>;
}

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Opens the sign-in page of a service in a tab and waits for its answer. Apps on a computer get that at an address on the computer itself.
 * Nothing listens there, but the address the tab goes to has the answer in it, and that is all it takes. Without the verifier it is
 * worth nothing to anyone else.
 */
export async function signIn({ page, callback, path, returnTo = 'redirect_uri', ask, finish }: SignIn): Promise<void> {
  const [state, verifier] = [random(), random()];
  const redirect = `${callback}:${49152 + Math.floor(Math.random() * 16000)}${path}`;
  const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const from = await chrome.tabs.getCurrent();
  const tab = await chrome.tabs.create({ url: `${page}?${new URLSearchParams({ ...ask, [returnTo]: redirect, state, code_challenge: challenge, code_challenge_method: 'S256' })}` });
  const answer = await new Promise<URLSearchParams | null>((resolve) => {
    const done = (value: URLSearchParams | null) => { chrome.tabs.onUpdated.removeListener(moved); chrome.tabs.onRemoved.removeListener(closed); resolve(value); };
    const moved = (id: number, { url }: { url?: string }) => { if (id === tab.id && url?.startsWith(`${redirect}?`)) done(new URL(url).searchParams); };
    const closed = (id: number) => { if (id === tab.id) done(null); };
    chrome.tabs.onUpdated.addListener(moved);
    chrome.tabs.onRemoved.addListener(closed);
  });
  if (!answer) throw new AiProblem('The sign-in was closed before it was finished.');
  await chrome.tabs.remove(tab.id!).catch(() => {});
  if (from?.id !== undefined) await chrome.tabs.update(from.id, { active: true });
  if (answer.get('state') !== state) throw new AiProblem('The answer does not fit this sign-in. Try again.');
  if (answer.has('error') || !answer.has('code')) throw new AiProblem(answer.get('error') === 'access_denied' ? 'The sign-in was declined.' : 'The sign-in did not work. Try again.');
  await finish(answer, redirect, verifier);
}

/** Gives Shisho a key of its own. The suggested limit in dollars can be changed on OpenRouter's page. */
export const routerSignIn = (save: (key: string) => Promise<void>): SignIn => ({
  page: at('https://openrouter.ai/auth'), callback: 'http://localhost', path: '/callback', returnTo: 'callback_url', ask: { key_label: 'Japanese Shisho', limit: '5' },
  async finish(answer, _, verifier) {
    const reply = await fetch(at('https://openrouter.ai/api/v1/auth/keys'), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: answer.get('code'), code_verifier: verifier, code_challenge_method: 'S256' }),
    }).catch(() => { throw new AiProblem('Could not reach OpenRouter. Check your connection.'); });
    const { key } = await reply.json().catch(() => ({})) as { key?: string };
    if (!reply.ok || !key) throw new AiProblem('OpenRouter did not complete the sign-in. Try again.');
    await save(key);
  },
});
