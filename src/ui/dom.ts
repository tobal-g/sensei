type Child = Node | string | null | undefined | false;

/** Builds an element. Text always goes in as text, so nothing from a page or from the AI can become markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const { class: className, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  if (className) element.className = className;
  element.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return element;
}

const JAPANESE_RUN = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々〜ー、。「」！？]+)/u;

/** Marks the Japanese inside English text, so it gets a Japanese font and is read out correctly. */
export const mixed = (text: string): Node[] => text.split(JAPANESE_RUN).filter(Boolean).map((run) =>
  JAPANESE_RUN.test(run) ? h('span', { lang: 'ja' }, run) : document.createTextNode(run));
