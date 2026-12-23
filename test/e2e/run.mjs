// Drives the built extension in Chromium with real mouse selections. Pass --shots <folder> to save pictures of each state.
// Pass --pictures to run only the checks of text in pictures, which keep every processor busy for a while.
// Pass --only <group> to run one group, such as voice.
// Pass --google-docs to run only the Google Docs checks, on a public sample document on the real site.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WORDS, pictureChecks } from './pictures.mjs';
import { DOCS, DOCS_TEXT, fakeServices, site } from './servers.mjs';
import { keyChecks, ownChecks, signInChecks } from './services.mjs';
import { docsTypingChecks } from './docs-typing.mjs';
import { typingChecks } from './typing.mjs';
import { macVoiceChecks, voiceChecks, voices } from './voice.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const realDocs = process.argv.includes('--google-docs');
const pictures = process.argv.includes('--pictures');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shots) mkdirSync(shots, { recursive: true });
// A stuck browser should fail the run, not hang it.
setTimeout(() => { console.log('FAIL  the whole run took more than 70 seconds'); process.exit(1); }, 70_000).unref();

const api = await fakeServices(WORDS);
const web = await site();
const extension = path.resolve(`dist-test/extension${realDocs ? '-docs' : pictures ? '-pictures' : ''}`);
execFileSync(process.execPath, ['scripts/build.mjs'], { env: { ...process.env, SENSEI_OUT: extension, SENSEI_API_BASE: api.url }, stdio: 'inherit' });
// The card is closed to web pages. Open it here so the test can look inside.
for (const name of ['content.js', 'options.js', 'reader.js']) {
  const file = path.join(extension, name);
  const code = readFileSync(file, 'utf8');
  assert.match(code, /mode:"closed"/);
  writeFileSync(file, code.replaceAll('mode:"closed"', 'mode:"open"'));
}

let failed = 0;
const card = (page) => page.locator('sensei-card .card');
const text = (page) => card(page).innerText();
const snap = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const finished = (page) => page.waitForFunction(() => { const c = document.querySelector('sensei-card')?.shadowRoot.querySelector('.card'); return c && !c.querySelector('.working'); });

/** Runs one group of tests in its own browser, with its own Anthropic account. */
async function group(name, { saveKey, others = [] }, run) {
  if (only && only !== name) return;
  const began = Date.now();
  const lines = [];
  const problems = [];
  const key = `sk-ant-${name}`;
  const account = api.account(key);
  const profile = mkdtempSync(path.join(tmpdir(), 'sensei-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', viewport: { width: 1100, height: 820 }, deviceScaleFactor: shots ? 2 : 1,
    args: [`--disable-extensions-except=${[extension, ...others]}`, `--load-extension=${[extension, ...others]}`, ...(realDocs ? [] : ['--no-proxy-server'])],
  });
  context.setDefaultTimeout(5000);
  context.on('page', (p) => p.on('pageerror', (e) => problems.push(`${p.url()}: ${e.message}`)));
  const isOurs = (w) => w.url().endsWith('/background.js');
  const worker = context.serviceWorkers().find(isOurs) ?? await context.waitForEvent('serviceworker', isOurs);
  worker.on('console', (m) => { if (m.type() === 'error') problems.push(`worker: ${m.text()}`); });
  const home = worker.url().replace('background.js', '');
  const setSettings = (values) => worker.evaluate((v) => chrome.storage.local.set(v), values);
  const check = async (title, test) => {
    const start = Date.now();
    try { await test(); lines.push(`ok    ${title}${Date.now() - start > 2500 ? ` (${Date.now() - start} ms)` : ''}`); } catch (error) { failed++; const shown = await card(context.pages().at(-1)).innerText({ timeout: 200 }).catch(() => 'no card'); lines.push(`FAIL  ${title}\n      card: ${shown.replace(/\n+/g, ' / ').slice(0, 300)}\n      ${String(error.message).split('\n').slice(0, 14).join('\n      ')}`); }
  };
  try {
    if (saveKey) await setSettings({ keys: { claude: key } });
    // Installing opens the settings page. A second tab in front would stop this one from drawing, and slow every mouse move.
    for (let n = 0; n < 50 && !context.pages().some((p) => p.url().includes('options.html')); n++) await new Promise((r) => setTimeout(r, 100));
    await check('installing opens the settings page', () => assert.ok(context.pages().some((p) => p.url().includes('options.html'))));
    const page = await context.newPage();
    for (const other of context.pages()) if (other !== page) await other.close();
    await page.goto(`${web.url}/notes`);
    await run({ context, page, home, key, account, setSettings, check, note: (line) => lines.push(`      ${line}`) });
    await check('no errors along the way', () => assert.deepEqual(problems, []));
  } catch (error) {
    failed++;
    lines.push(`FAIL  ${name} stopped: ${error.stack}`);
  }
  await context.close();
  rmSync(profile, { recursive: true, force: true });
  console.log(`\n${name} (${((Date.now() - began) / 1000).toFixed(1)} s)\n${lines.join('\n')}`);
}

/**
 * Drags the mouse over `words` inside `selector`, as a person would. An open card could cover the words, so it is closed first,
 * and pressing on text that is still selected would drag it instead of selecting.
 */
async function select(page, selector, words) {
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getSelection().removeAllRanges());
  const box = await page.evaluate(([selector, words]) => {
    const root = document.querySelector(selector);
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('rt,rp') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    let all = '';
    while (walker.nextNode()) { nodes.push([walker.currentNode, all.length]); all += walker.currentNode.data; }
    const at = all.indexOf(words);
    if (at < 0) throw new Error(`${words} is not in ${selector}: ${all.slice(0, 80)}`);
    const holder = (index) => nodes.findLast(([, s]) => s <= index);
    holder(at)[0].parentElement.scrollIntoView({ block: 'nearest' });
    const edge = (index) => {
      const [node, start] = holder(index);
      const range = document.createRange();
      range.setStart(node, index - start); range.setEnd(node, index - start + 1);
      return range.getBoundingClientRect().toJSON();
    };
    return { from: edge(at), to: edge(at + words.length - 1) };
  }, [selector, words]);
  await page.mouse.move(box.from.left + 1, box.from.top + box.from.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.to.right - 1, box.to.top + box.to.height / 2, { steps: 4 });
  await page.mouse.up();
}

/** Google Docs, or the stand-in for it. The real page is served with its two words of English replaced by Japanese. */
async function docsChecks({ context, page, account, check }) {
  await page.route('https://docs.google.com/document/d/*/edit*', async (route) => {
    if (!realDocs) return route.fulfill({ contentType: 'text/html', body: DOCS });
    const response = await route.fetch();
    return route.fulfill({ response, body: (await response.text()).replaceAll('Sample doc', DOCS_TEXT) });
  });
  // The sample document from Google's own guide to the Docs API.
  await page.goto('https://docs.google.com/document/d/195j9eDD3ccgjQRttHhJPymLJUCOUjs-jmwTrekvdjFE/edit', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.locator('.kix-canvas-tile-content').first().waitFor({ timeout: 20000 });
  if (realDocs) await page.waitForTimeout(3000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://docs.google.com' });
  const canvas = await page.locator('.kix-canvas-tile-content').first().boundingBox();
  const y = canvas.y + 106;
  const x = (index) => canvas.x + 97 + index * 14.67;
  /** An empty part of the page, to the right of any card. */
  const away = () => page.mouse.click(x(40), y + 300);
  const drag = async (words) => {
    await away();
    const start = DOCS_TEXT.indexOf(words);
    await page.mouse.move(x(start) + 1, y);
    await page.mouse.down();
    await page.mouse.move(x(start + words.length) - 1, y, { steps: 4 });
    await page.mouse.up();
  };
  const typing = () => page.evaluate(() => document.activeElement.className.includes('docs-texteventtarget-iframe'));

  await check('Google Docs: a phrase', async () => {
    await page.evaluate(() => navigator.clipboard.writeText('mine'));
    await drag('ジムに通ってみたい');
    await card(page).locator('.sentence').waitFor({ timeout: 15000 });
    await card(page).getByText('通ってみたい', { exact: true }).hover();
    await card(page).getByText('てみる: try doing').waitFor();
    assert.ok((await card(page).boundingBox()).y > y + 8, 'the card must not cover the selection');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'mine', 'the clipboard must stay as it was');
    await finished(page);
    await snap(page, realDocs ? '9-docs-real' : '9-docs');
  });

  await check('Google Docs: a word without its sentence', async () => {
    await drag('通って');
    await card(page).getByText('Likely meaning:').waitFor();
    await card(page).getByText('Select the whole phrase').waitFor();
    const { content } = account.requests.at(-1).body.messages[0];
    assert.match(content, /<selected>通って<\/selected>\nThe sentence around it is not known/);
    assert.doesNotMatch(content, /<sentence>/);
  });

  await check('Google Docs: clicking away and Escape close the card', async () => {
    await away();
    await card(page).waitFor({ state: 'detached' });
    await drag('ジム');
    await card(page).getByText('gymnasium').first().waitFor();
    assert.ok(await typing(), 'the document keeps the keyboard');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
  });

  await check('Google Docs: a double-click shows a kanji, and nothing for part of an ending', async () => {
    await page.mouse.dblclick(x(3.5), y);
    await card(page).getByText('In compounds:').waitFor();
    await page.mouse.dblclick(x(4.5), y);
    await card(page).waitFor({ state: 'detached' });
    await page.waitForTimeout(150);
    assert.equal(await card(page).count(), 0);
  });

  await check('Google Docs: chat keeps its typing, then gives the keyboard back', async () => {
    await drag('通って');
    const input = card(page).getByLabel('Follow-up question');
    await input.click();
    await page.keyboard.type('Why?');
    assert.equal(await input.inputValue(), 'Why?');
    await page.keyboard.press('Enter');
    await card(page).getByText('already means you go').waitFor();
    if (!realDocs) assert.deepEqual(await page.evaluate(() => window.keys), ['Escape']);
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    assert.ok(await typing(), 'typing goes to the document again');
  });
}

if (realDocs) await group('docs', { saveKey: true }, docsChecks);
else if (pictures) await group('pictures', { saveKey: true }, (tools) => pictureChecks({ ...tools, web, snap, card, text, finished }));
else await Promise.all([
group('docs', { saveKey: true }, docsChecks),

group('mac-voice', { saveKey: true }, (tools) => macVoiceChecks(tools)),
group('keys', { saveKey: false }, (tools) => keyChecks({ ...tools, api, select, card, text, finished, snap })),
group('sign-in', { saveKey: false }, (tools) => signInChecks({ ...tools, api, select, card, text, finished, snap })),
group('own-server', { saveKey: false }, (tools) => ownChecks({ ...tools, api, select, card, text, finished, snap })),
group('voice', { saveKey: true, others: [voices(path.resolve('dist-test/voices'))] }, (tools) => voiceChecks({ ...tools, select, card, text, finished, snap })),

group('cards', { saveKey: false }, async ({ context, page, home, key, account, check }) => {
  await check('the first lookup works while the dictionary is still loading', async () => {
    await select(page, '#s1', '引っ越して');
    await card(page).waitFor({ timeout: 15000 });
  });

  await check('a word the dictionary solves: no Form line, no Haiku', async () => {
    const shown = await text(page);
    for (const part of ['引っ越して', 'ひっこして', 'Verb, て form of 引っ越す (ひっこす)', 'Meaning: to move (house); to change residence', 'Kanji: 引 pull, tug + 越 surpass, cross over', 'Example: 去年の秋、私たちはニューヨークに引っ越した。', 'Show English', 'Connect an AI to ask questions']) assert.ok(shown.includes(part), `missing "${part}" in:\n${shown}`);
    assert.doesNotMatch(shown, /Form:/);
    assert.doesNotMatch(shown, /We moved/);
    await card(page).getByText('Show English').click();
    assert.match(await text(page), /We moved to New York last fall\./);
    await snap(page, '1-word');
  });

  await check('without a key: dictionary only, and nothing is sent', async () => {
    await select(page, '#s2', '通って');
    await card(page).getByText('かよって', { exact: true }).waitFor();
    assert.equal((await text(page)).match(/Connect an AI/g).length, 1, 'one line about it is enough');
    assert.equal(account.requests.length, 0);
  });

  await check('the settings page rejects a wrong key and saves a right one', async () => {
    const options = await context.newPage();
    await options.goto(`${home}options.html`);
    await options.fill('#key', 'sk-ant-wrong');
    await options.click('text=Save key');
    await options.getByText('Your Anthropic key was not accepted.').waitFor();
    await options.fill('#key', key);
    await options.click('text=Save key');
    await options.getByText('Ready. Sensei uses Claude now.').waitFor();
    await snap(options, '8-settings');
    await options.close();
    account.requests.length = 0;
  });

  await check('an ambiguous word: instant card, then Haiku picks the meaning', async () => {
    await select(page, '#s2', '通って');
    await card(page).waitFor();
    assert.match(await text(page), /to go to and from/);
    await finished(page);
    const shown = await text(page);
    for (const part of ['Meaning here: to go somewhere regularly', 'Key insight: ジムに行く is just', 'Watch out: 通って can also be read とおって', 'Example: 父は会社に電車で通っている。', 'Show English', '3 other meanings']) assert.ok(shown.includes(part), `missing "${part}" in:\n${shown}`);
    assert.doesNotMatch(shown, /Kanji:|Form:/);
    assert.doesNotMatch(shown, /\p{Emoji_Presentation}/u);
    await snap(page, '2-haiku');
    await page.emulateMedia({ colorScheme: 'dark' });
    await snap(page, '2-haiku-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });

  await check('the request to Haiku is well formed', () => {
    assert.equal(account.requests.length, 1);
    const { body, headers } = account.requests[0];
    assert.equal(body.model, 'claude-haiku-5-5');
    assert.deepEqual(body.output_config, { effort: 'low' });
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking']) assert.ok(!(banned in body), banned);
    assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.match(body.messages[0].content, /<sentence>ジムに通ってみたいです<\/sentence>\n<selected>通って<\/selected>/);
    assert.match(body.messages[0].content, /1\.2 to go to \(school, work, etc\.\)/);
  });

  await check('a repeat is answered from the saved copy', async () => {
    await page.mouse.click(5, 5);
    await card(page).waitFor({ state: 'detached' });
    await select(page, '#s2', '通って');
    await card(page).getByText('Meaning here:').waitFor();
    await page.waitForTimeout(700);
    assert.equal(account.requests.length, 1);
  });

  await check('a sentence they read: only a translation, and words that can be pointed at', async () => {
    await select(page, '#s1', '来年、友達と引っ越して、新しいカフェをしてみたいです');
    await card(page).getByText('Translating').waitFor();
    await finished(page);
    assert.equal((await text(page)).replace(/\s+/g, ' '), "来年、友達と引っ越して、新しいカフェをしてみたいです Next year, I'd like to move with a friend and try running a new cafe.");
    await snap(page, '3-sentence');
    const { body } = account.requests.at(-1);
    assert.match(body.messages[0].content, /Word list\n1\. 来年: next year\n[^]*6\. してみたいです: to do \(てみる[^]*Write: TRANSLATION, WORDS$/);
    assert.deepEqual(body.output_config, { effort: 'medium' });
    await card(page).getByText('友達と', { exact: true }).hover();
    await card(page).getByText('friend (with, and)').waitFor();
    assert.match(await text(page), /ともだちと/);
    await card(page).getByText('してみたいです', { exact: true }).click();
    await card(page).getByText('to run (てみる: try doing').waitFor();
    await card(page).getByText('カフェを', { exact: true }).hover();
    await page.waitForTimeout(200);
    assert.match(await text(page), /to run \(てみる/, 'a click keeps the word open');
    await snap(page, '3-sentence-word');
  });

  const popup = await context.newPage();
  await popup.goto(`${home}popup.html`);
  const write = async (words) => { await popup.fill('#text', words); await popup.locator('.card .sentence', { hasText: words.slice(0, 3) }).waitFor(); await popup.waitForFunction(() => document.querySelector('.card .translation') && !document.querySelector('.card .working')); return (await popup.locator('.card').innerText()).replace(/\s+/g, ' '); };
  await check('a sentence they wrote: the mistake is marked and explained', async () => {
    assert.equal(await write('泳いでことはありますか？'), '泳いでだことはありますか？ Have you ever swum? 〜たことがある means "have done before", so the verb goes in the past. Copy');
    assert.deepEqual([await popup.locator('.card del').innerText(), await popup.locator('.card ins').innerText()], ['で', 'だ']);
    await popup.locator('.card .touch', { hasText: '泳い' }).hover();
    await popup.locator('.card').getByText('to swim (past)').waitFor();
    await snap(popup, '10-wrong');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await popup.locator('.card').getByText('Copy').click();
    await popup.locator('.card').getByText('Copied').waitFor();
    assert.equal(await popup.evaluate(() => navigator.clipboard.readText()), '泳いだことはありますか？');
  });
  await check('a sentence that is right, and one that people say in another way', async () => {
    assert.equal(await write('公園で友達と遊びました。'), '公園で友達と遊びました。 This is what it says. Nothing to fix');
    await snap(popup, '11-right');
    assert.equal(await write('私は私の兄と話しました。'), '私は私の兄と話しました。 I talked with my older brother. Correct, but people usually say: 兄と話しました。 Japanese leaves out 私は and 私の when it is clear who is meant. Copy');
    await popup.emulateMedia({ colorScheme: 'dark' });
    await snap(popup, '12-unnatural-dark');
  });
  await popup.close();
}),

group('typing', { saveKey: true }, (tools) => typingChecks({ ...tools, web, card, select, snap })),
group('docs-typing', { saveKey: true }, docsTypingChecks),

group('chat', { saveKey: true }, async ({ page, account, check }) => {
  await check('chat: asks, streams, sends with Enter, and keeps page shortcuts out of it', async () => {
    await select(page, '#s2', '通って');
    await card(page).getByText('Meaning here:').waitFor();
    const input = card(page).getByLabel('Follow-up question');
    await page.evaluate(() => { window.keys = []; });
    await input.pressSequentially('Can I say it with 毎日?');
    await input.press('Enter');
    await card(page).getByText('so 毎日 is optional').waitFor();
    await finished(page);
    assert.doesNotMatch(await text(page), /\p{Emoji_Presentation}/u);
    assert.deepEqual(await page.evaluate(() => window.keys), []);
    await input.fill('And ジムに行く?');
    await card(page).getByText('Send').click();
    await page.waitForFunction(() => document.querySelector('sensei-card').shadowRoot.querySelectorAll('.turn.assistant').length === 2);
    await finished(page);
    const { body } = account.requests.at(-1);
    assert.deepEqual(body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
    assert.match(body.system, /Meaning here: to go somewhere regularly/);
    const hidden = await page.evaluate(() => {
      const root = document.querySelector('sensei-card').shadowRoot;
      const frame = root.querySelector('.card').getBoundingClientRect();
      const answer = [...root.querySelectorAll('.turn')].at(-1).getBoundingClientRect();
      const ask = root.querySelector('.ask').getBoundingClientRect();
      const out = [...root.querySelectorAll('.close, textarea, .send')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < frame.top || r.bottom > frame.bottom; }).map((e) => e.className || e.tagName);
      return answer.bottom > ask.top + 1 ? [...out, 'last answer'] : out;
    });
    assert.deepEqual(hidden, [], 'the close button, the newest answer and the question box must all be in view');
    await snap(page, '4-chat');
    await page.emulateMedia({ colorScheme: 'dark' });
    await snap(page, '4-chat-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.mouse.click(5, 5);
    assert.ok(await card(page).isVisible(), 'clicking away must not lose the chat');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
  });

  await check('the question box is there at once, small, and leaves the keyboard to the page', async () => {
    await select(page, '#s1', '引っ越して');
    const input = card(page).getByLabel('Follow-up question');
    await input.waitFor();
    assert.doesNotMatch(await text(page), /Chat about|Continue the chat/);
    assert.ok((await card(page).locator('form').boundingBox()).height <= 30);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    assert.ok(await card(page).getByText('Send').isHidden());
    await snap(page, '4-box');
    await page.mouse.click(5, 5);
    await card(page).waitFor({ state: 'detached' });
    await select(page, '#s1', '引っ越して');
    await input.click();
    await page.keyboard.type('Why');
    await card(page).getByText('Send').waitFor();
    await page.mouse.click(5, 5);
    await page.waitForTimeout(150);
    assert.equal(await input.inputValue(), 'Why', 'clicking away must not lose a question being written');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
  });

  await check('a chat is still there next time', async () => {
    await select(page, '#s2', '通って');
    await card(page).getByText('Can I say it with').waitFor();
    await page.keyboard.press('Escape');
  });

  await check('Enter that confirms a word in a Japanese keyboard does not send', async () => {
    const before = account.requests.length;
    await select(page, '#s2', '通って');
    await card(page).getByLabel('Follow-up question').fill('まいにち');
    await page.evaluate(() => document.querySelector('sensei-card').shadowRoot.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, composed: true, cancelable: true })));
    await page.waitForTimeout(200);
    assert.equal(account.requests.length, before);
    await page.keyboard.press('Escape');
  });

  await check('a failed request can be tried again', async () => {
    await page.keyboard.press('Escape');
    account.state.fail = { status: 400, message: 'Your credit balance is too low' };
    await select(page, '#s3', '友達と一緒に');
    await card(page).getByText('Anthropic says: Your credit balance is too low').waitFor();
    account.state.fail = null;
    await card(page).getByText('Try again').click();
    await card(page).locator('.translation').waitFor();
  });

  await check('closing early stops the request and saves nothing', async () => {
    account.state.delay = 120;
    await select(page, '#s3', '友達の家の近くに');
    await card(page).locator('.translation').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    account.state.delay = 5;
    const before = account.requests.length;
    await select(page, '#s3', '友達の家の近くに');
    await finished(page);
    assert.equal(account.requests.length, before + 1);
  });
}),

group('pages', { saveKey: true }, async ({ context, page, home, account, setSettings, check }) => {
  await check('furigana is not read twice', async () => {
    await select(page, '#ruby', '図書館で勉強しました');
    await finished(page);
    assert.match(account.requests.at(-1).body.messages[0].content, /<sentence>昨日図書館で勉強しました。<\/sentence>\n<selected>図書館で勉強しました<\/selected>/);
  });

  await check('a double-click means the whole word, a drag over one kanji means the kanji', async () => {
    for (const [selector, character, reading] of [['#s3', '引', 'ひっこして'], ['#s2', '通', 'かよって'], ['#s3', '近', 'ちかく']]) {
      await page.keyboard.press('Escape');
      const at = await page.evaluate(([selector, character]) => {
        const node = document.querySelector(selector).firstChild;
        const range = document.createRange();
        const i = node.data.indexOf(character);
        range.setStart(node, i); range.setEnd(node, i + 1);
        return range.getBoundingClientRect().toJSON();
      }, [selector, character]);
      await page.mouse.dblclick(at.left + at.width / 3, at.top + at.height / 2);
      await card(page).getByText(reading, { exact: true }).waitFor();
    }
    await select(page, '#s2', '通');
    await card(page).getByText('In compounds:').waitFor();
  });

  await check('a single kanji', async () => {
    await select(page, '#s1', '越');
    await card(page).getByText('In compounds:').waitFor();
    const shown = await text(page);
    assert.match(shown, /On its own: こ\(す\)、こ\(える\)/);
    assert.match(shown, /引っ越し/);
    await snap(page, '5-kanji');
  });

  await check('a long passage waits for a click', async () => {
    const before = account.requests.length;
    await select(page, '#long', '日本語の勉強は楽しいですが、漢字を覚えるのは大変です。'.repeat(5));
    await card(page).getByText('Translate this text').waitFor();
    await page.waitForTimeout(700);
    assert.equal(account.requests.length, before);
  });

  await check('English text and Chinese pages are left alone', async () => {
    await page.keyboard.press('Escape');
    await select(page, '#english', 'no Japanese');
    await page.waitForTimeout(200);
    assert.equal(await card(page).count(), 0);
    const chinese = await context.newPage();
    await chinese.goto(`${web.url}/chinese`);
    await select(chinese, '#t', '我们明年');
    await chinese.waitForTimeout(300);
    assert.equal(await card(chinese).count(), 0);
    await chinese.close();
  });

  await check('works in a frame, and with page styles that fight it', async () => {
    const hostile = await context.newPage();
    await hostile.goto(`${web.url}/hostile`);
    await select(hostile, '#t', '引っ越します');
    await card(hostile).waitFor();
    assert.equal(await card(hostile).evaluate((e) => getComputedStyle(e).fontSize), '14px');
    await hostile.close();
  });

  await check('the site switch in the toolbar popup', async () => {
    await setSettings({ offSites: ['127.0.0.1'] });
    await select(page, '#s1', '引っ越して');
    await page.waitForTimeout(300);
    assert.equal(await card(page).count(), 0);
    await setSettings({ offSites: [] });
  });

  await check('web pages cannot read the key', async () => {
    const session = await context.newCDPSession(page);
    const contexts = [];
    session.on('Runtime.executionContextCreated', (e) => contexts.push(e.context));
    await session.send('Runtime.enable');
    const isolated = contexts.find((c) => c.origin.startsWith('chrome-extension://'));
    assert.ok(isolated, 'content script context');
    const { result } = await session.send('Runtime.evaluate', { contextId: isolated.id, awaitPromise: true, returnByValue: true, expression: 'Promise.resolve().then(() => chrome.storage.local.get()).then((v) => JSON.stringify(v), (e) => "blocked: " + e.message)' });
    assert.match(result.value, /^blocked/);
  });

  await check('an update clears answers from older instructions, and keeps newer answers and all chats', async () => {
    const left = await context.serviceWorkers()[0].evaluate(async () => {
      const db = await new Promise((resolve) => { const open = indexedDB.open('sensei'); open.onsuccess = () => resolve(open.result); });
      const keys = (store) => new Promise((resolve) => { const all = db.transaction(store).objectStore(store).getAllKeys(); all.onsuccess = () => resolve(all.result); });
      const current = Number((await keys('answers'))[0].split('|')[0]);
      await new Promise((resolve) => {
        const change = db.transaction(['answers', 'chats'], 'readwrite');
        change.objectStore('answers').put({ insight: 'old' }, `${current - 1}|sentence|a|b`);
        change.objectStore('answers').put({ insight: 'new' }, `${current}|sentence|a|b`);
        change.objectStore('chats').put([{ role: 'user', text: 'kept' }], 'sentence|a|b');
        change.oncomplete = resolve;
      });
      chrome.runtime.onInstalled.dispatch({ reason: 'update', previousVersion: '1.0.0' });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const answers = await keys('answers');
      return { old: answers.filter((k) => !k.startsWith(`${current}|`)), kept: answers.includes(`${current}|sentence|a|b`), chat: (await keys('chats')).includes('sentence|a|b') };
    });
    assert.deepEqual(left, { old: [], kept: true, chat: true });
  });

  await check('typing in the toolbar popup', async () => {
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 380, height: 560 });
    await popup.goto(`${home}popup.html`);
    await popup.fill('#text', '雰囲気');
    await popup.getByText('ふんいき').waitFor();
    await snap(popup, '7-popup');
    await popup.close();
  });

  await check('the PDF reader looks up on select', async () => {
    const source = await context.newPage();
    await source.goto(`${web.url}/notes`);
    const cdp = await context.newCDPSession(source);
    web.pdf.data = Buffer.from((await cdp.send('Page.printToPDF', { printBackground: true })).data, 'base64');
    await source.close();
    const reader = await context.newPage();
    await reader.goto(`${home}reader.html?file=${encodeURIComponent(`${web.url}/notes.pdf`)}`);
    await reader.locator('.textLayer span').first().waitFor();
    await reader.waitForTimeout(300);
    await select(reader, '.textLayer', '引っ越して');
    await card(reader).getByText('ひっこして').waitFor();
    // Many PDFs store look-alike radicals in place of the real characters.
    await reader.evaluate(() => { const p = document.createElement('p'); p.id = 'radical'; p.style.cssText = 'position:fixed;top:300px;left:40px;z-index:9;font-size:24px'; p.textContent = 'ジムに\u2F8Fきます'; document.body.append(p); });
    await select(reader, '#radical', '\u2F8Fきます');
    await card(reader).getByText('いきます', { exact: true }).waitFor();
    await reader.evaluate(() => document.querySelector('#radical').remove());
    await select(reader, '.textLayer', '引っ越して');
    await card(reader).getByText('ひっこして').waitFor();
    await snap(reader, '6-pdf');
    await reader.close();
  });
}),
]);

// On its own, so the other browsers do not slow it down.
if (!realDocs && !pictures) await group('speed', { saveKey: false }, async ({ page, check, note }) => {
  await check('fast: from releasing the mouse to a card on screen', async () => {
    await page.bringToFront();
    // The first lookup also waits for the dictionary to load, which happens once per browser start.
    await select(page, '#s3', '家');
    await card(page).waitFor({ timeout: 15000 });
    await page.evaluate(() => {
      window.times = [];
      let released = 0;
      document.addEventListener('pointerup', () => { released = performance.now(); }, true);
      new MutationObserver((changes) => { for (const c of changes) for (const n of c.addedNodes) if (n.nodeName === 'SENSEI-CARD') window.times.push(performance.now() - released); }).observe(document.documentElement, { childList: true });
    });
    for (const [selector, words] of [['#s1', '引っ越して'], ['#s2', '通って'], ['#s1', '来年'], ['#s3', '友達'], ['#s1', '新しい'], ['#s3', '一緒に'], ['#s1', '来年、友達と引っ越して、新しいカフェをしてみたいです'], ['#s3', 'クラス']]) {
      await select(page, selector, words);
      await page.waitForTimeout(200);
    }
    const times = (await page.evaluate(() => window.times)).sort((a, b) => a - b);
    note(`${times.map((t) => t.toFixed(0)).join(', ')} ms`);
    assert.equal(times.length, 8);
    assert.ok(times.at(-1) < 60);
  });
});

api.close();
web.close();
console.log(failed ? `\n${failed} failed` : '\nAll passed');
process.exit(failed ? 1 : 0);
