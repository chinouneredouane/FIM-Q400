import MiniSearch from 'minisearch';
import type { Block, FimData, MelMapItem, Settings, Step, Task } from './types';
import { decryptFim, sha256 } from './crypto';

/* ------------------------------------------------------------------ ids */
export const ID_FULL = /(\d\d)[\s\-\u2212\u2013]?(\d\d)[\s\-\u2212\u2013]?(\d\d)[\s\-\u2212\u2013]?(\d{3})[\s\-\u2212\u2013]?(\d{3})/;

/** "TASK 79−30−00−810−806" / "7930008108 06" -> "79-30-00-810-806" */
export function normTaskId(s: string): string | null {
  const m = s.match(ID_FULL);
  if (m) return `${m[1]}-${m[2]}-${m[3]}-${m[4]}-${m[5]}`;
  // digits typed without dashes, possibly with spaces: "7930008108 06"
  const t = s.replace(/^\s*TASK\s*/i, '');
  if (/^[\d\s\-\u2212\u2013]+$/.test(t)) {
    const d = t.replace(/\D/g, '');
    if (d.length === 12) return `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4, 6)}-${d.slice(6, 9)}-${d.slice(9, 12)}`;
  }
  return null;
}

/** "21-51-01", "21 51", "2151", "21" -> "21-51-01" style prefix used for ATA / MEL lookups */
export function normAtaPrefix(s: string): string {
  const digits = s.replace(/[^0-9]/g, '').slice(0, 6);
  return digits.replace(/(\d\d)(?=\d)/g, '$1-');
}

/* ------------------------------------------------------------------ storage */
const DB = 'fim-q400';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function kvGet<T>(key: string): Promise<T | undefined> {
  try {
    const db = await idb();
    return await new Promise((res, rej) => {
      const q = db.transaction('kv').objectStore('kv').get(key);
      q.onsuccess = () => res(q.result as T);
      q.onerror = () => rej(q.error);
    });
  } catch {
    return undefined;
  }
}
export async function kvSet(key: string, val: unknown) {
  try {
    const db = await idb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    /* storage unavailable: app still works for this visit */
  }
}

export function lsGet<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : def;
  } catch {
    return def;
  }
}
export function lsSet(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export const DEFAULT_SETTINGS: Settings = { msn: '', engineer: '', reg: '', ammUrl: '', wmUrl: '', fimPdfUrl: '' };

/* ------------------------------------------------------------------ data loading */
export type Source = 'embedded' | 'local' | 'server' | 'demo' | 'locked';

export async function loadData(): Promise<{ data: FimData; source: Source }> {
  // Offline single-file build: the FIM data is embedded in the page itself.
  const embedded = document.getElementById('fim-data');
  if (embedded?.textContent && embedded.textContent.trim().startsWith('{')) {
    const d = JSON.parse(embedded.textContent) as FimData;
    if (d?.tasks?.length) return { data: d, source: 'embedded' };
  }
  const cached = await kvGet<FimData>('fim');
  if (cached?.tasks?.length) return { data: cached, source: 'local' };
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}data/fim.json`, { cache: 'no-cache' });
    if (r.ok) {
      const d = JSON.parse(await r.text()) as FimData;
      if (d?.tasks?.length) return { data: d, source: 'server' };
    }
  } catch {
    /* no server copy */
  }
  // Encrypted station copy published with the app: needs the access code once per device.
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}fim.enc`, { cache: 'no-cache' });
    if (r.ok) {
      const buf = new Uint8Array(await r.arrayBuffer());
      if (new TextDecoder().decode(buf.slice(0, 9)) === 'FIMQ400E1') {
        lockedBlob = buf;
        const demo = await fetch(`${import.meta.env.BASE_URL}demo.json`).then((x) => x.json());
        return { data: demo as FimData, source: 'locked' };
      }
    }
  } catch {
    /* no encrypted copy */
  }
  if (location.protocol === 'file:') throw new Error('This offline file has no FIM data inside. Build it with: npm run build:offline -- path/to/fim.json');
  const r = await fetch(`${import.meta.env.BASE_URL}demo.json`);
  return { data: (await r.json()) as FimData, source: 'demo' };
}

let lockedBlob: Uint8Array | null = null;
export const getLockedBlob = () => lockedBlob;

/** Decrypts the station copy with the access code, saves it (and the code) on this device. */
export async function unlockData(code: string): Promise<FimData> {
  if (!lockedBlob) throw new Error('No encrypted FIM on this site.');
  const d = await decryptFim(lockedBlob, code);
  await kvSet('fim', d);
  await kvSet('stationCode', code.trim().toUpperCase());
  await kvSet('stationHash', await sha256(lockedBlob));
  try { await navigator.storage?.persist?.(); } catch { /* ignore */ }
  return d;
}

export function validateData(d: unknown): d is FimData {
  const x = d as FimData;
  return !!x && Array.isArray(x.tasks) && !!x.meta && x.tasks.every((t) => typeof t.id === 'string');
}

/* ------------------------------------------------------------------ MEL map (CSV) */
export function parseMelCsv(text: string): MelMapItem[] {
  const rows = text.split(/\r?\n/).filter((l) => l.trim());
  if (!rows.length) return [];
  const split = (l: string) => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if ((ch === ',' || ch === ';') && !q) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const head = split(rows[0]).map((h) => h.toLowerCase());
  const hasHead = head.some((h) => /mel|item|title|ata|task/.test(h));
  const idx = (re: RegExp, def: number) => {
    const i = head.findIndex((h) => re.test(h));
    return hasHead && i >= 0 ? i : def;
  };
  const iItem = idx(/mel|item/, 0);
  const iTitle = idx(/title|desc|system/, 1);
  const iAta = idx(/^ata/, 2);
  const iTasks = idx(/fim|task/, 3);
  return rows.slice(hasHead ? 1 : 0).map((l) => {
    const c = split(l);
    const tasks = (c[iTasks] || '')
      .split(/[\s|/]+/)
      .map((x) => normTaskId(x))
      .filter(Boolean) as string[];
    const item = normAtaPrefix(c[iItem] || '') || c[iItem];
    return { item, title: c[iTitle] || '', ata: normAtaPrefix(c[iAta] || item), tasks };
  });
}

/* ------------------------------------------------------------------ effectivity */
export type EffStatus = 'yes' | 'cond' | 'no';

/**
 * Does an effectivity label apply to the aircraft's FIM effectivity number?
 *  yes  - the number is in an unconditional range (or no number set / label is ALL)
 *  cond - the number is only in a range that depends on SB status (e.g. "Post SB84-34-10")
 *  no   - the number is in no range at all
 * Safety rule: a step is hidden only on "no".
 */
export function effStatus(task: Task, eff: string | undefined | null, msn: string): EffStatus {
  if (!eff || !msn) return 'yes';
  const n = parseInt(msn, 10);
  if (!Number.isFinite(n)) return 'yes';
  const e = task.effMap[eff];
  if (!e) return 'yes';
  const inR = (r: number[][]) => r.some(([a, b]) => n >= a && n <= b);
  if (Array.isArray(e)) return inR(e) ? 'yes' : 'no';
  if (inR(e.r)) return 'yes';
  if (inR(e.c)) return 'cond';
  return 'no';
}

export function effApplies(task: Task, eff: string | undefined | null, msn: string): boolean {
  return effStatus(task, eff, msn) !== 'no';
}

/** SB conditions written in an effectivity label (for the "check SB status" warning). */
export function effSb(task: Task, eff: string | undefined | null): string[] {
  const e = eff ? task.effMap[eff] : undefined;
  return e && !Array.isArray(e) ? e.sb : [];
}

/* ------------------------------------------------------------------ search */
export type Doc = { id: string; title: string; message: string; type: string; cds: string; faults: string; general: string; body: string };

function blockText(b: Block): string {
  return [b.text, b.table || '', ...(b.notes || []).map((n) => n.text), ...(b.children || []).map(blockText)].join(' ');
}

export function buildIndex(tasks: Task[]) {
  const ms = new MiniSearch<Doc>({
    fields: ['id', 'title', 'message', 'type', 'cds', 'faults', 'general', 'body'],
    storeFields: ['id'],
    searchOptions: {
      boost: { message: 5, title: 3, cds: 4, faults: 3, id: 3, general: 1.2, body: 0.4 },
      prefix: true,
      fuzzy: 0.15,
      combineWith: 'AND',
    },
    tokenize: (s) => s.toLowerCase().split(/[\s,.;:()[\]/"']+/).filter(Boolean),
  });
  ms.addAll(
    tasks.map((t) => {
      const general = t.sections.filter((s) => s.role === 'info').flatMap((s) => s.subtasks.flatMap((st) => st.blocks.map(blockText)));
      const body = t.sections.filter((s) => s.role !== 'info').flatMap((s) => s.subtasks.flatMap((st) => st.blocks.map(blockText)));
      return {
        id: t.id,
        title: t.title,
        message: t.message,
        type: t.type || '',
        cds: t.cds.map(([c, n]) => `${c} ${n}`).join(' '),
        faults: (t.faults || []).map((f) => f.join(' ')).join(' '),
        general: general.join(' '),
        body: body.join(' '),
      };
    }),
  );
  return ms;
}

/* ------------------------------------------------------------------ guided steps */
export function flattenSteps(task: Task, msn: string): Step[] {
  const steps: Step[] = [];
  const order: Record<string, number> = { confirm: 1, isolate: 2, closeout: 3 };
  for (const s of task.sections) {
    for (const st of s.subtasks) {
      const role = st.role || s.role;
      if (!order[role]) continue;
      if (!effApplies(task, st.eff, msn)) continue;
      const walk = (b: Block, ctx: string[], path: string) => {
        if (!effApplies(task, b.eff, msn)) return;
        const label = path ? `${path}${b.label}` : b.label;
        if (b.children?.length) {
          // a parent with its own action (table / refs / close-out) is also a step
          if (b.table || b.closeout || (b.refs?.length && !/follow(s|ing)?:\s*$/.test(b.text))) {
            steps.push(mk(b, ctx, label));
          }
          b.children.forEach((c) => walk(c, [...ctx, `${b.label} ${b.text}`], label));
        } else steps.push(mk(b, ctx, label));
      };
      const mk = (b: Block, ctx: string[], label: string): Step => ({
        key: `${task.id}|${s.num}|${st.id}|${label}|${steps.length}`,
        taskId: task.id,
        role,
        section: `${s.num}. ${s.name}`,
        subtaskId: st.id,
        label,
        context: ctx,
        text: b.text,
        table: b.table,
        notes: b.notes,
        refs: b.refs || [],
        closeout: !!b.closeout,
        fix: !!b.fix,
        eff: b.eff || st.eff,
      });
      st.blocks.forEach((b) => walk(b, [], ''));
    }
  }
  return steps;
}

export function refUrl(settings: Settings, doc: string, id: string): string | null {
  const tpl = doc === 'AMM' ? settings.ammUrl : doc === 'WM' ? settings.wmUrl : '';
  if (!tpl) return null;
  return tpl.replace(/\{id\}/g, id).replace(/\{compact\}/g, id.replace(/-/g, ''));
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return '-';
  const d = new Date(iso);
  return isNaN(+d) ? iso : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' });
}
