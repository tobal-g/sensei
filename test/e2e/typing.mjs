// Japanese that the learner writes: what is asked about it, and how a better text gets back into the field.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { DOCS } from './servers.mjs';

const AREA = '昨日は友達に会った。\nカフェで珈琲を飲むました。とても美味しい！\n\nI had cake too.';
const EDITOR = '<p>先週の<b>土曜日</b>に、映画<i>を</i>見ました。面白いでした。</p><p>来週も<br>行くます。</p>';
const PAGE = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>Diary</title>
<style>body{font:16px/24px sans-serif;margin:30px;width:600px} textarea,input,#editor,#model{display:block;box-sizing:border-box;width:500px;margin:0 0 12px;padding:6px 10px;border:2px solid #888;font:16px/24px sans-serif} p{margin:0} span{letter-spacing:9px}</style>
<textarea id="area" rows="4"></textarea>
<input id="line"><input id="state"><input id="fixed">
<input id="secret" type="password" value="秘密の言葉です。"><input id="shown" autocomplete="current-password" value="秘密の言葉です。"><input id="new-password" value="秘密の言葉です。"><input id="mail" type="email" value="日本">
<textarea id="readonly" readonly>これは変えられない文です。</textarea>
<div id="editor" contenteditable="true"></div>
<div id="model" contenteditable="true"></div>
<dialog id="dialog"><textarea id="reply"></textarea></dialog>
<script>
  // Like a field in React: the state decides what is in it, and only an input event with a new value changes the state.
  window.states = {};
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  for (const [id, takes] of [['state', true], ['fixed', false]]) {
    const field = document.getElementById(id);
    let last = '';
    window.states[id] = '';
    Object.defineProperty(field, 'value', { get, set(value) { last = value; window.states[id] = value; set.call(field, value); } });
    field.addEventListener('input', () => { const now = get.call(field); if (takes && now !== last) { last = now; window.states[id] = now; } if (now !== window.states[id]) set.call(field, window.states[id]); });
  }
  // Like the editors that keep a text of their own: they stop the browser's typing and do it themselves, and do not see what else changes the page.
  window.write = (text) => { window.states.model = text; model.innerHTML = '<p>' + text + '</p>'; };
  model.addEventListener('beforeinput', (e) => {
    e.preventDefault();
    const [{ startOffset, endOffset }] = e.getTargetRanges(), text = window.states.model;
    write(text.slice(0, startOffset) + (e.data ?? '') + text.slice(endOffset));
    getSelection().collapse(model.firstChild.firstChild, startOffset + (e.data ?? '').length);
  });
</script></html>`;

export async function typingChecks({ context, page, check, web, card, select, snap }) {
  web.pages['/diary'] = PAGE;
  await page.goto(`${web.url}/diary`);
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => { self.asked = []; chrome.runtime.onMessage.addListener((m) => { if (m.type === 'lookup') self.asked.push(m.query); }); });
  const asked = () => worker.evaluate(() => self.asked.splice(0));
  const tap = () => page.keyboard.press('Alt', { delay: 60 });
  const reset = async () => {
    await page.keyboard.press('Escape');
    await page.evaluate(([area, editor]) => {
      document.querySelector('#area').value = area;
      document.querySelector('#editor').innerHTML = editor;
      for (const id of ['line', 'state', 'fixed']) document.getElementById(id).value = '毎朝パン食べます。';
    }, [AREA, EDITOR]);
    await asked();
  };
  /** Puts the caret after some words. */
  const caret = (selector, words) => page.evaluate(([selector, words]) => {
    const field = document.querySelector(selector);
    field.focus();
    if ('value' in field) { const at = field.value.indexOf(words) + words.length; field.setSelectionRange(at, at); return; }
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const at = walker.currentNode.data.indexOf(words); if (at >= 0) { getSelection().collapse(walker.currentNode, at + words.length); return; } }
    throw new Error(`${words} is not in ${selector}`);
  }, [selector, words]);
  const nothing = async (why) => { await page.waitForTimeout(150); assert.deepEqual(await asked(), [], why); assert.equal(await card(page).count(), 0, why); };
  const own = (text) => ({ text, sentence: text, offset: 0, mine: true, check: true });

  await check('a tap of the key checks the sentence at the caret, and a second tap closes the card', async () => {
    await reset();
    await caret('#area', '珈琲');
    await tap();
    await card(page).waitFor({ timeout: 15000 });
    assert.deepEqual(await asked(), [own('カフェで珈琲を飲むました。')]);
    const place = await page.evaluate(() => { const f = document.querySelector('#area'); return { box: f.getBoundingClientRect().toJSON(), id: document.activeElement.id, selected: f.selectionEnd - f.selectionStart }; });
    assert.equal(place.id, 'area', 'the page keeps the keyboard');
    assert.equal(place.selected, 0, 'nothing is selected');
    const shown = await card(page).boundingBox();
    // The second line of the field.
    assert.ok(Math.abs(shown.y - (place.box.top + 2 + 6 + 48 + 10)) <= 4, `the card is at ${shown.y}, the field at ${place.box.top}`);
    assert.ok(Math.abs(shown.x - (place.box.left + 12)) <= 2);
    await snap(page, '11-typing');
    await tap();
    await card(page).waitFor({ state: 'detached' });
    assert.deepEqual(await asked(), []);
    assert.equal(await page.evaluate(() => document.querySelector('sensei-scan')), null, 'pictures are not read while typing');
  });

  await check('the caret can be at the start, at the end, and after the space behind a sentence', async () => {
    await reset();
    for (const [words, expected] of [['', '昨日は友達に会った。'], ['飲むました。', 'カフェで珈琲を飲むました。'], ['とても', 'とても美味しい！'], ['美味しい！', 'とても美味しい！']]) {
      await page.keyboard.press('Escape');
      await caret('#area', words);
      await tap();
      await card(page).waitFor();
      assert.deepEqual(await asked(), [own(expected)], words);
    }
    await page.fill('#line', '傘を忘れた。　 ');
    await page.press('#line', 'End');
    await tap();
    await card(page).waitFor();
    assert.deepEqual(await asked(), [own('傘を忘れた。')]);
  });

  await check('an editor with bold words and line breaks', async () => {
    await reset();
    await caret('#editor', '土曜');
    await tap();
    await card(page).waitFor();
    assert.deepEqual(await asked(), [own('先週の土曜日に、映画を見ました。')]);
    await caret('#editor', '行く');
    await tap();
    await page.waitForFunction(() => document.querySelector('sensei-card'));
    await page.waitForTimeout(100);
    assert.deepEqual(await asked(), [own('行くます。')]);
  });

  await check('nothing happens without Japanese, in passwords, and in text that cannot be changed', async () => {
    await reset();
    await caret('#area', 'I had');
    await tap();
    await nothing('English');
    await page.fill('#area', '');
    await tap();
    await nothing('an empty field');
    for (const id of ['secret', 'shown', 'new-password', 'mail', 'readonly']) {
      await page.focus(`#${id}`);
      if (id !== 'readonly') await page.keyboard.press('Control+a');
      await tap();
      await nothing(id);
    }
  });

  await check('accents, holding the key and an unfinished word do nothing', async () => {
    await reset();
    await caret('#area', '珈琲');
    await page.keyboard.down('Alt');
    await page.keyboard.press('e');
    await page.keyboard.up('Alt');
    await nothing('Option+E');
    await page.keyboard.press('Alt+ArrowLeft');
    await nothing('Option+Left');
    await caret('#area', '珈琲');
    await page.keyboard.press('Alt', { delay: 450 });
    await nothing('holding');
    assert.equal(await page.evaluate(() => document.querySelector('sensei-scan')), null);
    const session = await context.newCDPSession(page);
    await session.send('Input.imeSetComposition', { text: 'おいしい', selectionStart: 4, selectionEnd: 4 });
    await tap();
    await nothing('composing');
    await session.send('Input.insertText', { text: '美味しい' });
    await tap();
    await card(page).waitFor();
    assert.equal((await asked())[0].text, 'カフェで珈琲美味しいを飲むました。');
  });

  await check('selected text comes with its sentence, and the key checks only what is selected', async () => {
    await reset();
    const box = await page.locator('#area').boundingBox();
    // カフェで, the first four characters of the second line.
    await page.mouse.move(box.x + 13, box.y + 8 + 36);
    await page.mouse.down();
    await page.mouse.move(box.x + 12 + 64, box.y + 8 + 36, { steps: 4 });
    await page.mouse.up();
    await card(page).waitFor();
    assert.deepEqual(await asked(), [{ text: 'カフェで', sentence: 'カフェで珈琲を飲むました。', offset: 0, mine: true }]);
    await tap();
    await page.waitForTimeout(150);
    assert.deepEqual(await asked(), [{ text: 'カフェで', sentence: 'カフェで珈琲を飲むました。', offset: 0, mine: true, check: true }]);
    assert.equal(await card(page).count(), 1);
    await select(page, '#editor', '映画を見');
    await card(page).waitFor();
    assert.deepEqual(await asked(), [{ text: '映画を見', sentence: '先週の土曜日に、映画を見ました。', offset: 8, mine: true }]);
    await page.keyboard.press('Escape');
    const readonly = await page.locator('#readonly').boundingBox();
    await page.mouse.click(readonly.x + 30, readonly.y + 20, { clickCount: 3 });
    await card(page).waitFor();
    assert.deepEqual((await asked()).at(-1), { text: 'これは変えられない文です。', sentence: 'これは変えられない文です。', offset: 0 }, 'not their own text');
  });

  await check('typing on closes a card about an old sentence, and only that', async () => {
    await page.keyboard.press('Escape');
    await page.fill('#area', '今日は寒い。');
    await page.press('#area', 'End');
    await tap();
    await card(page).waitFor();
    await page.keyboard.insertText('明日も');
    await page.waitForTimeout(100);
    assert.equal(await card(page).count(), 1, 'the next sentence says nothing about this one');
    await tap();
    await page.waitForTimeout(100);
    await page.keyboard.insertText('寒い');
    await card(page).waitFor({ state: 'detached' });
  });

  await check('the key does nothing in the card, and a chat stays open', async () => {
    await tap();
    const input = card(page).getByLabel('Follow-up question');
    await input.click();
    await asked();
    await page.keyboard.type('Why');
    await tap();
    await page.waitForTimeout(150);
    assert.deepEqual(await asked(), []);
    await page.evaluate(() => { const f = document.querySelector('#area'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await input.inputValue(), 'Why');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'area', 'they can go on typing');
  });

  await check('Escape closes the card, but not what they are writing in', async () => {
    await page.evaluate(() => document.querySelector('#dialog').showModal());
    await page.fill('#reply', '返事が遅くてすみません。');
    await tap();
    await card(page).waitFor();
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    assert.ok(await page.evaluate(() => document.querySelector('#dialog').open));
    await page.keyboard.press('Escape');
    assert.ok(!await page.evaluate(() => document.querySelector('#dialog').open));
  });

  await check('the button on the card puts the correction in, and undo closes the card about it', async () => {
    const area = page.locator('#area');
    await reset();
    await page.fill('#area', '夏だ！泳いでことはありますか？海が好きです。');
    await caret('#area', '泳いで');
    await tap();
    const button = card(page).getByRole('button', { name: 'Replace in my text' });
    await button.waitFor();
    assert.match((await card(page).locator('.sentence').innerHTML()).replace(/<\/?span[^>]*>/g, ''), /<del>で<\/del><ins>だ<\/ins>/, 'what is wrong is marked');
    await button.click();
    await card(page).getByText('Replaced', { exact: true }).waitFor();
    assert.equal(await area.inputValue(), '夏だ！泳いだことはありますか？海が好きです。');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'area', 'typing goes on in the text');
    await page.waitForTimeout(150);
    assert.equal(await card(page).count(), 1, 'the card stays to be read');
    await page.keyboard.press('Control+z');
    await card(page).waitFor({ state: 'detached' });
    assert.equal(await area.inputValue(), '夏だ！泳いでことはありますか？海が好きです。');
  });

  await check('a button above the field does not open a card, and Escape in a Japanese keyboard keeps it', async () => {
    await reset();
    await page.evaluate(() => { const b = document.createElement('button'); b.id = 'bold'; b.textContent = 'Bold'; b.onmousedown = (e) => e.preventDefault(); document.body.prepend(b); const f = document.querySelector('#area'); f.focus(); f.setSelectionRange(0, 10); });
    await page.click('#bold');
    await nothing('the text was not selected just now');
    await caret('#area', '珈琲');
    await tap();
    await card(page).waitFor();
    await card(page).locator('textarea').fill('どうして');
    await card(page).locator('textarea').evaluate((field) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, composed: true })));
    assert.equal(await card(page).count(), 1);
    await card(page).locator('textarea').press('Escape');
    await card(page).waitFor({ state: 'detached' });
    await page.evaluate(() => document.querySelector('#bold').remove());
    await asked();
  });

  await replaceChecks({ context, page, check, reset, caret });
  await docsTaps({ page, check, card, tap, asked });
}

/** The part that reads and changes fields, on its own in the page. */
async function replaceChecks({ context, page, check, reset, caret }) {
  const { outputFiles: [code] } = await build({ entryPoints: ['src/content/typing.ts'], bundle: true, format: 'iife', globalName: 'typing', write: false, logLevel: 'warning' });
  await page.addScriptTag({ content: code.text });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  /** Checks what is selected or at the caret, as the card would, and puts the better text in. */
  const replace = (fixed, before = '') => page.evaluate(async ([fixed, before]) => {
    const typed = typing.readTyped(true);
    const put = typed.replacing(typed.query.text);
    // By now the card may have the keyboard.
    document.activeElement.blur();
    if (before) (0, eval)(before);
    return [await put(fixed), typed.isThere];
  }, [fixed, before]);
  const value = (selector) => page.evaluate((s) => { const f = document.querySelector(s); return 'value' in f ? f.value : f.innerHTML; }, selector);
  const typeHere = () => page.keyboard.insertText('◎');
  const pasted = () => page.evaluate(() => navigator.clipboard.readText());

  await check('a correction goes into a text area, with the caret after it, and one undo takes it back', async () => {
    await reset();
    await caret('#area', '珈琲');
    assert.deepEqual(await replace('カフェでコーヒーを飲みました。'), ['replaced', true]);
    const changed = AREA.replace('珈琲を飲むました', 'コーヒーを飲みました');
    assert.equal(await value('#area'), changed);
    await page.keyboard.press('Control+z');
    assert.equal(await value('#area'), AREA);
    await caret('#area', '珈琲');
    await replace('カフェでコーヒーを飲みました。');
    await typeHere();
    assert.equal(await value('#area'), changed.replace('飲みました。', '飲みました。◎'));
  });

  await check('undo after typing by hand leaves what was typed', async () => {
    await page.fill('#line', '');
    await page.focus('#line');
    await page.keyboard.type('雪が降った');
    assert.deepEqual(await replace('雪が降った。'), ['replaced', true]);
    assert.equal(await value('#line'), '雪が降った。');
    await page.keyboard.press('Control+z');
    assert.equal(await value('#line'), '雪が降った');
  });

  await check('words are only taken out, and lines stay apart', async () => {
    await page.fill('#area', '私は私の犬が好きです\nでも猫わ苦手です');
    await caret('#area', '私は');
    assert.deepEqual(await replace('犬が好きです'), ['replaced', true]);
    assert.equal(await value('#area'), '犬が好きです\nでも猫わ苦手です');
    await page.press('#area', 'Control+a');
    assert.deepEqual(await replace('犬が好きです。でも、猫は苦手です。'), ['replaced', true]);
    assert.equal(await value('#area'), '犬が好きです。\nでも、猫は苦手です。');
    await page.keyboard.press('Control+z');
    assert.equal(await value('#area'), '犬が好きです\nでも猫わ苦手です');
  });

  await check('a field that keeps its own state takes the correction, or it is copied', async () => {
    await reset();
    await caret('#state', '毎朝');
    assert.deepEqual(await replace('毎朝パンを食べます。'), ['replaced', true]);
    assert.equal(await page.evaluate(() => window.states.state), '毎朝パンを食べます。');
    await caret('#fixed', '毎朝');
    assert.deepEqual(await replace('毎朝パンを食べます。'), ['ready', true]);
    assert.equal(await value('#fixed'), '毎朝パン食べます。');
    assert.equal(await pasted(), '毎朝パンを食べます。');
    assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f.id, f.selectionStart, f.selectionEnd]; }), ['fixed', 0, 9], 'pasting must go over the original');
  });

  await check('an editor that does its own typing takes the correction', async () => {
    await page.evaluate(() => { write('風が強いだ。'); });
    await caret('#model', '風が');
    assert.deepEqual(await replace('風が強い。'), ['replaced', true]);
    assert.equal(await page.evaluate(() => window.states.model), '風が強い。');
    assert.deepEqual(await replace('風が強いです。'), ['replaced', true]);
    assert.equal(await page.evaluate(() => window.states.model), '風が強いです。');
  });

  await check('a double-click on part of a word is about the whole word', async () => {
    await reset();
    const changed = await page.evaluate(async () => {
      const field = document.querySelector('#area');
      const at = field.value.indexOf('飲');
      field.focus();
      field.setSelectionRange(at, at + 1);
      const typed = typing.readTyped(false);
      return [typed.query, await typed.replacing('飲むました')('飲みました'), typed.replacing('食べました') === undefined];
    });
    assert.deepEqual(changed, [{ text: '飲', sentence: 'カフェで珈琲を飲むました。', offset: 7, mine: true }, 'replaced', true]);
    assert.equal(await value('#area'), AREA.replace('飲むました', '飲みました'));
  });

  await check('in an editor, the look of everything else stays', async () => {
    await reset();
    await caret('#editor', '先週');
    assert.deepEqual(await replace('先週の土曜日、映画を見ました。'), ['replaced', true]);
    assert.equal(await value('#editor'), EDITOR.replace('に、', '、'));
    await page.keyboard.press('Control+z');
    assert.equal(await value('#editor'), EDITOR);
    await caret('#editor', '面白い');
    await replace('面白かったです。');
    await typeHere();
    assert.equal(await value('#editor'), EDITOR.replace('面白いでした。', '面白かったです。◎'));
    await caret('#editor', '土曜日');
    assert.deepEqual(await replace('先週の日曜日に、映画を見ました。'), ['replaced', true]);
    assert.match(await value('#editor'), /先週の<b>日曜日<\/b>に、映画<i>を<\/i>見ました。/);
  });

  await check('in an editor, pictures, names and links between two corrections stay', async () => {
    for (const middle of ['<img alt="">', '<span contenteditable="false" style="user-select:none">@ken</span>', '<a href="https://example.com/">公園</a>', '<b>とても</b>']) {
      const html = `<p>公園を遊びて、${middle}楽しいでした。</p>`;
      const own = middle.startsWith('<a') ? '公園' : middle.startsWith('<b') ? 'とても' : '';
      await page.evaluate((html) => { document.querySelector('#editor').innerHTML = html; }, html);
      await caret('#editor', '遊び');
      assert.deepEqual(await replace(`公園で遊んで、${own}楽しかったです。`), ['replaced', true], middle);
      assert.equal(await value('#editor'), html.replace('を遊びて', 'で遊んで').replace('いでした', 'かったです'));
      for (let n = 0; n < 4 && await value('#editor') !== html; n++) await page.keyboard.press('Control+z');
      assert.equal(await value('#editor'), html, 'undo brings it back');
    }
    // Here the picture is in the middle of the words that change.
    const html = '<p>公園で遊び<img alt="">て楽しい。</p>';
    await page.evaluate((html) => { document.querySelector('#editor').innerHTML = html; }, html);
    await caret('#editor', '遊び');
    assert.equal((await replace('公園で遊んで楽しい。'))[0], 'copied');
    assert.equal(await value('#editor'), html);
    assert.equal(await page.evaluate(() => getSelection().isCollapsed), true, 'pasting must not take the picture away');
  });

  await check('in an editor, a correction that is refused halfway leaves everything as it was', async () => {
    const own = '公園を遊びて、<b>とても</b>楽しいでした。';
    const better = '公園で遊んで、とても楽しかったです。';
    // Like editors that leave single letters to Chrome and do the rest themselves. `good` is how many changes work, `then` what happens to the next one.
    const listen = (good, then, byPage) => page.evaluate(([good, then, byPage]) => {
      const e = document.querySelector('#editor');
      let count = 0;
      window.half = (event) => {
        if (event.isTrusted) return;
        // Taking something back works again.
        const works = count++ !== good;
        if (works && !byPage) return;
        event.preventDefault();
        const range = getSelection().getRangeAt(0);
        if (works) { const text = event.data ?? ''; range.deleteContents(); if (text) range.insertNode(new Text(text)); e.normalize(); } else if (then) e.append(then);
      };
      e.addEventListener('beforeinput', window.half);
    }, [good, then, byPage]);
    const reset = async () => {
      await page.evaluate(() => { const e = document.querySelector('#editor'); e.removeEventListener('beforeinput', window.half); e.innerHTML = '<p>公園を遊びて、<b>とても</b>楽しいでした</p>'; e.focus(); getSelection().setPosition(e.firstChild.lastChild, 6); });
      // By hand, so there is something of theirs to undo.
      await page.keyboard.type('。');
    };
    for (const byPage of [true, false]) for (const good of [0, 1, 2]) {
      await reset();
      assert.equal(await value('#editor'), `<p>${own}</p>`);
      await listen(good, '', byPage);
      assert.deepEqual(await replace(better), ['ready', true], `${good} ${byPage}`);
      assert.equal(await value('#editor'), `<p>${own}</p>`, `${good} ${byPage}`);
    }
    // Something else changes the text at the same moment.
    for (const [good, then] of [[0, '◇'], [1, '◇']]) {
      await reset();
      await listen(good, then, true);
      assert.equal((await replace(better))[0], 'copied');
      const now = await value('#editor');
      assert.match(now, /。<\/p>◇$/, 'what they typed is still there');
      await typeHere();
      assert.equal((await value('#editor')).replace('◎', ''), now, 'the next key takes nothing away');
    }
    await reset();
    await caret('#editor', '遊び');
    assert.equal((await replace(better, 'setTimeout(() => { document.querySelector("#editor b").append("◇"); }, 20)'))[0], 'copied');
    assert.equal(await value('#editor'), `<p>${own.replace('</b>', '◇</b>')}</p>`, 'nothing is undone that was not typed');
    await typeHere();
    assert.equal((await value('#editor')).replace('◎', ''), `<p>${own.replace('</b>', '◇</b>')}</p>`);
  });

  await check('an editor that is slow, and a page that writes marks in its own way', async () => {
    await page.evaluate(() => { const e = document.querySelector('#editor'); e.innerHTML = '<p>雪が降るました。</p>'; window.slow = (event) => { event.preventDefault(); setTimeout(() => { e.innerHTML = '<p>雪が降りました。</p>'; }, 120); }; e.addEventListener('beforeinput', window.slow); });
    await caret('#editor', '雪が');
    assert.deepEqual(await replace('雪が降りました。'), ['replaced', true]);
    await page.evaluate(() => { document.querySelector('#editor').removeEventListener('beforeinput', window.slow); const f = document.querySelector('#line'); f.value = '雪が降るました'; window.marks = () => { f.value = f.value.replace('。', '．'); }; f.addEventListener('input', window.marks); });
    await caret('#line', '雪が');
    assert.equal((await replace('雪が降りました。'))[0], 'replaced');
    assert.equal(await value('#line'), '雪が降りました．');
    await page.evaluate(() => document.querySelector('#line').removeEventListener('input', window.marks));
  });

  await check('in an editor, a correction of several lines leaves the lines as they are', async () => {
    await reset();
    await page.evaluate(() => { const [first, second] = document.querySelectorAll('#editor p'); document.querySelector('#editor').focus(); getSelection().setBaseAndExtent(first.lastChild, 5, second.lastChild, 5); });
    assert.deepEqual(await replace('面白かったです。来週も行きます。'), ['replaced', true]);
    assert.equal(await value('#editor'), EDITOR.replace('いでした', 'かったです').replace('行く', '行き'));
  });

  await check('a text that has changed in the meantime is left alone', async () => {
    await reset();
    await caret('#line', '毎朝');
    assert.deepEqual(await replace('毎朝パンを食べます。', 'document.querySelector("#line").value = "毎晩ご飯食べます。"'), ['copied', false]);
    assert.equal(await value('#line'), '毎晩ご飯食べます。');
    assert.equal(await pasted(), '毎朝パンを食べます。');
    await reset();
    await caret('#line', '毎朝');
    assert.deepEqual(await replace('毎朝パンを食べます。', 'document.querySelector("#line").value = "はい。毎朝パン食べます。"'), ['replaced', true]);
    assert.equal(await value('#line'), 'はい。毎朝パンを食べます。', 'it has only moved');
  });
}

/** Google Docs types in a hidden frame, which is also a page of its own for the extension. */
async function docsTaps({ page, check, card, tap, asked }) {
  const address = 'https://docs.google.com/document/d/typing/edit';
  await page.route(`${address}*`, (route) => route.fulfill({ contentType: 'text/html', body: DOCS }));
  await page.goto(address);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.added = [];
    new MutationObserver((changes) => { for (const c of changes) for (const n of c.addedNodes) window.added.push(n.nodeName); }).observe(document.documentElement, { childList: true });
    window.write('夏は暑い。冬は寒いだ。');
    const own = document.querySelector('iframe').contentDocument.body.firstChild;
    own.textContent = 'これは文書の文ではない。';
    own.focus();
  });
  const inFrame = () => page.evaluate(() => document.querySelector('iframe').contentDocument.documentElement.querySelectorAll('sensei-card, sensei-note, sensei-scan').length);
  const notes = () => page.evaluate(() => [...document.querySelectorAll('sensei-note')].map((n) => n.shadowRoot.querySelector('.card').textContent));

  await check('Google Docs: the key is heard once, also before the first click', async () => {
    await asked();
    await tap();
    await card(page).waitFor();
    await page.waitForTimeout(100);
    const [query, ...more] = await asked();
    assert.deepEqual([query.text, query.mine, query.check, more.length], ['冬は寒いだ。', true, true, 0]);
    assert.equal(await inFrame(), 0);
    await tap();
    await card(page).waitFor({ state: 'detached' });
    await tap();
    await card(page).waitFor();
    await page.keyboard.insertText('ね');
    await page.keyboard.press('x');
    await card(page).waitFor({ state: 'detached' });
    await asked();
    await page.keyboard.press('Alt', { delay: 450 });
    await page.keyboard.press('Alt+e');
    await page.waitForTimeout(150);
    assert.deepEqual(await asked(), [], 'holding it and accents do nothing');
  });

  await check('Google Docs: the button on the card puts the correction in', async () => {
    await page.evaluate(() => { window.write('夏だ！泳いでことはありますか？海が好きです。', { caret: 6 }); });
    await page.keyboard.press('Escape');
    await tap();
    await card(page).getByRole('button', { name: 'Replace in my text' }).click();
    await card(page).getByText('Replaced', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.state().text), '夏だ！泳いだことはありますか？海が好きです。');
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
    await asked();
  });

  await check('Google Docs: nothing at all when it is turned off there', async () => {
    const worker = page.context().serviceWorkers()[0];
    await worker.evaluate(() => chrome.storage.local.set({ offSites: ['docs.google.com'] }));
    await page.evaluate(() => { window.keys = []; });
    await tap();
    await page.waitForTimeout(200);
    assert.deepEqual([await page.evaluate(() => window.keys), await card(page).count(), await notes()], [['Alt'], 0, []]);
    await worker.evaluate(() => chrome.storage.local.set({ offSites: [] }));
  });

  await check('Google Docs: a note says what to do when it does not hand over the text', async () => {
    await page.evaluate(() => { window.ignoreKeys = true; window.added = []; });
    await tap();
    await page.waitForFunction(() => document.querySelector('sensei-note'));
    assert.deepEqual(await notes(), ['Select the sentence to check it here.']);
    assert.deepEqual(await page.evaluate(() => window.added), ['SENSEI-NOTE']);
    assert.equal(await inFrame(), 0);
    await page.keyboard.press('a');
    assert.deepEqual(await notes(), [], 'gone at the next key');
    await tap();
    await page.waitForFunction(() => document.querySelector('sensei-note'));
    await page.mouse.click(600, 600);
    assert.deepEqual(await notes(), [], 'gone at the next click');
    await tap();
    await page.waitForFunction(() => document.querySelector('sensei-note'));
    await page.waitForTimeout(4100);
    assert.deepEqual(await notes(), [], 'gone after a while');
    assert.deepEqual(await asked(), []);
  });
}
