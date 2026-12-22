import type { ScanReply, ScanRequest, ScanWork } from '../messages';

/** Chrome allows two pictures a second. */
const PAUSE = 550;

let previous: { tab: number; picture: string } | undefined;

/** Takes a picture of the page that asks, has it read in the hidden page, and passes on what is found. The picture stays on this computer. */
export function readScreen(port: chrome.runtime.Port, startEngine: () => Promise<void>, isOff: (url: string | undefined) => Promise<boolean>) {
  const tab = port.sender?.tab;
  let engine: chrome.runtime.Port | undefined;
  let open = true;
  const send = (reply: ScanReply) => { if (open) port.postMessage(reply); };
  port.onDisconnect.addListener(() => { open = false; engine?.disconnect(); });

  async function start(onlyIfChanged: boolean) {
    // Loading takes a moment the first time, so it begins before the picture is taken.
    startEngine().catch(() => {});
    if (tab?.id === undefined || await isOff(tab.url)) { send({ type: 'off' }); return; }
    // Only the page in front can be seen, so another one must not get its text. The person may also change tabs in between.
    const { active, windowId } = await chrome.tabs.get(tab.id);
    const picture = active ? await takePicture(windowId) : null;
    if (!picture || !(await chrome.tabs.get(tab.id)).active) { send({ type: 'off' }); return; }
    await startEngine();
    if (!open) return;
    const same = onlyIfChanged && previous?.tab === tab.id && previous.picture === picture;
    previous = { tab: tab.id, picture };
    if (same) { send({ type: 'same' }); return; }
    send({ type: 'picture' });
    engine = chrome.runtime.connect({ name: 'scan-engine' });
    engine.onMessage.addListener((reply: ScanReply) => send(reply));
    engine.onDisconnect.addListener(() => send({ type: 'error', message: 'The connection was lost.' }));
    engine.postMessage({ type: 'read', picture } satisfies ScanWork);
  }

  port.onMessage.addListener((request: ScanRequest) => {
    if (request.type === 'point') { engine?.postMessage({ type: 'point', x: Number(request.x), y: Number(request.y) } satisfies ScanWork); return; }
    start(request.onlyIfChanged === true).catch((error) => {
      console.error('The page could not be read', error);
      send({ type: 'error', message: 'This page could not be read.' });
    });
  });
}

async function takePicture(windowId: number): Promise<string> {
  const take = () => chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 92 });
  try {
    return await take();
  } catch (error) {
    if (!/MAX_CAPTURE/.test(String(error))) throw error;
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    return take();
  }
}
