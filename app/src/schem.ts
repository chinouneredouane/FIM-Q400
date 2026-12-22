/*
 * Schematics data: Q400 Maintenance Schematic Manual figures (training material).
 * Hosted app: encrypted files in /schem (key from the station code, derived once and kept on the device).
 * Offline single file: images embedded in <script id="schem-data">.
 */
import { kvGet, kvSet } from './lib';

export type SchemWord = [string, number, number, number, number]; // text, x0, y0, x1, y1 (0..1)
export type Figure = {
  no: string;
  ata: string;
  chapter: string;
  title: string;
  page: number;
  words: SchemWord[];
  fim: string[];
  mel: string[];
};
export type SchemIndex = { source: string; figures: Figure[] };

type Embedded = { index: SchemIndex; thumbs: Record<string, string>; images: Record<string, string> };
const MAGIC = 'FIMQ400S1';
const base = () => `${import.meta.env.BASE_URL}schem/`;
const bs = (u: Uint8Array) => u as unknown as BufferSource;

let embedded: Embedded | null | undefined;
function getEmbedded(): Embedded | null {
  if (embedded === undefined) {
    const el = document.getElementById('schem-data');
    embedded = el?.textContent?.trim().startsWith('{') ? (JSON.parse(el.textContent) as Embedded) : null;
  }
  return embedded;
}

let keyP: Promise<CryptoKey> | null = null;
async function getKey(codeIn?: string): Promise<CryptoKey> {
  if (keyP && !codeIn) return keyP;
  keyP = (async () => {
    const man = await (await fetch(base() + 'manifest.json', { cache: 'no-cache' }).catch(() => caches.match(base() + 'manifest.json') as Promise<Response>)).json();
    const stored = await kvGet<{ salt: string; key: CryptoKey }>('schemKey');
    if (!codeIn && stored && stored.salt === man.salt) return stored.key;
    const code = codeIn || (await kvGet<string>('stationCode'));
    if (!code) throw new Error('NEED_CODE');
    const salt = Uint8Array.from(atob(man.salt), (c) => c.charCodeAt(0));
    const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(code.trim().toUpperCase()), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bs(salt), iterations: man.iterations || 600000, hash: 'SHA-256' }, raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return key;
  })();
  keyP.catch(() => (keyP = null));
  return keyP;
}

async function fetchDecrypt(name: string, key: CryptoKey): Promise<ArrayBuffer> {
  const r = await fetch(base() + name);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (new TextDecoder().decode(buf.slice(0, 9)) !== MAGIC) throw new Error(`${name}: not a schematic file`);
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(buf.slice(9, 21)) }, key, bs(buf.slice(21)));
  } catch {
    throw new Error('WRONG_CODE');
  }
}

const gunzipJson = async <T,>(b: ArrayBuffer): Promise<T> =>
  JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text()) as T;

let indexP: Promise<{ index: SchemIndex; thumbs: Record<string, string> }> | null = null;

/** Loads the figure catalogue. Throws NEED_CODE / WRONG_CODE when the station code is needed. */
export function loadSchematics(code?: string): Promise<{ index: SchemIndex; thumbs: Record<string, string> }> {
  if (indexP && !code) return indexP;
  indexP = (async () => {
    const e = getEmbedded();
    if (e) return { index: e.index, thumbs: e.thumbs };
    const key = await getKey(code);
    const [ib, tb] = await Promise.all([fetchDecrypt('index.enc', key), fetchDecrypt('thumbs.enc', key)]);
    const index = await gunzipJson<SchemIndex>(ib);
    const thumbs = await gunzipJson<Record<string, string>>(tb);
    // the code worked: keep the derived key on this device so later visits open instantly
    const man = await (await fetch(base() + 'manifest.json')).json().catch(() => null);
    if (man) await kvSet('schemKey', { salt: man.salt, key });
    if (code) await kvSet('stationCode', code.trim().toUpperCase());
    return { index, thumbs };
  })();
  indexP.catch(() => (indexP = null));
  return indexP;
}

const urlCache = new Map<string, string>();
/** Image of a figure: 'v' screen size, 'd' detail (zoom). Returns an object URL. */
export async function figureImage(no: string, level: 'v' | 'd'): Promise<string> {
  const k = `${no}.${level}`;
  if (urlCache.has(k)) return urlCache.get(k)!;
  const e = getEmbedded();
  let url: string;
  if (e) url = `data:image/webp;base64,${e.images[no]}`;
  else {
    const b = await fetchDecrypt(`${k}.enc`, await getKey());
    url = URL.createObjectURL(new Blob([b], { type: 'image/webp' }));
  }
  urlCache.set(k, url);
  return url;
}

export const isEmbedded = () => !!getEmbedded();

/** Downloads every schematic file so the whole manual works offline (the service worker keeps them). */
export async function saveAllOffline(onProgress: (done: number, total: number) => void): Promise<number> {
  const man = await (await fetch(base() + 'manifest.json', { cache: 'no-cache' })).json();
  const names: string[] = ['manifest.json', 'index.enc', 'thumbs.enc', ...man.files.flatMap((n: string) => [`${n}.v.enc`, `${n}.d.enc`])];
  const cache = await caches.open('fim-q400-schem');
  let done = 0;
  const queue = [...names];
  const worker = async () => {
    while (queue.length) {
      const n = queue.shift()!;
      const r = await fetch(base() + n, { cache: 'no-cache' });
      if (r.ok) await cache.put(base() + n, r.clone());
      onProgress(++done, names.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await kvSet('schemOffline', { date: new Date().toISOString(), version: man.built });
  return names.length;
}

export const ATA_CH: Record<string, string> = {
  '21': 'Air Conditioning', '24': 'Electrical Power', '26': 'Fire Protection', '27': 'Flight Controls', '28': 'Fuel',
  '29': 'Hydraulic Power', '30': 'Ice and Rain Protection', '32': 'Landing Gear', '33': 'Lights', '36': 'Pneumatic',
  '49': 'APU', '52': 'Doors', '61': 'Propellers', '73': 'Engine Fuel', '74': 'Ignition', '75': 'Engine Air', '79': 'Oil', '80': 'Starting',
};
