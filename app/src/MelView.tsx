import { useMemo, useState } from 'react';
import type { Ctx } from './App';
import { TypeBadge } from './App';
import { normAtaPrefix } from './lib';
import type { MelItem, MelRow } from './types';
import { FigureChips, useFiguresForMel } from './SchemView';

/** Standard MMEL repair-interval categories (check your approved MEL preamble). */
const CAT: Record<string, string> = {
  A: 'Repair within the time interval given in the remarks',
  B: 'Repair within 3 consecutive calendar days (72 h)',
  C: 'Repair within 10 consecutive calendar days',
  D: 'Repair within 120 consecutive calendar days',
};

export function melItems(ctx: Ctx): MelItem[] {
  return ctx.data.mel?.items || [];
}

function sortKey(s: string) {
  return s.split('-').map((x) => x.padStart(3, '0')).join('-');
}

export function MelBadges({ it }: { it: MelItem }) {
  const cats = Array.from(new Set(it.rows.map((r) => r.c).filter(Boolean)));
  const flags = Array.from(new Set(it.rows.flatMap((r) => r.f)));
  return (
    <span className="mel-badges">
      {cats.map((c) => <span key={c} className={`cat c${c}`}>{c}</span>)}
      {flags.map((f) => <span key={f} className={`flag f${f.toLowerCase()}`}>({f})</span>)}
    </span>
  );
}

function verdict(r: MelRow) {
  if (r.q === '-' || r.q === '') return { k: 'cond', t: 'AS REMARKS' };
  if (r.p.length || r.f.length) return { k: 'cond', t: 'GO IF' };
  return { k: 'go', t: 'GO' };
}

/* ------------------------------------------------------------------ list / search */
export function MelHome({ ctx, ata }: { ctx: Ctx; ata?: string }) {
  const items = melItems(ctx);
  const A = ctx.data.mel?.ata || {};
  const [q, setQ] = useState(() => sessionStorage.getItem('melq') || '');
  const setQuery = (v: string) => {
    setQ(v);
    sessionStorage.setItem('melq', v);
  };

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const p = /^[\d\s\-]+$/.test(s) ? normAtaPrefix(s) : '';
    const terms = s.split(/\s+/);
    return items
      .filter((it) =>
        p
          ? it.s.startsWith(p.replace(/-0(\d)/g, '-$1')) || it.s.replace(/-/g, '').startsWith(s.replace(/[\s-]/g, ''))
          : terms.every((t) => (it.n + ' ' + it.s + ' ' + it.rows.map((r) => r.t + ' ' + r.v).join(' ')).toLowerCase().includes(t)),
      )
      .slice(0, 80);
  }, [q, items]);

  if (!items.length) {
    return (
      <div>
        <h2>🛠 MEL</h2>
        <p className="muted">The MEL is not in the loaded data. It comes with the station copy (unlock with the station access code).</p>
      </div>
    );
  }

  if (ata) {
    const list = items.filter((it) => it.a === ata).sort((x, y) => sortKey(x.s).localeCompare(sortKey(y.s)));
    const chs = Object.keys(A).sort();
    const i = chs.indexOf(ata);
    return (
      <div>
        <p className="crumbs"><a href="#/mel">MEL</a> › ATA {ata}</p>
        <div className="mel-kicker">MEL · ATA {ata} · DASH 8-Q400</div>
        <h2>{A[ata] || 'ATA ' + ata}</h2>
        <details className="cds">
          <summary>📋 Quick table: all ATA {ata} items ({list.length})</summary>
          <div style={{ overflowX: 'auto' }}>
            <table className="qt">
              <thead><tr><th>Item</th><th>Dispatch</th><th>Cat</th><th>Inst</th><th>Req</th><th>Proc.</th><th>FIM</th></tr></thead>
              <tbody>
                {list.map((it) =>
                  it.rows.map((r, j) => {
                    const v = verdict(r);
                    return (
                      <tr key={it.id + j} onClick={() => (location.hash = `/mel/item/${it.id}`)}>
                        <td>{j ? '' : <><b>{it.s}</b> {it.n}</>}{r.v && <><br /><small className="muted">{r.v.slice(0, 80)}</small></>}</td>
                        <td><span className={`vd ${v.k}`}>{v.t}</span></td>
                        <td><span className={`cat c${r.c}`}>{r.c}</span></td>
                        <td>{r.i}</td>
                        <td>{r.q}</td>
                        <td>{r.f.map((f) => <span key={f} className={`flag f${f.toLowerCase()}`}>({f})</span>)}</td>
                        <td>{j ? '' : it.fim.length || ''}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        </details>
        <MelList items={list} ctx={ctx} />
        <div className="pager">
          {i > 0 ? <a className="btn" href={`#/mel/ata/${chs[i - 1]}`}>← ATA {chs[i - 1]}</a> : <a className="btn" href="#/mel">← MEL</a>}
          {i < chs.length - 1 && <a className="btn" href={`#/mel/ata/${chs[i + 1]}`}>ATA {chs[i + 1]} →</a>}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mel-kicker">MINIMUM EQUIPMENT LIST · DASH 8-Q400</div>
      <h2>🛠 MEL</h2>
      <input className="search" value={q} onChange={(e) => setQuery(e.target.value)} placeholder='MEL item or words, e.g. 32-40-2, "pitot", "pack"' />
      <div className="nogo">⛔ <b>Not listed in the MEL = NO GO.</b> Equipment that is not in the MEL must be operative for dispatch.</div>
      {q.trim() ? (
        <>
          <p className="muted">{results.length} item{results.length === 1 ? '' : 's'}</p>
          <MelList items={results} ctx={ctx} />
          {!results.length && <p className="err">No MEL item found. Not in the MEL = NO GO.</p>}
        </>
      ) : (
        <div className="grid">
          {Object.keys(A).sort().map((a) => {
            const n = items.filter((it) => it.a === a).length;
            return (
              <a key={a} href={`#/mel/ata/${a}`} className="tile">
                <b>{a}</b>
                <span>{A[a]}</span>
                <small>{n} items</small>
              </a>
            );
          })}
        </div>
      )}
      <div className="cat-legend">
        {Object.entries(CAT).map(([k, v]) => (
          <div key={k}><span className={`cat c${k}`}>{k}</span> {v}</div>
        ))}
        <div><span className="flag fm">(M)</span> maintenance procedure required · <span className="flag fo">(O)</span> operational procedure required</div>
      </div>
      <p className="src">Source: De Havilland Q400 MEL Procedures (from Q400 STATION). Your operator's approved MEL governs dispatch.</p>
    </div>
  );
}

function MelList({ items, ctx }: { items: MelItem[]; ctx: Ctx }) {
  return (
    <ul className="tasks">
      {items.map((it) => (
        <li key={it.id}>
          <a href={`#/mel/item/${it.id}`}>
            <div className="row1">
              <code className="melno">{it.s}</code>
              <span className="msg">{it.n}</span>
              <MelBadges it={it} />
            </div>
            <div className="row2">
              <span className="muted">{it.rows.length > 1 ? `${it.rows.length} cases` : it.rows[0]?.t}</span>
              {it.fim.length > 0 && <span className="muted">· 🔧 {it.fim.length} FIM task{it.fim.length > 1 ? 's' : ''}</span>}
              <span className="muted">· {ctx.data.mel?.ata[it.a] || ''}</span>
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ item */
export function MelItemView({ ctx, id }: { ctx: Ctx; id: string }) {
  const items = melItems(ctx);
  const it = items.find((x) => x.id === id);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const figs = useFiguresForMel(it?.id);
  if (!it) return <p className="err">MEL item {id} not found.</p>;
  const same = items.filter((x) => x.a === it.a).sort((x, y) => sortKey(x.s).localeCompare(sortKey(y.s)));
  const k = same.findIndex((x) => x.id === it.id);
  const prev = same[k - 1];
  const next = same[k + 1];
  const tasks = it.fim.map((f) => ctx.byId.get(f)).filter(Boolean);
  const section = it.s.split('-').slice(0, 2).join('-');
  const fimSection = `${it.a}-${section.split('-')[1].slice(0, 1)}`;

  return (
    <div className="melitem">
      <p className="crumbs"><a href="#/mel">MEL</a> › <a href={`#/mel/ata/${it.a}`}>ATA {it.a}</a> › {it.s}</p>
      <div className="mel-kicker">MEL {it.s} · {ctx.data.mel?.ata[it.a] || ''}{it.pg && ` · MEL page ${it.pg}`}</div>
      <h1>{it.n}</h1>

      {it.rows.map((r, j) => {
        const v = verdict(r);
        return (
          <div key={j} className="melrow">
            {r.v && <div className="melcase">{r.v}</div>}
            <div className="melgrid">
              <div><small>Category</small><span className={`cat c${r.c}`}>{r.c}</span></div>
              <div><small>Installed</small><b>{r.i}</b></div>
              <div><small>Required</small><b>{r.q}</b></div>
              <div><small>Procedures</small>{r.f.length ? r.f.map((f) => <span key={f} className={`flag f${f.toLowerCase()}`}>({f})</span>) : <span className="muted">none</span>}</div>
              <div><small>Dispatch</small><span className={`vd ${v.k}`}>{v.t}</span></div>
            </div>
            <p className="meltext">{r.t}</p>
            {r.c && CAT[r.c] && <p className="muted small">Category {r.c}: {CAT[r.c]}</p>}
            {r.p.length > 0 && (
              <div className="conds">
                <h3>✔ Dispatch conditions: tick each one</h3>
                {r.p.map((p, i) => {
                  const key = `${j}-${i}`;
                  return (
                    <label key={key} className="check">
                      <input type="checkbox" checked={!!checked[key]} onChange={(e) => setChecked({ ...checked, [key]: e.target.checked })} />
                      <span>{p}</span>
                    </label>
                  );
                })}
                {r.p.every((_, i) => checked[`${j}-${i}`]) && <div className="allok">✓ All conditions met. Confirm against your approved MEL before dispatch.</div>}
              </div>
            )}
          </div>
        );
      })}

      {/* ---------------- FIM link ---------------- */}
      <section className="mel-fim">
        <h2>🔧 Troubleshoot with the FIM</h2>
        {tasks.length ? (
          <ul className="tasks">
            {tasks.map((t) => (
              <li key={t!.id}>
                <div className="mel-fim-row">
                  <a href={`#/task/${t!.id}`} className="mel-fim-link">
                    <div className="row1"><TypeBadge type={t!.type} /><span className="msg">{t!.message || t!.title}</span></div>
                    <div className="row2"><code>TASK {t!.id}</code></div>
                  </a>
                  <a className="btn primary" href={`#/guide/${t!.id}`}>▶ Guided</a>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No FIM fault-isolation task found for this item.</p>
        )}
        <a className="btn ghost" href={`#/ata/${fimSection.length === 4 ? fimSection.slice(0, 2) : it.a}`}>All FIM tasks of ATA {it.a} →</a>
      </section>

      <FigureChips figs={figs} />
      {it.pl && (
        <section className="melsec">
          <h3>🏷 Placard</h3>
          <p>{it.pl}</p>
        </section>
      )}
      {it.mp && it.mp.length > 0 && (
        <section className="melsec m">
          <h3>(M) Maintenance procedure</h3>
          <pre className="proc">{it.mp.join('\n')}</pre>
        </section>
      )}
      {it.op && it.op.length > 0 && (
        <section className="melsec o">
          <h3>(O) Operational procedure</h3>
          <pre className="proc">{it.op.join('\n')}</pre>
        </section>
      )}
      {it.no && it.no.length > 0 && (
        <details className="melsec">
          <summary>Notes</summary>
          <pre className="proc">{it.no.join('\n')}</pre>
        </details>
      )}

      <div className="pager">
        {prev ? <a className="btn" href={`#/mel/item/${prev.id}`}>← {prev.s}</a> : <a className="btn" href={`#/mel/ata/${it.a}`}>← ATA {it.a}</a>}
        {next && <a className="btn" href={`#/mel/item/${next.id}`}>{next.s} →</a>}
      </div>
      <p className="src">Your operator's approved MEL governs dispatch. Not listed = NO GO.</p>
    </div>
  );
}
