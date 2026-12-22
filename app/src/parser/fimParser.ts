/*
 * FIM task parser for the browser — a line-by-line port of ingest/fim_ingest.py.
 * Input: the layout text of a FIM PDF (see pdfText.ts). Output: Task objects in the
 * same shape as fim.json. Kept in step with the Python version by tests/parity.
 */
import type { Block, Note, Ref, Section, SectionRole, Subtask, Task } from '../types';

const DASHES: Record<string, string> = { '\u2212': '-', '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u00ad': '-' };
const BULLET = '\u2013';
const ID = String.raw`\d\d-\d\d-\d\d-\d{3}-\d{3}`;
const TASK_RE = new RegExp(String.raw`^\s*TASK\s+(${ID})\s*$`);
const SUBTASK_RE = new RegExp(String.raw`^\s*Subtask\s+(${ID})\s*$`);
const SECTION_RE = /^\s{0,6}(\d{1,2})\.\s+([A-Z][A-Za-z\- /&]+?)\s*$/;
const EFF_RE = /^\s*\*\*ON A\/C\s+(.+?)\s*$/;
const LABEL_RE = /^(\s*)(?:([A-Z])\.|\((\d{1,2})\)|\(([a-z])\)|(\d{1,2})\)|([a-z])\))\s+(\S.*)$/;
const NOTE_RE = /^\s*(NOTE|CAUTION|WARNING)\s*:\s*(.*)$/;
const REF_RE = /\b(FIM|AMM|WM|IPC|SRM|SSM|MEL|CMM)\s*(?:TASK\s*)?(\d\d-\d\d-\d\d(?:-\d{3}-\d{3}|-\d+[A-Z]?|-\d\d)?)/g;
const CDS_RE = new RegExp(String.raw`^\s*${BULLET}\s*([0-9A-F]{4})\s*-\s*(.+?)\.?\s*$`);
const KNOWN_TYPES = new Set(['Status', 'Caution', 'Warning', 'Advisory', 'Observed', 'Maintenance', 'Cds', 'Bite']);
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const NOISE = [/^\s*FAULT ISOLATION MANUAL\s*$/, /^\s*MAINTENANCE PRACTICES\s*$/, /^\s*EFFECTIVITY:.*$/, /^\s*\d\d-\d\d-\d\d\s*$/];
const FOOT_PAGE = /^\s*(\d\d-\d\d-\d\d)?\s*(?:([A-Z][a-z]{2}))?\s*Page\s+(\d+(?:\.\d+)?)\s*$/;
const FOOT_ATA_MON = /^\s*\d\d-\d\d-\d\d\s+([A-Z][a-z]{2})\s*$/;
const FOOT_DATE = /^\s*(?:([A-Z][a-z]{2})\s+)?(\d\d)\/(\d{4})\s*$/;
const FOOT_ONE = /^\s*\d\d-\d\d-\d\d\s+Page\s+\d+\s+([A-Z][a-z]{2})\s+(\d\d)\/(\d{4})\s*$/;
const REFROW_RE = /^\s*(?:FIM|AMM|WM|IPC|SRM|SSM|CMM|SB|SIL)\s+(?:TASK\s+)?\d\d-\S+\s{3,}\S/;
export const FIX_RE =
  /^(?:(?:Yes|No)\.\s*)?(?:If [^.]*?,\s*)?(?:remove and )?(?:replace|repair|install a new|reinstall|return to service)\b|\bReturn to service\b/i;
const SB_RE = /\b(?:Pre|Post)\s+SB\s?\d+(?:-[0-9A-Z]+)+/gi;
const EFF_CONT = /^(?:\d{3}|and\b|or\b|ON A\/C|A\/C|SB\d|Pre\b|Post\b|\(|\d{1,3}\)|[A-Z]?\d*-?\d+\))/;

export type EffFull = { r: number[][]; c: number[][]; sb: string[] };

export function normalise(text: string): string {
  for (const [k, v] of Object.entries(DASHES)) text = text.split(k).join(v);
  return text.replace(/\u2019/g, "'").replace(/\u201c/g, '"').replace(/\u201d/g, '"');
}

export function sectionRole(name: string): SectionRole {
  const n = name.toLowerCase().replace(/-/g, ' ');
  if (n.trim() === 'general' || n.includes('possible cause') || n.includes('supporting data')) return 'info';
  if (n.startsWith('job set')) return 'setup';
  if (n.includes('confirmation')) return 'confirm';
  if (n.includes('close')) return 'closeout';
  return 'isolate';
}

export function parseEffFull(s: string): EffFull | null {
  s = s.trim().replace(/\.+$/, '').replace(/\s+/g, ' ');
  if (s.toUpperCase().startsWith('ALL')) return null;
  const groups = s.split(/\band ON A\/C\b|\bON A\/C\b/);
  const r: number[][] = [], c: number[][] = [], sb: string[] = [];
  for (const g of groups) {
    if (!g.trim()) continue;
    const conds = g.match(SB_RE) || [];
    let nums = g.replace(SB_RE, ' ');
    if (conds.length) nums = nums.split(/\b(?:and|or)\b|[()]/)[0];
    const rng: number[][] = [];
    for (const part of nums.split(/[,\s]+/)) {
      const m = part.match(/^(\d{1,4})(?:-(\d{1,4}))?$/);
      if (m) rng.push([+m[1], +(m[2] || m[1])]);
    }
    if (conds.length) {
      c.push(...rng);
      for (const x of conds) if (!sb.includes(x)) sb.push(x);
    } else r.push(...rng);
  }
  if (!r.length && !c.length) return null;
  return { r, c, sb };
}

export function parseEff(s: string): number[][] | null {
  const f = parseEffFull(s);
  if (!f) return null;
  const all = [...f.r, ...f.c];
  return all.length ? all : null;
}

type B = {
  label: string; level: number; lines: string[]; table: string[];
  notes: { kind: string; lines: string[] }[]; eff: string | null; children: B[];
};

function levelOf(m: RegExpMatchArray): [number, string] {
  if (m[2]) return [1, m[2] + '.'];
  if (m[3]) return [2, '(' + m[3] + ')'];
  if (m[4]) return [3, '(' + m[4] + ')'];
  if (m[5]) return [4, m[5] + ')'];
  return [5, m[6] + ')'];
}

const lstripLen = (l: string) => l.length - l.replace(/^\s+/, '').length;
const lowerWords = (s: string) => (s.match(/[a-z]{3,}/g) || []).length;

function isTableRow(line: string, block: B | null): boolean {
  const s = line.trim();
  if (REFROW_RE.test(line) || /^\s*REFERENCE\s{3,}DESIGNATION/.test(line)) return true;
  if (!s) return false;
  const gaps = (line.match(/\S\s{3,}(?=\S)/g) || []).length;
  const words = lowerWords(s);
  if (gaps >= 1 && words < 4) return true;
  if (block && words === 0 && s.length < 40) return true;
  return false;
}

function join(lines: string[]): string {
  let txt = lines
    .filter((l) => l.trim())
    .map((l) => (l.startsWith('\n') ? '\n' + l.trim() : l.trim()))
    .join(' ');
  txt = txt.replace(/(\w)- (\w)/g, '$1-$2');
  txt = txt.replace(/[ \t]{2,}/g, ' ');
  return txt.replace(/ ?\n ?/g, '\n').trim();
}

export function refsIn(text: string): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const m of text.matchAll(REF_RE)) {
    const k = m[1] + '|' + m[2];
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ doc: m[1], id: m[2] });
    }
  }
  return out;
}

function trimIndent(rows: string[]): string {
  const r = rows.map((x) => x.replace(/\s+$/, ''));
  const ind = Math.min(...r.filter((x) => x.trim()).map(lstripLen), Infinity);
  return r.map((x) => x.slice(Number.isFinite(ind) ? ind : 0)).join('\n');
}

function blockToDict(b: B): Block {
  const text = join(b.lines);
  const d: Block = { label: b.label, text };
  if (b.table.length) d.table = trimIndent(b.table);
  if (b.notes.length) d.notes = b.notes.map((n) => ({ kind: n.kind, text: join(n.lines) }));
  if (b.eff) d.eff = b.eff;
  const r = refsIn(text + ' ' + (d.notes || []).map((n) => n.text).join(' '));
  if (r.length) d.refs = r;
  if (/\bdo the close ?out\b/i.test(text)) d.closeout = true;
  else if (FIX_RE.test(text)) d.fix = true;
  if (b.children.length) d.children = b.children.map(blockToDict);
  return d;
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Parses ONE task. `raw` is the layout text of the task's pages. */
export function parseTaskText(raw: string, filename = ''): Task {
  const text = normalise(raw);
  const lines = text.replace(/\f/g, '\n').split('\n');
  let taskId: string | null = null;
  const titleLines: string[] = [];
  const revDates: string[] = [];
  let pendingMonth: string | null = null;
  let effLabel = 'ALL';
  let effRanges: number[][] | null = null;
  const effLabels: string[] = [];
  let effOpen = false;
  type S = { num: number; name: string; subtasks: { id: string | null; blocks: B[]; eff: string | null; pre: { kind: string; lines: string[] }[] }[] };
  const sections: S[] = [];
  let curSection: S | null = null;
  let curSub: S['subtasks'][number] | null = null;
  let stack: B[] = [];
  let curNote: { kind: string; lines: string[] } | null = null;
  let inTitle = false;

  const container = () => {
    if (!curSection) return null;
    if (!curSub) {
      curSub = { id: null, blocks: [], eff: effRanges ? effLabel : null, pre: [] };
      curSection.subtasks.push(curSub);
    }
    return curSub;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim()) continue;
    if (NOISE.some((p) => p.test(line))) continue;
    const fam = line.match(FOOT_ATA_MON);
    if (fam && MONTHS.includes(fam[1])) {
      pendingMonth = fam[1];
      continue;
    }
    const fp = line.match(FOOT_PAGE);
    if (fp) {
      pendingMonth = fp[2] || pendingMonth;
      continue;
    }
    const fd = line.match(FOOT_DATE);
    if (fd) {
      const mon = fd[1] || pendingMonth;
      if (!mon && +fd[2] >= 1 && +fd[2] <= 12) revDates.push(iso(+fd[3], +fd[2], 1));
      else if (mon && MONTHS.includes(mon)) revDates.push(iso(+fd[3], MONTHS.indexOf(mon) + 1, +fd[2]));
      pendingMonth = null;
      continue;
    }
    const f1 = line.match(FOOT_ONE);
    if (f1) {
      if (MONTHS.includes(f1[1])) revDates.push(iso(+f1[3], MONTHS.indexOf(f1[1]) + 1, +f1[2]));
      continue;
    }
    if (effOpen) {
      const st = line.trim();
      if (EFF_CONT.test(st) && !TASK_RE.test(line) && !SUBTASK_RE.test(line) && !(SECTION_RE.test(line) && taskId) && !LABEL_RE.test(line)) {
        effLabel = (effLabel + ' ' + st).replace(/\s+/g, ' ').trim();
        effRanges = parseEff(effLabel);
        continue;
      }
      effOpen = false;
      if (!effLabels.includes(effLabel)) effLabels.push(effLabel);
    }
    const em = line.match(EFF_RE);
    if (em) {
      effLabel = em[1].trim().replace(/\s+/g, ' ');
      effOpen = true;
      effRanges = parseEff(effLabel);
      continue;
    }
    const tm = line.match(TASK_RE);
    if (tm && taskId === null) {
      taskId = tm[1];
      inTitle = true;
      continue;
    }
    const sm = line.match(SECTION_RE);
    if (sm && taskId && sm[2].length < 70) {
      inTitle = false;
      curSection = { num: +sm[1], name: sm[2].trim(), subtasks: [] };
      sections.push(curSection);
      curSub = null;
      stack = [];
      curNote = null;
      continue;
    }
    if (inTitle) {
      titleLines.push(line.trim());
      continue;
    }
    if (!curSection) continue;
    const sub = line.match(SUBTASK_RE);
    if (sub) {
      curSub = { id: sub[1], blocks: [], eff: effRanges ? effLabel : null, pre: [] };
      curSection.subtasks.push(curSub);
      stack = [];
      curNote = null;
      continue;
    }
    const effNow = effRanges ? effLabel : null;
    const nm = line.match(NOTE_RE);
    if (nm) {
      curNote = { kind: nm[1], lines: [nm[2]] };
      if (stack.length) stack[stack.length - 1].notes.push(curNote);
      else container()!.pre.push(curNote);
      continue;
    }
    const lm = line.match(LABEL_RE);
    if (lm) {
      curNote = null;
      const [level, label] = levelOf(lm);
      const blk: B = { label, level, lines: [lm[7]], table: [], notes: [], eff: effNow, children: [] };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(blk);
      else container()!.blocks.push(blk);
      stack.push(blk);
      continue;
    }
    if (curNote && !isTableRow(line, null)) {
      curNote.lines.push(line);
      continue;
    }
    if (stack.length) {
      const top = stack[stack.length - 1];
      const last = top.lines[top.lines.length - 1].replace(/\s+$/, '');
      const mid = !top.table.length && !/[.:;!?]$/.test(last) && !/\S\s{3,}\S/.test(line.trim());
      if (mid) top.lines.push(line);
      else if (isTableRow(line, top)) top.table.push(line);
      else if (top.table.length && REFROW_RE.test(top.table[top.table.length - 1]) && lstripLen(line) >= 30) top.table.push(line);
      else if (top.table.length && !line.trim().startsWith(BULLET) && lowerWords(line) < 3) top.table.push(line);
      else if (line.trim().startsWith(BULLET)) top.lines.push('\n' + line.trim().replace(BULLET, '\u2022'));
      else top.lines.push(line);
    } else container()!.pre.push({ kind: 'TEXT', lines: [line] });
  }
  if (effOpen && !effLabels.includes(effLabel)) effLabels.push(effLabel);

  const title = titleLines.join(' ').trim().replace(/\s+/g, ' ').replace(/\s*-\s*(Fault Isolation|FAULT ISOLATION)\s*$/, ' - $1');
  const tmatch = title.match(/^(.*?)\s*\(([^()]+)\)\s*-\s*Fault Isolation\s*$/);
  let message = tmatch ? tmatch[1].trim() : title.replace(/\s*-\s*Fault Isolation\s*$/, '');
  let type: string | null = tmatch ? tmatch[2].trim() : null;
  if (type) {
    const cap = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
    if (KNOWN_TYPES.has(cap)) type = cap;
    else {
      message = title.replace(/\s*-\s*Fault Isolation\s*$/, '');
      type = null;
    }
  }

  const outSections: Section[] = sections.map((s) => ({
    num: s.num,
    name: s.name,
    role: sectionRole(s.name),
    subtasks: s.subtasks.map((st) => {
      const blocks = st.blocks.map(blockToDict);
      const pre: Note[] = [];
      for (const p of st.pre) {
        const t = p.kind === 'TEXT' ? p.lines.map((l) => l.replace(/\s+$/, '')).join('\n') : join(p.lines);
        if (pre.length && p.kind === 'TEXT' && pre[pre.length - 1].kind === 'TEXT') pre[pre.length - 1].text += '\n' + t;
        else pre.push({ kind: p.kind, text: t });
      }
      for (const p of pre) if (p.kind === 'TEXT') p.text = trimIndent(p.text.split('\n'));
      let role = sectionRole(s.name);
      if (role === 'setup' && st.id && !st.id.split('-')[3].startsWith('9') && blocks.length) role = 'isolate';
      const item: Subtask = { id: st.id, blocks, role };
      if (pre.length) item.pre = pre;
      if (st.eff) item.eff = st.eff;
      const r = refsIn(pre.map((p) => p.text).join(' '));
      if (r.length) item.refs = r;
      return item;
    }),
  }));

  const cds: [string, string][] = [];
  for (const l of text.split('\n')) {
    const m = l.match(CDS_RE);
    if (m && !cds.some((c) => c[0] === m[1])) cds.push([m[1], m[2].trim()]);
  }
  if (!taskId) {
    const m = filename.match(new RegExp(`FIM(${ID})`));
    taskId = m ? m[1] : null;
  }
  const links = Array.from(
    new Set(refsIn(text).filter((r) => r.doc === 'FIM' && r.id.length === 16 && r.id !== taskId).map((r) => r.id)),
  ).sort();
  const effMap: Task['effMap'] = {};
  for (const lab of effLabels) {
    const f = parseEffFull(lab);
    if (f) effMap[lab] = f.c.length || f.sb.length ? f : f.r;
  }
  return {
    id: taskId || '',
    ata: taskId ? taskId.slice(0, 8) : '',
    chapter: taskId ? taskId.slice(0, 2) : '',
    title,
    message,
    type,
    rev: revDates.length ? revDates.sort()[revDates.length - 1] : null,
    cds,
    links,
    linkedFrom: [],
    effMap,
    sections: outSections,
    file: filename.split(/[\\/]/).pop() || '',
  };
}

/**
 * A PDF may hold one task (a FIM task file) or several (a revision package / chapter).
 * Splits the text at every "TASK xx-xx-xx-xxx-xxx" heading and parses each part.
 * Lines before a TASK heading on the same page (effectivity) go with that task.
 */
export function parseFimPdfText(raw: string, filename = ''): Task[] {
  const pages = normalise(raw).split('\f');
  // a real task heading: "TASK xx-xx-xx-810-xxx" followed within a few lines by "1. General"
  const isHeading = (lines: string[], i: number) => {
    const m = lines[i].match(TASK_RE);
    if (!m || m[1].split('-')[3] !== '810') return false;
    for (let k = i + 1; k < Math.min(lines.length, i + 10); k++) if (/^\s{0,6}1\.\s+General\b/.test(lines[k])) return true;
    return false;
  };
  const chunks: string[][] = [];
  let cur: string[] | null = null;
  let curId = '';
  for (const page of pages) {
    const lines = page.split('\n');
    const idx = lines.findIndex((_, i) => isHeading(lines, i));
    const id = idx >= 0 ? lines[idx].match(TASK_RE)![1] : '';
    if (idx >= 0 && id !== curId) {
      // effectivity lines just above the TASK heading belong to the new task
      let start = idx;
      while (start > 0 && (EFF_RE.test(lines[start - 1]) || EFF_CONT.test(lines[start - 1].trim()))) start--;
      if (cur && start > 0) cur.push(lines.slice(0, start).join('\n'));
      cur = [lines.slice(start).join('\n')];
      curId = id;
      chunks.push(cur);
    } else if (cur) cur.push(page);
  }
  return chunks.map((c) => parseTaskText(c.join('\f'), filename)).filter((t) => t.id);
}
