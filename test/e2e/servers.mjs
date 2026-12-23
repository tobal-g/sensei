import http from 'node:http';
import { otherServices } from './services.mjs';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

/** What Haiku says about the texts that the tests write. */
const CHECKS = {
  '昨日私は昨日魚を食べるました。': 'CHECK: wrong\nFIXED: 昨日魚を食べました。\nWHY: Say 昨日 once. 食べる becomes 食べました.\nTRANSLATION: I ate fish yesterday.\nWORDS: -\n',
  '泳いでことはありますか？': 'CHECK: wrong\nFIXED: 泳いだことはありますか？\nWHY: 〜たことがある means "have done before", so the verb goes in the past.\nTRANSLATION: Have you ever swum?\nWORDS: -',
  '私は私の兄と話しました。': 'CHECK: unnatural\nFIXED: 兄と話しました。\nWHY: Japanese leaves out 私は and 私の when it is clear who is meant.\nTRANSLATION: I talked with my older brother.\nWORDS: -',
};

/**
 * Stands in for the AI services: answers in the real streaming format and keeps every request for the tests to check.
 * The address of each service comes first in the path. Anthropic is here, and the others are in services.mjs.
 * Each group of tests has its own key, so groups can run at the same time.
 */
export async function fakeServices(words = {}) {
  const accounts = new Map();
  const account = (key) => {
    if (!accounts.has(key)) accounts.set(key, { requests: [], state: { delay: 15, fail: null } });
    return accounts.get(key);
  };
  const reply = (body) => {
    const last = body.messages.at(-1).content;
    if (body.system.startsWith('You prepare text')) return words[last] ?? 'I do not know this text.';
    if (body.system.startsWith('You are a patient') && last.includes('行く')) return 'Yes. ジムに行く fits a single visit: 今日ジムに行く, "I\'m going to the gym today".';
    if (body.system.startsWith('You are a patient')) return `Good question. ジムに通う already means you go often, so 毎日 is optional. \u{1F600}`;
    if (last.includes('PICK')) return 'PICK: 1.2\nMEANING: to go somewhere regularly, as part of your routine\nINSIGHT: ジムに行く is just going to the gym. ジムに通う means you\'re a regular. The place takes に. \u{1F4AA}\nWATCH: 通って can also be read とおって, from 通る "to pass through". ジムに tells you it\'s かよって.\nEXAMPLE: -\nENGLISH: -';
    if (last.includes('CHECK')) return CHECKS[last.match(/<selected>(.*)<\/selected>/)[1]] ?? 'CHECK: right\nFIXED: -\nWHY: -\nTRANSLATION: This is what it says.\nWORDS: -';
    if (last.includes('TRANSLATION')) return 'TRANSLATION: Next year, I\'d like to move with a friend and try running a new cafe.\nWORDS: 6=to run';
    return 'INSIGHT: A word for the feeling itself.\nWATCH: -\nEXAMPLE: これは例文です。\nENGLISH: This is an example sentence.';
  };
  const others = otherServices({ accounts, account, reply });
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(200, cors).end(); return; }
    if (!req.url.startsWith('/api.anthropic.com/')) return others.answer(req, res, raw);
    const body = raw ? JSON.parse(raw) : null;
    const key = req.headers.authorization?.replace('Bearer ', '') ?? req.headers['x-api-key'] ?? '';
    const json = (status, value) => res.writeHead(status, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (!accounts.has(key)) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const { requests, state } = account(key);
    if (req.url.startsWith('/api.anthropic.com/v1/models')) return json(200, { data: ['Claude Opus 5.6', 'Claude Haiku 5.5'].map((name) => ({ id: name.toLowerCase().replace(/[ .]/g, '-'), type: 'model', display_name: name, created_at: '2026-01-01T00:00:00Z' })), has_more: false, first_id: null, last_id: null });
    requests.push({ headers: req.headers, body });
    if (state.fail) return json(state.fail.status, { type: 'error', error: { type: 'api_error', message: state.fail.message } });
    res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'abc' } });
    send('content_block_stop', { index: 0 });
    send('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
    for (const piece of reply(body).match(/[\s\S]{1,14}/gu)) {
      if (res.destroyed) return;
      send('content_block_delta', { index: 1, delta: { type: 'text_delta', text: piece } });
      await new Promise((r) => setTimeout(r, state.delay));
    }
    send('content_block_stop', { index: 1 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } });
    send('message_stop', {});
    res.end();
  });
  return { url: await listen(server), account, reply, signIns: others.signIns, close: () => server.close() };
}

const NOTES = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Notes</title>
<style>body{font:18px/1.9 sans-serif;max-width:700px;margin:40px auto;padding:0 24px;color:#222} div{color:#222} p{letter-spacing:.01em}</style>
<h2>Study notes</h2>
<ol><li>てみる：　て form ＋ みる<ol><li id="s1">来年、友達と引っ越して、新しいカフェをしてみたいです</li></ol></li></ol>
<ul><li>ジムに行く<ul><li>To go to a gym<ul><li>ジムに行ってみたいです</li></ul></li></ul></li>
<li>に + 通（かよ）う<ul><li>To commute, go somewhere routinely<ul><li id="s2">ジムに通ってみたいです</li></ul></li></ul></li></ul>
<p id="s3">友達の家の近くに引っ越してから、友達と一緒に料理のクラスに行ってみたい。</p>
<p id="ruby">昨日<ruby>図書館<rp>(</rp><rt>としょかん</rt><rp>)</rp></ruby>で<ruby>勉強<rt>べんきょう</rt></ruby>しました。とても静かでした。</p>
<p id="long">${'日本語の勉強は楽しいですが、漢字を覚えるのは大変です。'.repeat(5)}</p>
<p id="english">This paragraph has no Japanese in it.</p>
<div contenteditable="true" id="edit">ここに書いてください。</div>
<script>window.keys=[];document.addEventListener('keydown',e=>window.keys.push(e.key));</script></html>`;
const HOSTILE = `<!doctype html><html><meta charset="utf-8"><style>*{color:red!important;font-size:40px!important;display:block!important;background:lime!important;transform:none} shisho-card{display:none!important}</style><p id="t">引っ越します</p></html>`;

export const DOCS_TEXT = 'ジムに通ってみたい。';
/**
 * Works like Google Docs where it matters here: text on a canvas, its own selection and caret, typing in a hidden frame, and text handed over on copy.
 * What the keys do and what a copy holds was looked up on the real page. How it takes a paste is what other people report.
 * `write(text)` puts another text in it, where ▣ is a picture. Set ignoreKeys, ignoreCopy, ignorePaste, losePaste or readOnly for a Docs that has stopped doing that, and slowPaste to a number of milliseconds.
 */
export const DOCS = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Docs</title><style>body{margin:0} #docs-menubar div{display:inline-block} .kix-cursor{position:absolute;pointer-events:none} .kix-cursor-caret{height:17.6px;border-left:2px solid #000}</style>
<div style="height:75px"><div id="docs-menubar"><div id="docs-file-menu">File</div> <div id="docs-insert-menu">Insert</div> <div id="docs-format-menu">Format</div></div></div>
<div class="kix-appview-editor" style="height:700px;overflow:auto"><div class="kix-page-paginated"><canvas class="kix-canvas-tile-content" width="816" height="1056" style="margin-left:142px"></canvas></div></div>
<div class="kix-cursor"><div class="kix-cursor-caret"></div><div class="kix-cursor-name">Somebody else</div></div>
<div class="kix-cursor docs-text-ui-cursor-blink"><div class="kix-cursor-caret"></div></div>
<iframe class="docs-texteventtarget-iframe" src="about:blank" style="position:absolute;top:-10000px"></iframe>
<script>
  const left = 97, size = 14.67, line = 106, row = 24;
  const canvas = document.querySelector('canvas'), pen = canvas.getContext('2d');
  const keyboard = document.querySelector('iframe').contentDocument;
  keyboard.body.innerHTML = '<div contenteditable="true"></div>';
  window.keys = []; window.pastes = [];
  keyboard.addEventListener('keydown', (e) => window.keys.push(e.key));
  /** Every letter with its look. A line break ends a paragraph. */
  let letters = [], list = true, from = 0, to = 0, down = false, past = [];
  const words = () => letters.map((l) => l.c).join('');
  const clamp = (n) => Math.max(0, Math.min(letters.length, n));
  const low = () => Math.min(from, to), high = () => Math.max(from, to);
  const place = (n) => { const lines = words().slice(0, n).split('\\n'); return [left + lines.at(-1).length * size, line + (lines.length - 1) * row]; };
  const draw = () => {
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, 816, 1056); pen.font = size + 'px sans-serif';
    letters.forEach(({ c }, n) => { const [x, y] = place(n); if (n >= low() && n < high()) { pen.fillStyle = '#a8c7fa'; pen.fillRect(x, y - 10, size, 20); } pen.fillStyle = '#000'; pen.fillText(c, x, y + 5); });
    for (const id of ['docs-insert-menu', 'docs-format-menu']) document.getElementById(id).style.display = window.readOnly ? 'none' : '';
    const box = canvas.getBoundingClientRect(), [x, y] = place(to), own = document.querySelector('.docs-text-ui-cursor-blink');
    own.style.cssText = window.readOnly || from !== to ? 'display:none' : 'left:' + (box.left + x) + 'px;top:' + (box.top + y - 9) + 'px';
  };
  window.write = (text, { caret = text.length, looks = '', asList = false } = {}) => { letters = [...text].map((c, n) => ({ c, look: looks[n] ?? ' ' })); list = asList; from = to = caret; past = []; draw(); };
  window.state = () => ({ text: words(), looks: letters.map((l) => l.look).join(''), from, to });
  window.select = (a, b) => { from = a; to = b; draw(); };
  const at = (e, round) => {
    const box = canvas.getBoundingClientRect(), lines = words().split('\\n'), n = Math.max(0, Math.min(lines.length - 1, Math.round((e.clientY - box.top - line) / row)));
    if (Math.abs(e.clientY - box.top - line - n * row) > 20) return letters.length;
    return lines.slice(0, n).join('\\n').length + (n ? 1 : 0) + Math.max(0, Math.min(lines[n].length, round((e.clientX - box.left - left) / size)));
  };
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.kix-appview-editor')) return;
    e.preventDefault(); keyboard.body.firstChild.focus(); down = true;
    from = to = at(e, Math.round);
    if (e.detail === 2) { from = at(e, Math.floor); to = from + 1; down = false; }
    draw();
  });
  document.addEventListener('mousemove', (e) => { if (down) { to = at(e, Math.round); draw(); } });
  document.addEventListener('mouseup', () => { down = false; });

  const isMac = /Mac/.test(navigator.userAgent);
  // From the start of a paragraph the way up is the whole paragraph before it, and from its end the way down is the whole next one.
  const up = (n) => (n > 1 ? words().lastIndexOf('\\n', n - 2) + 1 : 0);
  const under = (n) => { const end = words().indexOf('\\n', words()[n] === '\\n' ? n + 1 : n); return end < 0 ? letters.length : end; };
  const put = (text) => { past.push([letters, from, to]); const look = letters[low()]?.look ?? letters[low() - 1]?.look ?? ' '; letters = [...letters.slice(0, low()), ...[...text].map((c) => ({ c, look })), ...letters.slice(high())]; from = to = low() + text.length; draw(); };
  keyboard.addEventListener('keydown', (e) => {
    if (window.ignoreKeys && !e.isTrusted) return;
    const step = { 37: -1, 39: 1 }[e.keyCode], jump = { 38: up, 40: under }[e.keyCode];
    const paragraph = e.shiftKey && !e.metaKey && (isMac ? e.altKey && !e.ctrlKey : e.ctrlKey && !e.altKey);
    if (step && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.shiftKey) to = clamp(to + step); else from = to = from === to ? clamp(to + step) : step < 0 ? low() : high();
    } else if (jump && paragraph) to = jump(to);
    else if (e.keyCode === 90 && (isMac ? e.metaKey : e.ctrlKey) && past.length) [letters, from, to] = past.pop();
    else return;
    e.preventDefault(); draw();
  });
  keyboard.addEventListener('beforeinput', (e) => { if (window.readOnly) return; const text = e.inputType === 'insertParagraph' ? '\\n' : e.data; if (text) { e.preventDefault(); put(text); } });
  keyboard.addEventListener('copy', (e) => {
    const text = words().slice(low(), high());
    if (!text || window.ignoreCopy) return;
    e.preventDefault();
    const spans = (n, part) => { let html = '', look; for (const { c, look: l } of letters.slice(n, n + part.length)) { if (l !== look) html += (look === undefined ? '' : '</span>') + '<span style="font-weight:' + (l === 'b' ? 700 : 400) + '">'; look = l; html += c; } return html + (part ? '</span>' : ''); };
    // The end of a paragraph by itself is copied as a space. Together with text, the last line always gets an end too.
    const many = text.includes('\\n'), parts = text.replace(/\\n$/, '').split('\\n');
    let n = low();
    const blocks = parts.map((part) => { const inside = spans(n, part); n += part.length + 1; return !part ? '<br />' : list ? '<li><p>' + inside + '</p></li>' : many ? '<p dir="ltr">' + inside + '</p>' : inside; }).join('');
    const hand = (type, value, picture) => e.clipboardData.setData(type, value.replaceAll('\u25A3', picture));
    hand('text/plain', text === '\\n' ? ' ' : parts.map((part) => (list && part ? '* ' : '') + part).join('\\n') + (many ? '\\n' : ''), '');
    hand('text/html', '<meta charset="utf-8"><b id="docs-internal-guid-1">' + (text === '\\n' ? '<span>&nbsp;</span>' : list ? '<ul>' + blocks + '</ul>' : blocks) + '</b>' + (many && text !== '\\n' ? '<br class="Apple-interchange-newline">' : ''), '<img alt="">');
  });
  keyboard.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text/plain');
    window.pastes.push({ text, real: e.isTrusted });
    if (window.readOnly || (window.ignorePaste && !e.isTrusted)) return;
    e.preventDefault();
    const arrive = () => put(window.losePaste ? '' : text);
    if (window.slowPaste) setTimeout(arrive, window.slowPaste); else arrive();
  });
  write('${DOCS_TEXT}', { caret: 0, asList: true });
</script></html>`;

export async function site() {
  const pdf = { data: null };
  const pictures = new Map();
  const pages = { '/notes': NOTES, '/hostile': HOSTILE, '/chinese': '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><p id="t">我们明年搬家</p></html>', '/frame': '<!doctype html><meta charset="utf-8"><iframe src="/notes" width="900" height="700"></iframe>' };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/notes.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(pdf.data);
    if (pictures.has(pathname)) return res.writeHead(200, { 'content-type': 'image/png' }).end(pictures.get(pathname));
    if (pages[pathname]) return res.writeHead(200, { 'content-type': 'text/html' }).end(pages[pathname]);
    res.writeHead(404).end();
  });
  return { url: await listen(server), pdf, pictures, pages, close: () => server.close() };
}
