import { useEffect, useMemo, useState } from 'react';
import type { Ctx } from './App';
import { TypeBadge, go } from './App';
import { Notes, RefLink, RichText, SbWarn } from './Content';
import { effSb, effStatus, flattenSteps, lsGet, lsSet } from './lib';
import { AtlModal } from './Atl';
import { FigureChips, useFiguresForTask } from './SchemView';
import type { GuideSession, LogEntry, Step } from './types';

const now = () => new Date().toISOString();

export function Guide({ ctx, id }: { ctx: Ctx; id: string }) {
  const msn = ctx.settings.msn;
  const [s, setS] = useState<GuideSession>(() => {
    const old = lsGet<GuideSession | null>('guide', null);
    if (old && old.rootTask === id && !old.finished) return old;
    return { rootTask: id, stack: [{ taskId: id, idx: 0 }], log: [{ t: now(), taskId: id, step: '-', action: 'Started guided troubleshooting' }], started: now() };
  });
  useEffect(() => lsSet('guide', s), [s]);

  const frame = s.stack[s.stack.length - 1];
  const task = ctx.byId.get(frame.taskId);
  const steps = useMemo(() => (task ? flattenSteps(task, msn) : []), [task, msn]);
  const firstCO = steps.findIndex((x) => x.role === 'closeout');
  const workSteps = firstCO >= 0 ? firstCO : steps.length;
  const coSteps = firstCO >= 0 ? steps.slice(firstCO) : [];
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [endReason, setEndReason] = useState<'fixed' | 'exhausted' | null>(null);
  const [showAtl, setShowAtl] = useState(false);
  const figs = useFiguresForTask(frame.taskId);

  if (!task) {
    return (
      <div>
        <p className="err">TASK {frame.taskId} is not in the loaded FIM data.</p>
        {s.stack.length > 1 && <button onClick={() => pop('Skipped (task not loaded)')}>◀ Return to TASK {s.stack[s.stack.length - 2].taskId}</button>}
        <button onClick={() => ctx.openPdf(frame.taskId)}>📄 Open original PDF</button>
      </div>
    );
  }

  function log(action: string, step?: Step, kind: LogEntry['kind'] = 'other') {
    return {
      t: now(),
      taskId: frame.taskId,
      step: step ? `${step.section} ${step.label}` : '-',
      action,
      kind,
      text: step?.text,
      refs: step?.refs,
    } as LogEntry;
  }
  function setIdx(idx: number, entry?: LogEntry) {
    setS((p) => ({
      ...p,
      stack: [...p.stack.slice(0, -1), { ...p.stack[p.stack.length - 1], idx }],
      log: entry ? [...p.log, entry] : p.log,
    }));
    window.scrollTo(0, 0);
  }
  function push(taskId: string, step: Step) {
    setS((p) => ({
      ...p,
      stack: [...p.stack, { taskId, idx: 0 }],
      log: [...p.log, log(`Went to FIM TASK ${taskId}`, step, 'sub')],
    }));
    setEndReason(null);
    window.scrollTo(0, 0);
  }
  function pop(action: string) {
    setS((p) => ({
      ...p,
      stack: p.stack.slice(0, -1),
      log: [...p.log, { t: now(), taskId: frame.taskId, step: '-', action }],
    }));
    setEndReason(null);
    setChecked({});
    window.scrollTo(0, 0);
  }
  function finish(action: string) {
    setS((p) => ({ ...p, finished: now(), log: [...p.log, { t: now(), taskId: frame.taskId, step: '-', action }] }));
  }

  const idx = frame.idx;
  const step = idx < workSteps ? steps[idx] : null;
  const inCloseOut = idx >= workSteps;
  const parent = s.stack.length > 1 ? s.stack[s.stack.length - 2] : null;

  /* ------------------------------------------------------------ finished */
  if (s.finished) return <Summary ctx={ctx} s={s} restart={() => { localStorage.removeItem('guide'); location.reload(); }} />;

  return (
    <div className="guide">
      <div className="g-stack">
        {s.stack.map((f, i) => {
          const t = ctx.byId.get(f.taskId);
          return (
            <span key={i} className={i === s.stack.length - 1 ? 'cur' : ''}>
              {i > 0 && ' › '}
              {t?.message || f.taskId}
            </span>
          );
        })}
      </div>
      <div className="task-head small">
        <TypeBadge type={task.type} />
        <h1>{task.message || task.title}</h1>
        <code className="tid">TASK {task.id}</code>
        <a className="muted" href={`#/task/${task.id}`}>full task ↗</a>
      </div>

      <FigureChips figs={figs} />
      <div className="progress">
        <div style={{ width: `${Math.min(100, (Math.min(idx, workSteps) / Math.max(1, workSteps)) * 100)}%` }} />
      </div>

      {step && (
        <div className={`step r-${step.role}`}>
          <div className="step-meta">
            Step {idx + 1} of {workSteps} · {step.section}
            {step.subtaskId && <> · Subtask {step.subtaskId}</>}
            {step.eff && <span className="eff"> · ON A/C {step.eff}</span>}
          </div>
          {effStatus(task, step.eff, msn) === 'cond' && <SbWarn sb={effSb(task, step.eff)} msn={msn} />}
          {step.context.map((c, i) => (
            <div key={i} className="ctx"><RichText text={c} ctx={ctx} /></div>
          ))}
          <div className="step-text">
            <span className="lbl">{step.label}</span> <RichText text={step.text} ctx={ctx} />
          </div>
          {step.table && <pre className="table">{step.table}</pre>}
          <Notes notes={step.notes} ctx={ctx} />
          {step.refs.filter((r) => r.doc !== 'FIM').length > 0 && (
            <div className="chips">{step.refs.filter((r) => r.doc !== 'FIM').map((r) => <RefLink key={r.doc + r.id} r={r} ctx={ctx} />)}</div>
          )}

          <div className="g-actions">
            {step.refs
              .filter((r) => r.doc === 'FIM' && r.id !== task.id && r.id.length === 16)
              .map((r) => (
                <button key={r.id} className="go-sub" onClick={() => push(r.id, step)}>
                  ↪ Do FIM TASK {r.id}
                  {ctx.byId.get(r.id) ? <small>{ctx.byId.get(r.id)!.message}</small> : <small>not in loaded data</small>}
                </button>
              ))}
            {step.closeout || step.fix ? (
              <>
                <button className="ok" onClick={() => { setEndReason('fixed'); setIdx(workSteps, log('Fault corrected → Close Out', step, 'fixed')); }}>
                  ✅ Done — fault corrected → Close Out
                </button>
                <button className="cont" onClick={() => setIdx(idx + 1, log('Not applicable / fault continues', step, 'na'))}>
                  ❌ Not applicable / fault continues → next
                </button>
              </>
            ) : (
              <button className="primary" onClick={() => setIdx(idx + 1, log('Done', step, 'done'))}>Done → next step</button>
            )}
          </div>
          <div className="g-nav">
            <button className="ghost" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>◀ Previous</button>
            {step.role === 'confirm' && (
              <button className="ghost" onClick={() => setIdx(steps.findIndex((x) => x.role === 'isolate') >= 0 ? steps.findIndex((x) => x.role === 'isolate') : idx + 1, log('Skipped to Fault Isolation', step))}>
                Skip to Fault Isolation ▶
              </button>
            )}
          </div>
        </div>
      )}

      {inCloseOut && (
        <div className="closeout">
          {endReason !== 'fixed' && (
            <div className="note n-caution">
              <b>End of the fault isolation steps.</b> If the fault is not corrected, re-check the fault confirmation, the effectivity number, the linked tasks and the wiring, then contact your engineering / MCC.
            </div>
          )}
          <h2>Close Out</h2>
          <button className="atl-btn" onClick={() => setShowAtl(true)}>📝 ATL entry (tech log text)</button>
          {showAtl && <AtlModal ctx={ctx} taskId={s.rootTask} session={s} onClose={() => setShowAtl(false)} />}
          {coSteps.map((c) => (
            <label key={c.key} className="check">
              <input type="checkbox" checked={!!checked[c.key]} onChange={(e) => setChecked({ ...checked, [c.key]: e.target.checked })} />
              <span><span className="lbl">{c.label}</span> <RichText text={c.text} ctx={ctx} /></span>
            </label>
          ))}
          {!coSteps.length && <p className="muted">This task has no Close Out steps for this effectivity.</p>}
          <div className="g-actions">
            {parent && (
              <>
                <button className="ok" onClick={() => {
                  // fault fixed inside a sub-task: return to the parent task's Close Out
                  const pSteps = flattenSteps(ctx.byId.get(parent.taskId)!, msn);
                  const pCO = pSteps.findIndex((x) => x.role === 'closeout');
                  setS((p) => ({
                    ...p,
                    stack: [...p.stack.slice(0, -2), { taskId: parent.taskId, idx: pCO >= 0 ? pCO : pSteps.length }],
                    log: [...p.log, { t: now(), taskId: frame.taskId, step: 'Close Out', action: `Close Out done (${endReason === 'fixed' ? 'fault corrected' : 'end of steps'}) → parent Close Out` }],
                  }));
                  setEndReason('fixed');
                  setChecked({});
                }}>
                  ✅ Fault corrected → Close Out of TASK {parent.taskId}
                </button>
                <button className="cont" onClick={() => pop('Fault continues → back to parent task')}>
                  ❌ Fault continues → back to TASK {parent.taskId}
                </button>
              </>
            )}
            {!parent && (
              <button className="ok" disabled={coSteps.some((c) => !checked[c.key])} onClick={() => finish(endReason === 'fixed' ? 'Close Out complete — fault corrected' : 'Close Out complete — fault not isolated')}>
                Finish & create job log
              </button>
            )}
            <button className="ghost" onClick={() => setIdx(Math.max(0, workSteps - 1))}>◀ Back to last step</button>
          </div>
        </div>
      )}

      <details className="loglist">
        <summary>Job log ({s.log.length})</summary>
        <LogTable log={s.log} />
      </details>
      <button className="ghost danger" onClick={() => { if (confirm('Abandon this guided session?')) { localStorage.removeItem('guide'); go(`/task/${s.rootTask}`); } }}>
        Abandon session
      </button>
    </div>
  );
}

function LogTable({ log }: { log: LogEntry[] }) {
  return (
    <table className="log">
      <tbody>
        {log.map((l, i) => (
          <tr key={i}>
            <td>{new Date(l.t).toLocaleTimeString()}</td>
            <td><code>{l.taskId}</code></td>
            <td>{l.step}</td>
            <td>{l.action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Summary({ ctx, s, restart }: { ctx: Ctx; s: GuideSession; restart: () => void }) {
  const [showAtl, setShowAtl] = useState(true);
  const root = ctx.byId.get(s.rootTask);
  const st = ctx.settings;
  const text = [
    'FIM Q400 — troubleshooting job log',
    `Aircraft: REG ${st.reg || '-'}  EFF ${st.msn || '-'}`,
    `Engineer: ${st.engineer || '-'}`,
    `Fault: ${root?.title || s.rootTask}`,
    `Task: FIM TASK ${s.rootTask}  (page rev ${root?.rev || '-'})`,
    `Started: ${new Date(s.started).toLocaleString()}   Finished: ${s.finished ? new Date(s.finished).toLocaleString() : '-'}`,
    '',
    ...s.log.map((l) => `${new Date(l.t).toLocaleTimeString()}  ${l.taskId}  ${l.step}  ${l.action}`),
    '',
    'Navigation aid only — record the work in the tech log against the approved FIM/AMM.',
  ].join('\n');
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = `FIM-log-${s.rootTask}-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
  };
  return (
    <div className="summary">
      <h1>Troubleshooting complete</h1>
      {showAtl && <AtlModal ctx={ctx} taskId={s.rootTask} session={s} onClose={() => setShowAtl(false)} />}
      <button className="atl-btn" onClick={() => setShowAtl(true)}>📝 ATL entry (tech log text)</button>
      <pre className="table">{text}</pre>
      <div className="g-actions">
        <button className="primary" onClick={download}>⬇ Download log (.txt)</button>
        <button onClick={() => navigator.clipboard?.writeText(text)}>Copy</button>
        <button onClick={() => window.print()}>Print</button>
        <button className="ghost" onClick={restart}>New session</button>
      </div>
    </div>
  );
}
