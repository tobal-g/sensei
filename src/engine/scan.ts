import type { ScanReply, ScanWork } from '../messages';

/** The models take about 150 MB of memory, so they go when nothing has been read for a while. */
const IDLE = 30 * 60_000;

let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let jobs = 0;
const listeners = new Map<number, (reply: ScanReply) => void>();

function start(): Worker {
  clearTimeout(idle);
  idle = setTimeout(() => { worker?.terminate(); worker = undefined; }, IDLE);
  if (worker) return worker;
  worker = new Worker('scan.js', { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<{ job: number; reply: ScanReply }>) => listeners.get(data.job)?.(data.reply);
  worker.onerror = (event) => {
    console.error('The picture reader stopped', event.message);
    worker = undefined;
    for (const tell of listeners.values()) tell({ type: 'error', message: 'The picture reader could not start.' });
  };
  return worker;
}

/** Reads pictures for the background worker, in a thread of its own. */
export function readPictures() {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'scan-engine') return;
    const job = ++jobs;
    listeners.set(job, (reply) => port.postMessage(reply));
    port.onDisconnect.addListener(() => listeners.delete(job));
    port.onMessage.addListener((work: ScanWork) => start().postMessage({ ...work, job }));
  });
}
