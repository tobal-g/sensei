import http from 'node:http';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

/**
 * Stands in for Anthropic: answers in the real streaming format and keeps every request for the tests to check.
 * Each group of tests has its own key, so groups can run at the same time.
 */
export async function fakeAnthropic() {
  const accounts = new Map();
  const account = (key) => {
    if (!accounts.has(key)) accounts.set(key, { requests: [], state: { delay: 15, fail: null } });
    return accounts.get(key);
  };
  const reply = (body) => {
    const last = body.messages.at(-1).content;
    if (body.system.startsWith('You are a patient') && last.includes('行く')) return 'Yes. ジムに行く fits a single visit: 今日ジムに行く, "I\'m going to the gym today".';
    if (body.system.startsWith('You are a patient')) return `Good question. ジムに通う already means you go often, so 毎日 is optional. \u{1F600}`;
    if (last.includes('PICK')) return 'PICK: 1.2\nMEANING: to go somewhere regularly, as part of your routine\nINSIGHT: ジムに行く is just going to the gym. ジムに通う means you\'re a regular. The place takes に. \u{1F4AA}\nWATCH: 通って can also be read とおって, from 通る "to pass through". ジムに tells you it\'s かよって.\nEXAMPLE: -\nENGLISH: -';
    if (last.includes('TRANSLATION')) return 'INSIGHT: 〜てみる means doing something to see how it goes. Add たい and you get "I\'d like to try".\nWATCH: カフェをする means running a cafe as a business. To visit one, say カフェに行ってみたい.\nEXAMPLE: この本を読んでみたいです。\nENGLISH: I\'d like to try reading this book.\nTRANSLATION: Next year, I\'d like to move with a friend and try running a new cafe.';
    return 'INSIGHT: A word for the feeling itself.\nWATCH: -\nEXAMPLE: これは例文です。\nENGLISH: This is an example sentence.';
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (req.method === 'OPTIONS') { res.writeHead(200, cors).end(); return; }
    const body = raw ? JSON.parse(raw) : null;
    const key = req.headers.authorization?.replace('Bearer ', '') ?? req.headers['x-api-key'] ?? '';
    const json = (status, value) => res.writeHead(status, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (!accounts.has(key)) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const { requests, state } = account(key);
    if (req.url.startsWith('/v1/models/')) return json(200, { id: 'claude-haiku-5-5', type: 'model', display_name: 'Claude Haiku 5.5', created_at: '2026-01-01T00:00:00Z' });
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
  return { url: await listen(server), account, close: () => server.close() };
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
const HOSTILE = `<!doctype html><html><meta charset="utf-8"><style>*{color:red!important;font-size:40px!important;display:block!important;background:lime!important;transform:none} sensei-card{display:none!important}</style><p id="t">引っ越します</p></html>`;

export async function site() {
  const pdf = { data: null };
  const pages = { '/notes': NOTES, '/hostile': HOSTILE, '/chinese': '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><p id="t">我们明年搬家</p></html>', '/frame': '<!doctype html><meta charset="utf-8"><iframe src="/notes" width="900" height="700"></iframe>' };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/notes.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(pdf.data);
    if (pages[pathname]) return res.writeHead(200, { 'content-type': 'text/html' }).end(pages[pathname]);
    res.writeHead(404).end();
  });
  return { url: await listen(server), pdf, close: () => server.close() };
}
