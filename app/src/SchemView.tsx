import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ctx } from './App';
import { TypeBadge, go } from './App';
import { lsGet, lsSet } from './lib';
import { ATA_CH, figureImage, isEmbedded, loadSchematics, saveAllOffline, type Figure, type SchemIndex } from './schem';

const ASPECT = 792 / 1224;
const norm = (s: string) => s.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-');

/* ------------------------------------------------------------------ data hook */
function useSchem() {
  const [st, setSt] = useState<{ index?: SchemIndex; thumbs?: Record<string, string>; err?: string }>({});
  const load = useCallback((code?: string) => {
    setSt((s) => ({ ...s, err: undefined }));
    loadSchematics(code)
      .then((r) => setSt(r))
      .catch((e) => setSt({ err: String(e?.message || e) }));
  }, []);
  useEffect(() => load(), [load]);
  return { ...st, load };
}

function CodeGate({ err, onCode }: { err: string; onCode: (c: string) => void }) {
  const [c, setC] = useState('');
  return (
    <div className="unlock small-unlock">
      <h2>📐 Schematics</h2>
      {err === 'NEED_CODE' || err === 'WRONG_CODE' ? (
        <>
          <p>The schematics are encrypted. Enter the station access code once on this device.</p>
          <form onSubmit={(e) => { e.preventDefault(); onCode(c); }}>
            <input value={c} onChange={(e) => setC(e.target.value)} placeholder="Station access code" autoComplete="off" />
            <button className="primary big" disabled={c.trim().length < 6}>Open schematics</button>
          </form>
          {err === 'WRONG_CODE' && <p className="err">Wrong access code.</p>}
        </>
      ) : (
        <p className="err">Schematics could not be loaded: {err}. Connect once to the internet, then they are kept for offline use.</p>
      )}
    </div>
  );
}

/** Figures linked to a FIM task (for the task page and guided mode). */
export function useFiguresForTask(taskId: string | undefined) {
  const [figs, setFigs] = useState<Figure[]>([]);
  useEffect(() => {
    if (!taskId) return;
    loadSchematics()
      .then(({ index }) => setFigs(index.figures.filter((f) => f.fim.includes(taskId))))
      .catch(() => setFigs([]));
  }, [taskId]);
  return figs;
}

export function useFiguresForMel(melId: string | undefined) {
  const [figs, setFigs] = useState<Figure[]>([]);
  useEffect(() => {
    if (!melId) return;
    loadSchematics().then(({ index }) => setFigs(index.figures.filter((f) => f.mel.includes(melId)))).catch(() => setFigs([]));
  }, [melId]);
  return figs;
}

export function FigureChips({ figs, q }: { figs: Figure[]; q?: string }) {
  if (!figs.length) return null;
  return (
    <div className="linkbox schem-back">
      <b>📐 Schematics:</b>{' '}
      {figs.map((f) => (
        <a key={f.no} className="chip schemchip" href={`#/schem/fig/${f.no}${q ? '?q=' + encodeURIComponent(q) : ''}`}>
          Fig {f.no} · {f.title.slice(0, 46)}
        </a>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ browse + search */
export function SchemHome({ ctx }: { ctx: Ctx }) {
  const s = useSchem();
  const [q, setQ] = useState(() => sessionStorage.getItem('schemq') || '');
  const [ch, setCh] = useState(() => sessionStorage.getItem('schemch') || '');
  const [saving, setSaving] = useState('');
  useEffect(() => { sessionStorage.setItem('schemq', q); sessionStorage.setItem('schemch', ch); }, [q, ch]);
  const favs = lsGet<string[]>('schemFav', []);
  const recent = lsGet<string[]>('schemRecent', []);

  const results = useMemo(() => {
    if (!s.index) return [];
    const terms = norm(q).split(/\s+/).filter(Boolean);
    let list = s.index.figures.filter((f) => !ch || f.chapter === ch);
    if (!terms.length) return list.map((f) => ({ f, hits: 0, labels: [] as string[] }));
    return list
      .map((f) => {
        const title = norm(`${f.no} ${f.ata} ${f.title}`);
        const labels = new Set<string>();
        let hits = 0;
        for (const t of terms) {
          const inTitle = title.includes(t);
          const ws = f.words.filter((w) => norm(w[0]).includes(t));
          if (!inTitle && !ws.length) return null;
          hits += ws.length + (inTitle ? 20 : 0);
          ws.slice(0, 6).forEach((w) => labels.add(w[0]));
        }
        return { f, hits, labels: [...labels].slice(0, 8) };
      })
      .filter(Boolean)
      .sort((a, b) => b!.hits - a!.hits) as { f: Figure; hits: number; labels: string[] }[];
  }, [s.index, q, ch]);

  if (s.err) return <CodeGate err={s.err} onCode={(c) => s.load(c)} />;
  if (!s.index || !s.thumbs) return <div className="loading">Opening schematics…</div>;
  const chapters = Array.from(new Set(s.index.figures.map((f) => f.chapter))).sort();
  const byNo = new Map(s.index.figures.map((f) => [f.no, f]));

  const saveAll = async () => {
    setSaving('Starting…');
    try {
      const n = await saveAllOffline((d, t) => setSaving(`Saving for offline… ${d}/${t}`));
      setSaving(`✓ All ${n} schematic files saved on this device for offline use.`);
    } catch (e) {
      setSaving(`Could not save: ${e}`);
    }
  };

  return (
    <div className="schem">
      <div className="mel-kicker">SCHEMATICS · DASH 8-Q400 · {s.index.figures.length} FIGURES</div>
      <h2>📐 Schematics</h2>
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every label on every schematic: K5, PSEU, WOW, bleed valve, 21-61…" />
      <div className="chips ch-filter">
        <button className={!ch ? 'chip on' : 'chip'} onClick={() => setCh('')}>All</button>
        {chapters.map((c) => (
          <button key={c} className={ch === c ? 'chip on' : 'chip'} onClick={() => setCh(c)} title={ATA_CH[c]}>{c} {ATA_CH[c] || ''}</button>
        ))}
      </div>
      {!q && !ch && (favs.length > 0 || recent.length > 0) && (
        <div className="schem-quick">
          {favs.length > 0 && <div><b>★ Favourites:</b> {favs.map((n) => byNo.get(n) && <a key={n} className="chip schemchip" href={`#/schem/fig/${n}`}>Fig {n}</a>)}</div>}
          {recent.length > 0 && <div><b>Recent:</b> {recent.map((n) => byNo.get(n) && <a key={n} className="chip" href={`#/schem/fig/${n}`}>Fig {n} · {byNo.get(n)!.title.slice(0, 28)}</a>)}</div>}
        </div>
      )}
      {q && <p className="muted">{results.length} figure{results.length === 1 ? '' : 's'} contain “{q}”</p>}
      <div className="schem-grid">
        {results.map(({ f, labels }) => (
          <a key={f.no} className="schem-card" href={`#/schem/fig/${f.no}${q ? '?q=' + encodeURIComponent(q) : ''}`}>
            <img src={`data:image/webp;base64,${s.thumbs![f.no]}`} alt="" loading="lazy" />
            <div className="sc-body">
              <div className="sc-no">FIG {f.no} <span>{f.ata}</span></div>
              <div className="sc-title">{f.title}</div>
              {labels.length > 0 && <div className="sc-hits">{labels.map((l) => <mark key={l}>{l}</mark>)}</div>}
              <div className="sc-links">
                {f.fim.length > 0 && <span>🔧 {f.fim.length} FIM</span>}
                {f.mel.length > 0 && <span>🛠 {f.mel.length} MEL</span>}
              </div>
            </div>
          </a>
        ))}
      </div>
      <div className="station-share">
        <b>Offline</b> · Schematics you open are kept on this device.{' '}
        {!isEmbedded() && <button className="ghost small-btn" onClick={saveAll} disabled={!!saving && !saving.startsWith('✓') && !saving.startsWith('Could')}>⬇ Save all for offline (31 MB)</button>}
        {saving && <div className="muted small">{saving}</div>}
      </div>
      <p className="src">Source: {s.index.source.replace(/^[0-9a-f]+-/, '')} — FlightSafety Q400 Maintenance Schematic Manual, Rev 4. Training use only: for maintenance use the approved WM / AMM / FIM. {ctx.data.meta.taskCount} FIM tasks linked by ATA.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ viewer */
type Stroke = { c: string; p: number[] };

export function SchemViewer({ ctx, no, q0 }: { ctx: Ctx; no: string; q0: string }) {
  const s = useSchem();
  const fig = s.index?.figures.find((f) => f.no === no);
  const stage = useRef<HTMLDivElement>(null);
  const [W0, setW0] = useState(900);
  const [tf, setTf] = useState({ s: 1, x: 0, y: 0 });
  const [src, setSrc] = useState<{ v?: string; d?: string }>({});
  const [q, setQ] = useState(q0);
  const [hitIdx, setHitIdx] = useState(-1);
  const [pop, setPop] = useState<{ w: string; x: number; y: number } | null>(null);
  const [pen, setPen] = useState<string | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [full, setFull] = useState(false);
  const [fav, setFav] = useState(() => lsGet<string[]>('schemFav', []).includes(no));
  const ptr = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: number; startDist?: number; startS?: number; draw?: Stroke | null }>({ moved: 0 });

  // layout: base width = stage width ("fit")
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const w = Math.min(r.width, (r.height || r.width * ASPECT) / ASPECT);
      setW0(w);
      setTf({ s: 1, x: (r.width - w) / 2, y: (r.height - w * ASPECT) / 2 });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fig?.no, full]);

  // images
  useEffect(() => {
    if (!fig) return;
    setSrc({});
    figureImage(fig.no, 'v').then((v) => setSrc((x) => ({ ...x, v }))).catch(() => {});
    setQ(q0);
    setHitIdx(-1);
    setPop(null);
    setStrokes(lsGet<Stroke[]>('pen:' + fig.no, []));
    setFav(lsGet<string[]>('schemFav', []).includes(fig.no));
    const r = lsGet<string[]>('schemRecent', []).filter((x) => x !== fig.no);
    lsSet('schemRecent', [fig.no, ...r].slice(0, 10));
  }, [fig?.no, q0]);
  useEffect(() => {
    if (fig && tf.s > 1.25 && !src.d) figureImage(fig.no, 'd').then((d) => setSrc((x) => ({ ...x, d }))).catch(() => {});
  }, [tf.s, fig, src.d]);

  const hits = useMemo(() => {
    if (!fig) return [];
    const terms = norm(q).split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return fig.words.filter((w) => terms.some((t) => norm(w[0]).includes(t)));
  }, [fig, q]);

  const zoomAt = useCallback((px: number, py: number, f: number) => {
    setTf((t) => {
      const s2 = Math.min(14, Math.max(1, t.s * f));
      const k = s2 / t.s;
      return { s: s2, x: px - (px - t.x) * k, y: py - (py - t.y) * k };
    });
  }, []);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toFig = (p: { x: number; y: number }) => ({ fx: (p.x - tf.x) / (W0 * tf.s), fy: (p.y - tf.y) / (W0 * ASPECT * tf.s) });
  const focusHit = (i: number) => {
    const w = hits[i];
    if (!w || !stage.current) return;
    const r = stage.current.getBoundingClientRect();
    const s2 = Math.max(tf.s, 4);
    const cx = ((w[1] + w[3]) / 2) * W0 * s2, cy = ((w[2] + w[4]) / 2) * W0 * ASPECT * s2;
    setTf({ s: s2, x: r.width / 2 - cx, y: r.height / 2 - cy });
    setHitIdx(i);
  };
  const fit = () => {
    const r = stage.current!.getBoundingClientRect();
    setTf({ s: 1, x: (r.width - W0) / 2, y: (r.height - W0 * ASPECT) / 2 });
  };

  // wheel zoom (non-passive so the page does not scroll)
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      zoomAt(p.x, p.y, e.deltaY < 0 ? 1.18 : 1 / 1.18);
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  });

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    ptr.current.set(e.pointerId, local(e));
    gesture.current.moved = 0;
    if (ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()];
      gesture.current.startDist = Math.hypot(a.x - b.x, a.y - b.y);
      gesture.current.startS = tf.s;
      gesture.current.draw = null;
    } else if (pen) {
      const { fx, fy } = toFig(local(e));
      gesture.current.draw = { c: pen, p: [fx, fy] };
    }
    setPop(null);
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = ptr.current.get(e.pointerId);
    if (!prev) return;
    const cur = local(e);
    ptr.current.set(e.pointerId, cur);
    gesture.current.moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    if (ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const target = (gesture.current.startS || 1) * (d / (gesture.current.startDist || d));
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, target / tf.s);
    } else if (pen && gesture.current.draw) {
      const { fx, fy } = toFig(cur);
      gesture.current.draw.p.push(fx, fy);
      setStrokes((s) => [...s.filter((x) => x !== gesture.current.draw), gesture.current.draw!]);
    } else {
      setTf((t) => ({ ...t, x: t.x + cur.x - prev.x, y: t.y + cur.y - prev.y }));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const wasTap = gesture.current.moved < 6 && ptr.current.size === 1;
    ptr.current.delete(e.pointerId);
    if (pen && gesture.current.draw) {
      const d = gesture.current.draw;
      gesture.current.draw = null;
      setStrokes((s) => {
        const n = [...s.filter((x) => x !== d), d];
        lsSet('pen:' + no, n);
        return n;
      });
      return;
    }
    if (wasTap && fig) {
      const { fx, fy } = toFig(local(e));
      const pad = 0.004;
      const w = fig.words.find((w) => fx >= w[1] - pad && fx <= w[3] + pad && fy >= w[2] - pad && fy <= w[4] + pad);
      if (w) setPop({ w: w[0], ...local(e) });
    }
  };

  if (s.err) return <CodeGate err={s.err} onCode={(c) => s.load(c)} />;
  if (!s.index) return <div className="loading">Opening schematics…</div>;
  if (!fig) return <p className="err">Figure {no} not found. <a href="#/schem">All schematics</a></p>;

  const figs = s.index.figures;
  const i = figs.findIndex((f) => f.no === fig.no);
  const prev = figs[i - 1], next = figs[i + 1];
  const siblings = figs.filter((f) => f.ata === fig.ata && f.no !== fig.no);
  const tasks = fig.fim.map((id) => ctx.byId.get(id)).filter(Boolean);
  const melItems = (ctx.data.mel?.items || []).filter((m) => fig.mel.includes(m.id));
  const COLORS = ['#ffd400', '#ff4d5a', '#2fdc7a', '#3fc4ff'];

  return (
    <div className={`viewer ${full ? 'full' : ''}`}>
      <p className="crumbs"><a href="#/schem">Schematics</a> › ATA {fig.chapter} {ATA_CH[fig.chapter] || ''} › Fig {fig.no}</p>
      <div className="v-head">
        <div>
          <div className="mel-kicker">FIGURE {fig.no} · ATA {fig.ata}</div>
          <h1>{fig.title}</h1>
        </div>
        <button className={`ghost star ${fav ? 'on' : ''}`} title="Favourite" onClick={() => {
          const f = lsGet<string[]>('schemFav', []);
          const n = fav ? f.filter((x) => x !== fig.no) : [fig.no, ...f];
          lsSet('schemFav', n); setFav(!fav);
        }}>{fav ? '★' : '☆'}</button>
      </div>

      <div className="v-tools">
        <div className="v-search">
          <input value={q} onChange={(e) => { setQ(e.target.value); setHitIdx(-1); }} placeholder="Find on this schematic (K5, CB, J2…)" />
          {q && <span className="muted small">{hits.length} hit{hits.length === 1 ? '' : 's'}</span>}
          {hits.length > 0 && <button className="small-btn" onClick={() => focusHit((hitIdx + 1) % hits.length)}>Next ▶</button>}
        </div>
        <div className="v-btns">
          <button onClick={() => { const r = stage.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.5); }} title="Zoom in">＋</button>
          <button onClick={() => { const r = stage.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.5); }} title="Zoom out">－</button>
          <button onClick={fit} title="Fit">⤢</button>
          <span className="sep" />
          <button className={pen ? 'on' : ''} onClick={() => setPen(pen ? null : COLORS[0])} title="Highlighter: trace the circuit">🖍</button>
          {pen && COLORS.map((c) => <button key={c} className={`dot ${pen === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setPen(c)} />)}
          {strokes.length > 0 && <>
            <button onClick={() => { const n = strokes.slice(0, -1); setStrokes(n); lsSet('pen:' + no, n); }} title="Undo">↶</button>
            <button onClick={() => { setStrokes([]); lsSet('pen:' + no, []); }} title="Clear drawing">🗑</button>
          </>}
          <span className="sep" />
          <button onClick={() => setFull(!full)} title="Full screen">{full ? '✕' : '⛶'}</button>
        </div>
      </div>

      <div
        ref={stage}
        className={`v-stage ${pen ? 'pen' : ''}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={(e) => { if (!pen) { const p = local(e); zoomAt(p.x, p.y, 2); } }}
      >
        {/* real size (not a CSS scale) so the browser draws the HD image sharp at every zoom */}
        <div className="v-content" style={{ width: W0 * tf.s, height: W0 * ASPECT * tf.s, transform: `translate(${tf.x}px,${tf.y}px)` }}>
          {src.v ? <img src={src.d || src.v} alt={fig.title} draggable={false} /> : <div className="v-loading">Loading figure…</div>}
          <div className="v-hits">
            {hits.map((w, k) => (
              <div key={k} className={`hit ${k === hitIdx ? 'cur' : ''}`}
                style={{ left: `${w[1] * 100 - 0.25}%`, top: `${w[2] * 100 - 0.3}%`, width: `${(w[3] - w[1]) * 100 + 0.5}%`, height: `${(w[4] - w[2]) * 100 + 0.6}%` }} />
            ))}
          </div>
          <svg className="v-pen" viewBox="0 0 1 1" preserveAspectRatio="none">
            {strokes.map((st, k) => (
              <polyline key={k} points={st.p.reduce((a: string[], v, j) => (j % 2 ? a : [...a, `${v},${st.p[j + 1]}`]), []).join(' ')}
                fill="none" stroke={st.c} strokeWidth={0.006 / Math.sqrt(tf.s)} strokeOpacity={0.55} strokeLinecap="round" strokeLinejoin="round" vectorEffect="none" />
            ))}
          </svg>
        </div>
        {pop && (
          <div className="v-pop" style={{ left: Math.min(pop.x, (stage.current?.clientWidth || 300) - 230), top: pop.y + 10 }} onPointerDown={(e) => e.stopPropagation()}>
            <b>{pop.w}</b>
            <button onClick={() => { setQ(pop.w); setPop(null); }}>🔆 Highlight on this figure</button>
            <button onClick={() => { sessionStorage.setItem('schemq', pop.w); go('/schem'); }}>📐 Find in all schematics</button>
            <button onClick={() => { sessionStorage.setItem('q_text', pop.w); localStorage.setItem('mode', JSON.stringify('text')); go('/'); }}>🔧 Search FIM tasks</button>
          </div>
        )}
        <div className="v-zoom">{Math.round(tf.s * 100)}%{src.d && tf.s > 1.25 ? ' · HD' : ''}</div>
        {!pen && tf.s === 1 && <div className="v-hint">Scroll / pinch to zoom · drag to move · tap a label</div>}
      </div>

      <div className="pager">
        {prev ? <a className="btn" href={`#/schem/fig/${prev.no}`}>← Fig {prev.no}</a> : <span />}
        {next && <a className="btn" href={`#/schem/fig/${next.no}`}>Fig {next.no} →</a>}
      </div>

      <div className="v-related">
        <section className="mel-fim">
          <h2>🔧 FIM tasks for this system</h2>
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
          ) : <p className="muted">No FIM fault-isolation task linked to this figure.</p>}
          <a className="btn ghost" href={`#/ata/${fig.chapter}`}>All FIM tasks of ATA {fig.chapter} →</a>
        </section>
        {melItems.length > 0 && (
          <section className="melsec">
            <h3>🛠 MEL items</h3>
            <div className="chips">{melItems.map((m) => <a key={m.id} className="chip melchip" href={`#/mel/item/${m.id}`}>MEL {m.s} · {m.n.slice(0, 36)}</a>)}</div>
          </section>
        )}
        {siblings.length > 0 && (
          <section className="melsec">
            <h3>📐 Other sheets of {fig.ata}</h3>
            <div className="chips">{siblings.map((f) => <a key={f.no} className="chip schemchip" href={`#/schem/fig/${f.no}`}>Fig {f.no} · {f.title.slice(0, 40)}</a>)}</div>
          </section>
        )}
      </div>
      <p className="src">FlightSafety Q400 Maintenance Schematic Manual Rev 4 — training use only. For maintenance actions use the approved WM / AMM / FIM.</p>
    </div>
  );
}
