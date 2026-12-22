/*
 * Rebuilds "layout" text (like `pdftotext -layout`) from a PDF with pdf.js:
 * text items are grouped into lines by their baseline and placed at a character
 * column computed from their x position, so indentation and table columns survive.
 * Pages are separated by "\f".
 */
type Item = { str: string; x: number; y: number; w: number; h: number };

// The minimal part of the pdf.js API we use (works with the browser and Node builds).
export type PdfDoc = {
  numPages: number;
  getPage(n: number): Promise<{
    getTextContent(): Promise<{ items: unknown[] }>;
    getViewport(o: { scale: number }): { width: number; height: number };
  }>;
};

export async function pdfToLayoutText(doc: PdfDoc, onPage?: (n: number, total: number) => void): Promise<string> {
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items: Item[] = [];
    for (const raw of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
      if (!raw.str || !raw.transform) continue;
      items.push({ str: raw.str, x: raw.transform[4], y: raw.transform[5], w: raw.width || 0, h: Math.abs(raw.transform[3]) || raw.height || 10 });
    }
    pages.push(layoutPage(items));
    onPage?.(p, doc.numPages);
  }
  return pages.join('\f');
}

export function layoutPage(items: Item[]): string {
  const real = items.filter((i) => i.str.trim());
  if (!real.length) return '';
  // character width: median of (width / length) over text items
  const cw = real
    .filter((i) => i.w > 0 && i.str.length >= 2)
    .map((i) => i.w / i.str.length)
    .sort((a, b) => a - b);
  const charW = cw.length ? cw[Math.floor(cw.length / 2)] : 5;
  const minX = Math.min(...real.map((i) => i.x));
  // group into lines by baseline (within 40% of the text height)
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const it of sorted) {
    const l = lines[lines.length - 1];
    if (l && Math.abs(l[0].y - it.y) <= Math.max(2, 0.4 * Math.min(l[0].h, it.h))) l.push(it);
    else lines.push([it]);
  }
  const out: string[] = [];
  for (const l of lines) {
    l.sort((a, b) => a.x - b.x);
    let s = '';
    let lastEnd = -Infinity;
    for (const it of l) {
      if (!it.str) continue;
      const col = Math.max(0, Math.round((it.x - minX) / charW));
      if (s.length < col) s += ' '.repeat(col - s.length);
      else if (s.length && !/\s$/.test(s) && it.x - lastEnd > charW * 0.25 && !/^\s/.test(it.str)) s += ' ';
      s += it.str;
      lastEnd = it.x + it.w;
    }
    // "1        Repair the wiring." -> keep a numbered sub-item as text, not a table row
    out.push(fixIds(s.replace(/\s+$/, '')).replace(/^(\s*\d{1,2})\s{3,}(?=[A-Z][a-z])/, '$1  '));
  }
  return out.join('\n');
}

/** pdf.js splits "21−25−00−810−801" into runs and the gaps become spaces: join them again. */
export function fixIds(line: string): string {
  let prev = '';
  while (prev !== line) {
    prev = line;
    line = line
      // "FIM49    −50−00" -> "FIM49−50−00" (wide gap after a manual name + chapter)
      .replace(/((?:FIM|AMM|WM|IPC|SRM|TASK) ?\d{2}) +([\u2010-\u2012\u2212-])(?=\d)/g, '$1$2')
      // 21 −25−00− 810 −801  ->  21−25−00−810−801 (only between digit groups of an id)
      .replace(/((?<!\d)\d{2,3}) {0,3}([\u2010-\u2012\u2212-]) {0,2}(?=\d{1,3}[A-Z]?\b)/g, (m: string, a: string, d: string) => {
        // keep normal spaced ranges like "1 - 2" (single digits) untouched
        return a.length >= 2 ? a + d : m;
      })
      .replace(/([A-Za-z][\u2010-\u2012\u2212-]) (?=[A-Za-z])/g, '$1')
      .replace(/([A-Z]) ([\u2010-\u2012\u2212-])(?=[A-Z])/g, '$1$2');
  }
  return line;
}
