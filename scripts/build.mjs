// Builds the extension into dist/. Downloads the dictionaries and the text reader first if they are missing.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { licences } from './licences.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const out = process.env.SHISHO_OUT ?? 'dist';

if (!['dict.bin', 'kanji.json', 'scan/find.onnx', 'scan/read.onnx', 'scan/letters.json', 'scan/NOTICE.md'].every((file) => existsSync(`data/${file}`))) execFileSync(process.execPath, ['scripts/build-data.mjs'], { stdio: 'inherit' });

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/data`, { recursive: true });

const kuromojiInBrowser = {
  name: 'kuromoji-in-browser',
  setup(b) {
    b.onResolve({ filter: /NodeDictionaryLoader/ }, () => ({ path: path.join(root, 'src/engine/kuromoji-loader.cjs') }));
    b.onResolve({ filter: /^path$/ }, () => ({ path: path.join(root, 'node_modules/path-browserify/index.js') }));
  },
};
const shared = {
  bundle: true, minify: true, metafile: true, target: 'chrome120', legalComments: 'none', logLevel: 'warning', outdir: out,
  loader: { '.css': 'text' }, plugins: [kuromojiInBrowser],
  // Only the tests set this, to talk to a stand-in for Anthropic.
  define: { __API_BASE__: JSON.stringify(process.env.SHISHO_API_BASE ?? '') },
};
const bundles = await Promise.all([
  build({ ...shared, format: 'iife', entryPoints: { content: 'src/content/index.ts' } }),
  build({
    ...shared, format: 'esm',
    entryPoints: { background: 'src/background/index.ts', engine: 'src/engine/page.ts', scan: 'src/scan/worker.ts', popup: 'src/pages/popup.ts', options: 'src/pages/options.ts', reader: 'src/reader/index.ts' },
  }),
]);

const pdfjs = 'node_modules/pdfjs-dist';
cpSync('static', out, { recursive: true });
cpSync('data/dict.bin', `${out}/data/dict.bin`);
cpSync('data/kanji.json', `${out}/data/kanji.json`);
cpSync('data/scan', `${out}/scan`, { recursive: true });
for (const type of ['mjs', 'wasm']) cpSync(`node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.${type}`, `${out}/scan/ort-wasm-simd-threaded.${type}`);
cpSync('node_modules/kuromoji/dict', `${out}/data/tokenizer`, { recursive: true });
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  // quickjs runs scripts embedded in PDFs, which this reader never does.
  cpSync(`${pdfjs}/${folder}`, `${out}/pdf/${folder}`, { recursive: true, filter: (file) => !/quickjs/i.test(path.basename(file)) });
}
cpSync(`${pdfjs}/build/pdf.worker.min.mjs`, `${out}/pdf/pdf.worker.min.mjs`);
cpSync(`${pdfjs}/web/pdf_viewer.css`, `${out}/pdf/pdf_viewer.css`);
cpSync(`${pdfjs}/web/images`, `${out}/pdf/images`, { recursive: true });
writeFileSync(`${out}/licences.txt`, licences(bundles.flatMap(({ metafile }) => Object.values(metafile.outputs).flatMap(({ inputs }) => Object.entries(inputs).filter(([, { bytesInOutput }]) => bytesInOutput).map(([file]) => file)))));
console.log(`Built ${out}`);
