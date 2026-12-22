import type { Box } from '../types';

/** Where text might be, from the map the first model makes: one number per pixel for how likely it is text. */
export function findLines(map: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  const found: Box[] = [];
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] <= TEXT) continue;
    let [left, top, right, bottom, sum, size] = [width, height, 0, 0, 0, 0];
    seen[start] = 1;
    queue[size++] = start;
    for (let n = 0; n < size; n++) {
      const at = queue[n];
      const x = at % width;
      const y = (at - x) / width;
      sum += map[at];
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      const visit = (next: number) => { if (!seen[next] && map[next] > TEXT) { seen[next] = 1; queue[size++] = next; } };
      if (x > 0) visit(at - 1);
      if (x < width - 1) visit(at + 1);
      if (y > 0) visit(at - width);
      if (y < height - 1) visit(at + width);
    }
    const w = right - left + 1;
    const h = bottom - top + 1;
    if (Math.min(w, h) < 3 || sum / size < SURE) continue;
    // The model marks the core of each line, so the edges are added back.
    const grow = (w * h * EDGE) / (2 * (w + h));
    found.push([Math.max(0, left - grow), Math.max(0, top - grow), Math.min(width, right + 1 + grow), Math.min(height, bottom + 1 + grow)]);
  }
  return found;
}
const TEXT = 0.3;
const SURE = 0.6;
const EDGE = 1.5;

const widthOf = (b: Box) => b[2] - b[0];
const heightOf = (b: Box) => b[3] - b[1];
/** How big the letters in a line are. */
export const sizeOf = (b: Box) => Math.min(widthOf(b), heightOf(b));
export const around = (boxes: Box[]): Box => [
  Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
];
const isTall = (b: Box) => heightOf(b) > widthOf(b) * 1.4;
const isWide = (b: Box) => widthOf(b) > heightOf(b) * 1.4;
export const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1] ?? 0;

/** Lines that belong together, such as the columns in a speech bubble. */
export function groupLines(lines: Box[]): Box[][] {
  const parent = lines.map((_, n) => n);
  const root = (n: number): number => (parent[n] === n ? n : (parent[n] = root(parent[n])));
  for (let n = 0; n < lines.length; n++) for (let m = 0; m < n; m++) if (together(lines[n], lines[m])) parent[root(n)] = root(m);
  const groups = new Map<number, Box[]>();
  lines.forEach((line, n) => groups.set(root(n), [...(groups.get(root(n)) ?? []), line]));
  return [...groups.values()];
}

function together(a: Box, b: Box): boolean {
  const tall = isTall(a) || isTall(b);
  const wide = isWide(a) || isWide(b);
  if (tall && wide) return false;
  const [small, big] = [sizeOf(a), sizeOf(b)].sort((x, y) => x - y);
  if (small * 2.6 < big) return false;
  const gapX = Math.max(a[0], b[0]) - Math.min(a[2], b[2]);
  const gapY = Math.max(a[1], b[1]) - Math.min(a[3], b[3]);
  // Vertical lines sit side by side, horizontal ones above each other.
  const [across, along] = wide ? [gapY, gapX] : [gapX, gapY];
  const sideBySide = across < small * 0.7 && along < small * -0.3;
  const sameLineGoesOn = across < small * -0.5 && along < small * 0.6;
  return sideBySide || sameLineGoesOn;
}

/** Cuts a group into pieces small enough to read clearly, in reading order. */
export function piecesOf(group: Box[]): Box[][] {
  const vertical = group.filter(isTall).length >= group.filter(isWide).length;
  const ordered = group.toSorted((a, b) => (vertical ? b[2] - a[2] || a[1] - b[1] : a[1] - b[1] || a[0] - b[0]));
  const size = median(group.map(sizeOf));
  const pieces: Box[][] = [];
  for (const line of ordered) {
    const last = pieces.at(-1);
    const joined = last && around([...last, line]);
    if (last && joined && (widthOf(joined) * heightOf(joined)) / size ** 2 <= PIECE) last.push(line);
    else pieces.push([line]);
  }
  return pieces;
}
/** In letters squared. The reader sees 256 cells at a time, and a letter needs more than one. */
const PIECE = 130;

/** The largest scale at which the picture still fits in the reader's grid, and the size of that grid. */
export function fitGrid(width: number, height: number, cells: number, cell: number): { scale: number; columns: number; rows: number } {
  let low = 1e-4;
  let high = 1000;
  for (let n = 0; n < 60; n++) {
    const middle = (low + high) / 2;
    if (Math.ceil((height * middle) / cell) * Math.ceil((width * middle) / cell) <= cells) low = middle;
    else high = middle;
  }
  return { scale: low, columns: Math.ceil((width * low) / cell), rows: Math.ceil((height * low) / cell) };
}
