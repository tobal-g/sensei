import * as ort from 'onnxruntime-web/wasm';
import type { Box, ScannedText } from '../types';
import { around, findLines, fitGrid, groupLines, median, piecesOf, sizeOf } from './find';
import { besideBigger, tidy } from './tidy';

type Letter = ScannedText['letters'][number] & { sure: number };

/** The longest side of the picture the finder sees. More finds smaller letters, but takes longer. */
const FINDER_SIDE = 1600;
const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];
const CELL = 16;
const CELLS = 256;
/** The reader also knows !? and the like set as one letter in vertical text. */
const PAIRS = [...'!?'].flatMap((a) => [...'!?'].map((b) => a + b));
const MARKS = [...PAIRS, ...PAIRS.flatMap((p) => [...'!?'].map((c) => p + c))];

/** Addresses of the two models, and the letters the reader knows. */
export interface Models { finder: string; reader: string; letters: string[] }

/** Finds and reads the Japanese in a picture. Everything happens on this computer. */
export class PictureReader {
  private constructor(private readonly finder: ort.InferenceSession, private readonly reader: ort.InferenceSession, private readonly letters: string[]) {}

  static async load({ finder, reader, letters }: Models): Promise<PictureReader> {
    const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' as const };
    // The two share one runtime, which has to start before the second can use it.
    const first = await ort.InferenceSession.create(finder, options);
    return new PictureReader(first, await ort.InferenceSession.create(reader, options), letters);
  }

  /** Where the text is, one group of lines for each speech bubble or paragraph. */
  async find(picture: ImageBitmap): Promise<Box[][]> {
    return groupLines(await this.findLines(picture));
  }

  async read(picture: ImageBitmap, group: Box[], all: Box[][]): Promise<ScannedText | null> {
    const letters: Letter[] = [];
    for (const piece of piecesOf(group)) letters.push(...await this.readPiece(picture, piece));
    return letters.length ? tidy(letters, runsDown(letters), besideBigger(group, all)) : null;
  }

  private async findLines(picture: ImageBitmap): Promise<Box[]> {
    const scale = Math.min(FINDER_SIDE / Math.max(picture.width, picture.height), 2);
    const width = Math.max(32, Math.round((picture.width * scale) / 32) * 32);
    const height = Math.max(32, Math.round((picture.height * scale) / 32) * 32);
    const { data } = draw(width, height, (c) => c.drawImage(picture, 0, 0, width, height));
    const input = new Float32Array(3 * width * height);
    // The model was trained with blue first.
    for (let n = 0, size = width * height; n < size; n++) {
      for (let channel = 0; channel < 3; channel++) input[channel * size + n] = (data[n * 4 + 2 - channel] / 255 - MEAN[channel]) / SPREAD[channel];
    }
    const result = await this.finder.run({ [this.finder.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]) });
    const map = result[this.finder.outputNames[0]].data as Float32Array;
    const [x, y] = [picture.width / width, picture.height / height];
    return findLines(map, width, height).map((b) => [b[0] * x, b[1] * y, b[2] * x, b[3] * y]);
  }

  private async readPiece(picture: ImageBitmap, lines: Box[]): Promise<Letter[]> {
    const margin = median(lines.map(sizeOf)) * 0.25;
    const [l, t, r, b] = around(lines);
    const left = Math.max(0, Math.floor(l - margin));
    const top = Math.max(0, Math.floor(t - margin));
    const w = Math.min(picture.width, Math.ceil(r + margin)) - left;
    const h = Math.min(picture.height, Math.ceil(b + margin)) - top;
    if (w < 4 || h < 4) return [];
    const { scale, columns, rows } = fitGrid(w, h, CELLS, CELL);
    const width = columns * CELL;
    const height = rows * CELL;
    const usedWidth = Math.max(1, Math.min(width, Math.round(w * scale)));
    const usedHeight = Math.max(1, Math.min(height, Math.round(h * scale)));
    const { data } = draw(width, height, (c) => c.drawImage(picture, left, top, w, h, 0, 0, usedWidth, usedHeight));
    const input = new Float32Array(3 * width * height);
    const paper = edgeColor(data, width, usedWidth, usedHeight);
    for (let y = 0, n = 0; y < height; y++) for (let x = 0; x < width; x++, n++) {
      const inside = x < usedWidth && y < usedHeight;
      for (let channel = 0; channel < 3; channel++) input[channel * width * height + n] = inside ? data[n * 4 + channel] : paper[channel];
    }
    const { boxes, scores, ids, order } = await this.reader.run({ img: new ort.Tensor('float32', input, [1, 3, height, width]) });
    const box = boxes.data as Float32Array;
    const sure = scores.data as Float32Array;
    const [x, y] = [w / usedWidth, h / usedHeight];
    return Array.from(order.data as BigInt64Array, (n) => {
      const k = Number(n);
      const id = Number((ids.data as BigInt64Array)[k]);
      return {
        sure: sure[k],
        text: this.letters[id] ?? MARKS[id - (this.classes - MARKS.length)] ?? '',
        box: [left + box[k * 4] * x, top + box[k * 4 + 1] * y, left + box[k * 4 + 2] * x, top + box[k * 4 + 3] * y] as Box,
      };
    }).filter((letter) => letter.text.trim());
  }

  /** The reader's list has one unused place between the letters and the marks. */
  private get classes(): number { return this.letters.length + 1 + MARKS.length; }
}

function draw(width: number, height: number, paint: (context: OffscreenCanvasRenderingContext2D) => void): ImageData {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  paint(context);
  return context.getImageData(0, 0, width, height);
}

/** The usual color along the edge, to fill up the space that is left. */
function edgeColor(data: Uint8ClampedArray, stride: number, width: number, height: number): number[] {
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * stride + x);
  for (let y = 0; y < height; y++) edge.push(y * stride, y * stride + width - 1);
  return [0, 1, 2].map((channel) => median(edge.map((n) => data[n * 4 + channel])));
}

/** Whether the next letter is usually below, and not beside. */
function runsDown(letters: Letter[]): boolean {
  let down = 0;
  for (let n = 1; n < letters.length; n++) {
    const [a, b] = [letters[n - 1].box, letters[n].box];
    down += Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? 1 : -1;
  }
  return down > 0;
}
