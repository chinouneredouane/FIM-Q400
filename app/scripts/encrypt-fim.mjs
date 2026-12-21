// Encrypts fim.json for the hosted app:  node scripts/encrypt-fim.mjs fim.json "ACCESS-CODE"
// Output: public/fim.enc  (gzip + AES-256-GCM, key from PBKDF2-SHA256 600k iterations)
// Only people with the access code can read the FIM; the .enc file alone is unreadable.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { webcrypto as crypto } from 'node:crypto';

const [src, code] = process.argv.slice(2);
if (!src || !code) {
  console.error('Usage: node scripts/encrypt-fim.mjs path/to/fim.json "ACCESS-CODE"');
  process.exit(1);
}
const json = fs.readFileSync(src);
const data = JSON.parse(json);
if (!Array.isArray(data.tasks)) throw new Error('Not a fim.json made by fim_ingest.py');
const gz = zlib.gzipSync(json, { level: 9 });
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code.trim().toUpperCase()), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gz));
const magic = new TextEncoder().encode('FIMQ400E1');
const out = new Uint8Array(magic.length + 16 + 12 + ct.length);
out.set(magic, 0); out.set(salt, 9); out.set(iv, 25); out.set(ct, 37);
fs.writeFileSync('public/fim.enc', out);
console.log(`public/fim.enc written: ${(out.length / 1e6).toFixed(1)} MB, ${data.tasks.length} tasks`);
