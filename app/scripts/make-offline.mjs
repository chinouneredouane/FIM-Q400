// Builds ONE self-contained HTML file with the app AND your fim.json inside.
//   npm run build:offline -- "C:\path\to\fim.json"
// Output: offline/FIM-Q400-offline.html  (double-click to open, no internet needed)
// The output contains FIM content: keep it private, never commit or publish it.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('Usage: npm run build:offline -- path/to/fim.json');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(src, 'utf8'));
if (!Array.isArray(data.tasks)) throw new Error('Not a fim.json made by fim_ingest.py');

await build({
  configFile: false,
  base: './',
  plugins: [react(), viteSingleFile()],
  publicDir: false,
  build: { outDir: 'offline-build', emptyOutDir: true },
  logLevel: 'warn',
});

let html = fs.readFileSync('offline-build/index.html', 'utf8');
html = html.replace(/\s*<link rel="manifest"[^>]*>/, '');
const icon = fs.readFileSync('public/favicon.svg', 'utf8');
html = html.replace(/href="\.\/favicon\.svg"/, `href="data:image/svg+xml,${encodeURIComponent(icon)}"`);
html = html.split('./favicon.svg').join(`data:image/svg+xml,${encodeURIComponent(icon)}`);
const touch = fs.readFileSync('public/apple-touch-icon.png').toString('base64');
html = html.replace(/href="\.\/apple-touch-icon\.png"/, `href="data:image/png;base64,${touch}"`);
// "</" is escaped so the JSON can never close the script tag early
const json = JSON.stringify(data).replace(/<\//g, '<\\/');
html = html.replace('</body>', `<script id="fim-data" type="application/json">${json}</script>\n</body>`);
fs.mkdirSync('offline', { recursive: true });
const out = path.join('offline', 'FIM-Q400-offline.html');
fs.writeFileSync(out, html);
fs.rmSync('offline-build', { recursive: true, force: true });
console.log(`Done: ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${data.tasks.length} tasks)`);
