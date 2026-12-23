// Stand-ins for the AI services other than Anthropic, and the checks of choosing and using them.
import assert from 'node:assert/strict';
import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import http from 'node:http';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const base64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const pieces = (text) => text.match(/[\s\S]{1,14}/gu);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const json = (res, status, value) => res.writeHead(status, { ...CORS, 'content-type': 'application/json' }).end(JSON.stringify(value));
const stream = async (res, events, delay) => {
  res.writeHead(200, { ...CORS, 'content-type': 'text/event-stream' });
  // Cut in the middle of letters and lines, as a network does.
  const bytes = Buffer.from(events.map((e) => (typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`)).join(''));
  for (let n = 0; n < bytes.length && !res.destroyed; n += 97) { res.write(bytes.subarray(n, n + 97)); await wait(delay / 4); }
  res.end();
};
const chatEvents = (text) => [': WORKING\n\n', { choices: [{ delta: { role: 'assistant', content: '' } }] }, ...pieces(text).map((content) => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: {} }, 'data: [DONE]\n\n'];
const responseEvents = (text) => [{ type: 'response.created', response: {} }, ...pieces(text).map((delta) => ({ type: 'response.output_text.delta', delta })), { type: 'response.completed', response: { status: 'completed' } }];

export function otherServices({ accounts, account, reply }) {
  /** One entry for each sign-in: what the page was asked, and how it should end. */
  const signIns = { asked: [], next: 'allow', refreshes: 0, revoked: [], refreshFails: null, clients: 0 };
  const codes = new Map();
  const refreshTokens = new Map();
  let made = 0;

  const issue = (client, nonce, plan = true) => {
    const [access_token, refresh_token] = [`plan-access-${++made}`, `plan-refresh-${made}`];
    account(access_token).plan = true;
    refreshTokens.set(refresh_token, client);
    signIns.access = access_token;
    const now = Math.floor(Date.now() / 1000);
    const claims = `${base64({ alg: 'RS256', kid: 'k1' })}.${base64({ iss: 'https://auth.openai.com', aud: client, sub: 'user-1', email: 'learner@example.com', exp: now + 3600, iat: now, nonce })}`;
    return { access_token, refresh_token, id_token: `${claims}.${createSign('RSA-SHA256').update(claims).sign(signIns.next === 'forged' ? generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey : privateKey, 'base64url')}`, token_type: 'Bearer', expires_in: signIns.lasts ?? 3600, scope: `openid profile email offline_access resource.invoke${plan ? ' chatgpt.tokens.use.direct' : ''}` };
  };
  /** The page where people sign in. This one sends its answer back at once. */
  const signInPage = (res, url, back, more) => {
    const ask = Object.fromEntries(url.searchParams);
    signIns.asked.push(ask);
    if (signIns.next === 'stay') return res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>');
    const code = randomUUID();
    codes.set(code, ask);
    const answer = signIns.next === 'deny' ? { error: 'access_denied' } : { code, ...more(ask) };
    return res.writeHead(302, { location: `${back}?${new URLSearchParams({ ...answer, state: signIns.next === 'other state' ? 'x' : ask.state })}` }).end();
  };
  const fits = (ask, verifier) => ask && createHash('sha256').update(verifier ?? '').digest('base64url') === ask.code_challenge;

  async function answer(req, res, raw) {
    const url = new URL(req.url, 'http://x');
    const [, host, path] = url.pathname.match(/^\/([^/]+)(\/.*)$/) ?? [];
    if (!host) return res.writeHead(404).end();
    const key = req.headers.authorization?.replace('Bearer ', '') ?? '';
    const known = accounts.get(key);

    if (host === 'auth.openai.com') {
      if (path === '/api/accounts/authorize') return signInPage(res, url, url.searchParams.get('redirect_uri'), (ask) => ({ iss: 'https://auth.openai.com', client_id: ask.client_id === 'dynamic_agent_client' ? `oaiapp_${++signIns.clients}` : ask.client_id }));
      if (path === '/.well-known/jwks.json') return json(res, 200, { keys: [{ kid: 'k0', kty: 'RSA', n: 'AQAB', e: 'AQAB' }, { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] });
      const form = Object.fromEntries(new URLSearchParams(raw));
      if (path === '/api/accounts/oauth/revoke') { signIns.revoked.push(form.token); refreshTokens.delete(form.token); return res.writeHead(200, CORS).end(); }
      if (form.grant_type === 'authorization_code') {
        const ask = codes.get(form.code);
        codes.delete(form.code);
        if (!fits(ask, form.code_verifier) || form.redirect_uri !== ask.redirect_uri || form.resource !== 'https://api.openai.com/v1' || !form.client_id.startsWith('oaiapp_')) return json(res, 400, { error: 'invalid_grant' });
        return json(res, 200, issue(form.client_id, ask.nonce, signIns.next !== 'no plan'));
      }
      signIns.refreshes++;
      await wait(60);
      if (signIns.refreshFails || refreshTokens.get(form.refresh_token) !== form.client_id) return json(res, 400, { error: signIns.refreshFails ?? 'refresh_token_reused' });
      refreshTokens.delete(form.refresh_token);
      return json(res, 200, issue(form.client_id));
    }
    if (host === 'openrouter.ai') {
      if (path === '/auth') return signInPage(res, url, url.searchParams.get('callback_url'), () => ({}));
      if (path === '/api/v1/models') return json(res, 200, { data: [{ id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5', architecture: { output_modalities: ['text'] } }, { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 (free)', architecture: { output_modalities: ['text'] } }, { id: 'some/painter', name: 'Painter', architecture: { output_modalities: ['image', 'text'] } }] });
      if (path === '/api/v1/auth/keys') {
        const { code, code_verifier } = JSON.parse(raw);
        if (!fits(codes.get(code), code_verifier)) return json(res, 400, { error: { message: 'Invalid code', code: 400 } });
        const made = `sk-or-${randomUUID()}`;
        account(made);
        signIns.routerKey = made;
        return json(res, 200, { key: made });
      }
    }
    if (!known) {
      if (host === 'generativelanguage.googleapis.com') return json(res, 400, [{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]);
      return json(res, 401, { error: { message: `Incorrect API key provided: ${key}.`, code: 'invalid_api_key' } });
    }
    if (path.endsWith('/key')) return json(res, 200, { data: { label: 'Shisho' } });
    if (path.endsWith('/models')) {
      if (known.plan) return json(res, 200, { models: [{ slug: 'gpt-6-sol', display_name: 'GPT-6 Sol', visibility: 'list' }, { slug: 'gpt-6-secret-mini', visibility: 'hide' }, { slug: 'gpt-6-luna', display_name: 'GPT-6 Luna', visibility: 'list' }] });
      if (host === 'generativelanguage.googleapis.com') return json(res, 200, { data: [{ id: 'models/gemini-3.5-flash-lite' }, { id: 'models/gemini-embedding-2' }] });
      return json(res, 200, { data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-terra' }, { id: 'gpt-image-3' }] });
    }
    const body = JSON.parse(raw);
    known.requests.push({ path: `${host}${path}`, headers: req.headers, body });
    if (known.state.fail) return json(res, known.state.fail.status, known.state.fail.body);
    if (path.endsWith('/responses')) {
      const text = reply({ system: body.instructions, messages: body.input });
      return stream(res, known.state.events ?? responseEvents(text), known.state.delay);
    }
    const [system, ...messages] = body.messages;
    return stream(res, known.state.events ?? chatEvents(reply({ system: system.content, messages })), known.state.delay);
  }
  return { answer, signIns };
}

/** Works like Ollama: no key, but only for the origins it was told about, and a model that cannot be told how much to think. */
async function ollama(reply) {
  const state = { allowed: [], requests: [], models: ['qwen3:8b', 'llama4:8b'] };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (req.headers.origin && !state.allowed.includes(req.headers.origin)) return res.writeHead(403).end();
    if (req.url === '/v1/models') return json(res, 200, { object: 'list', data: state.models.map((id) => ({ id, object: 'model' })) });
    const body = JSON.parse(raw);
    if (!body.messages) return json(res, 400, { error: { message: 'model is required', type: 'invalid_request_error' } });
    state.requests.push({ headers: req.headers, body });
    if (body.reasoning_effort) return json(res, 400, { error: { message: `"${body.model}" does not support thinking`, type: 'invalid_request_error' } });
    const [system, ...messages] = body.messages;
    return stream(res, chatEvents(`<think>\nPICK: 1.1? No.\n</think>\n\n${reply({ system: system.content, messages }).replace(/^([A-Z]+):/gm, '**$1:**')}`), 5);
  });
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  return { state, port: server.address().port };
}

const settingsPage = async (context, home) => { const page = await context.newPage(); await page.goto(`${home}options.html`); return page; };
const choose = (page, id) => page.locator(`#services input[value="${id}"]`).check();
const MEANING = 'Meaning here: to go somewhere regularly';

export async function keyChecks({ context, page, home, api, select, card, text, finished, snap, check, setSettings }) {
  const word = async () => { await select(page, '#s2', '通って'); await finished(page); return text(page); };
  const fresh = (options) => options.evaluate(() => new Promise((resolve) => { const all = indexedDB.databases(); all.then((list) => Promise.all(list.map(({ name }) => new Promise((done) => { const open = indexedDB.open(name); open.onsuccess = () => { const db = open.result; const stores = [...db.objectStoreNames]; if (!stores.length) { db.close(); return done(); } const t = db.transaction(stores, 'readwrite'); stores.forEach((s) => t.objectStore(s).clear()); t.oncomplete = () => { db.close(); done(); }; }; })))).then(resolve); }));
  const options = await settingsPage(context, home);

  await check('a key from before version 1.6 still works', async () => {
    api.account('sk-ant-old');
    await setSettings({ apiKey: 'sk-ant-old' });
    assert.ok((await word()).includes(MEANING));
    assert.equal(api.account('sk-ant-old').requests.length, 1);
    await options.reload();
    await options.getByText('In use').waitFor();
    assert.equal(await options.locator('#key').getAttribute('placeholder'), 'Saved, ends in -old');
  });

  for (const [id, name, model, path, effort] of [
    ['openai', 'OpenAI', 'gpt-6-luna', 'api.openai.com/v1/responses', { reasoning: { effort: 'low' }, max_output_tokens: 8000, store: false }],
    ['gemini', 'Google Gemini', 'gemini-3.5-flash-lite', 'generativelanguage.googleapis.com/v1beta/openai/chat/completions', { reasoning_effort: 'low' }],
    ['openrouter', 'OpenRouter', 'anthropic/claude-haiku-5.5', 'openrouter.ai/api/v1/chat/completions', { reasoning: { effort: 'low' }, max_tokens: 8000 }],
  ]) {
    await check(`${name}: a wrong key, a right one, a word, a question`, async () => {
      const key = `key-${id}`;
      const account = api.account(key);
      await fresh(options);
      await options.bringToFront();
      await choose(options, id);
      await options.fill('#key', 'wrong');
      await options.click('text=Save key');
      await options.getByText('key was not accepted.').waitFor();
      assert.equal(await options.getByText('In use').locator('..').locator('b').innerText() === name, false, 'a wrong key is not used');
      await options.fill('#key', key);
      await options.click('text=Save key');
      await options.getByText(`Ready. Shisho uses ${name} now.`).waitFor();
      await page.bringToFront();
      assert.ok((await word()).includes(MEANING), await text(page));
      const { path: asked, headers, body } = account.requests[0];
      assert.equal(asked, path);
      assert.equal(headers.authorization, `Bearer ${key}`);
      const { messages, input, instructions, ...rest } = body;
      assert.deepEqual(rest, { model, stream: true, ...effort });
      assert.match((instructions ?? messages[0].content), /Japanese/);
      await card(page).getByLabel('Follow-up question').fill('Do I need 毎日?');
      await page.keyboard.press('Enter');
      await card(page).getByText('already means you go often').waitFor();
      await finished(page);
      assert.equal((input ?? messages).length, input ? 1 : 2);
      assert.equal(account.requests.length, 2);
    });
  }

  await check('each service keeps its own key, and choosing one is a click', async () => {
    await options.bringToFront();
    await choose(options, 'openai');
    await options.getByText('Shisho uses OpenAI now.').waitFor();
    assert.equal(await options.locator('#key').getAttribute('placeholder'), 'Saved, ends in enai');
    await snap(options, '9-services');
    await fresh(options);
    await page.bringToFront();
    const before = api.account('key-openai').requests.length;
    await word();
    assert.equal(api.account('key-openai').requests.length, before + 1);
  });

  await check('another model can be chosen, and a wrong name is refused', async () => {
    await options.bringToFront();
    await options.click('text=Change');
    await options.waitForFunction(() => document.querySelectorAll('#models option').length === 2);
    assert.deepEqual(await options.locator('#models option').evaluateAll((all) => all.map((o) => o.value)), ['gpt-6-luna', 'gpt-6.1-terra'], 'no picture models');
    const use = options.locator('form button', { hasText: 'Use' });
    await options.fill('#model', 'gpt-99');
    await use.click();
    await options.getByText('OpenAI has no model called gpt-99.').waitFor();
    await options.fill('#model', 'gpt-6.1-terra');
    await use.click();
    await options.getByText('gpt-6.1-terra', { exact: true }).waitFor();
    await fresh(options);
    await page.bringToFront();
    await word();
    assert.equal(api.account('key-openai').requests.at(-1).body.model, 'gpt-6.1-terra');
  });

  await check('problems are said in plain words', async () => {
    const { state } = api.account('key-openai');
    state.fail = { status: 429, body: { error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } } };
    await select(page, '#s3', '友達と一緒に');
    await card(page).getByText('Your OpenAI account has no credit left.').waitFor();
    state.fail = { status: 400, body: { error: { message: 'Unsupported parameter: reasoning.effort', code: 'unsupported_parameter' } } };
    const before = api.account('key-openai').requests.length;
    await card(page).getByText('Try again').click();
    await card(page).getByText('OpenAI says: Unsupported parameter').waitFor();
    assert.equal(api.account('key-openai').requests.length, before + 2);
    assert.ok(!('reasoning' in api.account('key-openai').requests.at(-1).body), 'asks once more without the effort');
    state.fail = null;
    state.events = [{ type: 'response.output_text.delta', delta: 'TRANSLATION: With' }];
    await card(page).getByText('Try again').click();
    await card(page).getByText('The connection was lost before the answer was complete.').waitFor();
    delete state.events;
    await card(page).getByText('Try again').click();
    await card(page).locator('.translation').waitFor();
  });

  await check('removing a key turns that service off', async () => {
    await options.bringToFront();
    await options.click('text=Remove key');
    await options.getByText('Key removed.').waitFor();
    await page.bringToFront();
    await fresh(options);
    await select(page, '#s2', '通って');
    await card(page).getByText('Connect an AI for a full explanation and questions.').waitFor();
  });
}

export async function signInChecks({ context, page, home, api, select, card, text, finished, snap, check }) {
  const { signIns } = api;
  const options = await settingsPage(context, home);
  const enter = async (label) => { await options.bringToFront(); await options.click(`text=${label}`); };
  const tabs = () => context.pages().length;
  const count = tabs();
  const client = () => options.evaluate(async () => (await chrome.storage.local.get('chatgptClient')).chatgptClient);
  const session = () => options.evaluate(async () => (await chrome.storage.session.get('chatgpt')).chatgpt);

  for (const [next, message] of [['deny', 'The sign-in was declined.'], ['other state', 'The answer does not fit this sign-in.'], ['forged', 'The sign-in could not be verified.'], ['no plan', 'Shisho was not allowed to use your ChatGPT plan.']]) {
    await check(`ChatGPT, ${next}: nobody is signed in`, async () => {
      signIns.next = next;
      if (next === 'deny') await choose(options, 'chatgpt');
      await enter('Continue with ChatGPT');
      await options.getByText(message).waitFor();
      assert.equal(await session(), undefined);
      assert.equal(tabs(), count, 'the tab is closed');
    });
  }

  await check('ChatGPT: closing the tab ends the wait', async () => {
    signIns.next = 'stay';
    const opened = context.waitForEvent('page');
    await enter('Continue with ChatGPT');
    await options.getByText('Waiting for ChatGPT.').waitFor();
    await (await opened).close();
    await options.getByText('The sign-in was closed before it was finished.').waitFor();
  });

  await check('ChatGPT: signing in asks for what OpenAI describes, and a model of the plan is chosen', async () => {
    signIns.next = 'allow';
    await enter('Continue with ChatGPT');
    await options.getByText('You\'re using your ChatGPT plan.').waitFor();
    await options.getByText('Signed in as learner@example.com. Using ChatGPT plan.').waitFor();
    assert.equal(await options.getByText('Manage usage').getAttribute('href'), 'https://chatgpt.com/settings/usage');
    await options.getByText('gpt-6-luna').waitFor();
    await snap(options, '9-chatgpt');
    const { redirect_uri, state, nonce, code_challenge, ext_agent_host_id, ...first } = signIns.asked[0];
    assert.match(redirect_uri, /^http:\/\/127\.0\.0\.1:\d{5}\/auth\/callback$/);
    assert.match(ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
    assert.ok(state.length > 20 && nonce.length > 20 && code_challenge.length === 43);
    assert.deepEqual(first, { client_id: 'dynamic_agent_client', agent_name_hint: 'Japanese Shisho', response_type: 'code', scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', resource: 'https://api.openai.com/v1', code_challenge_method: 'S256' });
    const last = signIns.asked.at(-1);
    assert.equal(last.ext_agent_host_id, ext_agent_host_id, 'one number for this computer');
    assert.equal(last.client_id, (await client()).client, 'registered once, then used again');
    assert.equal(last.agent_name_hint, undefined);
    assert.equal(last.prompt, 'consent', 'asks again after a no');
  });

  await check('ChatGPT: the sign-in is in memory only', async () => {
    const saved = JSON.stringify(await options.evaluate(() => chrome.storage.local.get()));
    assert.doesNotMatch(saved, /plan-access|plan-refresh|learner@/);
    assert.match(JSON.stringify(await session()), /plan-access/);
  });

  await check('ChatGPT: a word and a question, without anything a plan refuses', async () => {
    await page.bringToFront();
    await select(page, '#s2', '通って');
    await finished(page);
    assert.ok((await text(page)).includes(MEANING), await text(page));
    const { path, body } = api.account(signIns.access).requests[0];
    assert.equal(path, 'api.openai.com/v1/responses');
    assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'reasoning', 'store', 'stream']);
    assert.equal(body.store, false);
    assert.equal(body.model, 'gpt-6-luna');
  });

  await check('ChatGPT: an old token is renewed once, also when two requests need it', async () => {
    const before = signIns.refreshes;
    await options.evaluate(async () => { const { chatgpt } = await chrome.storage.session.get('chatgpt'); await chrome.storage.session.set({ chatgpt: { ...chatgpt, expires: Date.now() } }); });
    const again = await settingsPage(context, home);
    for (const p of [again, options]) await p.getByText('Change', { exact: true }).waitFor();
    await Promise.all([again, options].map((p) => p.getByText('Change', { exact: true }).dispatchEvent('click')));
    await Promise.all([again, options].map((p) => p.waitForFunction(() => document.querySelectorAll('#models option').length === 2, null, { polling: 100 })));
    assert.equal(signIns.refreshes, before + 1);
    await again.close();
    await options.click('text=Cancel');
  });

  await check('ChatGPT: a limit of the plan leads to its usage page', async () => {
    api.account(signIns.access).state.fail = { status: 429, body: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } };
    await page.bringToFront();
    await select(page, '#s3', '友達と一緒に');
    await card(page).getByText('You have reached a limit of your ChatGPT plan').waitFor();
    assert.equal(await card(page).getByText('Manage usage').getAttribute('href'), 'https://chatgpt.com/settings/usage');
    api.account(signIns.access).state.fail = null;
  });

  await check('ChatGPT: a refused token is renewed, and one that cannot be renewed means signing in again', async () => {
    api.account(signIns.access).state.fail = { status: 401, body: { error: { code: 'invalid_token', message: 'x' } } };
    await select(page, '#s3', '友達と一緒に');
    await card(page).locator('.translation').waitFor();
    signIns.refreshFails = 'refresh_token_expired';
    api.account(signIns.access).state.fail = { status: 401, body: { error: { code: 'invalid_token', message: 'x' } } };
    await select(page, '#s3', '料理のクラスに');
    await card(page).getByText('Sign in to ChatGPT again.').waitFor();
    signIns.refreshFails = null;
    await select(page, '#s3', '料理のクラス');
    await card(page).getByText('Sign in to ChatGPT again for a translation and questions.').waitFor();
  });

  await check('ChatGPT: signing out ends it at OpenAI too', async () => {
    await options.reload();
    await enter('Continue with ChatGPT');
    await options.getByText('You\'re using your ChatGPT plan.').waitFor();
    const { refresh } = await session();
    await options.click('text=Sign out');
    await options.getByText('Signed out.').waitFor();
    assert.deepEqual(signIns.revoked, [refresh]);
    assert.equal(await session(), undefined);
    assert.equal(await options.getByText('In use').count(), 0);
  });

  await check('ChatGPT: another account is registered anew', async () => {
    const before = (await client()).client;
    await enter('Use another account');
    await options.getByText('You\'re using your ChatGPT plan.').waitFor();
    assert.equal(signIns.asked.at(-1).client_id, 'dynamic_agent_client');
    assert.notEqual((await client()).client, before);
  });

  await check('OpenRouter: signing in makes a key for Shisho', async () => {
    await choose(options, 'openrouter');
    await enter('Sign in with OpenRouter');
    await options.getByText('Ready. Shisho uses OpenRouter now.').waitFor();
    await snap(options, '9-openrouter');
    const { callback_url, state, code_challenge, ...ask } = signIns.asked.at(-1);
    assert.match(callback_url, /^http:\/\/localhost:\d{5}\/callback$/);
    assert.deepEqual(ask, { key_label: 'Japanese Shisho', limit: '5', code_challenge_method: 'S256' });
    await page.bringToFront();
    await select(page, '#s3', '料理のクラスに');
    await card(page).locator('.translation').waitFor();
    assert.equal(api.account(signIns.routerKey).requests.length, 1);
  });
}

export async function ownChecks({ context, page, home, api, select, card, text, finished, snap, check }) {
  const { state, port } = await ollama(api.reply);
  const options = await settingsPage(context, home);

  await check('a server that is not there, and one outside without https', async () => {
    await choose(options, 'own');
    await options.fill('#address', 'localhost:9');
    await options.click('text=Connect');
    await options.getByText('Nothing answers at localhost:9. Is it running?').waitFor();
    await options.fill('#address', 'http://ai.example.com/v1');
    await options.click('text=Connect');
    await options.getByText('needs an address with https').waitFor();
  });

  await check('Ollama has to allow Shisho first, and the settings say how', async () => {
    await options.fill('#address', `http://localhost:${port}`);
    await options.click('text=Connect');
    await options.getByText('The server does not let Shisho in.').waitFor();
    const command = await options.locator('#services code').innerText();
    assert.equal(command, `launchctl setenv OLLAMA_ORIGINS "${home.slice(0, -1)}"`);
    state.allowed = [command.match(/"(.*)"/)[1]];
    await options.click('text=Connect');
    await options.getByText('Ready. Shisho uses qwen3:8b now.').waitFor();
    await snap(options, '9-own');
  });

  await check('a model that thinks aloud, decorates its answer and takes no effort', async () => {
    await page.bringToFront();
    await select(page, '#s2', '通って');
    await finished(page);
    const shown = await text(page);
    assert.ok(shown.includes(MEANING), shown);
    assert.doesNotMatch(shown, /think|\*\*|No\./);
    assert.deepEqual(state.requests.map(({ body }) => body.reasoning_effort), ['low', undefined]);
    assert.equal(state.requests[0].headers.authorization, undefined);
    await card(page).getByLabel('Follow-up question').fill('Do I need 毎日?');
    await page.keyboard.press('Enter');
    await finished(page);
    assert.match(await text(page), /already means you go often/);
    assert.equal(state.requests.length, 3, 'remembers that it takes no effort');
  });

  await check('a server elsewhere in the home', async () => {
    const { networkInterfaces } = await import('node:os');
    const address = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal)?.address;
    if (!address) return;
    await options.bringToFront();
    await options.fill('#address', `${address}:${port}`);
    await options.fill('#key', 'home-key');
    await options.click('text=Connect');
    if (!/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(address)) { await options.getByText(/https|Nothing answers/).waitFor(); return; }
    await options.getByText('Ready.').waitFor();
    await page.bringToFront();
    await select(page, '#s3', '友達と一緒に');
    await card(page).locator('.translation').waitFor();
    assert.equal(state.requests.at(-1).headers.authorization, 'Bearer home-key');
    await options.bringToFront();
    await options.fill('#address', `http://localhost:${port}`);
    await options.click('text=Connect');
    await options.waitForFunction(() => document.querySelector('#address').value.includes('localhost') && document.querySelector('#key').placeholder.startsWith('Key,'));
  });

  await check('disconnecting', async () => {
    await options.bringToFront();
    await options.click('text=Disconnect');
    await options.getByText('Disconnected.').waitFor();
    assert.equal(await options.getByText('In use').count(), 0);
  });
}
