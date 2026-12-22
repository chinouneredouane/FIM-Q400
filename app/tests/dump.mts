import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfToLayoutText } from '../src/parser/pdfText.ts';
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(process.argv[2])), verbosity: 0 }).promise;
const t = await pdfToLayoutText(doc as any);
console.log(process.env.FULL ? t : t.slice(0, 1800));
const p = await doc.getPage(2); const tc = await p.getTextContent();
console.log(JSON.stringify(tc.items.slice(0, 12).map((i: any) => [i.str, i.transform.map((v: number) => +v.toFixed(1)), +i.width.toFixed(1)])));
