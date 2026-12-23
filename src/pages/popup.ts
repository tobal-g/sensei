import type { PageRequest, Request } from '../messages';
import { readSettings, saveSettings } from '../settings';
import type { LookupReply } from '../types';
import { CardView } from '../ui/card-view';
import css from '../ui/card.css';

const TYPING_PAUSE = 120;
/** Longer than on a page, because half-typed words would each start a request. */
const SETTLE = 1200;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
document.head.append(Object.assign(document.createElement('style'), { textContent: css }));

let view: CardView | undefined;
let latest = 0;
let timer: number | undefined;

async function lookUp() {
  const text = $<HTMLInputElement>('text').value.trim();
  // Typed here, so it may well be their own Japanese.
  const query = { text, sentence: text, offset: 0, mine: true };
  const turn = ++latest;
  const reply = text && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
    ? await chrome.runtime.sendMessage<Request, LookupReply | null>({ to: 'background', type: 'lookup', query }) : null;
  if (turn !== latest) return;
  view?.destroy();
  view = reply ? new CardView(query, reply, { settle: SETTLE }) : undefined;
  if (view) $('card').append(view.element);
}
$('text').addEventListener('input', (event) => {
  if ((event as InputEvent).isComposing) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void lookUp(), TYPING_PAUSE);
});
$('text').addEventListener('compositionend', () => void lookUp());

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = tab?.url ? new URL(tab.url) : null;

if (url && /^https?:$/.test(url.protocol)) {
  const box = $<HTMLInputElement>('site');
  $('host').textContent = url.hostname;
  box.checked = !(await readSettings()).offSites.includes(url.hostname);
  $('site-row').hidden = false;
  box.addEventListener('change', async () => {
    const others = (await readSettings()).offSites.filter((s) => s !== url.hostname);
    await saveSettings({ offSites: box.checked ? others : [...others, url.hostname] });
  });
}

// The same as tapping the key, for when the page does not hear the keyboard.
const ownPage = url?.origin === new URL(chrome.runtime.getURL('')).origin;
if (tab?.id !== undefined && url && (/^(https?|file):$/.test(url.protocol) || ownPage)) {
  const { id } = tab;
  $('scan').hidden = (await readSettings()).offSites.includes(url.hostname);
  $('scan-key').textContent = `(${/Mac/.test(navigator.platform) ? 'Option' : 'Alt'} key)`;
  $('scan').addEventListener('click', () => {
    chrome.tabs.sendMessage<PageRequest>(id, { to: 'page', type: 'scan-event', event: 'tap' }, { frameId: 0 })
      .then(() => window.close(), () => { $('scan').textContent = 'Reload the page first, then try again'; });
  });
}

const isPdf = url !== null && /^(https?|file):$/.test(url.protocol) && /\.pdf$/i.test(url.pathname);
if (isPdf) $('pdf').textContent = 'Open this PDF in the reader';
$('pdf').addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') + (isPdf ? `?file=${encodeURIComponent(url.href)}` : '') });
  window.close();
});
$('settings').addEventListener('click', () => { void chrome.runtime.openOptionsPage(); window.close(); });
