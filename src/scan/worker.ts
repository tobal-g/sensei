import * as ort from 'onnxruntime-web/wasm';
import type { ScanReply, ScanWork } from '../messages';
import type { Box } from '../types';
import { around } from './find';
import { PictureReader } from './reader';

// Reading takes all of a thread's time, so it has one to itself and the dictionary stays quick.
ort.env.wasm.wasmPaths = new URL('scan/', location.href).href;
ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;

let loading: Promise<PictureReader> | undefined;
const load = () => (loading ??= (async () => {
  const at = (name: string) => new URL(`scan/${name}`, location.href).href;
  const letters: string[] = await (await fetch(at('letters.json'))).json();
  return PictureReader.load({ finder: at('find.onnx'), reader: at('read.onnx'), letters });
})().catch((error) => { loading = undefined; throw error; }));

/** Pages that were read completely, so holding the key again shows them at once. */
const finished = new Map<string, ScanReply[]>();
const REMEMBER = 8;

let latest = 0;
/** Where the pointer is. The text nearest to it is read first. */
let pointer = { x: 0.5, y: 0.5 };

async function read(picture: string, send: (reply: ScanReply) => void) {
  const turn = ++latest;
  const known = finished.get(picture);
  if (known) { known.forEach(send); return; }
  const replies: ScanReply[] = [];
  const say = (reply: ScanReply) => { replies.push(reply); send(reply); };

  const [reader, image] = await Promise.all([load(), fetch(picture).then((r) => r.blob()).then(createImageBitmap)]);
  if (turn !== latest) return;
  const share = ([left, top, right, bottom]: Box): Box => [left / image.width, top / image.height, right / image.width, bottom / image.height];
  const groups = await reader.find(image);
  const boxes = groups.map((g) => share(around(g)));
  if (turn !== latest) return;
  say({ type: 'found', boxes });

  const waiting = new Set(groups.keys());
  while (waiting.size) {
    const next = [...waiting].reduce((a, b) => (distance(boxes[b]) < distance(boxes[a]) ? b : a));
    waiting.delete(next);
    const text = await reader.read(image, groups[next], groups);
    // A newer picture, or a chance to hear where the pointer is now.
    await new Promise((resolve) => setTimeout(resolve));
    if (turn !== latest) return;
    say({ type: 'text', box: next, text: text && { ...text, letters: text.letters.map((l) => ({ ...l, box: share(l.box) })) } });
  }
  image.close();
  say({ type: 'done' });
  finished.set(picture, replies);
  if (finished.size > REMEMBER) finished.delete(finished.keys().next().value!);
}

const distance = ([left, top, right, bottom]: Box) => Math.hypot(Math.max(left - pointer.x, 0, pointer.x - right), Math.max(top - pointer.y, 0, pointer.y - bottom));

onmessage = ({ data }: MessageEvent<ScanWork & { job: number }>) => {
  if (data.type === 'point') { pointer = { x: data.x, y: data.y }; return; }
  const send = (reply: ScanReply) => postMessage({ job: data.job, reply });
  read(data.picture, send).catch((error) => { console.error('Reading the picture failed', error); send({ type: 'error', message: 'The picture could not be read.' }); });
};
