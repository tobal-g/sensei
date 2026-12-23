// Bundles the unit tests and runs them in Node with the real dictionaries.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';

const entryPoints = globSync('test/*.test.ts');
await build({ entryPoints, bundle: true, define: { __API_BASE__: '""' }, platform: 'node', format: 'esm', external: ['kuromoji', '@anthropic-ai/sdk'], outdir: 'dist-test/unit', outExtension: { '.js': '.mjs' }, logLevel: 'warning' });
process.exit(spawnSync(process.execPath, ['--test', ...globSync('dist-test/unit/*.test.mjs')], { stdio: 'inherit' }).status ?? 1);
