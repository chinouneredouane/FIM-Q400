// Re-uploading the same FIM must give "NO CHANGE". Measures false alarms over all PDFs.
import fs from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfToLayoutText } from '../src/parser/pdfText.ts';
import { parseFimPdfText } from '../src/parser/fimParser.ts';
import { compareTask } from '../src/updates.ts';
const [dir, ref] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(ref, 'utf8'));
const files = fs.readdirSync(dir).filter((f) => /^FIM\d\d-\d\d-\d\d-\d{3}-\d{3}\.pdf$/i.test(f)).sort();
const count: Record<string, number> = {}; const ex: string[] = [];
for (const f of files) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(path.join(dir, f))), verbosity: 0 }).promise;
  const ts = parseFimPdfText(await pdfToLayoutText(doc as any), f);
  if (!ts.length) { count['not read'] = (count['not read'] || 0) + 1; ex.push(f + ' not read'); continue; }
  for (const t of ts) { const c = compareTask(t, data); count[c.status] = (count[c.status] || 0) + 1; if (c.status !== 'same' && ex.length < 12) ex.push(`${t.id} ${c.status} +${c.added}/-${c.removed}`); }
  await doc.destroy();
}
console.log(count); ex.forEach((e) => console.log('  ' + e));
