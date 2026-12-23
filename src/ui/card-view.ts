import { USAGE_PAGE, type Fix, type PortReply, type PortRequest, type Request } from '../messages';
import { correctedParts, type Candidate, type Card, type ChatTurn, type Explanation, type LookupReply, type PhraseCard, type Query, type Replace, type WordCard } from '../types';
import { h, mixed } from './dom';
import { SentenceLine } from './sentence-line';
import { Speaker, beside, hush, spoken, wakeVoices } from './voice';

interface Options {
  /** Wait this long before asking the AI, in case the selection is still changing. */
  settle: number;
  onClose?: () => void;
  /** The text in kana as the page has it, when the card is about its normal spelling. */
  printed?: string;
  /** Puts a correction in the learner's own text. */
  replace?: Replace;
  /** They pressed the key to have this checked, so nothing has to be confirmed or waited for. */
  asked?: boolean;
}

const SHORT_SENSE = 2;

/** One explanation card. The dictionary's part is drawn at once, and the AI's part is filled in as it arrives. */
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
  /** Why nothing was heard. */
  private readonly silence = h('p', { class: 'status' });
  private readonly onSilence = (problem: string) => this.silence.replaceChildren(problem);
  /** The card is redrawn while the AI writes, and a button that is in use has to stay the same one. */
  private readonly speakers = new Map<string, Speaker>();
  private readonly sentence = new SentenceLine(this.onSilence);
  /** For a sentence that is right, but that people say in another way. */
  private readonly usual = new SentenceLine(this.onSilence);
  /** What came of putting the correction in their text. */
  private readonly outcome = h('span', {});

  constructor(private readonly query: Query, private readonly reply: LookupReply, private readonly options: Options) {
    this.explanation = reply.explanation ?? {};
    this.status.setAttribute('role', 'status');
    this.silence.setAttribute('role', 'status');
    this.element.append(this.header(), this.silence, this.body, this.status, this.chatBox);
    wakeVoices();
    this.drawChat();
    const isPhrase = reply.card.kind === 'phrase';
    if (reply.mode === 'auto' || (reply.mode === 'ask' && options.asked)) this.begin(options.asked ? 0 : options.settle);
    else if (reply.mode === 'ask') this.status.replaceChildren(button(!isPhrase ? 'Explain this' : query.mine ? 'Check this text' : 'Translate this text', () => this.begin(0)));
    else if (reply.mode === 'no-ai') this.status.replaceChildren(`${this.connect} for ${isPhrase ? 'a translation' : 'a full explanation'} and questions. `, fixButton('settings'));
    this.draw();
  }

  destroy() {
    hush();
    clearTimeout(this.timer);
    this.port?.disconnect();
    this.element.remove();
  }

  /** Whether closing now would throw away a question or a conversation. */
  get chatting(): boolean { return this.asked || this.input.value.trim() !== ''; }

  private get card(): Card { return this.reply.card; }
  private get connect() { return this.reply.signedOut ? 'Sign in to ChatGPT again' : 'Connect an AI'; }

  // The AI's part

  private begin(delay: number) {
    this.waiting = true;
    this.status.replaceChildren(this.card.kind === 'phrase' ? (this.query.mine ? 'Checking' : 'Translating')
      : this.card.kind === 'word' && this.card.gap === 'no-example' ? 'Adding an example'
        : this.query.alone ? 'Finding the likely meaning' : 'Reading the sentence');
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

  private fail({ message, fix }: { message: string; fix?: Fix }) {
    this.explanation = {};
    this.settle(`${message} `, fix ? fixButton(fix) : button('Try again', () => this.begin(0)));
    this.draw();
  }

  /** The background worker can be stopped at any time, which closes the port without an answer. */
  private open(name: 'explain' | 'chat', request: PortRequest, onReply: (message: PortReply) => void): chrome.runtime.Port {
    let finished = false;
    const lost = () => { if (!finished) onReply({ type: 'error', message: 'The connection was lost.' }); finished = true; };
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

  private speaker(place: string, text: string): Speaker {
    const speaker = this.speakers.get(place) ?? new Speaker(this.onSilence);
    this.speakers.set(place, speaker);
    speaker.text = text;
    return speaker;
  }

  private header(): HTMLElement {
    const { card } = this;
    const word = h('span', { class: 'headword', lang: 'ja' }, this.options.printed ?? card.text);
    const reading = h('span', { class: 'reading', lang: 'ja' });
    const { onClose } = this.options;
    const close = onClose && h('button', { class: 'close', type: 'button', title: 'Close', onclick: onClose });
    close?.setAttribute('aria-label', 'Close');
    return h('header', { class: card.kind === 'phrase' ? 'passage' : '' }, h('div', { class: 'title' }, ...(card.kind === 'phrase' ? [this.sentence.line] : [word, reading, card.kind === 'word' ? this.speaker('word', card.text).button : null])), close);
  }

  private draw() {
    const { card } = this;
    const { printed } = this.options;
    if (card.kind === 'phrase') { this.body.replaceChildren(...this.phraseRows(card).filter((r) => r !== null)); return; }
    const reading = this.element.querySelector('.reading')!;
    reading.textContent = card.kind === 'word' && printed ? card.text : this.candidate && this.candidate.reading !== card.text ? this.candidate.reading : '';
    if (this.candidate) this.speaker('word', spoken(card.text, this.candidate, this.candidate.pos === 'Particle'));
    const open = new Set([...this.body.querySelectorAll<HTMLElement>('[data-open]')].map((e) => e.dataset.open));
    const rows = card.kind === 'word' ? this.wordRows(card) : this.kanjiRows();
    this.body.replaceChildren(...rows.filter((r) => r !== null));
    // Redrawing while the AI writes must not close what was opened.
    for (const b of this.body.querySelectorAll<HTMLButtonElement>('button[data-reveal]')) if (open.has(b.dataset.reveal)) b.click();
  }

  private wordRows(card: WordCard): (Node | null)[] {
    const c = this.candidate!;
    const { pick, meaning, insight, watch } = this.explanation;
    const explained = this.waiting || Boolean(insight || meaning);
    const chosen = c.senses[pick?.[1] ?? 0];
    const inContext = card.gap === 'ambiguous' || card.gap === 'many-meanings';
    // Until the AI has picked a meaning, any example might be for the wrong one.
    const example: [string, string] | undefined = this.waiting && inContext && !pick ? undefined
      : chosen.example ?? (this.explanation.example ? [this.explanation.example, this.explanation.exampleEnglish ?? '']
        : this.waiting ? undefined : c.senses.find((s) => s.example)?.example);
    const plain = !explained && c.senses.length > 1 && c.senses.length <= 3;
    const others = c.senses.filter((s) => s !== chosen);
    return [
      h('p', { class: 'kind' }, ...mixed(kindLine(c))),
      plain ? h('div', { class: 'row' }, h('b', {}, 'Meaning:'), h('ol', {}, ...c.senses.map((s) => h('li', {}, brief(s.gloss)))))
        : meaning ? row(this.query.alone ? 'Likely meaning:' : 'Meaning here:', ...mixed(meaning))
          : row('Meaning:', c.senses.length > 1 ? brief(chosen.gloss) : chosen.gloss),
      insight ? row('Key insight:', ...mixed(insight)) : null,
      watch ? row('Watch out:', ...mixed(watch)) : null,
      !explained && card.kanji.length ? row('Kanji:', ...card.kanji.flatMap((k, n) => [n ? ' + ' : '', h('span', { lang: 'ja' }, k.char), ` ${k.meanings.slice(0, 2).join(', ')}`])) : null,
      example ? h('p', { class: 'row example' }, h('b', {}, 'Example:'), ' ', h('span', { lang: 'ja' }, ...beside(example[0], this.speaker('example', example[0])))) : null,
      h('div', { class: 'reveals' },
        example?.[1] ? reveal('Show English', 'english', () => h('p', {}, example[1])) : null,
        !plain && others.length ? reveal(`${others.length} other ${others.length === 1 ? 'meaning' : 'meanings'}`, 'others',
          () => h('ol', {}, ...others.map((s) => h('li', {}, brief(s.gloss))))) : null),
      this.query.alone && inContext ? h('p', { class: 'status' }, 'Select the whole phrase to see what it means there.') : null,
    ];
  }

  private phraseRows(card: PhraseCard): (Node | null)[] {
    const { check, fixed, fixedParts = [], why, translation, words } = this.explanation;
    const wrong = check === 'wrong' && fixed;
    const own = { text: this.options.printed ?? card.text, spelled: card.text, parts: correctedParts(card.parts, words) };
    this.sentence.show(wrong ? { text: fixed, parts: fixedParts, original: card.text } : own);
    if (fixed && !wrong) this.usual.show({ text: fixed, parts: fixedParts, original: card.text, onlyNew: true });
    return [
      this.sentence.box,
      translation ? h('p', { class: 'translation' }, ...mixed(translation)) : null,
      check === 'right' ? h('p', { class: 'fine' }, 'Nothing to fix') : null,
      fixed && !wrong ? h('div', { class: 'usual' }, h('p', { class: 'fine' }, 'Correct, but people usually say:'), this.usual.line, this.usual.box) : null,
      why ? h('p', { class: 'row' }, ...mixed(why)) : null,
      fixed && !this.waiting ? h('p', { class: 'actions' }, this.outcome.hasChildNodes() ? this.outcome : this.replacer(fixed)) : null,
    ];
  }

  private replacer(fixed: string): HTMLElement {
    const { replace } = this.options;
    const paste = /Mac/.test(navigator.platform) ? 'Cmd+V' : 'Ctrl+V';
    const copy = () => navigator.clipboard.writeText(fixed).then(() => 'copied' as const, () => 'failed' as const);
    return button(replace ? 'Replace in my text' : 'Copy', () => void (replace ? replace(fixed).catch(copy) : copy()).then((result) => {
      this.outcome.replaceChildren({ replaced: 'Replaced', ready: `Copied. Press ${paste} to put it in.`, copied: 'Copied', failed: 'That did not work. Copy it from above.' }[result]);
      this.draw();
    }));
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
        h('div', { class: 'parts' }, ...words.map(([word, reading, gloss, twoWays]) => h('div', { class: 'part' },
          h('span', { class: 'part-text', lang: 'ja', title: reading }, word), h('span', {}, gloss), this.speaker(word, twoWays ? reading : word).button)))) : null,
    ];
  }

  // Chat

  /** The question box is there from the start, but never takes the focus by itself: the page may still need the keyboard. */
  private drawChat() {
    if (!this.reply.canChat) {
      // One line about it is enough.
      if (this.reply.mode !== 'no-ai') this.chatBox.append(h('p', { class: 'status' }, `${this.connect} to ask questions. `, fixButton('settings')));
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
          problem.replaceChildren(`${message.message} `, ...(message.fix ? [fixButton(message.fix)] : []));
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
const button = (label: string, onclick: () => void) => h('button', { type: 'button', class: 'link', onclick }, label);
const fixButton = (fix: Fix) => (fix === 'usage' ? h('a', { class: 'link', href: USAGE_PAGE, target: '_blank', rel: 'noreferrer' }, 'Manage usage')
  : button('Open settings', () => void chrome.runtime.sendMessage<Request>({ to: 'background', type: 'open-settings' })));
const turnRow = (turn: ChatTurn) => h('p', { class: `turn ${turn.role}` }, ...mixed(turn.text));
/** Dictionary meanings list near-synonyms. Two are enough when there are several meanings to compare. */
const brief = (gloss: string) => gloss.split('; ').slice(0, SHORT_SENSE).join('; ');

function kindLine(c: Candidate): string {
  if (c.form) return `${c.pos}, ${c.form} of ${c.lemma}${c.lemma === c.lemmaReading ? '' : ` (${c.lemmaReading})`}`;
  return c.pos;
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
