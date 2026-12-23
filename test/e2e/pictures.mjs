// Text in pictures: the pages are drawn here first, so the right answer is known.
import assert from 'node:assert/strict';

const BUBBLES = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;font:26px/1.5 IPAPGothic,"Noto Sans CJK JP",sans-serif}
div{position:absolute;writing-mode:vertical-rl;border:2px solid #000;border-radius:50%;padding:60px 46px;white-space:pre} rt{font-size:11px}
.dark{background:#222;color:#fff;border:0;border-radius:0;padding:30px}</style>
<div style="right:30px;top:20px"><ruby>明日<rt>あした</rt></ruby>の<ruby>試合<rt>しあい</rt></ruby>は
絶対に
負けないぞ！</div>
<div style="left:40px;top:40px">え、でも
雨が降るって
聞いたよ</div>
<div class="dark" style="left:60px;top:430px">その夜、彼は
一人で駅まで
歩いて帰った。</div>`;
const STORY = 'もりの おくへ でかけて、 あまいみを さがしました。';
const PICTURE_BOOK = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fdf6e3;font:34px/1.9 IPAPGothic,"Noto Sans CJK JP",sans-serif}p{margin:0;position:absolute;left:70px;top:420px;white-space:pre}</style>
<p>もりの　おくへ　でかけて、
あまいみを　さがしました。</p>`;
export const WORDS = { [STORY]: 'もり=森\nの\nおく=奥\nへ\nでかけて=出かけて\nあまい=甘い\nみ=実\nを\nさがしました=探しました' };

const VIEWER = `<!doctype html><html lang="ja"><meta charset="utf-8"><style>body{margin:0;background:#555}img{display:block;margin:0 auto;width:800px}</style>
<img id="page" src="/picture/bubbles.png"><input id="field"><p style="height:1200px"></p>
<script>window.clicks=[];document.addEventListener('click',(e)=>window.clicks.push(e.target.id));let n=0;page.onclick=()=>{page.src='/picture/'+['bubbles','story'][++n%2]+'.png'}</script></html>`;

export async function pictureChecks({ context, page, home, account, setSettings, check, web, snap, card, text, finished, note }) {
  await page.setViewportSize({ width: 800, height: 700 });
  for (const [name, html] of [['bubbles', BUBBLES], ['story', PICTURE_BOOK]]) {
    await page.setContent(html);
    web.pictures.set(`/picture/${name}.png`, await page.screenshot());
  }
  web.pages['/viewer'] = VIEWER;
  web.pages['/viewer-frame'] = '<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{width:100vw;height:100vh;border:0;display:block}</style><iframe src="/viewer"></iframe>';
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.goto(`${web.url}/viewer`);

  const marks = (on = page) => on.evaluate(() => [...(document.querySelector('shisho-scan')?.shadowRoot.querySelectorAll('.mark') ?? [])].map((m) => m.dataset.text));
  const reads = async (expected, on = page) => {
    let seen = [];
    for (const end = Date.now() + 15_000; Date.now() < end; await on.waitForTimeout(40)) {
      seen = await marks(on);
      if (expected.every((t) => seen.includes(t))) return;
    }
    assert.deepEqual(seen, expected);
  };
  const isOn = (on = page) => on.evaluate(() => document.querySelector('shisho-scan') !== null);
  const mark = (words, on = page) => on.locator('shisho-scan .mark').filter({ has: on.locator('.line') }).and(on.locator(`[data-text*="${words}"]`)).boundingBox();
  const tap = (on = page) => on.keyboard.press('Alt', { delay: 60 });
  const manga = ['明日の試合は絶対に負けないぞ！', 'え、でも雨が降るって聞いたよ', 'その夜、彼は一人で駅まで歩いて帰った。'];

  await check('holding the key reads vertical text, without furigana, on light and dark', async () => {
    await page.keyboard.down('Alt');
    const began = Date.now();
    await reads(manga);
    note(`${Date.now() - began} ms, including loading the reader`);
    assert.equal((await marks()).length, 3);
    await snap(page, '10-hold');
  });

  await check('a click looks up the word, and the card stays clear of the bubble', async () => {
    const bubble = await mark('絶対に');
    // 負, at the top of the last column.
    await page.mouse.click(bubble.x + 16, bubble.y + 18);
    await card(page).getByText('まけない', { exact: true }).waitFor();
    const shown = await card(page).boundingBox();
    assert.ok(shown.x >= bubble.x + bubble.width || shown.x + shown.width <= bubble.x, 'the card must not cover the bubble');
    assert.deepEqual(await page.evaluate(() => window.clicks), [], 'the page must not see the click');
    await snap(page, '10-word');
  });

  await check('a drag across columns selects a phrase, and letting go of the key leaves the card', async () => {
    const bubble = await mark('絶対に');
    await page.mouse.move(bubble.x + bubble.width / 2 - 2, bubble.y + 18);
    await page.mouse.down();
    await page.mouse.move(bubble.x + 18, bubble.y + 60, { steps: 4 });
    await page.mouse.move(bubble.x + 18, bubble.y + 18 + 26 * 4, { steps: 4 });
    await page.mouse.up();
    await card(page).locator('.sentence').waitFor();
    await page.keyboard.up('Alt');
    assert.equal(await card(page).locator('.sentence').innerText(), '絶対に負けないぞ');
    await finished(page);
    assert.match(account.requests.at(-1).body.messages[0].content, /<sentence>明日の試合は絶対に負けないぞ！<\/sentence>\n<selected>絶対に負けないぞ<\/selected>/);
    assert.equal(await isOn(), false);
    assert.ok(await card(page).isVisible());
    await page.keyboard.press('Escape');
    await card(page).waitFor({ state: 'detached' });
  });

  await check('a tap keeps reading, also after the page turns', async () => {
    await tap();
    await reads(manga);
    await page.locator('#page').click({ position: { x: 400, y: 350 } });
    await reads([STORY]);
    assert.deepEqual(await marks(), [STORY]);
    assert.ok(await isOn());
  });

  await check('text in kana gets its normal spelling from Haiku, once', async () => {
    const before = account.requests.length;
    const line = await mark('もり');
    await page.mouse.move(line.x + 40, line.y + 30);
    await page.waitForTimeout(400);
    assert.equal(account.requests.length, before + 1, 'pointing at the sentence is enough');
    assert.equal(account.requests.at(-1).body.messages[0].content, STORY);
    // The third letter from the end of the first word in the second line.
    await page.mouse.click(line.x + 34 * 7, line.y + line.height - 30);
    await card(page).getByText('探しました', { exact: true }).waitFor();
    assert.equal(await card(page).locator('.headword').innerText(), 'さがしました');
    assert.match(await text(page), /polite past form of 探す/);
    await snap(page, '10-kana-word');
    assert.deepEqual(await page.evaluate(() => window.clicks), ['page']);
    await page.keyboard.press('Escape');
    assert.equal(await isOn(), false, 'Escape stops reading as well');
    await card(page).waitFor({ state: 'detached' });

    await tap();
    await reads([STORY]);
    await page.mouse.move(line.x + 20, line.y + 30);
    await page.mouse.down();
    await page.mouse.move(line.x + line.width - 20, line.y + line.height - 30, { steps: 5 });
    await page.mouse.up();
    await card(page).locator('.sentence').waitFor();
    const [text1, card1] = [await mark('もり'), await card(page).boundingBox()];
    assert.ok(card1.x >= text1.x + text1.width || card1.y >= text1.y + text1.height || card1.y + card1.height <= text1.y, 'the card must not cover the text');
    for (const [printed, meaning] of [['もりの', '森の もりの forest'], ['おくへ', '奥へ おくへ'], ['さがしました', '探しました さがしました to search']]) {
      await card(page).getByText(printed, { exact: true }).first().click();
      const shown = (await card(page).locator('.word').innerText()).replace(/\s+/g, ' ');
      assert.ok(shown.startsWith(meaning), `${printed} shows "${shown}"`);
    }
    await finished(page);
    assert.equal(account.requests.filter((r) => r.body.system.startsWith('You prepare text')).length, 1, 'the spelling is saved');
    assert.match(account.requests.at(-1).body.messages[0].content, /<sentence>森の奥へ出かけて、甘い実を探しました。<\/sentence>/);
    await snap(page, '10-kana');
    await page.keyboard.press('Escape');
  });

  await check('the marks follow when the page scrolls', async () => {
    await tap();
    await reads([STORY]);
    const before = await mark('もり');
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(80);
    assert.deepEqual(await marks(), [], 'marks in the wrong place are worse than none');
    await reads([STORY]);
    assert.ok(Math.abs((await mark('もり')).y - (before.y - 120)) < 4);
    await tap();
    assert.equal(await isOn(), false);
    await page.evaluate(() => scrollTo(0, 0));
  });

  await check('shortcuts and typing are left alone', async () => {
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(350);
    assert.equal(await isOn(), false);
    await page.keyboard.up('Alt');
    await page.locator('#field').focus();
    await page.keyboard.down('Alt');
    await page.waitForTimeout(350);
    assert.equal(await isOn(), false);
    await page.keyboard.up('Alt');
    await page.evaluate(() => document.activeElement.blur());
    await setSettings({ offSites: ['127.0.0.1'] });
    await tap();
    await page.waitForTimeout(500);
    assert.equal(await isOn(), false, 'off on this site');
    await setSettings({ offSites: [] });
  });

  await check('the key works inside a frame, and the button in the toolbar popup on any page', async () => {
    await page.goto(`${web.url}/viewer-frame`);
    await page.frames()[1].locator('#page').click({ position: { x: 400, y: 350 } });
    await page.keyboard.down('Alt');
    await reads([STORY]);
    // Known pages show at once. Letting go this early would still be a tap.
    await page.waitForTimeout(300);
    await page.keyboard.up('Alt');
    await page.waitForTimeout(150);
    assert.equal(await isOn(), false);
    const popup = await context.newPage();
    // Opened as a tab here, the popup would find itself.
    await popup.addInitScript(() => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async () => (await query({})).filter((tab) => tab.url.endsWith('/viewer-frame'));
    });
    await popup.goto(`${home}popup.html`);
    assert.ok(await popup.evaluate(() => crossOriginIsolated), 'the reader needs this to use more than one thread');
    await popup.getByText('Read text in pictures (').waitFor();
    await page.bringToFront();
    await Promise.all([popup.waitForEvent('close'), popup.evaluate(() => document.querySelector('#scan').click())]);
    await reads([STORY]);
    await page.frames()[1].locator('#page').click({ position: { x: 400, y: 350 } });
    await reads(manga);
    await page.keyboard.press('Escape');
  });

  await check('changing tabs right after the key never reads the other tab', async () => {
    const other = await context.newPage();
    await other.goto(`${web.url}/viewer`);
    await page.bringToFront();
    await Promise.all([tap(), page.waitForTimeout(75).then(() => other.bringToFront())]);
    await page.waitForTimeout(700);
    assert.ok((await marks()).every((t) => manga.includes(t)));
    assert.deepEqual(await marks(other), []);
    await other.close();
    await page.bringToFront();
    if (await isOn()) await page.keyboard.press('Escape');
  });

  await check('a scanned PDF in the reader', async () => {
    const source = await context.newPage();
    await source.setContent(`<body style="margin:0"><img style="width:100%" src="data:image/png;base64,${web.pictures.get('/picture/bubbles.png').toString('base64')}">`);
    const cdp = await context.newCDPSession(source);
    web.pdf.data = Buffer.from((await cdp.send('Page.printToPDF', { printBackground: true })).data, 'base64');
    await source.close();
    const reader = await context.newPage();
    await reader.goto(`${home}reader.html?file=${encodeURIComponent(`${web.url}/notes.pdf`)}`);
    await reader.locator('canvas').first().waitFor();
    await reader.waitForTimeout(500);
    await tap(reader);
    await reads(manga.slice(0, 2), reader);
    await snap(reader, '10-pdf');
    await reader.close();
  });
}
