import type { PageRequest, Request, ScanEvent, ScanReply, ScanRequest } from '../messages';
import type { Piece } from '../spelling';
import type { Box, LookupReply, Query } from '../types';
import type { Spot } from './lookup-on-select';
import { Passage, type Range } from './passage';
import { watchKey, watchPage } from './scan-key';
import { ScanOverlay } from './scan-overlay';

/** What the scanner needs from the part that shows cards. */
export interface Cards {
  readonly isOpen: boolean;
  isOurs(event: Event): boolean;
  close(): void;
  open(query: Query, spot: (reply: LookupReply) => Spot): Promise<LookupReply | null>;
  /** Called every time the card closes. */
  onClose?: () => void;
}

/** When to look again after the page may have changed: soon, and once more after a page has finished turning. */
const LOOK_AGAIN = [200, 1200];
/** Resting on a kana sentence this long fetches its words, so they are ready by the time of the click. */
const REST = 120;
/** A click does not wait longer than this for the words. The plain dictionary is used then. */
const PATIENCE = 2500;
const KEY = /Mac/.test(navigator.platform) ? 'Option' : 'Alt';

const connected = () => Boolean(chrome.runtime?.id);
const toBackground = <T>(message: Request) => chrome.runtime.sendMessage<Request, T>(message).catch(() => null);

/** Reads text in pictures while a key is held, or from one tap of it to the next. */
export function readPictures(cards: Cards) {
  if (window.top !== window) { reportToPage(); return; }

  let mode: 'off' | 'held' | 'on' = 'off';
  let overlay: ScanOverlay | undefined;
  let port: chrome.runtime.Port | undefined;
  let stopWatching: (() => void) | undefined;
  let checks: number[] = [];
  /** The page changed while a card was open. A picture taken now would have the card in it. */
  let stale = false;
  let moved = false;
  let latest = 0;
  let resting: number | undefined;
  const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  const spellings = new Map<string, Promise<Piece[] | null>>();

  const isOurs = (event: Event) => cards.isOurs(event) || (overlay !== undefined && event.composedPath().includes(overlay.host));
  const post = (to: chrome.runtime.Port, request: ScanRequest) => { try { to.postMessage(request); } catch { /* It closed a moment ago. */ } };

  function start(next: 'held' | 'on') {
    mode = next;
    const covered = cards.isOpen;
    cards.close();
    overlay = new ScanOverlay(choose, point);
    stopWatching = watchPage((event) => on(event), isOurs);
    void toBackground({ to: 'background', type: 'scan-state', on: true });
    void scan(false, covered);
  }

  function stop() {
    if (mode === 'off') return;
    mode = 'off';
    latest++;
    checks.forEach(clearTimeout);
    clearTimeout(resting);
    stopWatching?.();
    port?.disconnect();
    overlay?.remove();
    port = overlay = undefined;
    stale = moved = false;
    if (connected()) void toBackground({ to: 'background', type: 'scan-state', on: false });
  }

  function on(event: ScanEvent) {
    if (!connected()) { stop(); return; }
    if (event === 'hold') { if (mode === 'off') start('held'); }
    else if (event === 'release') { if (mode === 'held') stop(); }
    else if (event === 'tap') {
      if (mode === 'on') stop();
      else if (mode === 'held') { mode = 'on'; hint(); }
      else start('on');
    } else if (event === 'stop') stop();
    else if (mode !== 'off') {
      if (event === 'moved') { moved = true; overlay?.clear(); }
      checks.forEach(clearTimeout);
      checks = LOOK_AGAIN.map((wait) => window.setTimeout(look, wait));
    }
  }

  function look() {
    if (mode === 'off') return;
    if (cards.isOpen) { stale = true; return; }
    stale = false;
    void scan(!moved, true);
  }
  cards.onClose = () => { overlay?.choose(null); if (stale) look(); };

  const hint = () => { if (mode === 'on') overlay?.say(`Click or select text in the pictures. Press ${KEY} or Esc to stop.`); };

  async function scan(onlyIfChanged: boolean, drawn: boolean) {
    const current = overlay;
    if (!current) return;
    if (drawn) await current.hide();
    if (overlay !== current) return;
    const next = chrome.runtime.connect({ name: 'scan' });
    let finished = false;
    let count = 0;
    const [left, top, width, height] = visible();
    const place = ([l, t, r, b]: Box): Box => [left + l * width, top + t * height, left + r * width, top + b * height];
    next.onMessage.addListener((reply: ScanReply) => {
      if (overlay !== current || (port && port !== next && reply.type !== 'picture' && reply.type !== 'same')) return;
      switch (reply.type) {
        case 'same': finished = true; next.disconnect(); current.show(); break;
        case 'off': finished = true; stop(); break;
        case 'picture':
          port?.disconnect();
          port = next;
          moved = false;
          current.show();
          if (!onlyIfChanged) current.say('Reading', true);
          aim();
          break;
        case 'found': current.clear(); current.expect(reply.boxes.map(place)); break;
        case 'text': {
          const passage = reply.text && new Passage(reply.text.letters.map((l) => ({ ...l, box: place(l.box) })), reply.text.vertical);
          if (passage && ++count === 1) { current.say(''); hint(); }
          current.add(reply.box, passage);
          break;
        }
        case 'done':
          finished = true;
          if (!count) current.say('No Japanese text found here.');
          break;
        case 'error': finished = true; current.show(); current.say(reply.message); break;
      }
    });
    next.onDisconnect.addListener(() => { if (!finished && port === next && overlay === current) current.say(`Reading stopped. Press ${KEY} to try again.`); });
    post(next, { type: 'start', onlyIfChanged });
  }

  /** Tells the reader where to begin. */
  function aim() {
    const [left, top, width, height] = visible();
    if (port) post(port, { type: 'point', x: (pointer.x - left) / width, y: (pointer.y - top) / height });
  }
  let aimed = 0;
  document.addEventListener('pointermove', (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (port && event.timeStamp - aimed > 60) { aimed = event.timeStamp; aim(); }
  }, { capture: true, passive: true });

  function spell(passage: Passage, letters: Range): Promise<Piece[] | null> {
    const sentence = passage.text.slice(...passage.sentence(letters)).trimEnd();
    let asked = spellings.get(sentence);
    if (!asked) {
      asked = toBackground<Piece[]>({ to: 'background', type: 'spell', sentence });
      spellings.set(sentence, asked);
      void asked.then((pieces) => { if (!pieces) spellings.delete(sentence); });
    }
    return asked;
  }

  function point(passage: Passage, letter: number) {
    clearTimeout(resting);
    if (passage.allKana) resting = window.setTimeout(() => void spell(passage, [letter, letter + 1]), REST);
  }

  async function choose(passage: Passage, letters: Range, clicked: boolean) {
    const turn = ++latest;
    const current = overlay;
    let pieces: Piece[] | null = null;
    if (passage.allKana) {
      let said = false;
      const slow = setTimeout(() => { said = true; current?.say('Finding the words', true); }, 400);
      pieces = await Promise.race([spell(passage, letters), new Promise<null>((resolve) => setTimeout(resolve, PATIENCE, null))]);
      clearTimeout(slow);
      if (turn !== latest) return;
      if (said) current?.say('');
    }
    const selected = passage.select(letters, clicked, pieces);
    if (!selected) return;
    let shown = letters;
    await cards.open(selected.query, (reply) => {
      const { range, text } = selected.printed(reply.card);
      shown = range;
      return { rect: rectOf(passage.lines(range)), beside: rectOf(passage.lines()), printed: text === reply.card.text ? undefined : text };
    });
    if (turn === latest && overlay === current && cards.isOpen) current?.choose(passage, shown);
  }

  watchKey(on);
  chrome.runtime.onMessage.addListener((message: PageRequest) => { if (message.to === 'page' && message.type === 'scan-event') on(message.event); });
}

/** Keys pressed inside a frame, such as a manga viewer, never reach the page around it. */
function reportToPage() {
  let stopWatching: (() => void) | undefined;
  const tell = (event: ScanEvent) => { if (connected()) void toBackground({ to: 'background', type: 'scan-event', event }); };
  watchKey((event) => { if (event !== 'stop' || stopWatching) tell(event); });
  chrome.runtime.onMessage.addListener((message: PageRequest) => {
    if (message.to !== 'page' || message.type !== 'scan-state') return;
    stopWatching?.();
    stopWatching = message.on ? watchPage(tell, () => false) : undefined;
  });
}

/** The part of the page in the picture: left, top, width and height. It is smaller than the window after zooming in with two fingers. */
function visible(): Box {
  const view = window.visualViewport;
  const scale = view?.scale ?? 1;
  return [view?.offsetLeft ?? 0, view?.offsetTop ?? 0, innerWidth / scale, innerHeight / scale];
}

const rectOf = (boxes: Box[]) => {
  const [left, top] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
  return new DOMRect(left, top, Math.max(...boxes.map((b) => b[2])) - left, Math.max(...boxes.map((b) => b[3])) - top);
};
