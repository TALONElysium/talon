// Bundles the browser code: client/src/*.js -> client/dist/*.js (ES modules, minified).
import { build } from 'esbuild'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await build({ entryPoints: ['app', 'landing', 'hero'].map((n) => path.join(root, 'client/src', n + '.js')), outdir: path.join(root, 'client/dist'), bundle: true, format: 'esm', splitting: true, minify: true, target: 'es2022', logLevel: 'info', chunkNames: 'chunk-[hash]' });
