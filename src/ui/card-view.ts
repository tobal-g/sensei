import type { PortReply, PortRequest, Request } from '../messages';
import { AUTO_LIMIT, correctedParts, type Candidate, type Card, type ChatTurn, type Explanation, type LookupReply, type Part, type PhraseCard, type Query, type WordCard } from '../types';
import { h, mixed } from './dom';

interface Options {
  /** Wait this long before asking Haiku, in case the selection is still changing. */
  settle: number;
  onClose?: () => void;
  /** The text in kana as the page has it, when the card is about its normal spelling. */
  printed?: string;
}

const SHORT_SENSE = 2;

/** One explanation card. The dictionary's part is drawn at once, and Haiku's part is filled in as it arrives. */
export class CardView {
  readonly element = h('article', { class: 'card', lang: 'en' });
  private readonly body = h('div', { class: 'body' });
  private readonly status = h('p', { class: 'status' });
  private readonly chatBox = h('section', { class: 'chat' });
  private explanation: Explanation;
  private waiting = false;
  private port?: chrome.runtime.Port;
  private timer?: number;
  private readonly input = h('textarea', { rows: 1, placeholder: 'Ask a follow-up question', maxLength: 2000 });
  private asked = false;

  constructor(private readonly query: Query, private readonly reply: LookupReply, private readonly options: Options) {
    this.explanation = reply.explanation ?? {};
    this.status.setAttribute('role', 'status');
    this.element.append(this.header(), this.body, this.status, this.chatBox);
    this.drawChat();
    if (reply.mode === 'auto') this.begin(options.settle);
    else if (reply.mode === 'ask') this.status.replaceChildren(button(reply.card.kind === 'phrase' ? 'Explain this passage' : 'Explain this', () => this.begin(0)));
    else if (reply.mode === 'no-key') this.status.replaceChildren('Add an API key for a full explanation and questions. ', settingsButton());
    this.draw();
  }

  destroy() {
    clearTimeout(this.timer);
    this.port?.disconnect();
    this.element.remove();
  }

  /** Whether closing now would throw away a question or a conversation. */
  get chatting(): boolean { return this.asked || this.input.value.trim() !== ''; }

  private get card(): Card { return this.reply.card; }

  // Haiku's part

  private begin(delay: number) {
    this.waiting = true;
    this.status.replaceChildren(this.card.kind === 'word' && this.card.gap === 'no-example' ? 'Adding an example'
      : this.card.kind === 'word' && this.query.alone ? 'Finding the likely meaning' : 'Reading the sentence');
    this.status.classList.add('working');
    this.timer = window.setTimeout(() => {
      this.port = this.open('explain', { query: this.query }, (message) => {
        if (message.type === 'explanation') {
          this.explanation = message.explanation;
          if (message.done) this.settle();
          this.draw();
        } else if (message.type === 'error') this.fail(message);
      });
    }, delay);
    this.draw();
  }

  private settle(...status: (Node | string)[]) {
    this.waiting = false;
    this.status.classList.remove('working');
    this.status.replaceChildren(...status);
  }

  private fail({ message, settings }: { message: string; settings: boolean }) {
    this.explanation = {};
    this.settle(`${message} `, settings ? settingsButton() : button('Try again', () => this.begin(0)));
    this.draw();
  }

  /** The background worker can be stopped at any time, which closes the port without an answer. */
  private open(name: 'explain' | 'chat', request: PortRequest, onReply: (message: PortReply) => void): chrome.runtime.Port {
    let finished = false;
    const lost = () => { if (!finished) onReply({ type: 'error', message: 'The connection was lost.', settings: false }); finished = true; };
    const port = chrome.runtime.connect({ name });
    port.onMessage.addListener((message: PortReply) => {
      if (finished) return;
      finished = message.type === 'error' || message.done;
      onReply(message);
      if (finished) port.disconnect();
    });
    port.onDisconnect.addListener(lost);
    port.postMessage(request);
    return port;
  }

  // Drawing

  private get candidate(): Candidate | null {
    return this.card.kind === 'word' ? this.card.candidates[this.explanation.pick?.[0] ?? 0] : null;
  }

  private header(): HTMLElement {
    const { card } = this;
    const text = this.options.printed ?? card.text;
    const word = h('span', { class: text.length > 12 ? 'headword long' : 'headword', lang: 'ja' }, text);
    const reading = h('span', { class: 'reading', lang: 'ja' });
    const { onClose } = this.options;
    const close = onClose && h('button', { class: 'close', type: 'button', title: 'Close', onclick: onClose });
    close?.setAttribute('aria-label', 'Close');
    return h('header', {}, h('div', { class: 'title' }, word, reading), close);
  }

  private draw() {
    const { card } = this;
    const reading = this.element.querySelector('.reading')!;
    const { printed } = this.options;
    reading.textContent = card.kind === 'word' && printed ? card.text : this.candidate && this.candidate.reading !== card.text ? this.candidate.reading : '';
    const open = new Set([...this.body.querySelectorAll<HTMLElement>('[data-open]')].map((e) => e.dataset.open));
    const rows = card.kind === 'word' ? this.wordRows(card) : card.kind === 'kanji' ? this.kanjiRows() : this.phraseRows(card);
    this.body.replaceChildren(...rows.filter((r) => r !== null));
    // Redrawing while Haiku writes must not close what was opened.
    for (const b of this.body.querySelectorAll<HTMLButtonElement>('button[data-reveal]')) if (open.has(b.dataset.reveal)) b.click();
  }

  private wordRows(card: WordCard): (Node | null)[] {
    const c = this.candidate!;
    const { pick, meaning, insight, watch } = this.explanation;
    const usesHaiku = this.waiting || Boolean(insight || meaning);
    const chosen = c.senses[pick?.[1] ?? 0];
    const inContext = card.gap === 'ambiguous' || card.gap === 'many-meanings';
    // Until Haiku has picked a meaning, any example might be for the wrong one.
    const example: [string, string] | undefined = this.waiting && inContext && !pick ? undefined
      : chosen.example ?? (this.explanation.example ? [this.explanation.example, this.explanation.exampleEnglish ?? '']
        : this.waiting ? undefined : c.senses.find((s) => s.example)?.example);
    const plain = !usesHaiku && c.senses.length > 1 && c.senses.length <= 3;
    const others = c.senses.filter((s) => s !== chosen);
    return [
      h('p', { class: 'kind' }, ...mixed(kindLine(c))),
      plain ? h('div', { class: 'row' }, h('b', {}, 'Meaning:'), h('ol', {}, ...c.senses.map((s) => h('li', {}, brief(s.gloss)))))
        : meaning ? row(this.query.alone ? 'Likely meaning:' : 'Meaning here:', ...mixed(meaning))
          : row('Meaning:', c.senses.length > 1 ? brief(chosen.gloss) : chosen.gloss),
      insight ? row('Key insight:', ...mixed(insight)) : null,
      watch ? row('Watch out:', ...mixed(watch)) : null,
      !usesHaiku && card.kanji.length ? row('Kanji:', ...card.kanji.flatMap((k, n) => [n ? ' + ' : '', h('span', { lang: 'ja' }, k.char), ` ${k.meanings.slice(0, 2).join(', ')}`])) : null,
      example ? exampleRow(example) : null,
      h('div', { class: 'reveals' },
        example?.[1] ? reveal('Show English', 'english', () => h('p', {}, example[1])) : null,
        !plain && others.length ? reveal(`${others.length} other ${others.length === 1 ? 'meaning' : 'meanings'}`, 'others',
          () => h('ol', {}, ...others.map((s) => h('li', {}, brief(s.gloss))))) : null),
      this.query.alone && inContext ? h('p', { class: 'status' }, 'Select the whole phrase to see what it means there.') : null,
    ];
  }

  private phraseRows(card: PhraseCard): (Node | null)[] {
    const { insight, watch, example, exampleEnglish, translation } = this.explanation;
    const parts = () => h('div', { class: 'parts' }, ...correctedParts(card.parts, this.explanation.words).map((part) => partRow(part, this.options.printed !== undefined)));
    const long = card.text.length > AUTO_LIMIT;
    return [
      long ? h('div', { class: 'reveals' }, reveal('Show word by word', 'parts', parts))
        : parts(),
      insight ? row('Key insight:', ...mixed(insight)) : null,
      watch ? row('Watch out:', ...mixed(watch)) : null,
      example ? exampleRow([example, exampleEnglish ?? '']) : null,
      h('div', { class: 'reveals' },
        exampleEnglish ? reveal('Show English', 'english', () => h('p', {}, exampleEnglish)) : null,
        translation ? reveal('Show translation', 'translation', () => h('p', {}, translation)) : null),
    ];
  }

  private kanjiRows(): (Node | null)[] {
    if (this.card.kind !== 'kanji') return [];
    const { meanings, on, kun, words } = this.card.kanji;
    const japanese = (text: string) => h('span', { lang: 'ja' }, text);
    // KANJIDIC writes こ.す for a kanji read こ and followed by す.
    const kunText = kun.map((k) => k.replace(/\.(.+)$/, '($1)')).join('、');
    return [
      h('p', { class: 'kind' }, 'Kanji'),
      row('Meaning:', meanings.join(', ')),
      kun.length ? row('On its own:', japanese(kunText)) : null,
      on.length ? row('In compounds:', japanese(on.join('、'))) : null,
      words.length ? h('div', { class: 'row' }, h('b', {}, 'Common words'),
        h('div', { class: 'parts' }, ...words.map(([word, reading, gloss]) => partRow({ text: word, reading, gloss, notes: [] })))) : null,
    ];
  }

  // Chat

  /** The question box is there from the start, but never takes the focus by itself: the page may still need the keyboard. */
  private drawChat() {
    if (!this.reply.canChat) {
      // Without a key, one line about it is enough.
      if (this.reply.mode !== 'no-key') this.chatBox.append(h('p', { class: 'status' }, 'Add an API key to ask questions. ', settingsButton()));
      return;
    }
    const { input } = this;
    const log = h('div', { class: 'log' }, ...this.reply.chat.map(turnRow));
    log.setAttribute('role', 'log');
    const problem = h('p', { class: 'status' });
    input.setAttribute('aria-label', 'Follow-up question');
    const send = h('button', { type: 'submit', class: 'send' }, 'Send');
    const form = h('form', {}, input, send);
    const grow = () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`; };
    input.addEventListener('input', grow);
    input.addEventListener('keydown', (event) => {
      // Enter also confirms a word in a Japanese keyboard, and that must not send the message.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const question = input.value.trim();
      if (!question || send.disabled) return;
      send.disabled = true;
      this.asked = true;
      input.focus({ preventScroll: true });
      problem.replaceChildren();
      const asked = turnRow({ role: 'user', text: question });
      const answer = turnRow({ role: 'assistant', text: '' });
      answer.classList.add('working');
      log.append(asked, answer);
      input.value = '';
      grow();
      answer.scrollIntoView({ block: 'nearest' });
      this.open('chat', { query: this.query, question }, (message) => {
        if (message.type === 'error') {
          // Put the question back so it can be sent again.
          asked.remove();
          answer.remove();
          if (!input.value) input.value = question;
          grow();
          problem.replaceChildren(`${message.message} `, ...(message.settings ? [settingsButton()] : []));
        } else if (message.type === 'chat') {
          answer.replaceChildren(...mixed(message.text));
          answer.classList.toggle('working', !message.done);
          answer.scrollIntoView({ block: 'nearest' });
        }
        if (message.type === 'error' || message.done) send.disabled = false;
      });
    });
    this.chatBox.append(log, h('div', { class: 'ask' }, problem, form));
  }
}

const row = (label: string, ...content: (Node | string)[]) => h('p', { class: 'row' }, h('b', {}, label), ' ', ...content);
const exampleRow = ([japanese]: [string, string]) => h('p', { class: 'row example' }, h('b', {}, 'Example:'), ' ', h('span', { lang: 'ja' }, japanese));
const button = (label: string, onclick: () => void) => h('button', { type: 'button', class: 'link', onclick }, label);
const settingsButton = () => button('Open settings', () => void chrome.runtime.sendMessage<Request>({ to: 'background', type: 'open-settings' }));
const turnRow = (turn: ChatTurn) => h('p', { class: `turn ${turn.role}` }, ...mixed(turn.text));
/** Dictionary meanings list near-synonyms. Two are enough when there are several meanings to compare. */
const brief = (gloss: string) => gloss.split('; ').slice(0, SHORT_SENSE).join('; ');

function kindLine(c: Candidate): string {
  if (c.form) return `${c.pos}, ${c.form} of ${c.lemma}${c.lemma === c.lemmaReading ? '' : ` (${c.lemmaReading})`}`;
  return c.pos;
}

/** With `kana`, the reading comes first and the normal spelling is beside it, for text that was printed in kana. */
function partRow(part: Part, kana = false): HTMLElement {
  const spelled = kana && /\p{Script=Han}/u.test(part.text);
  return h('div', { class: 'part' },
    h('span', { class: 'part-text', lang: 'ja', title: part.reading }, spelled ? `${part.reading} ` : part.text, spelled ? h('span', { class: 'note' }, part.text) : null),
    h('span', {}, part.gloss, part.gloss && part.notes.length ? ' ' : '', part.notes.length ? h('span', { class: 'note' }, ...mixed(`(${part.notes.join('; ')})`)) : null));
}

/** A button that is replaced by what it reveals. */
function reveal(label: string, name: string, content: () => HTMLElement): HTMLElement {
  const b = button(label, () => {
    const shown = content();
    shown.dataset.open = name;
    shown.classList.add('revealed');
    b.replaceWith(shown);
  });
  b.dataset.reveal = name;
  return b;
}
