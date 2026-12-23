// Reads Japanese aloud with a voice of this computer. Chrome has a Japanese voice too, but that one sends the text to Google.
import { withoutEmoji } from '../emoji';
import { h } from './dom';

const JAPANESE = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー、。]';
/** Picture books put spaces between words, and a voice would stop at every one. */
const GAPS = new RegExp(`(?<=${JAPANESE})\\s+(?=${JAPANESE})`, 'gu');
/** Most voices speak a little fast for a learner. */
const RATE = 0.9;
/** A voice that has to be loaded first can take a second or two. */
const PATIENCE = 5000;

const NO_VOICE = 'There is no Japanese voice on this computer. On a Mac, add one in System Settings, under Accessibility.';
const NO_SOUND = 'The voice did not start. Try again.';

/**
 * Apple's good Japanese voices. The better versions that can be downloaded have more behind their name, such as "Kyoko (Enhanced)",
 * in the language of the Mac. The other voices with something in brackets, such as "Eddy (Japanese (Japan))", sound like a robot.
 */
const GOOD = /^(kyoko|o-?ren|hattori|otoya)\b/i;
function rank(name: string): number {
  const more = /[(（]/.test(name);
  if (!GOOD.test(name)) return more ? 0 : 1;
  return !more ? 2 : /pr[eé]m|プレミアム/i.test(name) ? 4 : 3;
}

/** What to say for a word. は and へ by themselves are read as わ and え, but only when they are particles. */
export const spoken = (text: string, { reading, twoWays }: { reading: string; twoWays?: true }, isParticle: boolean): string =>
  (isParticle && text === 'は' ? 'わ' : isParticle && text === 'へ' ? 'え' : twoWays ? reading : text);

type Voice = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>;
export const bestVoice = <V extends Voice>(voices: V[]): V | undefined =>
  voices.filter((v) => v.localService && /^ja([-_]|$)/i.test(v.lang)).sort((a, b) => rank(b.name) - rank(a.name))[0];

/** Chrome only starts to look for voices when it is asked the first time, so a card asks before anyone wants to listen. */
export const wakeVoices = () => void speechSynthesis.getVoices();

async function findVoice(): Promise<SpeechSynthesisVoice | undefined> {
  if (!speechSynthesis.getVoices().length) {
    await new Promise((resolve) => { speechSynthesis.addEventListener('voiceschanged', resolve, { once: true }); setTimeout(resolve, 2000); });
  }
  return bestVoice(speechSynthesis.getVoices());
}

/** Stops what is being said now. */
let stop: (() => void) | undefined;
export const hush = () => stop?.();

/** Says one thing at a time. `onEnd` hears when it is over, and what went wrong if it did. */
function say(text: string, onEnd: (problem?: string) => void) {
  hush();
  let utterance: SpeechSynthesisUtterance | undefined;
  let timer: number | undefined;
  const end = (problem?: string) => {
    if (stop !== own) return;
    stop = undefined;
    clearTimeout(timer);
    onEnd(problem);
  };
  const own = () => { end(); if (utterance) speechSynthesis.cancel(); };
  stop = own;
  void findVoice().then((voice) => {
    if (stop !== own) return;
    if (!voice) { end(NO_VOICE); return; }
    utterance = Object.assign(new SpeechSynthesisUtterance(text), { voice, lang: voice.lang, rate: RATE });
    utterance.onstart = () => clearTimeout(timer);
    utterance.onend = () => end();
    utterance.onerror = ({ error }) => end(error === 'canceled' || error === 'interrupted' ? undefined : NO_SOUND);
    // The page may be speaking too, and this would wait for it.
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
    timer = window.setTimeout(() => { end(NO_SOUND); speechSynthesis.cancel(); }, PATIENCE);
  });
}

/** A small button that reads a text aloud, or stops. */
export class Speaker {
  readonly button = h('button', { class: 'say', type: 'button', onclick: () => this.toggle() });
  private words = '';
  private speaking = false;

  constructor(private readonly onProblem: (problem: string) => void) {
    this.button.append(icon());
    this.show(false);
  }

  /** What it says next. */
  set text(text: string) { this.words = withoutEmoji(text).replace(GAPS, '').trim(); }

  toggle() {
    if (this.speaking) { hush(); return; }
    this.onProblem('');
    say(this.words, (problem) => { this.show(false); if (problem) this.onProblem(problem); });
    this.show(true);
  }

  quiet() { if (this.speaking) hush(); }

  private show(speaking: boolean) {
    this.speaking = speaking;
    this.button.classList.toggle('on', speaking);
    this.button.title = speaking ? 'Stop' : 'Listen';
    this.button.setAttribute('aria-label', this.button.title);
  }
}

/** A text with the speaker behind it, on the same line as its last letter. */
export function beside(text: string, { button }: Speaker): (Node | string)[] {
  const last = [...text].at(-1) ?? '';
  return [text.slice(0, text.length - last.length), h('span', { class: 'together' }, last, button)];
}

const SVG = 'http://www.w3.org/2000/svg';
function icon(): SVGElement {
  const picture = document.createElementNS(SVG, 'svg');
  picture.setAttribute('viewBox', '0 0 16 16');
  picture.setAttribute('aria-hidden', 'true');
  for (const line of ['M2 6.2v3.6h2.4L8 12.8V3.2L4.4 6.2z', 'M10.4 6.1a2.7 2.7 0 0 1 0 3.8', 'M12.4 4.1a5.5 5.5 0 0 1 0 7.8']) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', line);
    picture.append(path);
  }
  return picture;
}
