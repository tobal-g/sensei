// Checks what src/content/google-docs.ts does for text the learner writes, on the stand-in for Google Docs. The functions are tested by
// themselves, without the key and the card. Run it alone with `node test/e2e/docs-typing.mjs`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { DOCS } from './servers.mjs';

const ADDRESS = 'https://docs.google.com/document/d/typing/edit';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** Runs code in a world of its own on the page, as Chrome does with the scripts of an extension. */
async function contentScript(page, code) {
  const session = await page.context().newCDPSession(page);
  const { frameTree } = await session.send('Page.getFrameTree');
  const { executionContextId } = await session.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'typing' });
  const run = async (body) => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', { contextId: executionContextId, expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await session.send('Runtime.evaluate', { contextId: executionContextId, expression: code });
  return { run, close: () => session.detach() };
}

export async function docsTypingChecks({ context, page, check }) {
  const outfile = 'dist-test/docs-typing/google-docs.js';
  await build({ entryPoints: ['src/content/google-docs.ts'], bundle: true, format: 'iife', globalName: 'docs', outfile, logLevel: 'warning' });
  const code = readFileSync(outfile, 'utf8');
  await page.route(ADDRESS, (route) => route.fulfill({ contentType: 'text/html', body: DOCS }));
  let script;
  const load = async () => { await page.goto(ADDRESS); script = await contentScript(page, code); };

  /** Puts a text in the document with the caret at |, or with the text between two | selected. */
  const write = (text, options = {}) => page.evaluate(([text, options]) => {
    for (const name of ['ignoreKeys', 'ignoreCopy', 'ignorePaste', 'losePaste', 'slowPaste', 'readOnly']) window[name] = options[name];
    const [first, second] = [text.indexOf('|'), text.lastIndexOf('|')];
    window.write(text.replaceAll('|', ''), { caret: first, ...options });
    if (second > first) window.select(first, second - 1);
    window.pastes = [];
    document.querySelector('iframe').contentDocument.body.firstChild.focus();
  }, [text, options]);
  /** The document in the same way. */
  const shown = () => page.evaluate(() => { const { text, from, to } = window.state(); const [a, b] = [Math.min(from, to), Math.max(from, to)]; return `${text.slice(0, a)}|${text.slice(a, b)}${b > a ? '|' : ''}${text.slice(b)}`; });
  const tap = () => script.run('globalThis.found = await docs.typedInDocs(); return found && { ...found, rect: found.rect.toJSON() };');
  /** Clicks a button that puts the correction in, since only a click lets a page write to the clipboard. It takes the focus, as the card does. */
  const replace = async (fixed) => {
    await script.run(`document.querySelector('#fix')?.remove(); const b = document.createElement('button'); b.id = 'fix'; b.textContent = 'Replace'; b.style.cssText = 'position:fixed;right:10px;top:10px;z-index:2147483647';
      b.onclick = () => { const began = performance.now(); globalThis.done = found.replace(${JSON.stringify(fixed)}).then((result) => [result, performance.now() - began]); }; document.body.append(b);`);
    await page.click('#fix');
    const [result, took] = await script.run('return done');
    assert.ok(took < 500, `it took ${Math.round(took)} ms`);
    return result;
  };
  /** Reading the clipboard takes a permission that must not be there while a correction is put in. */
  const clipboard = async (text) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://docs.google.com' });
    const value = await page.evaluate((text) => (text === undefined ? navigator.clipboard.readText() : navigator.clipboard.writeText(text)), text);
    await context.clearPermissions();
    return value;
  };
  const pastes = () => page.evaluate(() => window.pastes);
  /** Taps, and checks which sentence that is about and that nothing in the document moved. */
  const expect = async (text, sentence, options) => {
    await write(text, options);
    const found = await tap();
    assert.equal(found?.query?.text ?? found, sentence, text);
    if (sentence) assert.deepEqual(found.query, { text: sentence, sentence, offset: 0, alone: true, mine: true, check: true });
    assert.equal(await shown(), text, 'the caret must be where it was');
    return found;
  };

  for (const mac of [false, true]) {
    const on = mac ? 'on a Mac' : 'elsewhere';
    if (mac) { const session = await context.newCDPSession(page); await session.send('Emulation.setUserAgentOverride', { userAgent: MAC }); }
    await load();
    await clipboard('mine');

    await check(`Docs, ${on}: the sentence at the caret`, async () => {
      const { rect } = await expect('きのう海に行きました|', 'きのう海に行きました');
      const caret = await page.evaluate(() => document.querySelector('.docs-text-ui-cursor-blink .kix-cursor-caret').getBoundingClientRect().toJSON());
      assert.deepEqual(rect, caret, 'the card goes where the caret is');
      await expect('魚を食べました。|', '魚を食べました。');
      await expect('魚を食べました。 |', '魚を食べました。');
      await expect('雨です。傘がない|', '傘がない');
      await expect('雨です。傘がない。|犬もぬれた。', '傘がない。');
      await expect('雨です。傘が|ない。犬もぬれた。', '傘がない。');
      await expect('雨です。傘がない|。犬もぬれた。', '傘がない。');
      await expect('|雨です。傘がない。', '雨です。');
      await expect('本当ですか？！|', '本当ですか？！');
      await expect('妹は「眠い。」|', '妹は「眠い。」');
      await expect('　今日は暇|です', '今日は暇です');
      await expect('ジムに|通った。', 'ジムに通った。', { asList: true });
    });

    await check(`Docs, ${on}: other paragraphs stay out of it`, async () => {
      await expect('雨です。\n傘がない|\n犬もぬれた。', '傘がない');
      await expect('雨です。\n傘が|ない\n犬もぬれた。', '傘がない');
      await expect('雨です\n|傘がない。\n犬もぬれた。', '傘がない。');
      await expect('雨です|\n傘がない。', '雨です');
      await expect('雨です\n|', null);
      await expect('雨です\n|', null, { asList: true });
      await expect('雨です\n|傘がない', '傘がない', { asList: true });
      await expect('雨です\n傘がない|\n犬もぬれた。', '傘がない', { asList: true });
    });

    await check(`Docs, ${on}: replacing the sentence at the caret`, async () => {
      for (const [text, fixed, after] of [
        ['昨日海を行きました|', '昨日海に行きました', '昨日海に行きました|'],
        ['雨です。傘をない。|犬もぬれた。', '傘がない。', '雨です。傘がない。|犬もぬれた。'],
        ['雨です。傘を|ない。犬もぬれた。', '傘がない。', '雨です。傘がない。|犬もぬれた。'],
        ['雨です。\n　傘をない|\n犬もぬれた。', '傘がない', '雨です。\n　傘がない|\n犬もぬれた。'],
        ['|傘をない。犬もぬれた。', '傘がない。', '傘がない。|犬もぬれた。'],
        ['傘をない。傘をない。|', '傘がない。', '傘をない。傘がない。|'],
      ]) {
        await write(text);
        await tap();
        assert.equal(await replace(fixed), 'replaced', text);
        assert.equal(await shown(), after);
        assert.deepEqual((await pastes()).map((p) => p.text), [fixed]);
        assert.equal(await page.evaluate(() => document.activeElement.localName), 'iframe', 'typing goes to the document again');
      }
      assert.equal(await clipboard(), 'mine', 'the clipboard must stay as it was');
    });

    await check(`Docs, ${on}: a paste that is ignored leaves the original selected and the correction on the clipboard`, async () => {
      await clipboard('mine');
      await write('雨です。傘をない。犬も|', { ignorePaste: true });
      await page.evaluate(() => window.select(9, 9));
      await tap();
      assert.equal(await replace('傘がない。'), 'ready');
      assert.equal(await shown(), '雨です。|傘をない。|犬も');
      await page.keyboard.press(mac ? 'Meta+V' : 'Control+V');
      // Pressing Cmd+V in this browser only pastes on a real Mac.
      if (!mac) assert.equal(await shown(), '雨です。傘がない。|犬も');
      assert.equal(await clipboard(), '傘がない。');
    });
  }

  await check('Docs: selected text is what a tap is about', async () => {
    const mixed = await expect('雨です。傘が|ない|。', 'ない');
    assert.ok(mixed.rect.x > 0 && mixed.rect.y > 0);
    assert.equal(await replace('ありません'), 'replaced');
    assert.equal(await shown(), '雨です。傘がありません|。');
  });

  await check('Docs: a selection made with the mouse can be replaced, also with the end of its paragraph', async () => {
    const canvas = await page.locator('canvas').boundingBox();
    const [x, y] = [(n) => canvas.x + 97 + n * 14.67, canvas.y + 106];
    const read = () => script.run(`globalThis.found = docs.readDocsSelection({ x: ${x(4)}, y: ${y} }, { x: ${x(9)}, y: ${y} }, false); return found && { ...found, rect: found.rect.toJSON() };`);
    await write('雨です。傘をない。犬もぬれた。|');
    await page.mouse.move(x(4), y); await page.mouse.down(); await page.mouse.move(x(9), y, { steps: 3 }); await page.mouse.up();
    const found = await read();
    assert.deepEqual(found.query, { text: '傘をない。', sentence: '傘をない。', offset: 0, alone: true, mine: true });
    assert.deepEqual((await tap()).rect, found.rect, 'a tap puts the card where the text was selected');
    await read();
    assert.equal(await replace('傘がない。'), 'replaced');
    assert.equal(await shown(), '雨です。傘がない。|犬もぬれた。');
    await write('|傘をない。\n|犬もぬれた。');
    await read();
    assert.equal(await replace('傘がない。'), 'replaced');
    assert.equal(await shown(), '傘がない。|\n犬もぬれた。');
    await write('傘を|ない|', { readOnly: true });
    assert.equal((await read()).query.mine, undefined, 'a document that is only for reading');
  });

  await check('Docs: bold text stays bold around a correction', async () => {
    for (const [text, looks, fixed, after, newLooks] of [
      ['昨日海を行きました|', '  bb     ', '昨日海に行きました', '昨日海に行きました|', '  bb     '],
      ['昨日海行きました|', '  b     ', '昨日海に行きました', '昨日海に行きました|', '  bb     '],
      ['昨日のの海|は青い', '    b   ', '昨日の海は青い', '昨日の海は青い|', '   b   '],
      ['をを海へ|', '  b ', 'を海へ', 'を海へ|', ' b '],
    ]) {
      await write(text, { looks });
      await tap();
      assert.equal(await replace(fixed), 'replaced', text);
      assert.equal(await shown(), after);
      assert.equal(await page.evaluate(() => window.state().looks), newLooks, text);
    }
    await write('昨日海を行きました|', { looks: '  bb     ', ignorePaste: true });
    await tap();
    assert.equal(await replace('昨日海に行きました'), 'ready');
    assert.equal(await shown(), '|昨日海を行きました|', 'Cmd+V needs all of it selected');
  });

  await check('Docs: several paragraphs are only copied', async () => {
    await write('|雨です。\n傘をない。|');
    const { query } = await tap();
    assert.equal(query.text, '雨です。傘をない。');
    assert.equal(await replace('雨です。傘がない。'), 'ready');
    assert.deepEqual(await pastes(), []);
    assert.equal(await shown(), '|雨です。\n傘をない。|');
    assert.equal(await clipboard(), '雨です。\n傘がない。', 'the paragraphs stay apart');
    // The end of the second paragraph is selected too, and pasting over it would pull the third one up.
    await write('|雨です。\n傘をない。\n|犬も。');
    await tap();
    assert.equal(await replace('雨です。傘がない。'), 'ready');
    assert.equal(await shown(), '|雨です。\n傘をない。|\n犬も。');
  });

  await check('Docs: spaces in a sentence stay, and a picture is never pasted over', async () => {
    await write('東京 大阪　京都へ行くました。|');
    const { query } = await tap();
    assert.equal(query.text, '東京大阪京都へ行くました。');
    assert.equal(await replace('東京大阪京都へ行きました。'), 'replaced');
    assert.equal(await shown(), '東京 大阪　京都へ行きました。|');
    await write('|傘を\u25A3ない。|');
    assert.equal(await script.run('globalThis.found = await docs.typedInDocs(); return found.query.text + typeof found.replace;'), '傘をない。undefined');
    await write('傘を\u25A3ない。|');
    await tap();
    assert.equal(await replace('傘がない。'), 'copied');
    assert.equal(await shown(), '傘を\u25A3ない。|');
    assert.deepEqual((await pastes()).length, 0);
  });

  await check('Docs: a caret that moved on since', async () => {
    await clipboard('mine');
    await write('雨です。傘をない。|');
    await tap();
    await page.keyboard.insertText('犬もぬれた。');
    assert.equal(await replace('傘がない。'), 'replaced');
    assert.equal(await shown(), '雨です。傘がない。|犬もぬれた。');
    await write('傘をない。|\n犬もぬれた。');
    await tap();
    await page.evaluate(() => window.select(9, 9));
    assert.equal(await replace('傘がない。'), 'copied', 'another paragraph');
    assert.equal(await shown(), '傘をない。\n犬もぬ|れた。');
    assert.deepEqual(await pastes(), []);
  });

  await check('Docs: a slow paste arrives, and a paste that only deletes is taken back', async () => {
    await clipboard('mine');
    await write('雨です。傘をない。|', { slowPaste: 120 });
    await tap();
    assert.equal(await replace('傘がない。'), 'replaced');
    assert.equal(await clipboard(), 'mine');
    for (const looks of ['', '    bb   ']) {
      await write('だで。傘をない。|', { losePaste: true, looks });
      await tap();
      assert.equal(await replace('傘がない。'), 'ready');
      assert.equal(await shown(), 'だで。|傘をない。|');
    }
    await write('傘をない。犬も。傘をない。|', { losePaste: true });
    await tap();
    assert.equal(await replace('傘がない。'), 'ready');
    assert.equal(await shown(), '傘をない。犬も。|傘をない。|', 'the same sentence elsewhere is not the original');
  });

  await check('Docs: only the place when it does not hand over the text, and nothing without Japanese or a caret', async () => {
    for (const options of [{ ignoreKeys: true }, { ignoreCopy: true }]) {
      await write('雨です。傘がない|', options);
      assert.deepEqual(Object.keys(await tap()), ['rect']);
      assert.equal(await shown(), '雨です。傘がない|');
      await write('雨|です。', options);
      assert.deepEqual(Object.keys(await tap()), ['rect']);
      assert.equal(await shown(), '雨|です。');
    }
    await expect('It rained.|', null);
    await write('雨です。|', { readOnly: true });
    assert.equal(await tap(), null, 'a document that is only for reading has no caret');
    await write('雨です。|');
    await script.run("const title = document.createElement('input'); document.body.append(title); title.focus();");
    assert.equal(await tap(), null, 'typing the title');
  });

  await check('Docs: stops working between the tap and the click', async () => {
    await write('雨です。傘をない|');
    await tap();
    await page.evaluate(() => { window.ignoreKeys = true; });
    assert.equal(await replace('傘がない'), 'copied');
    assert.equal(await shown(), '雨です。傘をない|');
    assert.deepEqual(await pastes(), []);
  });
  await script.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setTimeout(() => { console.log('FAIL  the whole run took more than 50 seconds'); process.exit(1); }, 50_000).unref();
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 } });
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  let failed = 0;
  page.on('pageerror', (error) => { failed++; console.log(`FAIL  error on the page: ${error.message}`); });
  await docsTypingChecks({ context, page, check: async (title, test) => { try { await test(); console.log(`ok    ${title}`); } catch (error) { failed++; console.log(`FAIL  ${title}\n      ${String(error.stack).split('\n').slice(0, 16).join('\n      ')}`); } } });
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
}
