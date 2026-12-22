import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfToLayoutText } from '../src/parser/pdfText.ts';
import { parseFimPdfText } from '../src/parser/fimParser.ts';
const [file, ref] = process.argv.slice(2);
const want = JSON.parse(fs.readFileSync(ref, 'utf8')).tasks;
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
const t = parseFimPdfText(await pdfToLayoutText(doc as any), file)[0];
const e = want.find((x: any) => x.id === t.id);
const flat = (t: any) => { const o: string[] = []; const w = (b: any, d = 0) => { o.push(' '.repeat(d) + b.label + ' ' + (b.closeout ? '[CO] ' : '') + b.text.slice(0, 70).replace(/\n/g, ' ')); (b.children || []).forEach((c: any) => w(c, d + 2)); }; for (const s of t.sections) for (const st of s.subtasks) st.blocks.forEach((b: any) => w(b)); return o; };
const a = flat(t), b = flat(e);
for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { console.log('first difference at step', i); console.log('  browser:', a.slice(i, i + 4)); console.log('  python :', b.slice(i, i + 4)); break; }
const find = (x: any, lab: string) => { let r: any; const w = (b: any) => { if (!r && b.label === lab && /./.test(b.text)) r = b; (b.children || []).forEach(w); }; for (const s of x.sections) for (const st of s.subtasks) st.blocks.forEach(w); return r; };
console.log(JSON.stringify(find(t, '(7)')?.text.slice(-120)));
console.log(JSON.stringify(find(e, '(7)')?.text.slice(-120)));
