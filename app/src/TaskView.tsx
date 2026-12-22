import { useEffect, useState } from 'react';
import type { Ctx } from './App';
import { TypeBadge, go } from './App';
import { ATA } from './ata';
import { BlockView, Notes, RefLink, SbWarn } from './Content';
import { effSb, effStatus, flattenSteps, fmtDate, lsGet, lsSet } from './lib';
import { AtlModal } from './Atl';
import { FigureChips, useFiguresForTask } from './SchemView';

export function TaskView({ ctx, id }: { ctx: Ctx; id: string }) {
  const t = ctx.byId.get(id);
  const msn = ctx.settings.msn;
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [showAtl, setShowAtl] = useState(false);
  const figs = useFiguresForTask(t?.id);

  useEffect(() => {
    if (!t) return;
    const r = lsGet<string[]>('recent', []).filter((x) => x !== id);
    lsSet('recent', [id, ...r].slice(0, 12));
  }, [id, t]);

  if (!t) {
    return (
      <div>
        <h2>TASK {id}</h2>
        <p className="err">This task is not in the loaded FIM data.</p>
        <button onClick={() => ctx.openPdf(id)}>Try to open FIM{id}.pdf</button>
      </div>
    );
  }

  const steps = flattenSteps(t, msn);
  const isOpen = (n: number, role: string) => open[n] ?? role !== 'info';

  return (
    <div className="taskview">
      <p className="crumbs">
        <a href="#/ata">ATA</a> › <a href={`#/ata/${t.chapter}`}>{t.chapter} {ATA[t.chapter] || ''}</a> › <a href={`#/ata/${t.id.slice(0, 5)}`}>{t.id.slice(0, 5)}</a>
      </p>
      <div className="task-head">
        <TypeBadge type={t.type} />
        <h1>{t.message || t.title}</h1>
        <code className="tid">TASK {t.id}</code>
        <div className="muted">
          {t.title} · page revision {fmtDate(t.rev)}
          {Object.keys(t.effMap).length > 0 && <> · {Object.keys(t.effMap).length} effectivity variants{msn ? ` (filtered for A/C ${msn})` : ''}</>}
        </div>
      </div>

      <div className="actions">
        <button className="primary big" onClick={() => go(`/guide/${t.id}`)} disabled={!steps.length}>
          ▶ Start guided troubleshooting ({steps.length} steps)
        </button>
        <button onClick={() => ctx.openPdf(t.id)}>📄 Open original PDF</button>
        <button className="atl-btn" onClick={() => setShowAtl(true)}>📝 ATL entry</button>
      </div>
      {showAtl && <AtlModal ctx={ctx} taskId={t.id} session={null} onClose={() => setShowAtl(false)} />}

      {(t.faults?.length ?? 0) > 0 && (
        <details className="cds" open>
          <summary>FIM fault list entries ({t.faults!.length})</summary>
          <table className="log">
            <tbody>
              {t.faults!.map((f, i) => (
                <tr key={i}>
                  <td>{f[0]}</td>
                  <td><b>{f[1] || '-'}</b>{f[2] && <> ({f[2]})</>}</td>
                  <td>{f[3]}</td>
                  <td><code>{f[4]}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {t.cds.length > 0 && (
        <details className="cds" open={t.cds.length <= 8}>
          <summary>Related CDS fault codes ({t.cds.length})</summary>
          <div className="chips">
            {t.cds.map(([c, n]) => <span key={c} className="chip"><b>{c}</b> {n}</span>)}
          </div>
        </details>
      )}

      <FigureChips figs={figs} />
      {(t.mel?.length ?? 0) > 0 && (
        <div className="linkbox mel-back">
          <b>🛠 Related MEL items:</b>{' '}
          {t.mel!.map((m) => {
            const it = ctx.data.mel?.items.find((x) => x.id === m);
            return (
              <a key={m} className="chip melchip" href={`#/mel/item/${m}`} title={it?.n}>
                MEL {m}{it ? ` · ${it.n.slice(0, 40)}` : ''}
              </a>
            );
          })}
        </div>
      )}
      {(t.links.length > 0 || t.linkedFrom.length > 0) && (
        <div className="linkbox">
          {t.links.length > 0 && (
            <div><b>Leads to:</b> {t.links.map((l) => <RefLink key={l} r={{ doc: 'FIM', id: l }} ctx={ctx} />)}</div>
          )}
          {t.linkedFrom.length > 0 && (
            <div><b>Called from:</b> {t.linkedFrom.map((l) => <RefLink key={l} r={{ doc: 'FIM', id: l }} ctx={ctx} />)}</div>
          )}
        </div>
      )}

      {t.sections.map((s) => (
        <section key={s.num} className={`sec r-${s.role}`}>
          <h2 onClick={() => setOpen({ ...open, [s.num]: !isOpen(s.num, s.role) })} className="sec-h">
            <span>{isOpen(s.num, s.role) ? '▾' : '▸'}</span> {s.num}. {s.name}
          </h2>
          {isOpen(s.num, s.role) &&
            s.subtasks.map((st, i) => {
              const moved = st.role && st.role !== s.role;
              const es = effStatus(t, st.eff, msn);
              const ok = es !== 'no';
              return (
                <div key={i} className={`subtask ${ok ? '' : 'not-eff'}`}>
                  {st.id && <div className="st-id">Subtask {st.id}{st.eff && <span className="eff"> · ON A/C {st.eff}</span>}{moved && <span className="eff"> · used as fault isolation in guided mode</span>}</div>}
                  {es === 'cond' && <SbWarn sb={effSb(t, st.eff)} msn={msn} />}
                  <Notes notes={st.pre} ctx={ctx} />
                  {st.blocks.map((b, j) => <BlockView key={j} b={b} ctx={ctx} task={t} msn={msn} />)}
                </div>
              );
            })}
        </section>
      ))}
    </div>
  );
}
