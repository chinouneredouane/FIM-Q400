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
  effMap: Record<string, [number, number][]>;
  sections: Section[];
  file: string;
  /** entries from the FIM fault lists (99-01-02..05): [kind, message, level, description, fault code] */
  faults?: [string, string, string | null, string, string][];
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
};

export type MelItem = { item: string; title: string; ata: string; tasks: string[] };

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
