import json, re, subprocess, sys, collections
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, 'ingest')
import fim_ingest as fi

NOISE = re.compile(r"FAULT ISOLATION MANUAL|MAINTENANCE PRACTICES|EFFECTIVITY:|^\s*\d\d-\d\d-\d\d\s+(?:[A-Z][a-z]{2})?\s*Page\s+\d+|^\s*(?:[A-Z][a-z]{2}\s+)?\d\d/\d{4}\s*$|^\s*Page\s+\d|^\s*\*\*ON A/C|^\s*TASK\s+\d|^\s*Subtask\s+\d")
tok = lambda s: re.findall(r"[A-Za-z0-9]+", s.upper())

def parsed_text(t):
    out = [t["title"], " ".join(t["effMap"].keys())]
    def walk(b):
        out.append(b.get("label", "")); out.append(b.get("text", "")); out.append(b.get("table", ""))
        for n in b.get("notes", []): out.append(n["kind"] + " " + n["text"])
        for c in b.get("children", []): walk(c)
    for s in t["sections"]:
        out.append(f"{s['num']}. {s['name']}")
        for st in s["subtasks"]:
            for p in st.get("pre", []): out.append(p["kind"] + " " + p["text"])
            for b in st["blocks"]: walk(b)
    return " ".join(out)

def one(path):
    raw = fi.normalise(subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, text=True).stdout)
    t = fi.parse_task_text(raw, path)
    rawtok = collections.Counter(w for line in raw.split("\n") if not NOISE.search(line) for w in tok(line))
    got = collections.Counter(tok(parsed_text(t)))
    miss = rawtok - got
    total = sum(rawtok.values())
    lost = sum(miss.values())
    return t["id"], total, lost, [w for w, _ in miss.most_common(8)]

if __name__ == "__main__":
    import glob
    files = sorted(glob.glob(sys.argv[1] + "/FIM[0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9]-[0-9][0-9][0-9].pdf"))
    with ProcessPoolExecutor(2) as ex:
        res = list(ex.map(one, files, chunksize=20))
    T = sum(r[1] for r in res); L = sum(r[2] for r in res)
    print(f"tasks {len(res)}  words {T}  lost {L}  coverage {100*(1-L/T):.3f}%")
    bad = sorted(res, key=lambda r: -r[2] / max(1, r[1]))
    print("tasks with >1% lost:", sum(1 for r in res if r[2] / max(1, r[1]) > 0.01))
    for r in bad[:15]: print(r[0], r[1], r[2], f"{100*r[2]/max(1,r[1]):.1f}%", r[3])
    allmiss = collections.Counter(w for r in res for w in r[3]); print("most often lost words:", allmiss.most_common(25))
    json.dump(res, open("coverage.json", "w"))
