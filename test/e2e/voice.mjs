// A stand-in for the voices of a Mac, and the checks of reading aloud. This computer has no Japanese voice, and nobody would hear it.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const events = ['start', 'end', 'error'];
const NAMES = [['Samantha', 'en-US'], ['Google 日本語', 'ja-JP', true], ['Eddy (Japanese (Japan))', 'ja-JP'], ['Kyoko', 'ja-JP'], ['Grandma (Japanese (Japan))', 'ja-JP']];

/** Makes an extension that offers voices and writes down what they are asked to say. */
export function voices(folder) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Voices', version: '1', permissions: ['ttsEngine'], background: { service_worker: 'voices.js' },
    tts_engine: { voices: NAMES.map(([voice_name, lang, remote = false]) => ({ voice_name, lang, remote, event_types: events })) },
  }));
  writeFileSync(path.join(folder, 'voices.js'), `
    self.said = []; self.mute = false;
    let end;
    chrome.ttsEngine.onSpeak.addListener((text, options, send) => {
      said.push({ text, voice: options.voiceName, rate: options.rate.toFixed(1) });
      if (mute) return;
      send({ type: 'start', charIndex: 0 });
      end = () => { send({ type: 'end', charIndex: text.length }); end = undefined; };
    });
    chrome.ttsEngine.onStop.addListener(() => { said.push('stop'); end = undefined; });
    self.finish = () => end?.();`);
  return folder;
}

export async function voiceChecks({ context, page, home, account, check, select, card, text, finished, snap }) {
  const engine = context.serviceWorkers().find((w) => !w.url().startsWith(home)) ?? await context.waitForEvent('serviceworker', (w) => !w.url().startsWith(home));
  /** What was said since the last time. After a stop, the next words wait a moment. */
  const said = async () => { await page.waitForTimeout(450); return engine.evaluate(() => { const all = self.said; self.said = []; return all; }); };
  const words = async () => (await said()).map((s) => s.text ?? s);
  const finish = () => engine.evaluate(() => self.finish());
  const speaker = (inside) => card(page).locator(`${inside} .say`);
  const on = () => card(page).locator('.say.on').count();

  await check('a word is read aloud by the good voice of this computer, and by no other', async () => {
    await select(page, '#s1', '引っ越して');
    await card(page).waitFor({ timeout: 15000 });
    assert.deepEqual(await said(), [], 'never by itself');
    await speaker('header').click();
    assert.deepEqual(await said(), [{ text: '引っ越して', voice: 'Kyoko', rate: '0.9' }]);
    assert.equal(await on(), 1);
    assert.equal(await speaker('header').getAttribute('aria-label'), 'Stop');
    await snap(page, '9-speaking');
    await finish();
    await card(page).locator('.say.on').waitFor({ state: 'detached' });
    assert.equal(await speaker('header').getAttribute('aria-label'), 'Listen');
  });

  await check('a second click stops it, another speaker takes over, and closing the card stops it', async () => {
    await speaker('header').click();
    assert.deepEqual(await words(), ['引っ越して']);
    await speaker('header').click();
    assert.deepEqual(await words(), ['stop']);
    assert.equal(await on(), 0);
    await speaker('header').click();
    await speaker('.example').click();
    const both = await words();
    assert.deepEqual([both[0], both.at(-1)], ['引っ越して', '去年の秋、私たちはニューヨークに引っ越した。']);
    assert.equal(await on(), 1);
    await page.keyboard.press('Escape');
    assert.deepEqual(await words(), ['stop']);
  });

  await check('a word that can be read in two ways is said the way the card shows it', async () => {
    await select(page, '#s2', '通って');
    await finished(page);
    const reading = await card(page).locator('.reading').first().innerText();
    assert.ok(reading);
    await speaker('header').click();
    assert.deepEqual(await words(), [reading]);
    await finish();
  });

  await check('in a sentence: all of it, or the word that is clicked, which then stays open', async () => {
    await select(page, '#s1', '友達と引っ越して、新しいカフェを');
    await finished(page);
    await speaker('.sentence').click();
    assert.deepEqual(await words(), ['友達と引っ越して、新しいカフェを']);
    await card(page).locator('.touch', { hasText: '友達' }).click();
    assert.equal((await words()).at(-1), '友達と');
    assert.equal(await on(), 1);
    await finish();
    await card(page).locator('.touch', { hasText: 'カフェ' }).hover();
    await page.waitForTimeout(150);
    assert.match(await card(page).locator('.word').innerText(), /友達と/);
    await speaker('.word').click();
    assert.deepEqual(await words(), ['友達と']);
    await card(page).locator('.touch', { hasText: 'カフェ' }).click();
    const next = await words();
    assert.equal(next.at(-1), 'カフェを');
    assert.match(await card(page).locator('.word').innerText(), /カフェを/);
    await card(page).locator('.touch', { hasText: 'カフェ' }).click();
    assert.deepEqual(await words(), ['stop']);
    // Next to the words, so pointing works again.
    await card(page).locator('.sentence').click({ position: { x: 300, y: 5 } }).catch(() => {});
    await said();
  });

  await check('a word is said to the end when the correction arrives in the meantime', async () => {
    const field = '昨日私は昨日魚を食べるました。';
    account.state.delay = 400;
    await page.evaluate((t) => { const f = document.createElement('textarea'); f.id = 'own'; f.value = t; f.style.cssText = 'position:fixed;left:20px;top:20px;width:500px;height:60px;z-index:9'; document.body.append(f); f.focus(); f.setSelectionRange(3, 3); }, field);
    await page.keyboard.press('Alt');
    const word = card(page).locator('.touch', { hasText: '魚' });
    await word.click();
    assert.equal((await words()).at(-1), '魚を');
    assert.equal(await card(page).locator('del').count(), 0);
    await finished(page);
    account.state.delay = 15;
    assert.equal(await card(page).locator('del').count() > 0, true, 'it has been corrected');
    assert.deepEqual([await on(), await words()], [1, []]);
    assert.match(await card(page).locator('.word').innerText(), /魚を/);
    assert.equal(await card(page).locator('.touch.open').innerText(), '魚を');
    await finish();
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.querySelector('#own').remove());
    await said();
    await select(page, '#s1', '友達と引っ越して、新しいカフェを');
    await finished(page);
  });

  await check('the speaker works with the keyboard, and does not close the word that is open', async () => {
    await speaker('.sentence').focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await words(), ['友達と引っ越して、新しいカフェを']);
    await page.keyboard.press(' ');
    assert.deepEqual(await words(), ['stop']);
  });

  await check('it keeps speaking while Haiku writes', async () => {
    await page.evaluate(() => getSelection().removeAllRanges());
    await select(page, '#s2', '通って');
    await card(page).waitFor();
    await speaker('header').click();
    await finished(page);
    assert.equal(await on(), 1);
    assert.equal((await words()).filter((w) => w === 'stop').length, 0);
    await finish();
    await card(page).locator('.say.on').waitFor({ state: 'detached' });
  });

  await check('a voice that stays silent is not waited for', async () => {
    await engine.evaluate(() => { self.mute = true; });
    await speaker('header').click();
    await card(page).getByText('Quit Chrome').waitFor({ timeout: 9000 });
    assert.equal(await on(), 0);
    await engine.evaluate(() => { self.mute = false; });
    await said();
    await speaker('header').click();
    assert.equal((await words()).length, 1);
    assert.doesNotMatch(await text(page), /Quit Chrome/);
    await page.keyboard.press('Escape');
    await said();
  });

  await check('a page that reads aloud itself is only interrupted by a click on the speaker', async () => {
    await page.evaluate(() => { const u = window.own = new SpeechSynthesisUtterance('The page itself'); u.voice = speechSynthesis.getVoices().find((v) => v.name === 'Samantha'); speechSynthesis.speak(u); });
    assert.deepEqual(await words(), ['The page itself']);
    await select(page, '#s1', '引っ越して');
    await card(page).waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(await words(), [], 'opening and closing a card leaves it alone');
    await select(page, '#s2', '通って');
    await card(page).waitFor();
    await speaker('header').click();
    assert.equal((await words()).filter((w) => w !== 'stop').length, 1);
    await page.keyboard.press('Escape');
    await said();
  });

  await check('the toolbar popup can speak too', async () => {
    const popup = await context.newPage();
    await popup.goto(`${home}popup.html`);
    await popup.fill('#text', '雨');
    await popup.locator('.card header .say').click();
    assert.equal((await words()).at(-1), '雨');
    await popup.close();
  });
}

/**
 * Stands in for speech in Chrome on a Mac, written after Chrome's tts_controller_impl.cc and tts_mac.mm. The voice counts as speaking for
 * a moment after it was stopped. What arrives in that moment is parked, and only pause and resume get it out: there is no event and no error.
 */
function chromeOnAMac({ lag = 120, never = false, hung = false, lostEnd = false, refuse = 0 }) {
  const heard = window.heard = [];
  let busy = false, timers = [], current, parked = [], paused = false, page = [];
  const later = (ms, f) => timers.push(setTimeout(f, ms));
  const fire = (u, name, error) => setTimeout(() => {
    if (name !== 'start' && page[0] === u) { page.shift(); if (page[0]) begin(page[0]); }
    u['on' + name]?.({ error });
  });
  const free = () => { if (!never) setTimeout(() => { busy = false; }, lag); };
  const voice = (u) => {
    current = u; busy = true;
    if (hung) return;
    later(40, () => { heard.push(u.text); fire(u, 'start'); });
    if (!lostEnd) later(400, () => { free(); current = undefined; fire(u, 'end'); });
  };
  const stop = () => {
    timers.forEach(clearTimeout); timers = []; paused = false;
    if (busy) free();
    if (current) fire(current, 'error', 'interrupted');
    parked.forEach((u) => fire(u, 'error', 'canceled'));
    current = undefined; parked = [];
  };
  const begin = (u) => {
    if (refuse-- > 0) { fire(u, 'error', 'canceled'); return; }
    if (paused || current || busy) parked.push(u); else voice(u);
  };
  const fake = Object.assign(new EventTarget(), {
    getVoices: () => [{ name: 'Kyoko', lang: 'ja-JP', localService: true }],
    speak(u) { page.push(u); if (page.length === 1) begin(u); },
    cancel() { page = []; stop(); },
    pause() { paused = true; },
    resume() { if (!page.length || !paused) return; paused = false; if (!current && parked.length) voice(parked.shift()); },
  });
  Object.defineProperties(fake, { speaking: { get: () => page.length > 0 }, pending: { get: () => page.length > 1 } });
  Object.defineProperty(window, 'speechSynthesis', { value: fake });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
}

export async function macVoiceChecks({ context, home, check }) {
  /** Opens the popup with 雨 in it, on a Mac that behaves in this way. */
  const withVoice = async (kind, use) => {
    const popup = await context.newPage();
    await popup.addInitScript(chromeOnAMac, kind);
    await popup.goto(`${home}popup.html`);
    await popup.fill('#text', '雨');
    const speaker = popup.locator('.card header .say');
    await speaker.waitFor();
    const heard = (count, timeout = 3000) => popup.waitForFunction((n) => window.heard.length >= n, count, { timeout }).then(() => popup.evaluate(() => window.heard.length), () => popup.evaluate(() => `only ${window.heard.length}`));
    try { await use({ popup, speaker, heard, on: () => popup.locator('.say.on').count() }); } finally { await popup.close(); }
  };

  await check('on a Mac: again and again, also right after a stop', () => withVoice({}, async ({ popup, speaker, heard }) => {
    for (let n = 1; n <= 4; n++) {
      await speaker.click();
      assert.equal(await heard(n), n);
      await speaker.click();
      if (n === 2) await popup.waitForTimeout(500);
    }
  }));

  await check('on a Mac: a sentence, then one of its words while it is still said', () => withVoice({}, async ({ popup, heard }) => {
    await popup.fill('#text', '雨が降ったので、図書館で本を読みました。');
    await popup.locator('.sentence .say').click();
    assert.equal(await heard(1), 1);
    await popup.locator('.touch', { hasText: '図書館' }).click();
    assert.equal(await heard(2), 2);
    await popup.locator('.touch', { hasText: '本' }).click();
    assert.equal(await heard(3), 3);
    assert.deepEqual(await popup.evaluate(() => window.heard), ['雨が降ったので、図書館で本を読みました。', '図書館で', 'ほんを']);
  }));

  await check('on a Mac: when the voice counts as speaking for ever after the first word', () => withVoice({ never: true }, async ({ popup, speaker, heard, on }) => {
    for (let n = 1; n <= 3; n++) {
      await speaker.click();
      assert.equal(await heard(n), n);
      await popup.locator('.say.on').waitFor({ state: 'detached' });
    }
    assert.equal(await on(), 0);
  }));

  await check('on a Mac: when the end of a word is never reported', () => withVoice({ lostEnd: true }, async ({ popup, speaker, heard }) => {
    for (let n = 1; n <= 2; n++) {
      await speaker.click();
      assert.equal(await heard(n), n);
      await popup.locator('.say.on').waitFor({ state: 'detached', timeout: 5000 });
    }
  }));

  await check('on a Mac: when Chrome drops the first try', () => withVoice({ refuse: 1 }, async ({ speaker, heard }) => {
    await speaker.click();
    assert.equal(await heard(1), 1);
  }));

  await check('on a Mac: a voice that hangs is explained, and an impatient click changes nothing', () => withVoice({ hung: true }, async ({ popup, speaker, on }) => {
    await speaker.click();
    await popup.waitForTimeout(300);
    await speaker.click();
    assert.equal(await on(), 1, 'it is still trying');
    await popup.getByText('Quit Chrome').waitFor({ timeout: 9000 });
    assert.equal(await on(), 0);
  }));
}
