/*
 * FIM revision updates from PDF, inside the browser.
 *  1. readFimPdf: pdf.js -> layout text -> fimParser -> Task[]
 *  2. compareTask: what changed against the task already loaded
 *  3. applyUpdate / undoUpdate: change the data, keep a backup for undo
 */
import type { Block, FimData, Task } from './types';
import { parseFimPdfText } from './parser/fimParser';
import { pdfToLayoutText, type PdfDoc } from './parser/pdfText';
import { kvGet, kvSet } from './lib';

/* ------------------------------------------------------------------ 1. read */
let pdfjsReady: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfjs() {
  if (!pdfjsReady) {
    pdfjsReady = (async () => {
      const pdfjs = await import('pdfjs-dist');
      // run pdf.js in the page (no separate worker file) so it also works in the offline single file
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs');
      (globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = worker;
      return pdfjs;
    })();
  }
  return pdfjsReady;
}

export type ReadResult = { file: string; tasks: Task[]; pages: number; error?: string };

export async function readFimPdf(file: File, onProgress?: (msg: string) => void): Promise<ReadResult> {
  try {
    const pdfjs = await loadPdfjs();
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
    const text = await pdfToLayoutText(doc as unknown as PdfDoc, (n, t) => onProgress?.(`${file.name}: page ${n}/${t}`));
    const tasks = parseFimPdfText(text, file.name);
    const pages = doc.numPages;
    await doc.destroy();
    if (!tasks.length) return { file: file.name, tasks, pages, error: 'No FIM task found (expects pages with "TASK xx-xx-xx-810-xxx" and "1. General").' };
    return { file: file.name, tasks, pages };
  } catch (e) {
    return { file: file.name, tasks: [], pages: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ------------------------------------------------------------------ 2. compare */
export type DiffLine = { op: '=' | '+' | '-'; text: string };
export type Change = {
  task: Task;
  old: Task | null;
  /** samerev: text differs but the revision date is the same (usually just how the PDF was read) */
  status: 'new' | 'changed' | 'same' | 'older' | 'samerev';
  added: number;
  removed: number;
  diff: DiffLine[];
};

/** A task as readable lines: title, effectivity, sections, steps (with labels), tables, notes. */
export function taskLines(t: Task): string[] {
  const out: string[] = [`TITLE: ${t.title}`];
  for (const k of Object.keys(t.effMap)) out.push(`EFFECTIVITY: ON A/C ${k}`);
  const walk = (b: Block, d: number) => {
    const ind = '  '.repeat(d);
    out.push(`${ind}${b.label} ${b.text.replace(/\n/g, ' ')}`);
    if (b.table) b.table.split('\n').forEach((r) => out.push(`${ind}    | ${r.trim()}`));
    (b.notes || []).forEach((n) => out.push(`${ind}    ${n.kind}: ${n.text}`));
    (b.children || []).forEach((c) => walk(c, d + 1));
  };
  for (const s of t.sections) {
    out.push(`${s.num}. ${s.name.toUpperCase()}`);
    for (const st of s.subtasks) {
      if (st.id) out.push(`Subtask ${st.id}${st.eff ? `  (ON A/C ${st.eff})` : ''}`);
      (st.pre || []).forEach((p) => p.text.split('\n').forEach((r) => out.push(`    ${p.kind === 'TEXT' ? '| ' : p.kind + ': '}${r.trim()}`)));
      st.blocks.forEach((b) => walk(b, 0));
    }
  }
  return out.map((l) => l.replace(/\s+/g, ' ').trimEnd());
}

/** Comparison key: spacing and dash style never count as a change (real revisions change words). */
export const lineKey = (l: string) => l.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, '').toUpperCase();

/** Line diff (longest common subsequence on the comparison keys). */
export function diffLines(a: string[], b: string[]): DiffLine[] {
  const n = a.length, m = b.length;
  const ka = a.map(lineKey), kb = b.map(lineKey);
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = ka[i] === kb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (ka[i] === kb[j]) { out.push({ op: '=', text: b[j] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: '-', text: a[i++] });
    else out.push({ op: '+', text: b[j++] });
  }
  while (i < n) out.push({ op: '-', text: a[i++] });
  while (j < m) out.push({ op: '+', text: b[j++] });
  return out;
}

export function compareTask(t: Task, data: FimData): Change {
  const old = data.tasks.find((x) => x.id === t.id) || null;
  if (!old) {
    const lines = taskLines(t);
    return { task: t, old: null, status: 'new', added: lines.length, removed: 0, diff: lines.map((text) => ({ op: '+', text })) };
  }
  const diff = diffLines(taskLines(old), taskLines(t));
  const added = diff.filter((d) => d.op === '+').length;
  const removed = diff.filter((d) => d.op === '-').length;
  let status: Change['status'] = added || removed ? 'changed' : 'same';
  if (status === 'changed' && old.rev && t.rev && t.rev < old.rev) status = 'older';
  else if (status === 'changed' && old.rev && t.rev && t.rev === old.rev) status = 'samerev';
  return { task: t, old, status, added, removed, diff };
}

/* ------------------------------------------------------------------ 3. apply / undo */
export type UpdateRecord = {
  id: string;
  date: string;
  files: string[];
  tasks: { id: string; action: 'added' | 'replaced'; oldRev: string | null; newRev: string | null }[];
  /** the tasks as they were before (null = task did not exist) */
  backup: Record<string, Task | null>;
  undone?: string;
};

function relink(data: FimData) {
  const ids = new Set(data.tasks.map((t) => t.id));
  for (const t of data.tasks) t.linkedFrom = [];
  const by = new Map(data.tasks.map((t) => [t.id, t]));
  for (const t of data.tasks) for (const l of t.links) if (ids.has(l)) by.get(l)!.linkedFrom.push(t.id);
}

export async function applyUpdate(data: FimData, changes: Change[], files: string[]): Promise<{ data: FimData; record: UpdateRecord }> {
  const next: FimData = { ...data, tasks: [...data.tasks], meta: { ...data.meta } };
  const record: UpdateRecord = { id: 'u' + Date.now(), date: new Date().toISOString(), files, tasks: [], backup: {} };
  for (const c of changes) {
    const i = next.tasks.findIndex((x) => x.id === c.task.id);
    const incoming: Task = { ...c.task };
    if (i >= 0) {
      const old = next.tasks[i];
      // keep the links that come from outside the task text
      incoming.faults = old.faults;
      incoming.mel = old.mel;
      record.backup[old.id] = old;
      record.tasks.push({ id: old.id, action: 'replaced', oldRev: old.rev, newRev: incoming.rev });
      next.tasks[i] = incoming;
    } else {
      record.backup[incoming.id] = null;
      record.tasks.push({ id: incoming.id, action: 'added', oldRev: null, newRev: incoming.rev });
      next.tasks.push(incoming);
    }
  }
  next.tasks.sort((a, b) => a.id.localeCompare(b.id));
  relink(next);
  next.meta.taskCount = next.tasks.length;
  const revs = next.tasks.map((t) => t.rev).filter(Boolean).sort() as string[];
  next.meta.latestPageRev = revs[revs.length - 1] || next.meta.latestPageRev;
  const hist = (await kvGet<UpdateRecord[]>('updates')) || [];
  await kvSet('updates', [record, ...hist].slice(0, 50));
  await kvSet('fim', next);
  return { data: next, record };
}

export async function undoUpdate(data: FimData, recordId: string): Promise<FimData> {
  const hist = (await kvGet<UpdateRecord[]>('updates')) || [];
  const rec = hist.find((h) => h.id === recordId);
  if (!rec || rec.undone) return data;
  const next: FimData = { ...data, tasks: [...data.tasks], meta: { ...data.meta } };
  for (const [id, old] of Object.entries(rec.backup)) {
    const i = next.tasks.findIndex((x) => x.id === id);
    if (old === null) { if (i >= 0) next.tasks.splice(i, 1); }
    else if (i >= 0) next.tasks[i] = old;
    else next.tasks.push(old);
  }
  next.tasks.sort((a, b) => a.id.localeCompare(b.id));
  relink(next);
  next.meta.taskCount = next.tasks.length;
  rec.undone = new Date().toISOString();
  await kvSet('updates', hist);
  await kvSet('fim', next);
  return next;
}

/** Tasks updated on this device, newest version of each (re-applied after a station refresh). */
export async function localUpdatedTasks(data: FimData): Promise<Task[]> {
  const hist = (await kvGet<UpdateRecord[]>('updates')) || [];
  const ids = new Set(hist.filter((h) => !h.undone).flatMap((h) => h.tasks.map((t) => t.id)));
  return data.tasks.filter((t) => ids.has(t.id));
}
