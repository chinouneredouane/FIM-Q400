import { useCallback, useEffect, useMemo, useState } from 'react';
import type MiniSearch from 'minisearch';
import { ATA } from './ata';
import {
  DEFAULT_SETTINGS,
  buildIndex,
  effApplies,
  fmtDate,
  kvGet,
  kvSet,
  loadData,
  lsGet,
  lsSet,
  normAtaPrefix,
  normTaskId,
  parseMelCsv,
  unlockData,
  validateData,
  type Doc,
  type Source,
} from './lib';
import type { FimData, MelMapItem, Settings, Task } from './types';
import { TaskView } from './TaskView';
import { MelHome, MelItemView } from './MelView';
import { UpdatePage } from './UpdatePage';
import { SchemHome, SchemViewer } from './SchemView';
import { decryptFim, isStationFile, sha256 } from './crypto';
import { localUpdatedTasks } from './updates';
import { Guide } from './Guide';
import { openFimPdf, pickPdfFolder, pdfFolderName } from './pdfFolder';

/* ------------------------------------------------------------------ router */
function useHash() {
  const [hash, setHash] = useState(() => window.location.hash.slice(1) || '/');
  useEffect(() => {
    const f = () => setHash(window.location.hash.slice(1) || '/');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash;
}
export const go = (path: string) => {
  window.location.hash = path;
  window.scrollTo(0, 0);
};

export type Ctx = {
  data: FimData;
  byId: Map<string, Task>;
  settings: Settings;
  setSettings: (s: Settings) => void;
  openPdf: (taskId: string) => void;
};

/* ------------------------------------------------------------------ app */
export default function App() {
  const [data, setData] = useState<FimData | null>(null);
  const [source, setSource] = useState<Source>('demo');
  const [err, setErr] = useState('');
  const [settings, setSettingsState] = useState<Settings>(() => ({ ...DEFAULT_SETTINGS, ...lsGet('settings', {}) }));
  const [mel, setMel] = useState<MelMapItem[]>([]);
  const hash = useHash();

  const [toast, setToast] = useState('');
  useEffect(() => {
    loadData()
      .then(({ data, source }) => {
        setData(data);
        setSource(source);
        if (source === 'local') stationSync(data).then((r) => {
          if (r?.data) { setData(r.data); setToast(r.msg); }
          else if (r?.msg) setToast(r.msg);
        });
      })
      .catch((e) => setErr(String(e)));
    kvGet<MelMapItem[]>('mel').then((m) => m && setMel(m));
  }, []);

  const setSettings = (s: Settings) => {
    setSettingsState(s);
    lsSet('settings', s);
  };

  const byId = useMemo(() => new Map((data?.tasks || []).map((t) => [t.id, t])), [data]);
  const index = useMemo(() => (data ? buildIndex(data.tasks) : null), [data]);

  const openPdf = useCallback(
    async (taskId: string) => {
      const t = byId.get(taskId);
      const file = t?.file || `FIM${taskId}.pdf`;
      if (settings.fimPdfUrl) {
        window.open(settings.fimPdfUrl.replace(/\{file\}/g, file).replace(/\{id\}/g, taskId), '_blank');
        return;
      }
      const ok = await openFimPdf(file);
      if (!ok) alert('Link your FIM PDF folder first (Settings), or set a PDF URL template.');
    },
    [byId, settings.fimPdfUrl],
  );

  const loadFile = async (f: File) => {
    try {
      const d = JSON.parse(await f.text());
      if (!validateData(d)) throw new Error('This is not a fim.json made by fim_ingest.py');
      await kvSet('fim', d);
      // ask the browser to keep the FIM permanently (not cleared when disk space is low)
      try { await navigator.storage?.persist?.(); } catch { /* ignore */ }
      setData(d);
      setSource('local');
      go('/');
    } catch (e) {
      alert(String(e));
    }
  };

  if (source === 'locked' && data) {
    return (
      <Unlock
        onUnlock={(d) => { setData(d); setSource('local'); }}
        onFile={loadFile}
      />
    );
  }
  if (err) return <div className="page"><p className="err">Could not load data: {err}</p></div>;
  if (!data || !index) return <div className="page loading">Loading FIM…</div>;

  const ctx: Ctx = { data, byId, settings, setSettings, openPdf };
  const [path, query = ''] = hash.split('?');
  const qp = new URLSearchParams(query);
  const [, route, a1] = path.split('/');

  let body;
  if (route === 'task' && a1) body = <TaskView ctx={ctx} id={decodeURIComponent(a1)} />;
  else if (route === 'guide' && a1) body = <Guide ctx={ctx} id={decodeURIComponent(a1)} />;
  else if (route === 'schem' && a1 === 'fig' && path.split('/')[3]) body = <SchemViewer ctx={ctx} no={decodeURIComponent(path.split('/')[3])} q0={qp.get('q') || ''} />;
  else if (route === 'schem') body = <SchemHome ctx={ctx} />;
  else if (route === 'mel' && a1 === 'item' && hash.split('/')[3]) body = <MelItemView ctx={ctx} id={decodeURIComponent(hash.split('/')[3])} />;
  else if (route === 'mel' && a1 === 'ata' && hash.split('/')[3]) body = <MelHome ctx={ctx} ata={decodeURIComponent(hash.split('/')[3])} />;
  else if (route === 'mel') body = <MelHome ctx={ctx} />;
  else if (route === 'ata') body = <AtaBrowser ctx={ctx} prefix={a1 ? decodeURIComponent(a1) : ''} mel={mel} />;
  else if (route === 'update') body = <UpdatePage ctx={ctx} setData={setData} />;
  else if (route === 'settings')
    body = <SettingsPage ctx={ctx} source={source} onFile={loadFile} mel={mel} setMel={async (m) => { setMel(m); await kvSet('mel', m); }} onClear={async () => { await kvSet('fim', null); location.reload(); }} />;
  else body = <Home ctx={ctx} index={index} mel={mel} demo={source === 'demo'} onFile={loadFile} />;

  return (
    <>
      <header className="top">
        <a href="#/" className="brand">
          <img className="logo-img" src="./favicon.svg" alt="" width="28" height="28" /> FIM Q400
        </a>
        <nav>
          <a href="#/" className={route === '' || route === undefined || route === 'task' || route === 'guide' ? 'on' : ''}>🔧 FIM</a>
          <a href="#/ata" className={route === 'ata' ? 'on' : ''}>ATA</a>
          <a href="#/mel" className={route === 'mel' ? 'on' : ''}>🛠 MEL</a>
          <a href="#/schem" className={route === 'schem' ? 'on' : ''}>📐 SCHEM</a>
          <a href="#/settings" className={route === 'settings' ? 'on' : ''}>⚙</a>
        </nav>
        <div className="acft" title="Aircraft used for effectivity filtering">
          {settings.msn || settings.reg ? <>{settings.reg || 'A/C'}{settings.msn && ` · EFF ${settings.msn}`}</> : <a href="#/settings" className="warn-link">Set aircraft</a>}
        </div>
      </header>
      {toast && (
        <div className="banner toast" onClick={() => setToast('')}>{toast} <span className="muted">(tap to close)</span></div>
      )}
      {source === 'demo' && (
        <div className="banner demo">
          DEMO DATA — invented example tasks only. Load your own <b>fim.json</b> in <a href="#/settings">Settings</a>.
        </div>
      )}
      <main className="page">{body}</main>
      <footer className="foot">
        FIM data generated {fmtDate(data.meta.generated)} · newest page revision {fmtDate(data.meta.latestPageRev)} · {data.meta.taskCount} tasks.
        <br />
        Navigation aid only. Always work to the current approved FIM / AMM revision for your aircraft.
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ station sync */
/**
 * When online: if the station file on the website changed since this device last loaded it,
 * decrypt it with the code saved at unlock and use it, then re-apply updates made on this
 * device that are newer than the station version of the same task.
 */
async function stationSync(current: FimData): Promise<{ data?: FimData; msg: string } | null> {
  if (!navigator.onLine || location.protocol === 'file:') return null;
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}fim.enc`, { cache: 'no-cache' });
    if (!r.ok) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    if (!isStationFile(buf)) return null;
    const hash = await sha256(buf);
    if (hash === (await kvGet<string>('stationHash'))) return null;
    const code = await kvGet<string>('stationCode');
    if (!code) return { msg: '📡 A new station FIM is on the website. Remove the stored FIM in Settings and unlock again with the station code to get it.' };
    const fresh = await decryptFim(buf, code);
    const mine = await localUpdatedTasks(current);
    let kept = 0;
    for (const t of mine) {
      const i = fresh.tasks.findIndex((x) => x.id === t.id);
      const st = i >= 0 ? fresh.tasks[i] : null;
      if (!st || (t.rev && st.rev && t.rev > st.rev)) {
        if (i >= 0) fresh.tasks[i] = t; else fresh.tasks.push(t);
        kept++;
      }
    }
    const revs = fresh.tasks.map((t) => t.rev).filter(Boolean).sort() as string[];
    fresh.meta.latestPageRev = revs[revs.length - 1] || fresh.meta.latestPageRev;
    fresh.meta.taskCount = fresh.tasks.length;
    await kvSet('fim', fresh);
    await kvSet('stationHash', hash);
    return { data: fresh, msg: `📡 FIM updated from the station copy (${fresh.meta.taskCount} tasks, newest page ${fmtDate(fresh.meta.latestPageRev)})${kept ? `, ${kept} newer local update(s) kept` : ''}.` };
  } catch (e) {
    return { msg: `Station update check failed: ${e instanceof Error ? e.message : e}` };
  }
}

/* ------------------------------------------------------------------ home / search */
type Mode = 'text' | 'task' | 'mel';

function Unlock({ onUnlock, onFile }: { onUnlock: (d: FimData) => void; onFile: (f: File) => void }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setMsg('Unlocking the FIM…');
    try {
      onUnlock(await unlockData(code));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="unlock">
      <div className="brand big"><img className="logo-img" src="./favicon.svg" alt="" width="28" height="28" /> FIM Q400</div>
      <p>Dash 8-400 Fault Isolation Manual — guided troubleshooting</p>
      <form onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Station access code" autoComplete="off" spellCheck={false} />
        <button className="primary big" disabled={busy || code.trim().length < 6}>Unlock</button>
      </form>
      {msg && <p className={msg.startsWith('Wrong') ? 'err' : 'muted'}>{msg}</p>}
      <p className="muted">Enter the code once on this device. The FIM is then saved here and works offline.</p>
      <details className="muted">
        <summary>Have a fim.json file instead?</summary>
        <LoadBox onFile={onFile} />
      </details>
    </div>
  );
}

function LoadBox({ onFile }: { onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const take = (f?: File) => {
    if (!f) return;
    setBusy(true);
    onFile(f);
  };
  return (
    <label
      className={`loadbox ${over ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files?.[0]); }}
    >
      <input type="file" accept=".json,application/json" onChange={(e) => take(e.target.files?.[0])} />
      <div className="big">{busy ? 'Loading your FIM…' : '📂 Load your FIM (fim.json)'}</div>
      <div>Drag the <b>fim.json</b> file here or click to choose it. One time per device: it stays saved in this browser and works offline.</div>
      <div className="muted">The file is read in your browser only. Nothing is uploaded.</div>
    </label>
  );
}

function Home({ ctx, index, mel, demo, onFile }: { ctx: Ctx; index: MiniSearch<Doc>; mel: MelMapItem[]; demo: boolean; onFile: (f: File) => void }) {
  const [mode, setMode] = useState<Mode>(() => lsGet<Mode>('mode', 'text'));
  const [q, setQ] = useState(() => sessionStorage.getItem('q_' + mode) || '');
  const [typeF, setTypeF] = useState('');
  useEffect(() => lsSet('mode', mode), [mode]);
  useEffect(() => sessionStorage.setItem('q_' + mode, q), [q, mode]);

  const switchMode = (m: Mode) => {
    setMode(m);
    setQ(sessionStorage.getItem('q_' + m) || '');
  };

  const results: Task[] = useMemo(() => {
    const s = q.trim();
    if (!s) return [];
    if (mode === 'task') {
      const full = normTaskId(s);
      if (full) return ctx.byId.get(full) ? [ctx.byId.get(full)!] : [];
      const p = normAtaPrefix(s);
      return p ? ctx.data.tasks.filter((t) => t.id.startsWith(p)).slice(0, 200) : [];
    }
    if (mode === 'mel') {
      const p = normAtaPrefix(s);
      const items = mel.filter((m) => m.item.startsWith(p) || m.title.toLowerCase().includes(s.toLowerCase()));
      const builtIn = (ctx.data.mel?.items || []).filter((it) =>
        p && /^[\d\s-]+$/.test(s) ? it.s.startsWith(p.replace(/-0(\d)/g, '-$1')) : it.n.toLowerCase().includes(s.toLowerCase()),
      );
      const explicit = new Set([...items.flatMap((m) => m.tasks), ...builtIn.flatMap((it) => it.fim)]);
      if (builtIn.length && !items.length) return ctx.data.tasks.filter((t) => explicit.has(t.id)).slice(0, 300);
      const prefixes = items.length ? items.map((m) => m.ata.slice(0, 5)) : p ? [p.slice(0, 5)] : [];
      return ctx.data.tasks.filter((t) => explicit.has(t.id) || prefixes.some((x) => x && t.id.startsWith(x))).slice(0, 300);
    }
    // text: a typed task number still wins
    const full = normTaskId(s);
    if (full && ctx.byId.get(full)) return [ctx.byId.get(full)!];
    return index
      .search(s)
      .slice(0, 80)
      .map((r) => ctx.byId.get(r.id as string)!)
      .filter(Boolean);
  }, [q, mode, ctx, index, mel]);

  const shown = typeF ? results.filter((t) => (t.type || 'Other') === typeF) : results;
  const types = Array.from(new Set(results.map((t) => t.type || 'Other')));

  const melHits = mode === 'mel' && q.trim() ? mel.filter((m) => m.item.startsWith(normAtaPrefix(q)) || m.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 20) : [];

  const placeholder = {
    text: 'Type the fault, message or fault code, e.g. "CABIN PACK HOT", "antiskid", "7109", "22101441"',
    task: 'Type a task number, e.g. TASK 79−30−00−810−806 or 21-60',
    mel: 'Type an MEL item / ATA, e.g. 21-51-01 or 32',
  }[mode];

  return (
    <div>
      {demo && <LoadBox onFile={onFile} />}
      <div className="tabs">
        <button className={mode === 'text' ? 'on' : ''} onClick={() => switchMode('text')}>🔎 Fault / message</button>
        <button className={mode === 'mel' ? 'on' : ''} onClick={() => switchMode('mel')}>📘 MEL / ATA</button>
        <button className={mode === 'task' ? 'on' : ''} onClick={() => switchMode('task')}># Task number</button>
      </div>
      <input
        className="search"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results.length === 1) go(`/task/${results[0].id}`);
        }}
      />
      {mode === 'mel' && !mel.length && !ctx.data.mel && (
        <p className="hint">
          No MEL loaded: MEL items are matched to FIM tasks by ATA chapter-section (21-51-01 → all 21-51 tasks). Unlock the station copy or load a MEL map in{' '}
          <a href="#/settings">Settings</a> for exact item → task links.
        </p>
      )}
      {mode === 'mel' && q.trim() && ctx.data.mel && (
        <div className="mel-hits">
          {ctx.data.mel.items
            .filter((it) => {
              const p = normAtaPrefix(q);
              const ql = q.trim().toLowerCase();
              return (p && /^[\d\s-]+$/.test(q.trim()) ? it.s.startsWith(p.replace(/-0(\d)/g, '-$1')) : it.n.toLowerCase().includes(ql));
            })
            .slice(0, 12)
            .map((it) => (
              <a key={it.id} className="mel-hit" href={`#/mel/item/${it.id}`}>
                <b>MEL {it.s}</b> {it.n} {it.fim.length > 0 && <span className="muted">· {it.fim.length} FIM task(s)</span>}
              </a>
            ))}
        </div>
      )}
      {melHits.length > 0 && (
        <div className="mel-hits">
          {melHits.map((m) => (
            <div key={m.item + m.title} className="mel-hit">
              <b>MEL {m.item}</b> {m.title} {m.tasks.length > 0 && <span className="muted">· {m.tasks.length} linked FIM task(s)</span>}
            </div>
          ))}
        </div>
      )}
      {q.trim() && (
        <div className="result-bar">
          <span>{shown.length} task{shown.length === 1 ? '' : 's'}</span>
          {types.length > 1 && (
            <span className="chips">
              <button className={!typeF ? 'chip on' : 'chip'} onClick={() => setTypeF('')}>All</button>
              {types.map((t) => (
                <button key={t} className={typeF === t ? 'chip on' : 'chip'} onClick={() => setTypeF(t)}>{t}</button>
              ))}
            </span>
          )}
        </div>
      )}
      <TaskList tasks={shown} ctx={ctx} />
      {!q.trim() && <Recent ctx={ctx} />}
    </div>
  );
}

export function TypeBadge({ type }: { type: string | null }) {
  return <span className={`badge t-${(type || 'other').toLowerCase()}`}>{type || 'Other'}</span>;
}

function TaskList({ tasks, ctx }: { tasks: Task[]; ctx: Ctx }) {
  return (
    <ul className="tasks">
      {tasks.map((t) => {
        const applies = t.sections.some((s) => s.subtasks.some((st) => effApplies(t, st.eff, ctx.settings.msn)));
        return (
          <li key={t.id}>
            <a href={`#/task/${t.id}`} className={applies ? '' : 'na'}>
              <div className="row1">
                <TypeBadge type={t.type} />
                <span className="msg">{t.message || t.title}</span>
              </div>
              <div className="row2">
                <code>TASK {t.id}</code>
                <span className="muted">ATA {t.chapter} {ATA[t.chapter] || ''}</span>
                {(t.faults?.length ?? 0) > 0 && <span className="muted">· fault code {t.faults!.slice(0, 2).map((f) => f[4]).join(', ')}{t.faults!.length > 2 ? '…' : ''}</span>}
                {t.cds.length > 0 && <span className="muted">· CDS {t.cds.slice(0, 3).map((c) => c[0]).join(', ')}{t.cds.length > 3 ? '…' : ''}</span>}
              </div>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function Recent({ ctx }: { ctx: Ctx }) {
  const recent = lsGet<string[]>('recent', []).map((id) => ctx.byId.get(id)).filter(Boolean) as Task[];
  const session = lsGet<{ rootTask: string; finished?: string } | null>('guide', null);
  return (
    <div className="recent">
      {session && !session.finished && ctx.byId.get(session.rootTask) && (
        <a className="resume" href={`#/guide/${session.rootTask}`}>
          ▶ Resume guided troubleshooting: <b>{ctx.byId.get(session.rootTask)!.message}</b> <code>{session.rootTask}</code>
        </a>
      )}
      {recent.length > 0 && (
        <>
          <h3>Recently opened</h3>
          <TaskList tasks={recent} ctx={ctx} />
        </>
      )}
      <h3>Browse by message type</h3>
      <div className="chips">
        {Object.entries(
          ctx.data.tasks.reduce<Record<string, number>>((a, t) => ((a[t.type || 'Other'] = (a[t.type || 'Other'] || 0) + 1), a), {}),
        ).map(([k, n]) => (
          <span key={k} className="chip">{k}: {n}</span>
        ))}
      </div>
      <h3>How to use</h3>
      <ol className="howto">
        <li>Set the aircraft registration and <b>FIM effectivity number</b> in Settings so only effective steps are shown.</li>
        <li>Find the task by <b>fault / message text</b>, <b>MEL or ATA</b>, or <b>task number</b>.</li>
        <li>Press <b>Start guided troubleshooting</b>: one step at a time, linked FIM tasks open automatically and you return to the parent task.</li>
        <li>Finish with the Close Out checklist and export the job log.</li>
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ ATA browser */
function AtaBrowser({ ctx, prefix, mel }: { ctx: Ctx; prefix: string; mel: MelMapItem[] }) {
  const tasks = ctx.data.tasks;
  if (!prefix) {
    const ch = new Map<string, number>();
    tasks.forEach((t) => ch.set(t.chapter, (ch.get(t.chapter) || 0) + 1));
    return (
      <div>
        <h2>ATA chapters</h2>
        <div className="grid">
          {[...ch.entries()].sort().map(([c, n]) => (
            <a key={c} href={`#/ata/${c}`} className="tile">
              <b>{c}</b>
              <span>{ATA[c] || 'Chapter ' + c}</span>
              <small>{n} tasks</small>
            </a>
          ))}
        </div>
      </div>
    );
  }
  const inPrefix = tasks.filter((t) => t.id.startsWith(prefix));
  const depth = prefix.length; // 2 -> sections, 5 -> list
  const melHere = mel.filter((m) => m.item.startsWith(prefix.slice(0, 5)));
  if (depth === 2) {
    const secs = new Map<string, Task[]>();
    inPrefix.forEach((t) => {
      const k = t.id.slice(0, 5);
      secs.set(k, [...(secs.get(k) || []), t]);
    });
    return (
      <div>
        <p className="crumbs"><a href="#/ata">ATA</a> › {prefix}</p>
        <h2>ATA {prefix} — {ATA[prefix] || ''}</h2>
        <div className="grid">
          {[...secs.entries()].sort().map(([k, ts]) => (
            <a key={k} href={`#/ata/${k}`} className="tile">
              <b>{k}</b>
              <span>{ts[0].message}{ts.length > 1 ? ' …' : ''}</span>
              <small>{ts.length} tasks</small>
            </a>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div>
      <p className="crumbs"><a href="#/ata">ATA</a> › <a href={`#/ata/${prefix.slice(0, 2)}`}>{prefix.slice(0, 2)}</a> › {prefix}</p>
      <h2>ATA {prefix}</h2>
      {melHere.length > 0 && (
        <div className="mel-hits">
          {melHere.map((m) => <div key={m.item} className="mel-hit"><b>MEL {m.item}</b> {m.title}</div>)}
        </div>
      )}
      <TaskList tasks={inPrefix} ctx={ctx} />
    </div>
  );
}

/* ------------------------------------------------------------------ settings */
function SettingsPage({
  ctx,
  source,
  onFile,
  mel,
  setMel,
  onClear,
}: {
  ctx: Ctx;
  source: Source;
  onFile: (f: File) => void;
  mel: MelMapItem[];
  setMel: (m: MelMapItem[]) => void;
  onClear: () => void;
}) {
  const s = ctx.settings;
  const set = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => ctx.setSettings({ ...s, [k]: e.target.value });
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => {
    pdfFolderName().then(setFolder);
  }, []);
  return (
    <div className="settings">
      <h2>Aircraft</h2>
      <div className="form">
        <label>FIM effectivity number (A/C no.)<input value={s.msn} onChange={set('msn')} placeholder="e.g. 095" inputMode="numeric" /></label>
        <label>Registration<input value={s.reg} onChange={set('reg')} placeholder="e.g. 7T-VCx" /></label>
        <label>Engineer / licence no.<input value={s.engineer} onChange={set('engineer')} placeholder="Name, licence" /></label>
      </div>
      <p className="hint">This is the aircraft's <b>FIM effectivity number</b> used in the "**ON A/C 001, 003-004…" blocks (see the FIM / AMM effectivity cross-reference list for your fleet). It is <b>not</b> the MSN (4xxx). Leave it empty to show every variant.</p>

      <h2>FIM data</h2>
      <p>
        Source: <b>{source === 'embedded' ? 'Built into this offline file' : source === 'demo' ? 'Demo (invented examples)' : source === 'local' ? 'Your fim.json (stored in this browser)' : 'Server copy (data/fim.json)'}</b> ·{' '}
        {ctx.data.meta.taskCount} tasks · generated {fmtDate(ctx.data.meta.generated)}
      </p>
      <label className="file">
        Load fim.json…
        <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      {source === 'local' && <button className="ghost" onClick={onClear}>Remove stored FIM data</button>}
      <p className="hint">
        Make fim.json on your PC with <code>python ingest/fim_ingest.py "C:\…\FIM Q400" -o fim.json</code>. It is stored only in this browser (IndexedDB) and is never uploaded.
      </p>

      <h2>FIM revisions</h2>
      <a className="btn primary" href="#/update">📥 Update the FIM from a revision PDF</a>
      <p className="hint">Reads revised task PDFs, shows what changed, applies only what you approve, and can share the update with the whole station.</p>

      <h2>MEL map (optional)</h2>
      <p>{mel.length ? `${mel.length} MEL items loaded.` : 'No MEL table loaded.'}</p>
      <label className="file">
        Load MEL CSV…
        <input type="file" accept=".csv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setMel(parseMelCsv(await f.text())); }} />
      </label>
      <p className="hint">CSV columns: <code>mel_item, title, ata, fim_tasks</code> (fim_tasks separated by spaces or |). Example:<br /><code>21-51-01,Air Cycle Machine,21-51,21-60-00-810-801|21-60-00-810-809</code></p>

      <h2>Original documents</h2>
      <p>FIM PDF folder: <b>{folder || 'not linked'}</b></p>
      <button onClick={async () => setFolder(await pickPdfFolder())}>Link FIM PDF folder…</button>
      <p className="hint">Chrome / Edge only. Lets "Open original PDF" show the source page straight from your folder.</p>
      <div className="form">
        <label>FIM PDF URL template<input value={s.fimPdfUrl} onChange={set('fimPdfUrl')} placeholder="https://intranet/fim/{file}" /></label>
        <label>AMM link template<input value={s.ammUrl} onChange={set('ammUrl')} placeholder="https://intranet/amm?task={id}" /></label>
        <label>WM link template<input value={s.wmUrl} onChange={set('wmUrl')} placeholder="https://intranet/wm/{id}" /></label>
      </div>
      <p className="hint">Use {'{id}'} (21-25-09-000-801), {'{compact}'} (2125090000801 without dashes) or {'{file}'} (FIM PDF file name).</p>
    </div>
  );
}
