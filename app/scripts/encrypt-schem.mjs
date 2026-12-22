// Encrypts the schematics built by ingest/build_schematics.py for the hosted app.
//   node scripts/encrypt-schem.mjs <schem_build dir> "STATION-CODE"
// Output: public/schem/manifest.json (salt, version), index.enc, thumbs.enc, <fig>.d.enc, <fig>.v.enc
// One key per station code (PBKDF2-SHA256 600k, random salt) + random IV per file, AES-256-GCM.
// The schematics are FlightSafety training material: keep the build folder private.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { webcrypto as crypto } from 'node:crypto';

const [dir, code] = process.argv.slice(2);
if (!dir || !code) { console.error('Usage: node scripts/encrypt-schem.mjs <schem_build> "CODE"'); process.exit(1); }
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const out = 'public/schem';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const salt = crypto.getRandomValues(new Uint8Array(16));
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code.trim().toUpperCase()), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const MAGIC = new TextEncoder().encode('FIMQ400S1');
async function enc(bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const o = new Uint8Array(9 + 12 + ct.length);
  o.set(MAGIC, 0); o.set(iv, 9); o.set(ct, 21);
  return o;
}
let total = 0;
const write = async (name, bytes) => { const e = await enc(bytes); fs.writeFileSync(path.join(out, name), e); total += e.length; };
await write('index.enc', zlib.gzipSync(Buffer.from(JSON.stringify(index)), { level: 9 }));
const thumbs = {};
for (const f of index.figures) thumbs[f.no] = fs.readFileSync(path.join(dir, 'img', `${f.no}.t.webp`)).toString('base64');
await write('thumbs.enc', zlib.gzipSync(Buffer.from(JSON.stringify(thumbs))));
for (const f of index.figures) {
  for (const lvl of ['v', 'd']) await write(`${f.no}.${lvl}.enc`, fs.readFileSync(path.join(dir, 'img', `${f.no}.${lvl}.webp`)));
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({
  v: 1, salt: Buffer.from(salt).toString('base64'), iterations: 600000, count: index.figures.length,
  built: new Date().toISOString(), files: index.figures.map((f) => f.no),
}));
console.log(`public/schem: ${index.figures.length} figures, ${(total / 1e6).toFixed(1)} MB encrypted`);
