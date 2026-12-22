/*
 * Station copy encryption: gzip + AES-256-GCM, key from PBKDF2-SHA256 (600,000 iterations).
 * File layout: "FIMQ400E1" (9 bytes) | salt (16) | iv (12) | ciphertext.
 * Same format as scripts/encrypt-fim.mjs.
 */
import type { FimData } from './types';

const MAGIC = 'FIMQ400E1';
const ITER = 600000;
const bs = (u: Uint8Array) => u as unknown as BufferSource;

async function key(code: string, salt: Uint8Array, use: KeyUsage) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code.trim().toUpperCase()), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bs(salt), iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

export function isStationFile(buf: Uint8Array) {
  return buf.length > 37 && new TextDecoder().decode(buf.slice(0, 9)) === MAGIC;
}

export async function decryptFim(buf: Uint8Array, code: string): Promise<FimData> {
  if (!isStationFile(buf)) throw new Error('Not a FIM Q400 station file.');
  const k = await key(code, buf.slice(9, 25), 'decrypt');
  let gz: ArrayBuffer;
  try {
    gz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(buf.slice(25, 37)) }, k, bs(buf.slice(37)));
  } catch {
    throw new Error('Wrong access code.');
  }
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as FimData;
}

export async function encryptFim(data: FimData, code: string): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(data));
  const gz = new Uint8Array(await new Response(new Blob([bs(json) as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv) }, await key(code, salt, 'encrypt'), bs(gz)));
  const out = new Uint8Array(37 + ct.length);
  out.set(new TextEncoder().encode(MAGIC), 0);
  out.set(salt, 9);
  out.set(iv, 25);
  out.set(ct, 37);
  return out;
}

export async function sha256(buf: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bs(buf)));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}
