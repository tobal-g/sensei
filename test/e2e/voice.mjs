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
  /** What was said since the last time. A stop with nothing to stop does not count. */
  const said = async () => { await page.waitForTimeout(150); return engine.evaluate(() => { const all = self.said; self.said = []; return all; }); };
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
    account.state.delay = 120;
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
    await card(page).getByText('The voice did not start. Try again.').waitFor({ timeout: 7000 });
    assert.equal(await on(), 0);
    await engine.evaluate(() => { self.mute = false; });
    await said();
    await speaker('header').click();
    assert.equal((await words()).length, 1);
    assert.doesNotMatch(await text(page), /did not start/);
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
    await popup.waitForTimeout(150);
    assert.equal((await words()).at(-1), '雨');
    await popup.close();
  });
}
