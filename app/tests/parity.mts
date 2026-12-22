// Parity test: browser parser (pdf.js + fimParser.ts) vs Python ingest, on real FIM PDFs.
//   npx tsx tests/parity.mts <pdf folder> <fim.json from fim_ingest.py> [limit]
import fs from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfToLayoutText } from '../src/parser/pdfText.ts';
import { parseFimPdfText } from '../src/parser/fimParser.ts';

const [dir, ref, lim] = process.argv.slice(2);
const want = new Map(JSON.parse(fs.readFileSync(ref, 'utf8')).tasks.map((t: any) => [t.id, t]));
let files = fs.readdirSync(dir).filter((f) => /^FIM\d\d-\d\d-\d\d-\d{3}-\d{3}\.pdf$/i.test(f)).sort();
if (lim) { const n = +lim; const step = Math.max(1, Math.floor(files.length / n)); files = files.filter((_, i) => i % step === 0).slice(0, n); }

const flat = (t: any) => {
  const out: string[] = [];
  const walk = (b: any) => { out.push(b.label + ' ' + b.text.replace(/\s+/g, ' ')); (b.children || []).forEach(walk); };
  for (const s of t.sections) for (const st of s.subtasks) st.blocks.forEach(walk);
  return out;
};
const words = (a: string[]) => a.join(' ').toUpperCase().match(/[A-Z0-9]+/g) || [];
const sim = (a: string[], b: string[]) => {
  const A = new Map<string, number>(); for (const w of words(a)) A.set(w, (A.get(w) || 0) + 1);
  let common = 0, total = 0; for (const w of words(b)) { total++; const n = A.get(w) || 0; if (n) { common++; A.set(w, n - 1); } }
  return total ? common / total : 1;
};

let ok = 0; const issues: string[] = []; let simSum = 0; const t0 = Date.now();
for (const f of files) {
  const data = new Uint8Array(fs.readFileSync(path.join(dir, f)));
  const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
  const text = await pdfToLayoutText(doc as any);
  const tasks = parseFimPdfText(text, f);
  const id = f.slice(3, 19);
  const got: any = tasks.find((t) => t.id === id);
  const exp: any = want.get(id);
  if (!got || !exp) { issues.push(`${f}: ${!got ? 'not parsed' : 'not in reference'}`); continue; }
  const p: string[] = [];
  if (got.title !== exp.title) p.push(`title "${got.title}" vs "${exp.title}"`);
  if (got.type !== exp.type) p.push(`type ${got.type} vs ${exp.type}`);
  const sn = (t: any) => t.sections.map((s: any) => s.name).join('|');
  if (sn(got) !== sn(exp)) p.push(`sections ${sn(got)} vs ${sn(exp)}`);
  const fg = flat(got), fe = flat(exp);
  if (Math.abs(fg.length - fe.length) > 1) p.push(`steps ${fg.length} vs ${fe.length}`);
  const s = sim(fg, fe); simSum += s;
  if (s < 0.97) p.push(`step text match ${(s * 100).toFixed(1)}%`);
  if (got.rev !== exp.rev) p.push(`rev ${got.rev} vs ${exp.rev}`);
  const ek = (t: any) => Object.keys(t.effMap).sort().join('#');
  if (ek(got) !== ek(exp)) p.push('effectivity labels differ');
  const co = (t: any) => JSON.stringify(t).match(/"closeout":true/g)?.length || 0;
  if (co(got) !== co(exp)) p.push(`close-out exits ${co(got)} vs ${co(exp)}`);
  if (p.length) issues.push(`${id}: ${p.join('; ')}`); else ok++;
  await doc.destroy();
}
console.log(`files ${files.length}  identical-structure ${ok}  with differences ${issues.length}  mean step-text match ${(100 * simSum / files.length).toFixed(2)}%  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
issues.slice(0, 40).forEach((x) => console.log('  ' + x));
