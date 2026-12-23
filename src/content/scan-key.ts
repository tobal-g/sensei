import type { ScanEvent } from '../messages';

/** Pressing this long is holding. Shortcuts and accents such as Option+E are faster. */
const HOLD = 200;
/** Letting go within this time is a tap. */
const TAP = 300;
/** Pictures bigger than this, in square pixels, are pages and not icons. */
const LARGE = 200 * 200;

/** Option, or Alt on other keyboards: hold it to read pictures until it is let go, tap it to keep reading. */
export function watchKey(tell: (event: ScanEvent) => void) {
  let pressed: number | null = null;
  let held = false;
  let used = false;
  let timer: number | undefined;

  function cancel() {
    clearTimeout(timer);
    if (held) tell('release');
    held = false;
    pressed = null;
  }
  addEventListener('keydown', (event) => {
    if (!event.isTrusted || event.repeat) return;
    if (event.key === 'Escape') tell('stop');
    const alone = event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    // Any other key makes it a shortcut, and in a text field Option types accents.
    if (!alone || isTyping(event)) { if (pressed !== null) cancel(); return; }
    pressed = event.timeStamp;
    used = false;
    timer = window.setTimeout(() => { held = true; tell('hold'); }, HOLD);
  }, true);
  addEventListener('keyup', (event) => {
    if (event.key !== 'Alt' || pressed === null) return;
    if (event.timeStamp - pressed < TAP && !used) { held = false; tell('tap'); }
    cancel();
  }, true);
  addEventListener('pointerdown', () => { used = true; }, true);
  addEventListener('blur', () => { if (pressed !== null) cancel(); });
}

/** Hears a tap of the key where `counts` says so, for text that is being typed. Holding it, or pressing it with another key, types accents and moves by word. */
export function tapListener(counts: (event: KeyboardEvent) => boolean, tap: () => void): (target: Window) => void {
  let pressed: number | null = null;
  const cancel = () => { pressed = null; };
  const heard: Record<string, (event: never) => void> = {
    keydown: (event: KeyboardEvent) => {
      if (event.repeat) return;
      const alone = event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      // A Japanese keyboard is still working on a word while it is composing.
      pressed = event.isTrusted && alone && !event.isComposing && counts(event) ? event.timeStamp : null;
    },
    keyup: (event: KeyboardEvent) => {
      if (event.key !== 'Alt' || pressed === null) return;
      const quick = event.timeStamp - pressed < TAP;
      cancel();
      if (quick) tap();
    },
    pointerdown: cancel,
    blur: cancel,
  };
  // Adding the same listener again does nothing, so this can be called for a window that may have been heard before.
  return (target) => { for (const [type, listener] of Object.entries(heard)) target.addEventListener(type, listener as EventListener, true); };
}

/** Whether an event is about a field to type in, or the card. */
export function isTyping(event: Event): boolean {
  const target = event.composedPath()[0];
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('textarea, select, shisho-card, input:not([type=button], [type=checkbox], [type=radio], [type=range], [type=submit])'));
}

/** Reports when the page may look different. Returns a function that stops it. */
export function watchPage(tell: (event: 'changed' | 'moved') => void, isOurs: (event: Event) => boolean): () => void {
  const stop = new AbortController();
  const on = (target: EventTarget, types: string[], event: 'changed' | 'moved') => {
    for (const type of types) target.addEventListener(type, (e) => { if (!isOurs(e) && !(e instanceof KeyboardEvent && /^(Alt|Shift|Control|Meta)$/.test(e.key))) tell(event); }, { capture: true, passive: true, signal: stop.signal });
  };
  on(document, ['scroll', 'fullscreenchange'], 'moved');
  on(window, ['resize'], 'moved');
  // Clicks and keys turn pages.
  on(document, ['pointerup', 'keyup'], 'changed');
  // A new picture has arrived. When it is a large one, the old marks are wrong from now on.
  document.addEventListener('load', ({ target }) => {
    if (target instanceof HTMLImageElement) tell(target.clientWidth * target.clientHeight > LARGE ? 'moved' : 'changed');
  }, { capture: true, passive: true, signal: stop.signal });
  return () => stop.abort();
}
