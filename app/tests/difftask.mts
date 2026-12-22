import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfToLayoutText } from '../src/parser/pdfText.ts';
import { parseFimPdfText } from '../src/parser/fimParser.ts';
import { compareTask } from '../src/updates.ts';
const [file, ref] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(ref, 'utf8'));
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
for (const t of parseFimPdfText(await pdfToLayoutText(doc as any), file)) {
  const c = compareTask(t, data);
  console.log(t.id, c.status, '+' + c.added, '-' + c.removed);
  c.diff.filter((d) => d.op !== '=').slice(0, 8).forEach((d) => console.log('   ', d.op, d.text.slice(0, 110)));
}
