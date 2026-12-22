export type Ref = { doc: string; id: string };

export type Note = { kind: string; text: string };

export type Block = {
  label: string;
  text: string;
  table?: string;
  notes?: Note[];
  eff?: string;
  refs?: Ref[];
  closeout?: boolean;
  /** corrective action (replace / repair / return to service) */
  fix?: boolean;
  children?: Block[];
};

export type Subtask = {
  id: string | null;
  blocks: Block[];
  pre?: Note[];
  eff?: string;
  refs?: Ref[];
  role?: SectionRole;
};

export type SectionRole = 'info' | 'setup' | 'confirm' | 'isolate' | 'closeout';

export type Section = {
  num: number;
  name: string;
  role: SectionRole;
  subtasks: Subtask[];
};

export type Task = {
  id: string;
  ata: string;
  chapter: string;
  title: string;
  message: string;
  type: string | null;
  rev: string | null;
  cds: [string, string][];
  links: string[];
  linkedFrom: string[];
  /** effectivity label -> ranges, or {r: ranges, c: ranges that depend on SB status, sb: SB conditions} */
  effMap: Record<string, number[][] | { r: number[][]; c: number[][]; sb: string[] }>;
  sections: Section[];
  file: string;
  /** entries from the FIM fault lists (99-01-02..05): [kind, message, level, description, fault code] */
  faults?: [string, string, string | null, string, string][];
  /** MEL items linked to this task */
  mel?: string[];
};

export type MelRow = {
  /** repair category A/B/C/D */ c: string;
  /** number installed */ i: string;
  /** number required for dispatch */ q: string;
  /** (M) / (O) flags */ f: string[];
  /** remarks / exceptions */ t: string;
  /** "provided" conditions */ p: string[];
  /** variant / case (mod status, aircraft config) */ v: string;
};

export type MelItem = {
  id: string;
  a: string;
  s: string;
  n: string;
  rows: MelRow[];
  pl?: string;
  op?: string[];
  mp?: string[];
  no?: string[];
  pg?: string;
  fim: string[];
};

export type FimData = {
  meta: {
    app: string;
    generated: string;
    taskCount: number;
    latestPageRev: string | null;
    oldestPageRev: string | null;
    demo?: boolean;
  };
  tasks: Task[];
  mel?: { ata: Record<string, string>; items: MelItem[] };
};

export type MelMapItem = { item: string; title: string; ata: string; tasks: string[] };

export type Step = {
  key: string;
  taskId: string;
  role: SectionRole;
  section: string;
  subtaskId: string | null;
  label: string;
  context: string[];
  text: string;
  table?: string;
  notes?: Note[];
  refs: Ref[];
  closeout: boolean;
  /** corrective action step: offer "fault corrected" */
  fix?: boolean;
  eff?: string;
};

export type LogEntry = {
  t: string;
  taskId: string;
  step: string;
  action: string;
  /** what kind of answer the engineer gave on this step */
  kind?: 'done' | 'fixed' | 'na' | 'sub' | 'other';
  text?: string;
  refs?: Ref[];
};

export type Frame = { taskId: string; idx: number };

export type GuideSession = {
  rootTask: string;
  stack: Frame[];
  log: LogEntry[];
  started: string;
  finished?: string;
};

export type Settings = {
  msn: string;
  engineer: string;
  reg: string;
  ammUrl: string;
  wmUrl: string;
  fimPdfUrl: string;
};
