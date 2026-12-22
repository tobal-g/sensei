import type { Box } from '../types';
import { h } from '../ui/dom';
import type { Passage, Range } from './passage';
import css from './scan.css';

/** Letters chosen on the page, and whether they were clicked or dragged over. */
export type OnChoose = (passage: Passage, letters: Range, clicked: boolean) => void;

const NOTE_STAYS = 3500;
/** A pointer that moves less than this while pressed is still a click. */
const STEADY = 4;

/** Draws what was read over the page and lets it be selected. Everything else on the page can still be clicked. */
export class ScanOverlay {
  readonly host = document.createElement('sensei-scan');
  private readonly marks = h('div', {});
  private readonly note = h('div', { class: 'note gone' });
  private waiting: HTMLElement[] = [];
  private chosen: HTMLElement[] = [];
  private timer?: number;

  constructor(private readonly onChoose: OnChoose, private readonly onPoint: (passage: Passage, letter: number) => void) {
    this.host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; overflow: visible !important; pointer-events: none !important; z-index: 2147483646 !important;';
    const shadow = this.host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = css;
    this.note.setAttribute('role', 'status');
    shadow.append(style, this.marks, this.note);
    // A click on text is for looking it up, and must not turn the page as well.
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick']) shadow.addEventListener(type, (event) => {
      if (type === 'mousedown' || type === 'click') event.preventDefault();
      event.stopPropagation();
    });
  }

  show() {
    if (!this.host.isConnected) document.documentElement.append(this.host);
    this.host.style.setProperty('visibility', 'visible', 'important');
    if (!('popover' in this.host)) return;
    this.host.popover = 'manual';
    if (!this.host.matches(':popover-open')) this.host.showPopover();
  }

  /** Out of the way while a picture of the page is taken. Resolves once the page has been drawn without it. */
  async hide() {
    this.host.style.setProperty('visibility', 'hidden', 'important');
    for (let n = 0; n < 2; n++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  remove() {
    clearTimeout(this.timer);
    this.host.remove();
  }

  clear() {
    this.marks.replaceChildren();
    this.waiting = [];
    this.chosen = [];
  }

  /** `keep` leaves the message up until the next one. */
  say(message: string, keep = false) {
    clearTimeout(this.timer);
    this.note.textContent = message;
    this.note.classList.toggle('gone', !message);
    if (message && !keep) this.timer = window.setTimeout(() => this.note.classList.add('gone'), NOTE_STAYS);
  }

  /** Text that has been found but not read yet. */
  expect(boxes: Box[]) {
    this.waiting = boxes.map((box) => at(h('div', { class: 'found' }), box));
    this.marks.append(...this.waiting);
  }

  add(box: number, passage: Passage | null) {
    this.waiting[box]?.remove();
    if (!passage) return;
    const lines = passage.lines();
    const edge = Math.max(...passage.letters.map(({ box: b }) => Math.min(b[2] - b[0], b[3] - b[1]))) * 0.2;
    const whole: Box = [Math.min(...lines.map((b) => b[0])) - edge, Math.min(...lines.map((b) => b[1])) - edge, Math.max(...lines.map((b) => b[2])) + edge, Math.max(...lines.map((b) => b[3])) + edge];
    const mark = at(h('div', { class: passage.vertical ? 'mark vertical' : 'mark' }), whole);
    mark.append(...lines.map((line) => at(h('div', { class: 'line' }), line, whole)));
    mark.dataset.text = passage.text;
    this.listen(mark, passage);
    this.marks.append(mark);
  }

  private listen(mark: HTMLElement, passage: Passage) {
    let from: { letter: number; x: number; y: number; moved: boolean } | null = null;
    const letterAt = (event: PointerEvent) => passage.nearest(event.clientX, event.clientY);
    const range = (a: number, b: number): Range => [Math.min(a, b), Math.max(a, b) + 1];
    mark.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      mark.setPointerCapture(event.pointerId);
      from = { letter: letterAt(event), x: event.clientX, y: event.clientY, moved: false };
      this.choose(passage, range(from.letter, from.letter));
    });
    mark.addEventListener('pointermove', (event) => {
      const letter = letterAt(event);
      if (!from) { this.onPoint(passage, letter); return; }
      from.moved ||= Math.hypot(event.clientX - from.x, event.clientY - from.y) > STEADY;
      if (from.moved) this.choose(passage, range(from.letter, letter));
    });
    mark.addEventListener('pointerup', (event) => {
      if (!from) return;
      const { letter, moved } = from;
      from = null;
      this.onChoose(passage, range(letter, moved ? letterAt(event) : letter), !moved);
    });
    mark.addEventListener('pointercancel', () => { from = null; this.choose(null); });
  }

  /** Marks the chosen letters. */
  choose(passage: Passage | null, letters?: Range) {
    for (const old of this.chosen) old.remove();
    this.chosen = passage ? passage.lines(letters).map((line) => at(h('div', { class: 'chosen' }), line)) : [];
    // Behind the marks, which have to stay under the pointer.
    this.marks.prepend(...this.chosen);
  }
}

function at<T extends HTMLElement>(element: T, box: Box, inside: Box = [0, 0, 0, 0]): T {
  Object.assign(element.style, { left: `${box[0] - inside[0]}px`, top: `${box[1] - inside[1]}px`, width: `${box[2] - box[0]}px`, height: `${box[3] - box[1]}px` });
  return element;
}
