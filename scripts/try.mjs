// Prints the instant card for text given on the command line: node scripts/try.mjs 通って ジムに通ってみたいです
import { build } from 'esbuild';
await build({ entryPoints: ['scripts/try.ts'], bundle: true, platform: 'node', format: 'esm', external: ['kuromoji'], outfile: 'dist-test/try.mjs', logLevel: 'warning' });
const { show } = await import('../dist-test/try.mjs');
const [text, sentence = text] = process.argv.slice(2);
await show([[text, sentence]]);
