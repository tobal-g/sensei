/** A run of text that stayed, was taken out or was put in. */
export interface Change { kind: 'same' | 'out' | 'in'; text: string }

const ONE_KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]$/u;

/** What has to change to get from one text to the other. What goes out comes before what goes in at the same place. */
export function changes(from: string, to: string): Change[] {
  const a = [...from];
  const b = [...to];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const middle = compare(a.slice(start, a.length - end), b.slice(start, b.length - end));
  // するです to します: a teacher crosses out the whole ending, also the kana that happens to be the same.
  const last = end ? a[a.length - end] : '';
  if (middle.length === 2 && middle.every((c) => c.text.length > 1) && ONE_KANA.test(last) && !/[\p{L}\p{N}]/u.test(a[a.length - end + 1] ?? '')) {
    for (const change of middle) change.text += last;
    end--;
  }
  const all: Change[] = [{ kind: 'same', text: a.slice(0, start).join('') }, ...middle, { kind: 'same', text: end ? a.slice(-end).join('') : '' }];
  return all.filter((c) => c.text);
}

/** The one stretch of `from` that holds every change, and what belongs there instead. Null when nothing changes. */
export function changedStretch(from: string, to: string): { start: number; end: number; text: string } | null {
  const all = changes(from, to);
  if (!all.some((c) => c.kind !== 'same')) return null;
  const start = all[0].kind === 'same' ? all[0].text.length : 0;
  const last = all.at(-1)!;
  const end = last.kind === 'same' ? last.text.length : 0;
  return { start, end: from.length - end, text: to.slice(start, to.length - end) };
}

export interface Edit { start: number; end: number; text: string }

/** Every place where something changes, and what belongs there instead. */
export function edits(from: string, to: string): Edit[] {
  const found: Edit[] = [];
  let at = 0;
  let going = false;
  for (const { kind, text } of changes(from, to)) {
    if (kind === 'same') { at += text.length; going = false; continue; }
    if (!going) found.push({ start: at, end: at, text: '' });
    going = true;
    const edit = found.at(-1)!;
    if (kind === 'out') { at += text.length; edit.end = at; } else edit.text += text;
  }
  return found;
}

/** How many characters two texts have in common, in the same order. */
export const shared = (from: string, to: string) => changes(from, to).reduce((sum, c) => sum + (c.kind === 'same' ? c.text.length : 0), 0);

/** The stretch of a corrected text that a stretch of the original has become. A word that was missing right behind it is part of it. */
export function partOf(from: string, start: number, end: number, to: string): string {
  let [a, b] = [0, 0];
  let first: number | null = null;
  let last: number | null = null;
  for (const { kind, text } of changes(from, to)) {
    if (kind === 'in') { b += text.length; continue; }
    if (last === null && end <= a) last = b;
    if (first === null && start < a + text.length) first = b + (kind === 'same' ? Math.max(0, start - a) : 0);
    a += text.length;
    if (kind === 'same') { b += text.length; if (last === null && end < a) last = b - (a - end); }
  }
  return to.slice(first ?? b, last ?? b);
}

/** Puts what `pattern` finds in the original at the same places in the corrected text, whatever the correction did with it. */
export function keep(pattern: RegExp, from: string, to: string): string {
  const kept: { at: number; text: string }[] = [];
  let plain = '';
  let last = 0;
  for (const m of from.matchAll(pattern)) {
    plain += from.slice(last, m.index);
    last = m.index + m[0].length;
    kept.push({ at: plain.length, text: m[0] });
  }
  plain += from.slice(last);
  const clean = to.replace(pattern, '');
  if (!kept.length) return clean;
  // The correction knows better where they belong among new words.
  if ((to.match(pattern) ?? []).join() === kept.map((k) => k.text).join()) return to;
  let made = '';
  let at = 0;
  while (kept.length && kept[0].at === 0) made += kept.shift()!.text;
  for (const { kind, text } of changes(plain, clean)) {
    if (kind === 'in') { made += text; continue; }
    for (const end = at + text.length; at < end; at++) {
      while (kept.length && kept[0].at <= at) made += kept.shift()!.text;
      if (kind === 'same') made += plain[at];
    }
  }
  return made + kept.map((k) => k.text).join('');
}

/** The longest common subsequence, in pieces a person would mark by hand. */
function compare(a: string[], b: string[]): Change[] {
  const longest = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) longest[i][j] = a[i] === b[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
  const pieces: { out: string; in: string; same: string }[] = [{ out: '', in: '', same: '' }];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const piece = pieces.at(-1)!;
    if (i < a.length && j < b.length && a[i] === b[j]) { piece.same += a[i]; i++; j++; continue; }
    const current = piece.same ? pieces[pieces.push({ out: '', in: '', same: '' }) - 1] : piece;
    if (j >= b.length || (i < a.length && longest[i + 1][j] >= longest[i][j + 1])) current.out += a[i++];
    else current.in += b[j++];
  }
  // One kana between two changes is a coincidence: いでした to かったです is one change, not three.
  const joined: typeof pieces = [];
  for (const piece of pieces) {
    const last = joined.at(-1);
    if (last && ONE_KANA.test(last.same)) { last.out += last.same + piece.out; last.in += last.same + piece.in; last.same = piece.same; } else joined.push({ ...piece });
  }
  return joined.flatMap((p) => [{ kind: 'out' as const, text: p.out }, { kind: 'in' as const, text: p.in }, { kind: 'same' as const, text: p.same }]).filter((c) => c.text);
}
