import { useEffect, useState } from 'react';
import type { Ctx } from './App';
import { TypeBadge } from './App';
import { fmtDate, kvGet } from './lib';
import { encryptFim } from './crypto';
import { applyUpdate, compareTask, readFimPdf, undoUpdate, type Change, type ReadResult, type UpdateRecord } from './updates';
import type { FimData } from './types';

const REPO_UPLOAD = 'https://github.com/chinouneredouane/FIM-Q400/upload/main/app/public';

export function UpdatePage({ ctx, setData }: { ctx: Ctx; setData: (d: FimData) => void }) {
  const [busy, setBusy] = useState('');
  const [reads, setReads] = useState<ReadResult[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<UpdateRecord | null>(null);
  const [hist, setHist] = useState<UpdateRecord[]>([]);
  const [over, setOver] = useState(false);

  const loadHist = () => kvGet<UpdateRecord[]>('updates').then((h) => setHist(h || []));
  useEffect(() => { loadHist(); }, []);

  const take = async (files: FileList | File[] | null) => {
    const list = Array.from(files || []).filter((f) => /\.pdf$/i.test(f.name));
    if (!list.length) return;
    setDone(null);
    const rs: ReadResult[] = [];
    for (const f of list) {
      setBusy(`Reading ${f.name}…`);
      rs.push(await readFimPdf(f, (m) => setBusy(`Reading ${m}`)));
    }
    const ch = rs.flatMap((r) => r.tasks).map((t) => compareTask(t, ctx.data));
    // one entry per task id (last file wins)
    const uniq = Array.from(new Map(ch.map((c) => [c.task.id, c])).values());
    setReads(rs);
    setChanges(uniq);
    setPick(Object.fromEntries(uniq.map((c) => [c.task.id, c.status === 'new' || c.status === 'changed'])));
    setBusy('');
  };

  const apply = async () => {
    const sel = changes.filter((c) => pick[c.task.id] && c.status !== 'same');
    if (!sel.length) return;
    setBusy('Applying…');
    const { data, record } = await applyUpdate(ctx.data, sel, reads.map((r) => r.file));
    setData(data);
    setDone(record);
    setChanges([]);
    setReads([]);
    setBusy('');
    loadHist();
  };

  const undo = async (id: string) => {
    if (!confirm('Undo this update on this device? The previous task versions come back.')) return;
    setData(await undoUpdate(ctx.data, id));
    loadHist();
  };

  const nSel = changes.filter((c) => pick[c.task.id] && c.status !== 'same').length;
  const label = { new: 'NEW TASK', changed: 'CHANGED', same: 'NO CHANGE', older: 'OLDER REV', samerev: 'SAME REV' };

  return (
    <div className="updates">
      <div className="mel-kicker">FIM REVISION · DASH 8-Q400</div>
      <h2>📥 Update the FIM from PDF</h2>
      <p className="muted">
        Drop the revised FIM task PDFs: single task files (like <code>FIM21-25-00-810-801.pdf</code>) or a revision package with several tasks.
        The app reads each task, shows exactly what changed, and updates only what you approve. The PDF stays on this device.
      </p>

      <label
        className={`loadbox ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      >
        <input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => take(e.target.files)} />
        <div className="big">{busy || '📄 Drop FIM revision PDF(s) here'}</div>
        <div>or click to choose files</div>
      </label>

      {reads.filter((r) => r.error).map((r) => (
        <div key={r.file} className="note n-caution"><b>{r.file}:</b> {r.error}</div>
      ))}

      {changes.length > 0 && (
        <>
          <h3>{changes.length} task{changes.length > 1 ? 's' : ''} found</h3>
          {changes.map((c) => (
            <div key={c.task.id} className={`upd st-${c.status}`}>
              <div className="upd-head">
                <input type="checkbox" disabled={c.status === 'same'} checked={!!pick[c.task.id] && c.status !== 'same'}
                  onChange={(e) => setPick({ ...pick, [c.task.id]: e.target.checked })} />
                <span className={`upd-badge b-${c.status}`}>{label[c.status]}</span>
                <TypeBadge type={c.task.type} />
                <b>{c.task.message || c.task.title}</b>
                <code>TASK {c.task.id}</code>
              </div>
              <div className="upd-meta">
                Revision: {c.old ? fmtDate(c.old.rev) : '—'} → <b>{fmtDate(c.task.rev)}</b>
                {c.status !== 'new' && <> · <span className="plus">+{c.added}</span> / <span className="minus">−{c.removed}</span> lines</>}
                {c.status === 'older' && <span className="err"> · the PDF is older than the loaded task: check before applying</span>}
                {c.status === 'samerev' && <span> · same revision date: differences are probably only how the PDF was read</span>}
                {c.status !== 'same' && (
                  <button className="ghost small-btn" onClick={() => setOpen({ ...open, [c.task.id]: !open[c.task.id] })}>
                    {open[c.task.id] ? 'Hide changes' : 'Show changes'}
                  </button>
                )}
              </div>
              {open[c.task.id] && <DiffView c={c} />}
            </div>
          ))}
          <div className="g-actions">
            <button className="ok" disabled={!nSel || !!busy} onClick={apply}>✓ Apply {nSel} update{nSel === 1 ? '' : 's'} on this device</button>
          </div>
        </>
      )}

      {done && (
        <div className="allok">
          ✓ Updated {done.tasks.length} task{done.tasks.length > 1 ? 's' : ''}: {done.tasks.map((t) => t.id).join(', ')}. Search, MEL links and guided mode use the new version now.
        </div>
      )}

      <StationShare ctx={ctx} />

      <h3>Update history (this device)</h3>
      {!hist.length && <p className="muted">No updates yet.</p>}
      {hist.map((h) => (
        <div key={h.id} className={`hist ${h.undone ? 'undone' : ''}`}>
          <div>
            <b>{new Date(h.date).toLocaleString()}</b> · {h.files.join(', ')}
            {h.undone && <span className="muted"> · undone {new Date(h.undone).toLocaleString()}</span>}
          </div>
          <div className="muted small">
            {h.tasks.map((t) => <a key={t.id} href={`#/task/${t.id}`}>{t.id} ({t.action}, rev {fmtDate(t.newRev)})</a>).reduce((a: React.ReactNode[], x, i) => (i ? [...a, ', ', x] : [x]), [])}
          </div>
          {!h.undone && <button className="ghost small-btn" onClick={() => undo(h.id)}>↺ Undo</button>}
        </div>
      ))}
    </div>
  );
}

function DiffView({ c }: { c: Change }) {
  // show changed lines with 2 lines of context; collapse the rest
  const keep = new Set<number>();
  c.diff.forEach((d, i) => { if (d.op !== '=') for (let k = i - 2; k <= i + 2; k++) keep.add(k); });
  const rows: React.ReactNode[] = [];
  let gap = 0;
  c.diff.forEach((d, i) => {
    if (c.status === 'new' || keep.has(i)) {
      if (gap) { rows.push(<div key={'g' + i} className="dl gap">⋯ {gap} unchanged line{gap > 1 ? 's' : ''}</div>); gap = 0; }
      rows.push(<div key={i} className={`dl ${d.op === '+' ? 'add' : d.op === '-' ? 'del' : ''}`}>{d.op === '=' ? ' ' : d.op} {d.text}</div>);
    } else gap++;
  });
  if (gap) rows.push(<div key="gend" className="dl gap">⋯ {gap} unchanged line{gap > 1 ? 's' : ''}</div>);
  return <div className="diff">{rows}</div>;
}

function StationShare({ ctx }: { ctx: Ctx }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const make = async () => {
    setMsg('Encrypting…');
    try {
      const enc = await encryptFim(ctx.data, code);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([enc as unknown as BlobPart], { type: 'application/octet-stream' }));
      a.download = 'fim.enc';
      a.click();
      setMsg('✓ fim.enc downloaded. Upload it to GitHub (step 2) to update every station device.');
    } catch (e) {
      setMsg(String(e));
    }
  };
  const json = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(ctx.data)], { type: 'application/json' }));
    a.download = 'fim.json';
    a.click();
  };
  return (
    <div className="station-share">
      <h3>📡 Share the updated FIM with the whole station</h3>
      <ol>
        <li>
          Type the station access code and create the encrypted station file:
          <div className="row-inline">
            <input type="password" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Station access code" autoComplete="off" />
            <button className="primary" disabled={code.trim().length < 6} onClick={make}>Create fim.enc</button>
          </div>
          {msg && <div className="muted small">{msg}</div>}
        </li>
        <li>
          Open <a href={REPO_UPLOAD} target="_blank" rel="noreferrer">GitHub → FIM-Q400 → app/public → Upload files</a>, drop <code>fim.enc</code>, press <b>Commit changes</b>.
        </li>
        <li>About 1 minute later every station device that opens the app online gets the new FIM automatically (no code to type again).</li>
      </ol>
      <button className="ghost" onClick={json}>⬇ Download fim.json (backup)</button>
    </div>
  );
}
