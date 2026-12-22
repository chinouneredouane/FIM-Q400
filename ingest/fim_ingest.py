#!/usr/bin/env python3
"""
FIM Q400 ingest
===============

Turns a folder of Dash 8 Q400 Fault Isolation Manual task PDFs
(one PDF per task, e.g. FIM21-25-00-810-801.pdf) into a single JSON file
that the FIM Q400 web app loads.

    python fim_ingest.py "C:\\path\\to\\FIM Q400" -o fim.json

The JSON stays on your own machine. Do NOT commit it (or the PDFs) to a
public repository: the FIM content belongs to the manufacturer.

Text extraction engine:
  * pdftotext (poppler) if it is on PATH  -> best table layout
  * pdfplumber (pip install pdfplumber)   -> pure-Python fallback, works on Windows
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed

DASHES = {"\u2212": "-", "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013\u2013": "--", "\u00ad": "-"}
BULLET = "\u2013"  # en dash used as list bullet in the FIM

ID_RE = r"\d\d-\d\d-\d\d-\d{3}-\d{3}"
TASK_RE = re.compile(r"^\s*TASK\s+(" + ID_RE + r")\s*$")
SUBTASK_RE = re.compile(r"^\s*Subtask\s+(" + ID_RE + r")\s*$")
SECTION_RE = re.compile(r"^\s{0,6}(\d{1,2})\.\s+([A-Z][A-Za-z\- /&]+?)\s*$")
EFF_RE = re.compile(r"^\s*\*\*ON A/C\s+(.+?)\s*$")
LABEL_RE = re.compile(r"^(\s*)(?:([A-Z])\.|\((\d{1,2})\)|\(([a-z])\)|(\d{1,2})\)|([a-z])\))\s+(\S.*)$")
NOTE_RE = re.compile(r"^\s*(NOTE|CAUTION|WARNING)\s*:\s*(.*)$")
REF_RE = re.compile(
    r"\b(FIM|AMM|WM|IPC|SRM|SSM|MEL|CMM)\s*(?:TASK\s*)?(\d\d-\d\d-\d\d(?:-\d{3}-\d{3}|-\d+[A-Z]?|-\d\d)?)"
)
CDS_RE = re.compile(r"^\s*" + BULLET + r"\s*([0-9A-F]{4})\s*-\s*(.+?)\.?\s*$")
KNOWN_TYPES = {"Status", "Caution", "Warning", "Advisory", "Observed", "Maintenance", "Cds", "Bite"}


def section_role(name: str) -> str:
    n = name.lower().replace("-", " ")
    if n.strip() == "general" or "possible cause" in n or "supporting data" in n:
        return "info"
    if n.startswith("job set"):
        return "setup"
    if "confirmation" in n:
        return "confirm"
    if "close" in n:
        return "closeout"
    return "isolate"


MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

NOISE = [
    re.compile(r"^\s*FAULT ISOLATION MANUAL\s*$"),
    re.compile(r"^\s*MAINTENANCE PRACTICES\s*$"),
    re.compile(r"^\s*EFFECTIVITY:.*$"),
    re.compile(r"^\s*\d\d-\d\d-\d\d\s*$"),  # footer ATA number on its own line
]
FOOT_PAGE = re.compile(r"^\s*(\d\d-\d\d-\d\d)?\s*(?:([A-Z][a-z]{2}))?\s*Page\s+(\d+(?:\.\d+)?)\s*$")
FOOT_ATA_MON = re.compile(r"^\s*\d\d-\d\d-\d\d\s+([A-Z][a-z]{2})\s*$")
FOOT_DATE = re.compile(r"^\s*(?:([A-Z][a-z]{2})\s+)?(\d\d)/(\d{4})\s*$")


# --------------------------------------------------------------------------- text
def extract_text(path: str, engine: str) -> str:
    if engine == "pdftotext":
        return subprocess.run(
            ["pdftotext", "-layout", path, "-"], capture_output=True, text=True, encoding="utf-8", errors="replace"
        ).stdout
    import pdfplumber  # lazy

    out = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            t = page.extract_text(layout=True) or ""
            # pdfplumber sometimes glues "Refer to" and the manual name
            t = re.sub(r"\bto(FIM|AMM|WM|IPC|SRM)\b", r"to \1", t)
            out.append(t.rstrip())
    return "\f".join(out)


def normalise(text: str) -> str:
    for k, v in DASHES.items():
        text = text.replace(k, v)
    return text.replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')


# --------------------------------------------------------------------------- effectivity
SB_RE = re.compile(r"\b(?:Pre|Post)\s+SB\s?\d+(?:-[0-9A-Z]+)+", re.I)


def parse_eff_full(s: str):
    """Compound effectivity -> {"r": unconditional ranges, "c": ranges that depend on SB status, "sb": [conditions]}.
    'ON A/C 003-004 and ON A/C 008-009 Post SB84-34-10' ->
        {"r": [[3,4]], "c": [[8,9]], "sb": ["Post SB84-34-10"]}.  'ALL' -> None"""
    s = re.sub(r"\s+", " ", s.strip().rstrip("."))
    if s.upper().startswith("ALL"):
        return None
    groups = re.split(r"\band ON A/C\b|\bON A/C\b", s)
    r, c, sbs = [], [], []
    for g in groups:
        if not g.strip():
            continue
        conds = SB_RE.findall(g)
        nums = SB_RE.sub(" ", g)
        nums = re.split(r"\b(?:and|or)\b|[()]", nums)[0] if conds else nums
        rng = []
        for part in re.split(r"[,\s]+", nums):
            m = re.match(r"^(\d{1,4})(?:-(\d{1,4}))?$", part)
            if m:
                a = int(m.group(1)); b = int(m.group(2) or a)
                rng.append([a, b])
        if conds:
            c += rng
            for x in conds:
                if x not in sbs:
                    sbs.append(x)
        else:
            r += rng
    if not r and not c:
        return None
    return {"r": r, "c": c, "sb": sbs}


def parse_eff(s: str):
    """'001, 003-004, 006' -> [[1,1],[3,4],[6,6]] ; 'ALL' -> None (all ranges, conditional included)"""
    full = parse_eff_full(s)
    if full is None:
        return None
    return (full["r"] + full["c"]) or None


def _old_parse_eff(s: str):
    s = s.strip().rstrip(".")
    if s.upper().startswith("ALL"):
        return None
    ranges = []
    for part in re.split(r"[,\s]+", s):
        m = re.match(r"^(\d{1,4})(?:-(\d{1,4}))?$", part)
        if m:
            a = int(m.group(1))
            b = int(m.group(2) or a)
            ranges.append([a, b])
    return ranges or None


# --------------------------------------------------------------------------- parse
class Block:
    __slots__ = ("label", "level", "indent", "lines", "table", "notes", "eff", "children")

    def __init__(self, label, level, indent, first, eff):
        self.label, self.level, self.indent = label, level, indent
        self.lines = [first]
        self.table: list[str] = []
        self.notes: list[dict] = []
        self.eff = eff
        self.children: list[Block] = []


def level_of(m):
    if m.group(2):
        return 1, m.group(2) + "."
    if m.group(3):
        return 2, "(" + m.group(3) + ")"
    if m.group(4):
        return 3, "(" + m.group(4) + ")"
    if m.group(5):
        return 4, m.group(5) + ")"
    return 5, m.group(6) + ")"


REFROW_RE = re.compile(r"^\s*(?:FIM|AMM|WM|IPC|SRM|SSM|CMM|SB|SIL)\s+(?:TASK\s+)?\d\d-\S+\s{3,}\S")


FIX_RE = re.compile(
    r"^(?:(?:Yes|No)\.\s*)?(?:If [^.]*?,\s*)?(?:remove and )?(?:replace|repair|install a new|reinstall|return to service)\b"
    r"|\bReturn to service\b", re.I)


def is_table_row(line: str, block: Block | None) -> bool:
    s = line.strip()
    if REFROW_RE.match(line) or re.match(r"^\s*REFERENCE\s{3,}DESIGNATION", line):
        return True
    if not s:
        return False
    gaps = len(re.findall(r"\S\s{3,}\S", line))
    words = re.findall(r"[a-z]{3,}", s)
    if gaps >= 1 and len(words) < 4:
        return True
    if block is not None and len(words) == 0 and len(s) < 40:
        return True  # pin / connector tokens
    return False


def join(lines):
    txt = " ".join(l.strip() if not l.startswith("\n") else "\n" + l.strip() for l in lines if l.strip())
    txt = re.sub(r"(\w)- (\w)", r"\1-\2", txt)  # re-join split ids like 21-25- 09
    txt = re.sub(r"[ \t]{2,}", " ", txt)
    return re.sub(r" ?\n ?", "\n", txt).strip()


def refs_in(text: str):
    seen, out = set(), []
    for doc, ident in REF_RE.findall(text):
        key = (doc, ident)
        if key not in seen:
            seen.add(key)
            out.append({"doc": doc, "id": ident})
    return out


def block_to_dict(b: Block):
    text = join(b.lines)
    d = {"label": b.label, "text": text}
    if b.table:
        # trim common indentation
        rows = [r.rstrip() for r in b.table]
        ind = min((len(r) - len(r.lstrip()) for r in rows if r.strip()), default=0)
        d["table"] = "\n".join(r[ind:] for r in rows)
    if b.notes:
        d["notes"] = [{"kind": n["kind"], "text": join(n["lines"])} for n in b.notes]
    if b.eff:
        d["eff"] = b.eff
    r = refs_in(text + " " + " ".join(n["text"] for n in d.get("notes", [])))
    if r:
        d["refs"] = r
    if re.search(r"\bdo the close ?out\b", text, re.I):
        d["closeout"] = True
    elif FIX_RE.search(text):
        d["fix"] = True  # corrective action: offer "fault corrected" in guided mode
    if b.children:
        d["children"] = [block_to_dict(c) for c in b.children]
    return d


def parse_task_text(raw: str, filename: str = "") -> dict:
    text = normalise(raw)
    lines = text.replace("\f", "\n").split("\n")

    task_id = None
    title_lines: list[str] = []
    rev_dates: list[dt.date] = []
    pending_month = None
    eff_label = "ALL"
    eff_ranges = None
    eff_labels: list[str] = []
    eff_open = False

    sections: list[dict] = []
    cur_section = None
    cur_sub = None
    stack: list[Block] = []
    cur_note = None
    in_title = False

    def new_section(num, name):
        nonlocal cur_section, cur_sub, stack, cur_note
        close_blocks()
        cur_section = {"num": int(num), "name": name.strip(), "intro": [], "subtasks": []}
        sections.append(cur_section)
        cur_sub = None
        stack = []
        cur_note = None

    def close_blocks():
        pass

    def container():
        nonlocal cur_sub
        if cur_section is None:
            return None
        if cur_sub is None:
            cur_sub = {"id": None, "blocks": [], "eff": eff_label if eff_ranges else None, "_pre": []}
            cur_section["subtasks"].append(cur_sub)
        return cur_sub

    for raw_line in lines:
        line = raw_line.rstrip()
        if not line.strip():
            continue
        if any(p.match(line) for p in NOISE):
            continue
        fam = FOOT_ATA_MON.match(line)
        if fam and fam.group(1) in MONTHS:
            pending_month = fam.group(1)
            continue
        fp = FOOT_PAGE.match(line)
        if fp:
            pending_month = fp.group(2) or pending_month
            continue
        fd = FOOT_DATE.match(line)
        if fd:
            mon = fd.group(1) or pending_month
            if not mon and 1 <= int(fd.group(2)) <= 12:
                # footer printed as MM/YYYY (no month name, no day)
                rev_dates.append(dt.date(int(fd.group(3)), int(fd.group(2)), 1))
            elif mon in MONTHS:
                try:
                    rev_dates.append(dt.date(int(fd.group(3)), MONTHS.index(mon) + 1, int(fd.group(2))))
                except ValueError:
                    pass
            pending_month = None
            continue
        # combined footer: "21-25-00   Page 201   Jul 05/2008" sometimes on one line
        m = re.match(r"^\s*\d\d-\d\d-\d\d\s+Page\s+\d+\s+([A-Z][a-z]{2})\s+(\d\d)/(\d{4})\s*$", line)
        if m:
            if m.group(1) in MONTHS:
                rev_dates.append(dt.date(int(m.group(3)), MONTHS.index(m.group(1)) + 1, int(m.group(2))))
            continue

        if eff_open:
            st_ = line.strip()
            if (re.match(r"^(?:\d{3}|and\b|or\b|ON A/C|A/C|SB\d|Pre\b|Post\b|\(|\d{1,3}\)|[A-Z]?\d*-?\d+\))", st_)
                    and not TASK_RE.match(line) and not SUBTASK_RE.match(line)
                    and not (SECTION_RE.match(line) and task_id) and not LABEL_RE.match(line)):
                eff_label = re.sub(r"\s+", " ", eff_label + " " + st_).strip()
                eff_ranges = parse_eff(eff_label)
                continue
            eff_open = False
            if eff_label not in eff_labels:
                eff_labels.append(eff_label)

        em = EFF_RE.match(line)
        if em:
            eff_label = re.sub(r"\s+", " ", em.group(1).strip())
            eff_open = True
            eff_ranges = parse_eff(eff_label)
            continue

        tm = TASK_RE.match(line)
        if tm and task_id is None:
            task_id = tm.group(1)
            in_title = True
            continue

        sm = SECTION_RE.match(line)
        if sm and task_id and len(sm.group(2)) < 70:
            in_title = False
            new_section(sm.group(1), sm.group(2))
            continue

        if in_title:
            title_lines.append(line.strip())
            continue
        if cur_section is None:
            continue

        sub = SUBTASK_RE.match(line)
        if sub:
            cur_sub = {"id": sub.group(1), "blocks": [], "eff": eff_label if eff_ranges else None, "_pre": []}
            cur_section["subtasks"].append(cur_sub)
            stack = []
            cur_note = None
            continue

        eff_now = eff_label if eff_ranges else None

        nm = NOTE_RE.match(line)
        if nm:
            cur_note = {"kind": nm.group(1), "lines": [nm.group(2)], "indent": len(line) - len(line.lstrip())}
            if stack:
                stack[-1].notes.append(cur_note)
            else:
                c = container()
                c["_pre"].append(cur_note)
            continue

        lm = LABEL_RE.match(line)
        if lm:
            cur_note = None
            level, label = level_of(lm)
            indent = len(lm.group(1))
            blk = Block(label, level, indent, lm.group(7), eff_now)
            while stack and stack[-1].level >= level:
                stack.pop()
            if stack:
                stack[-1].children.append(blk)
            else:
                container()["blocks"].append(blk)
            stack.append(blk)
            continue

        # continuation / table / bullet
        if cur_note is not None and not is_table_row(line, None):
            cur_note["lines"].append(line)
            continue
        if stack:
            top = stack[-1]
            last = top.lines[-1].rstrip()
            mid_sentence = not top.table and not re.search(r"[.:;!?]$", last) and not re.search(r"\S\s{3,}\S", line.strip())
            if mid_sentence:
                top.lines.append(line)
            elif is_table_row(line, top):
                top.table.append(line)
            elif top.table and REFROW_RE.match(top.table[-1]) and (len(line) - len(line.lstrip())) >= 30:
                top.table.append(line)
            elif top.table and not line.strip().startswith(BULLET) and len(re.findall(r"[a-z]{3,}", line)) < 3:
                top.table.append(line)
            else:
                if line.strip().startswith(BULLET):
                    top.lines.append("\n" + line.strip().replace(BULLET, "\u2022", 1))
                else:
                    top.lines.append(line)
        else:
            c = container()
            c["_pre"].append({"kind": "TEXT", "lines": [line]})

    if eff_open and eff_label not in eff_labels:
        eff_labels.append(eff_label)

    # ------------------------------------------------------------------ build output
    title = " ".join(title_lines).strip()
    title = re.sub(r"\s+", " ", title)
    title = re.sub(r"\s*-\s*(Fault Isolation|FAULT ISOLATION)\s*$", r" - \1", title)
    tmatch = re.match(r"^(.*?)\s*\(([^()]+)\)\s*-\s*Fault Isolation\s*$", title)
    message = tmatch.group(1).strip() if tmatch else re.sub(r"\s*-\s*Fault Isolation\s*$", "", title)
    msg_type = tmatch.group(2).strip() if tmatch else None
    if msg_type and msg_type.capitalize() in KNOWN_TYPES:
        msg_type = msg_type.capitalize()
    elif msg_type:
        message, msg_type = re.sub(r"\s*-\s*Fault Isolation\s*$", "", title), None

    out_sections = []
    cds = []
    for s in sections:
        subs = []
        for st in s["subtasks"]:
            blocks = [block_to_dict(b) for b in st["blocks"]]
            pre = []
            for p in st["_pre"]:
                kind = p["kind"]
                t = "\n".join(l.rstrip() for l in p["lines"]) if kind == "TEXT" else join(p["lines"])
                pre.append({"kind": kind, "text": t})
            # merge consecutive TEXT pre lines into one preformatted table (job set-up refs)
            merged = []
            for p in pre:
                if merged and p["kind"] == "TEXT" and merged[-1]["kind"] == "TEXT":
                    merged[-1]["text"] += "\n" + p["text"]
                else:
                    merged.append(p)
            for p in merged:
                if p["kind"] == "TEXT":
                    rows = p["text"].split("\n")
                    ind = min((len(r) - len(r.lstrip()) for r in rows if r.strip()), default=0)
                    p["text"] = "\n".join(r[ind:] for r in rows)
            item = {"id": st["id"], "blocks": blocks}
            role = section_role(s["name"])
            if role == "setup" and st["id"] and not st["id"].split("-")[3].startswith("9") and blocks:
                role = "isolate"  # isolation subtask printed without its own section heading
            item["role"] = role
            if merged:
                item["pre"] = merged
            if st["eff"]:
                item["eff"] = st["eff"]
            r = refs_in(" ".join(p["text"] for p in merged))
            if r:
                item["refs"] = r
            subs.append(item)
        out_sections.append({"num": s["num"], "name": s["name"], "role": section_role(s["name"]), "subtasks": subs})

    for line in normalise(raw).split("\n"):
        m = CDS_RE.match(line)
        if m and m.group(1) not in [c[0] for c in cds]:
            cds.append([m.group(1), m.group(2).strip()])

    all_refs = refs_in(normalise(raw))
    fim_links = sorted({r["id"] for r in all_refs if r["doc"] == "FIM" and len(r["id"]) == 16 and r["id"] != task_id})

    if not task_id:
        m = re.search(r"FIM(" + ID_RE + r")", filename)
        task_id = m.group(1) if m else None

    eff_map = {}
    for lab in eff_labels:
        full = parse_eff_full(lab)
        if full:
            eff_map[lab] = full if (full["c"] or full["sb"]) else full["r"]

    return {
        "id": task_id,
        "ata": task_id[:8] if task_id else None,
        "chapter": task_id[:2] if task_id else None,
        "title": title,
        "message": message,
        "type": msg_type,
        "rev": max(rev_dates).isoformat() if rev_dates else None,
        "cds": cds,
        "links": fim_links,
        "effMap": eff_map,
        "sections": out_sections,
        "file": os.path.basename(filename),
    }


# --------------------------------------------------------------------------- fault lists (FIM 99-01-xx)
FL_ROW = re.compile(r"^(.*?\S)\s{2,}([0-9A-Z]{8})\s+(\d\d-\d\d-\d\d-\d{3}-\d{3})\s*$")
FL_SKIP = re.compile(r"FAULT ISOLATION MANUAL|DESCRIPTION\s+FAULT|CODE\s+\(REFSPL\)|EFFECTIVITY|Fault List:|^\s*\*\*ON A/C|^\s*(?:[A-Z][a-z]{2} )?\d\d/\d{4}\s*$")
FL_KIND = {"02": "Alert message", "03": "Status message", "04": "Observed fault", "05": "Cabin fault"}


def parse_fault_list(raw: str, kind: str):
    rows, cur, desc_col = [], None, None
    for line in normalise(raw).replace("\f", "\n").split("\n"):
        if not line.strip() or FL_SKIP.search(line):
            continue
        m = FL_ROW.match(line)
        if m:
            prefix = m.group(1)
            parts = re.split(r"\s{2,}", prefix.strip())
            if len(parts) >= 2:
                msg, desc = parts[0], " ".join(parts[1:])
                desc_col = prefix.find(parts[1])
            else:
                msg, desc, desc_col = "", parts[0], None
            cur = {"kind": kind, "msg": [msg] if msg else [], "desc": [desc], "code": m.group(2), "task": m.group(3)}
            rows.append(cur)
        elif cur is not None:
            if desc_col and len(line) > desc_col:
                left, right = line[:desc_col].strip(), line[desc_col:].strip()
            elif desc_col:
                left, right = line.strip(), ""
            else:
                left, right = "", line.strip()
            if left:
                cur["msg"].append(left)
            if right:
                cur["desc"].append(right)
    out = []
    for r in rows:
        msg = " ".join(r["msg"]).strip()
        lvl = re.search(r"\(([A-Z ]+)\)\s*$", msg)
        out.append({
            "kind": r["kind"],
            "msg": re.sub(r"\s*\([A-Z ]+\)\s*$", "", msg) if lvl else msg,
            "level": lvl.group(1).title() if lvl else None,
            "desc": " ".join(r["desc"]).strip(),
            "code": r["code"],
            "task": r["task"],
        })
    return out


# --------------------------------------------------------------------------- driver
def _work(args):
    path, engine = args
    try:
        raw = extract_text(path, engine)
        t = parse_task_text(raw, path)
        problems = []
        if not t["id"]:
            problems.append("no TASK id")
        roles = [s["role"] for s in t["sections"]] + [st.get("role") for s in t["sections"] for st in s["subtasks"]]
        if "isolate" not in roles and "confirm" not in roles:
            problems.append("no Fault Confirmation / Fault Isolation section")
        if "closeout" not in roles:
            problems.append("no Close Out section")
        if not t["title"]:
            problems.append("no title")
        return t, problems, None
    except Exception as e:  # noqa: BLE001
        return None, [], f"{type(e).__name__}: {e}"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Parse Q400 FIM task PDFs into fim.json")
    ap.add_argument("folder", help="folder that contains the FIM*.pdf files")
    ap.add_argument("-o", "--out", default="fim.json")
    ap.add_argument("--engine", choices=["auto", "pdftotext", "pdfplumber"], default="auto")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    ap.add_argument("--limit", type=int, default=0, help="only parse the first N files (testing)")
    a = ap.parse_args(argv)

    engine = a.engine
    if engine == "auto":
        engine = "pdftotext" if shutil.which("pdftotext") else "pdfplumber"

    all_pdfs = sorted(
        os.path.join(root, f) for root, _, fs in os.walk(a.folder) for f in fs if f.lower().endswith(".pdf")
    )
    fault_lists = [f for f in all_pdfs if re.match(r"FIM99-01-0[2-5]", os.path.basename(f), re.I)]
    files = [f for f in all_pdfs if re.match(r"FIM\d\d-\d\d-\d\d-\d{3}-\d{3}\.pdf$", os.path.basename(f), re.I)]
    if a.limit:
        files = files[: a.limit]
    if not files:
        sys.exit(f"No FIM*.pdf files found in {a.folder}")
    print(f"Parsing {len(files)} PDFs with {engine} using {a.jobs} worker(s)...")

    tasks, report = [], []
    with ProcessPoolExecutor(max_workers=a.jobs) as ex:
        futs = {ex.submit(_work, (f, engine)): f for f in files}
        for i, fut in enumerate(as_completed(futs), 1):
            f = futs[fut]
            t, problems, err = fut.result()
            if err:
                report.append({"file": os.path.basename(f), "error": err})
            else:
                tasks.append(t)
                if problems:
                    report.append({"file": os.path.basename(f), "warnings": problems})
            if i % 100 == 0:
                print(f"  {i}/{len(files)}")

    tasks.sort(key=lambda t: t["id"] or "")
    ids = {t["id"] for t in tasks}
    for t in tasks:  # reverse links ("referenced by")
        t["linkedFrom"] = []
    by_id = {t["id"]: t for t in tasks}
    for t in tasks:
        for l in t["links"]:
            if l in by_id:
                by_id[l]["linkedFrom"].append(t["id"])

    alerts = []
    for f in fault_lists:
        kind = FL_KIND.get(re.match(r"FIM99-01-(\d\d)", os.path.basename(f)).group(1), "Fault list")
        alerts += parse_fault_list(extract_text(f, engine), kind)
    for t in tasks:
        t["faults"] = [[x["kind"], x["msg"], x["level"], x["desc"], x["code"]] for x in alerts if x["task"] == t["id"]]
    print(f"Fault-list entries (alert/status/observed/cabin): {len(alerts)}, "
          f"{sum(1 for x in alerts if x['task'] not in ids)} point to tasks not in the folder")

    revs = sorted({t["rev"] for t in tasks if t["rev"]})
    data = {
        "meta": {
            "app": "FIM Q400",
            "generated": dt.datetime.now().isoformat(timespec="seconds"),
            "engine": engine,
            "taskCount": len(tasks),
            "latestPageRev": revs[-1] if revs else None,
            "oldestPageRev": revs[0] if revs else None,
            "missingLinks": sorted({l for t in tasks for l in t["links"] if l not in ids}),
        },
        "tasks": tasks,
    }
    with open(a.out, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    rep = os.path.splitext(a.out)[0] + "_report.json"
    with open(rep, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=1)

    size = os.path.getsize(a.out) / 1e6
    print(f"Done: {len(tasks)} tasks -> {a.out} ({size:.1f} MB)")
    print(f"Problems: {len(report)} file(s) -> {rep}")
    print(f"FIM links to tasks not in this folder: {len(data['meta']['missingLinks'])}")


if __name__ == "__main__":
    main()
