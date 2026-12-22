import * as pdfjs from 'pdfjs-dist';
import { lookUpOnSelect } from '../content/lookup-on-select';

// The viewer half of pdf.js looks for the other half here.
(globalThis as unknown as { pdfjsLib: typeof pdfjs }).pdfjsLib = pdfjs;
const { EventBus, PDFLinkService, PDFViewer, LinkTarget } = await import('pdfjs-dist/web/pdf_viewer.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf/pdf.worker.min.mjs');

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const container = $<HTMLDivElement>('container');
const message = $('message');
const pageBox = $<HTMLInputElement>('page');
const file = $<HTMLInputElement>('file');

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer' });
const viewer = new PDFViewer({ container, eventBus, linkService });
linkService.setViewer(viewer);
lookUpOnSelect();

let loading: ReturnType<typeof pdfjs.getDocument> | undefined;

async function show(data: ArrayBuffer, name: string) {
  await loading?.destroy();
  message.textContent = 'Opening';
  const asset = (folder: string) => chrome.runtime.getURL(`pdf/${folder}/`);
  // Without the character maps, many Japanese PDFs show blank text.
  loading = pdfjs.getDocument({ data, cMapUrl: asset('cmaps'), cMapPacked: true, standardFontDataUrl: asset('standard_fonts'), wasmUrl: asset('wasm'), iccUrl: asset('iccs') });
  loading.onPassword = (answer: (password: string) => void, reason: number) => {
    const password = prompt(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? 'That password did not work. Try again:' : 'This PDF needs a password:');
    if (password === null) void loading?.destroy(); else answer(password);
  };
  const pdf = await loading.promise;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf, null);
  message.textContent = '';
  document.title = name;
  $('name').textContent = name;
  $('total').textContent = String(pdf.numPages);
  pageBox.max = String(pdf.numPages);
  pageBox.value = '1';
  $('pages').hidden = $('zoom').hidden = false;
}

const attempt = (work: Promise<void>) => work.catch((error) => {
  console.error('Could not open the PDF', error);
  message.textContent = error instanceof Error && error.name === 'Hint' ? error.message : 'This PDF could not be opened. Download it and drop the file here.';
});
const hint = (text: string) => Object.assign(new Error(text), { name: 'Hint' });

async function openUrl(address: string) {
  const url = new URL(address);
  const name = decodeURIComponent(url.pathname.split('/').at(-1) || 'PDF');
  if (url.protocol === 'file:') {
    if (!await chrome.extension.isAllowedFileSchemeAccess()) {
      throw hint('Chrome does not let Sensei read files on this computer by itself. Drop the PDF here, or turn on "Allow access to file URLs" in Sensei\'s details at chrome://extensions.');
    }
  } else if (!/^https?:$/.test(url.protocol)) throw new Error(`Unsupported address: ${url.protocol}`);
  message.textContent = 'Opening';
  await show(url.protocol === 'file:' ? await readFile(url.href) : await download(url.href), name);
}

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) throw new Error(`The site answered ${response.status}`);
  return response.arrayBuffer();
}

/** fetch() refuses file addresses even when Chrome allows them. */
const readFile = (url: string) => new Promise<ArrayBuffer>((resolve, reject) => {
  const request = new XMLHttpRequest();
  request.open('GET', url);
  request.responseType = 'arraybuffer';
  request.onload = () => resolve(request.response as ArrayBuffer);
  request.onerror = () => reject(new Error('The file could not be read'));
  request.send();
});

eventBus.on('pagesinit', () => { viewer.currentScaleValue = 'page-width'; });
eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => { pageBox.value = String(pageNumber); });
pageBox.addEventListener('change', () => { linkService.goToPage(Number(pageBox.value)); pageBox.value = String(viewer.currentPageNumber); });
$('smaller').addEventListener('click', () => viewer.decreaseScale());
$('larger').addEventListener('click', () => viewer.increaseScale());
$('open').addEventListener('click', () => file.click());
const openFile = (f: File | undefined | null) => { if (f) void attempt(f.arrayBuffer().then((data) => show(data, f.name))); };
file.addEventListener('change', () => { openFile(file.files?.[0]); file.value = ''; });
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => { event.preventDefault(); openFile(event.dataTransfer?.files[0]); });

const address = new URLSearchParams(location.search).get('file');
if (address) void attempt(openUrl(address));
