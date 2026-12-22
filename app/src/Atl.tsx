import { useMemo, useState } from 'react';
import type { Ctx } from './App';
import { flattenSteps } from './lib';
import type { GuideSession, LogEntry, Ref, Task } from './types';

/* ------------------------------------------------------------------ wording helpers */
const clean = (s: string) =>
  s
    .replace(/\(Refer to[^)]*\)/gi, '')
    .replace(/\bDo the Close ?Out\.?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim()
    .replace(/[.:;,]+$/, '');

const refTxt = (refs: Ref[], docs = ['AMM', 'WM', 'FIM', 'IPC', 'SRM']) => {
  const r = refs.filter((x) => docs.includes(x.doc));
  if (!r.length) return '';
  return ' IAW ' + r.map((x) => `${x.doc}${x.doc === 'AMM' || x.doc === 'FIM' ? ' TASK' : ''} ${x.id}`).join(' & ');
};

/** AMM function code (5th group of the task number) */
const fcode = (id: string) => id.split('-')[4] ? id.split('-')[3] : '';

/** Turns an FIM step sentence into a short ATL action line. */
export function stepToAtl(text: string, refs: Ref[] = []): string {
  let t = clean(text);
  // decision steps: "Yes. Do an engine operational test. Does the fault code reoccur? 1 No. ..."
  t = t.replace(/^(?:Yes|No)\.\s*/i, '');
  t = t.split(/(?<=[.?])\s+(?=[A-Z0-9])/)[0].replace(/[.?]$/, '');
  t = t.replace(/^If (the )?(fault|problem) (still )?continues?,?\s*/i, '');
  t = t.replace(/^If (the )?.*? (is|are) (unserviceable|defective|damaged|not correct)[^,]*,\s*/i, '');
  let m: RegExpMatchArray | null;
  // "If the message is X, do the fault isolation for X" -> "FAULT ISOLATION FOR X PERFORMED IAW FIM TASK ..."
  if ((m = t.match(/do the fault isolation(?: procedure)? for (.+?)$/i))) return `FAULT ISOLATION FOR ${m[1]} PERFORMED${refTxt(refs, ['FIM'])}`.toUpperCase();
  t = t.replace(/^If (the )?(message|indication) is [^,]+,\s*/i, '');
  if ((m = t.match(/^(?:remove and )?replace (?:the )?(.+?)$/i))) return `${m[1].replace(/ that follows?/i, '')} REPLACED${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^repair (?:the )?(.+?)$/i))) return `${m[1]} REPAIRED${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^(?:do|make) (?:a |an |the )?(.+? test)\b.*$/i))) return `${m[1]} PERFORMED${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^(?:clean) (?:the )?(.+?)$/i))) return `${m[1]} CLEANED${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^(?:adjust) (?:the )?(.+?)$/i))) return `${m[1]} ADJUSTED${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^(?:reset) (?:the )?(.+?)$/i))) return `${m[1]} RESET${refTxt(refs)}`.toUpperCase();
  if ((m = t.match(/^(?:examine|inspect) (?:the )?(.+?)$/i))) return `${m[1]} INSPECTED${refTxt(refs)}`.toUpperCase();
  return `${t}${refTxt(refs)}`.toUpperCase();
}

function amIgnore(r: Ref) {
  return r.doc !== 'AMM';
}

/** AMM references in a step, turned into "test / retrieval / erase" lines */
function amLines(refs: Ref[]): string[] {
  const out: string[] = [];
  for (const r of refs) {
    if (amIgnore(r)) continue;
    const f = fcode(r.id);
    if (f === '742') out.push(`CDS FAULT DATA RETRIEVED IAW AMM TASK ${r.id}`);
    else if (f === '743') out.push(`CDS FAULT DATA ERASED IAW AMM TASK ${r.id}`);
    else if (/^7[0-3]\d$/.test(f)) out.push(`${f.startsWith('71') ? 'OPERATIONAL' : f.startsWith('72') ? 'FUNCTIONAL' : ''} TEST PERFORMED IAW AMM TASK ${r.id}`.trim());
  }
  return out;
}

function defectLine(t: Task): string {
  const type = (t.type || '').toUpperCase();
  const msg = (t.message || t.title).toUpperCase();
  if (type === 'CAUTION' || type === 'WARNING') return `${msg} ${type} LIGHT ON`;
  if (type === 'ADVISORY') return `${msg} ADVISORY ON`;
  if (type === 'STATUS') return `${msg} STATUS MESSAGE DISPLAYED`;
  return msg;
}

function clearedLine(t: Task): string {
  const type = (t.type || '').toUpperCase();
  const msg = (t.message || t.title).toUpperCase();
  const what = type === 'CAUTION' || type === 'WARNING' ? `${msg} ${type}` : type === 'STATUS' ? `${msg} STATUS MESSAGE` : msg;
  return `NO ${what} OR FAULT. FAULT CLEARED AS PER FIM TASK ${t.id}`;
}

export function buildAtl(ctx: Ctx, taskId: string, session: GuideSession | null): string {
  const t = ctx.byId.get(taskId);
  if (!t) return '';
  const st = ctx.settings;
  const lines: string[] = [];
  const push = (l: string) => {
    const x = l.replace(/\s+/g, ' ').trim();
    if (x && !lines.includes(x)) lines.push(x);
  };

  push(`TROUBLESHOOTING PERFORMED IAW FIM TASK ${t.id}`);

  if (session) {
    const steps = session.log.filter((l: LogEntry) => l.kind === 'done' || l.kind === 'fixed' || l.kind === 'sub');
    for (const l of steps) {
      const refs = l.refs || [];
      amLines(refs).forEach(push);
      if (l.kind === 'sub') {
        const sub = refs.find((r) => r.doc === 'FIM');
        const sid = l.action.match(/\d\d-\d\d-\d\d-\d{3}-\d{3}/)?.[0] || sub?.id;
        if (sid) push(`FAULT ISOLATION PERFORMED IAW FIM TASK ${sid}`);
      }
      if (l.kind === 'fixed' && l.text) push(stepToAtl(l.text, refs));
    }
    const fixed = session.log.some((l) => l.kind === 'fixed' || /fault corrected/i.test(l.action));
    push(fixed ? clearedLine(t) : `FAULT NOT ISOLATED. FURTHER TROUBLESHOOTING REQUIRED IAW FIM TASK ${t.id}`);
  } else {
    // no guided session: generic entry from the task's confirmation / close-out
    const steps = flattenSteps(t, st.msn);
    steps.filter((x) => x.role === 'confirm').forEach((x) => amLines(x.refs).forEach(push));
    push('<ACTION TAKEN, e.g. COMPONENT REPLACED IAW AMM TASK XX-XX-XX-000-801 / 400-801>');
    steps.filter((x) => x.role === 'closeout').forEach((x) => amLines(x.refs).forEach(push));
    push(clearedLine(t));
  }

  const today = new Date();
  const date = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
  const head = [
    `A/C REG : ${st.reg || '-'}        DATE : ${date}`,
    `DEFECT  : ${defectLine(t)}`,
    '',
    'ACTION TAKEN :',
  ];
  const body = lines.map((l, i) => `LINE ${i + 1} : ${l}`);
  const foot = ['', `SIGN    : ${st.engineer || '____________________'}`];
  return [...head, ...body, ...foot].join('\n');
}

/* ------------------------------------------------------------------ pop-up */
export function AtlModal({ ctx, taskId, session, onClose }: { ctx: Ctx; taskId: string; session: GuideSession | null; onClose: () => void }) {
  const initial = useMemo(() => buildAtl(ctx, taskId, session), [ctx, taskId, session]);
  const [text, setText] = useState(initial);
  const [edit, setEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="atl-backdrop" onClick={onClose}>
      <div className="atl-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="ATL entry">
        <div className="atl-bar">
          <span>// ATL — AIRCRAFT TECHNICAL LOG ENTRY</span>
          <button className="atl-x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {edit ? (
          <textarea className="atl-code" value={text} onChange={(e) => setText(e.target.value)} rows={Math.max(12, text.split('\n').length + 2)} spellCheck={false} />
        ) : (
          <pre className="atl-code">{text}</pre>
        )}
        <div className="atl-actions">
          <button onClick={copy}>{copied ? '✓ Copied' : '⧉ Copy'}</button>
          <button onClick={() => setEdit(!edit)}>{edit ? '✓ Done editing' : '✎ Edit'}</button>
          <button onClick={() => setText(initial)}>↺ Reset</button>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="atl-note">Suggested wording. Check it against the work actually done before you sign the tech log.</div>
      </div>
    </div>
  );
}
