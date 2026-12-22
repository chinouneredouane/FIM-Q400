import type { Block, Note, Ref, Task } from './types';
import { effSb, effStatus, refUrl } from './lib';
import type { Ctx } from './App';

/** Turns "Refer to FIM TASK 21-25-00-810-805" inside text into links. */
export function RichText({ text, ctx }: { text: string; ctx: Ctx }) {
  const parts = text.split(/((?:FIM|AMM|WM|IPC|SRM)\s*(?:TASK\s*)?\d\d-\d\d-\d\d(?:-\d{3}-\d{3}|-\d+[A-Z]?)?)/g);
  const lines: React.ReactNode[] = [];
  parts.forEach((p, i) => {
    const m = p.match(/^(FIM|AMM|WM|IPC|SRM)\s*(?:TASK\s*)?(\S+)$/);
    if (m) lines.push(<RefLink key={i} r={{ doc: m[1], id: m[2] }} ctx={ctx} inline />);
    else
      p.split('\n').forEach((seg, j, arr) => {
        lines.push(<span key={`${i}-${j}`}>{seg}</span>);
        if (j < arr.length - 1) lines.push(<br key={`${i}-${j}-br`} />);
      });
  });
  return <>{lines}</>;
}

export function RefLink({ r, ctx, inline }: { r: Ref; ctx: Ctx; inline?: boolean }) {
  const label = `${r.doc}${r.doc === 'FIM' || r.doc === 'AMM' ? ' TASK' : ''} ${r.id}`;
  if (r.doc === 'FIM') {
    const exists = ctx.byId.has(r.id);
    return exists ? (
      <a className={inline ? 'ref fim' : 'chip ref fim'} href={`#/task/${r.id}`} title={ctx.byId.get(r.id)!.title}>
        {label}
      </a>
    ) : (
      <span className={inline ? 'ref missing' : 'chip ref missing'} title="Not in the loaded FIM data">{label}</span>
    );
  }
  const url = refUrl(ctx.settings, r.doc, r.id);
  return url ? (
    <a className={inline ? 'ref ext' : 'chip ref ext'} href={url} target="_blank" rel="noreferrer">{label}</a>
  ) : (
    <span className={inline ? 'ref ext' : 'chip ref ext'} onClick={() => navigator.clipboard?.writeText(r.id)} title="Click to copy the task number">
      {label}
    </span>
  );
}

export function Notes({ notes, ctx }: { notes?: Note[]; ctx: Ctx }) {
  if (!notes?.length) return null;
  return (
    <>
      {notes.map((n, i) =>
        n.kind === 'TEXT' ? (
          <pre key={i} className="table">{n.text}</pre>
        ) : (
          <div key={i} className={`note n-${n.kind.toLowerCase()}`}>
            <b>{n.kind}:</b> <RichText text={n.text} ctx={ctx} />
          </div>
        ),
      )}
    </>
  );
}

export function BlockView({ b, ctx, task, msn }: { b: Block; ctx: Ctx; task: Task; msn: string }) {
  const st = effStatus(task, b.eff, msn);
  const effOk = st !== 'no';
  return (
    <div className={`blk ${effOk ? '' : 'not-eff'}`}>
      {b.eff && <div className="eff">ON A/C {b.eff}{!effOk && ' — not applicable to A/C ' + msn}</div>}
      {st === 'cond' && <SbWarn sb={effSb(task, b.eff)} msn={msn} />}
      <div className="blk-line">
        <span className="lbl">{b.label}</span>
        <span>
          <RichText text={b.text} ctx={ctx} />
          {b.closeout && <span className="co-tag">→ Close Out</span>}
        </span>
      </div>
      {b.table && <pre className="table">{b.table}</pre>}
      <Notes notes={b.notes} ctx={ctx} />
      {b.children && (
        <div className="kids">
          {b.children.map((c, i) => <BlockView key={i} b={c} ctx={ctx} task={task} msn={msn} />)}
        </div>
      )}
    </div>
  );
}

export function SbWarn({ sb, msn }: { sb: string[]; msn: string }) {
  return (
    <div className="sbwarn">
      ⚠ For A/C {msn} this applies only with: <b>{sb.join(' / ')}</b>. Check the aircraft's SB status.
    </div>
  );
}
