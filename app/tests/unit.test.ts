// Unit tests. All sample text below is INVENTED (no FIM content in the public repo).
import { describe, expect, it } from 'vitest';
import { normTaskId, normAtaPrefix, effStatus, flattenSteps, parseMelCsv } from '../src/lib';
import { parseEffFull, parseTaskText, parseFimPdfText, refsIn } from '../src/parser/fimParser';
import { fixIds, layoutPage } from '../src/parser/pdfText';
import { compareTask, diffLines, lineKey } from '../src/updates';
import { encryptFim, decryptFim, isStationFile } from '../src/crypto';
import { stepToAtl } from '../src/Atl';
import type { FimData, Task } from '../src/types';

const SAMPLE = `                    FAULT ISOLATION MANUAL
**ON A/C ALL
TASK 21−99−00−810−901
DEMO COOLING FAIL (Caution) − Fault Isolation
1.  General
    A.  This demo procedure is for when the DEMO COOLING FAIL caution comes on.
    B.  Possible causes:
         – Demo sensor
         – Demo wiring
2.  Job Set−Up Information
Subtask 21−99−00−946−901
    A.  Reference Information
              REFERENCE                              DESIGNATION
AMM TASK 99−00−00−000−901               Removal of the demo sensor
3.  Fault Confirmation
Subtask 21−99−00−810−901
    A.  Do a test of the demo system (Refer to AMM TASK 99−00−00−720−901).
    B.  If the DEMO SENSOR message shows, do its procedure first (Refer to FIM TASK 21−99−00−810−902).
4.  Fault Isolation
Subtask 21−99−00−810−902
    A.  If the fault continues, replace the demo sensor (Refer to AMM TASK
        99−00−00−000−901). Do the Close Out.
**ON A/C 001−010, 012 and ON A/C 011 Post SB84−99−01
Subtask 21−99−00−760−901
    B.  If the fault continues, do a continuity test:
        (1) Do a test between the pins that follow:
              DEMO CB            DEMO−P1
              A1                 1
        (2) If the wiring is unserviceable, repair the wiring.
5.  Close Out
Subtask 21−99−00−941−901
    A.  Remove all tools from the work area.
                                                         21−99−00   Page 201
                                                                   Jan 15/2020
`;

describe('task numbers', () => {
  it('normalises typed task numbers', () => {
    expect(normTaskId('TASK 79−30−00−810−806')).toBe('79-30-00-810-806');
    expect(normTaskId('7930008108 06')).toBe('79-30-00-810-806');
    expect(normTaskId('21-25')).toBeNull();
    expect(normAtaPrefix('21 51 01')).toBe('21-51-01');
  });
  it('joins task numbers split by the PDF reader', () => {
    expect(fixIds('TASK 21−25−00− 810−801')).toBe('TASK 21−25−00−810−801');
    expect(fixIds('TASK 28  −40−00−810−833')).toBe('TASK 28−40−00−810−833');
    expect(fixIds('Refer to FIM49    −50−00−810−802')).toBe('Refer to FIM49−50−00−810−802');
    expect(fixIds('pins 1 - 2')).toBe('pins 1 - 2');
  });
});

describe('effectivity', () => {
  it('splits unconditional and SB-conditional ranges', () => {
    const e = parseEffFull('003-004, 010 and ON A/C 008-009 Post SB84-34-10')!;
    expect(e.r).toEqual([[3, 4], [10, 10]]);
    expect(e.c).toEqual([[8, 9]]);
    expect(e.sb).toEqual(['Post SB84-34-10']);
    expect(parseEffFull('ALL')).toBeNull();
  });
  it('never hides a step that may apply (SB-conditional -> cond)', () => {
    const t = { effMap: { L: { r: [[3, 4]], c: [[8, 9]], sb: ['Post SB84-34-10'] } } } as unknown as Task;
    expect(effStatus(t, 'L', '3')).toBe('yes');
    expect(effStatus(t, 'L', '8')).toBe('cond');
    expect(effStatus(t, 'L', '50')).toBe('no');
    expect(effStatus(t, 'L', '')).toBe('yes');
  });
});

describe('parser', () => {
  const t = parseTaskText(SAMPLE, 'FIM21-99-00-810-901.pdf');
  it('reads id, title, type, revision', () => {
    expect(t.id).toBe('21-99-00-810-901');
    expect(t.message).toBe('DEMO COOLING FAIL');
    expect(t.type).toBe('Caution');
    expect(t.title).toBe('DEMO COOLING FAIL (Caution) - Fault Isolation');
    expect(t.rev).toBe('2020-01-15');
  });
  it('reads sections and roles', () => {
    expect(t.sections.map((s) => s.role)).toEqual(['info', 'setup', 'confirm', 'isolate', 'closeout']);
  });
  it('finds close-out exits, corrective actions, tables and links', () => {
    const iso = t.sections[3];
    expect(iso.subtasks[0].blocks[0].closeout).toBe(true);
    const wiring = iso.subtasks[1].blocks[0].children!;
    expect(wiring[0].table).toContain('DEMO CB');
    expect(wiring[1].fix).toBe(true);
    expect(t.links).toEqual(['21-99-00-810-902']);
    expect(iso.subtasks[1].eff).toContain('Post SB84-99-01');
  });
  it('ignores page footers inside steps', () => {
    expect(JSON.stringify(t)).not.toMatch(/Page 201|Jan 15\/2020/);
  });
  it('splits a multi-task PDF and ignores stray TASK references', () => {
    const second = SAMPLE.replace(/21−99−00−810−901/g, '21−99−00−810−903').replace('DEMO COOLING FAIL', 'DEMO OTHER');
    const stray = '\nAMM\nTASK 99−00−00−000−901\n';
    const tasks = parseFimPdfText(SAMPLE + stray + '\f' + second, 'pack.pdf');
    expect(tasks.map((x) => x.id)).toEqual(['21-99-00-810-901', '21-99-00-810-903']);
  });
  it('finds references', () => {
    expect(refsIn('Refer to AMM TASK 21-25-09-000-801 and WM 21-25-00-1A')).toEqual([
      { doc: 'AMM', id: '21-25-09-000-801' },
      { doc: 'WM', id: '21-25-00-1A' },
    ]);
  });
});

describe('pdf layout', () => {
  it('keeps indentation from x positions', () => {
    const txt = layoutPage([
      { str: '1.  General', x: 50, y: 700, w: 55, h: 10 },
      { str: 'A.  Demo step text', x: 70, y: 688, w: 90, h: 10 },
    ]);
    const [l1, l2] = txt.split('\n');
    expect(l1.startsWith('1.')).toBe(true);
    expect(l2.length - l2.trimStart().length).toBeGreaterThan(2);
  });
});

describe('guided steps', () => {
  it('hides only steps that cannot apply', () => {
    const t = parseTaskText(SAMPLE, 'x');
    const all = flattenSteps(t, '');
    const a11 = flattenSteps(t, '11'); // conditional (Post SB) -> kept
    const a50 = flattenSteps(t, '50'); // not effective -> wiring subtask hidden
    expect(a11.length).toBe(all.length);
    expect(a50.length).toBeLessThan(all.length);
    expect(all.some((s) => s.fix)).toBe(true);
  });
});

describe('update compare', () => {
  const base = parseTaskText(SAMPLE, 'x');
  const data = { meta: {} as FimData['meta'], tasks: [base] } as FimData;
  it('same PDF -> no change, spacing ignored', () => {
    expect(compareTask(parseTaskText(SAMPLE.replace('WARNING', 'WARNING'), 'x'), data).status).toBe('same');
    expect(lineKey('AMM -45-00')).toBe(lineKey('AMM-45-00'));
  });
  it('newer revision with changed step -> changed', () => {
    const rev = parseTaskText(SAMPLE.replace('replace the demo sensor', 'replace the demo controller').replace('Jan 15/2020', 'Mar 01/2022'), 'x');
    const c = compareTask(rev, data);
    expect(c.status).toBe('changed');
    expect(c.diff.some((d) => d.op === '+' && d.text.includes('demo controller'))).toBe(true);
  });
  it('older revision -> older (not preselected)', () => {
    const old = parseTaskText(SAMPLE.replace('remove all tools', 'x').replace('Remove all tools', 'Take tools').replace('Jan 15/2020', 'Jan 15/2010'), 'x');
    expect(compareTask(old, data).status).toBe('older');
  });
  it('unknown task -> new', () => {
    const n = parseTaskText(SAMPLE.replace(/21−99−00−810−901/g, '21−99−00−810−999'), 'x');
    expect(compareTask(n, data).status).toBe('new');
  });
  it('line diff', () => {
    expect(diffLines(['a', 'b', 'c'], ['a', 'x', 'c']).map((d) => d.op).join('')).toBe('=-+=');
  });
});

describe('station file encryption', () => {
  it('round-trips and rejects a wrong code', async () => {
    const data = { meta: { app: 'FIM Q400', generated: '', taskCount: 1, latestPageRev: null, oldestPageRev: null }, tasks: [parseTaskText(SAMPLE, 'x')] } as FimData;
    const enc = await encryptFim(data, 'demo-code-1234');
    expect(isStationFile(enc)).toBe(true);
    const back = await decryptFim(enc, 'DEMO-CODE-1234');
    expect(back.tasks[0].id).toBe('21-99-00-810-901');
    await expect(decryptFim(enc, 'WRONG-CODE')).rejects.toThrow('Wrong access code');
  });
});

describe('ATL wording', () => {
  it('turns FIM steps into tech-log lines', () => {
    expect(stepToAtl('Replace the demo sensor (Refer to AMM TASK 99-00-00-000-901). Do the Close Out.', [{ doc: 'AMM', id: '99-00-00-000-901' }]))
      .toBe('DEMO SENSOR REPLACED IAW AMM TASK 99-00-00-000-901');
    expect(stepToAtl('If the wiring is unserviceable, repair the wiring.', [])).toBe('WIRING REPAIRED');
    expect(stepToAtl('Yes. Do an engine operational test. Does the fault code reoccur? 1 No. Do the close-out.', [{ doc: 'AMM', id: '71-00-00-868-805' }]))
      .toBe('ENGINE OPERATIONAL TEST PERFORMED IAW AMM TASK 71-00-00-868-805');
  });
});

describe('MEL CSV map', () => {
  it('parses columns', () => {
    const m = parseMelCsv('mel_item,title,ata,fim_tasks\n21-99-01,Demo item,21-99,21-99-00-810-901|21-99-00-810-902');
    expect(m[0].tasks).toEqual(['21-99-00-810-901', '21-99-00-810-902']);
  });
});
