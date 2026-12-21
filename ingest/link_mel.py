#!/usr/bin/env python3
"""
Link MEL items to FIM tasks and merge the MEL into fim.json.

    python link_mel.py fim.json mel.json -o fim_mel.json

mel.json: {"ata": {"21": "Air Conditioning", ...}, "mel": [ {a, s, n, rows[], pl, op[], mp[], no[], pg, pi}, ... ]}
(the MEL guide data of the Q400 STATION app).

Matching (per MEL item):
  * candidate FIM tasks: same ATA chapter
  * score = words of the MEL item name found in the FIM task message/title (strong),
            in its General / Possible causes text (weak), weighted by rarity (IDF),
            + bonus when the FIM section is in the same 10-block as the MEL section (21-2x for MEL 21-20)
  * keep the best tasks (up to 12) above a minimum score
Each FIM task gets back-links to its MEL items.
"""
import argparse, json, math, re
from collections import Counter

STOP = set("""the and for with from that this not are all any one two its into per
system systems unit units indication indicator indicators light lights panel assembly
inop inoperative may provided must operative installed aircraft""".split())
SYN = {
    "recirculation": ["recirc"], "pressurization": ["press", "pressure", "cpc"], "temperature": ["temp"],
    "auxiliary": ["aux"], "standby": ["stby", "sby"], "emergency": ["emer"], "generator": ["gen"],
    "compartment": ["compt"], "attendant": ["att"], "propeller": ["prop"], "windshield": ["w/s", "windshield"],
    "detector": ["detect", "det"], "antiskid": ["anti-skid", "skid"], "nosewheel": ["nose", "nws"],
    "steering": ["steer", "nws"], "transponder": ["atc", "xpdr"], "altimeter": ["alt", "ra"],
    "hydraulic": ["hyd"], "engine": ["eng"], "fuel": ["fuel"], "heater": ["heat", "htr"],
    "anti-ice": ["deice", "de-ice", "anti-icing"], "deicing": ["deice", "de-ice"], "evacuation": ["evac"],
    "valve": ["vlv", "valve"], "controller": ["ctrl", "control"], "display": ["dsply", "mfd", "pfd", "ed"],
}

def words(s):
    out = []
    for w in re.findall(r"[a-z0-9/\-]+", s.lower()):
        for v in {w, w.replace("-", ""), *w.split("-"), *w.split("/")}:
            if len(v) >= 3 and v not in STOP:
                out.append(v)
    return out

def task_text(t, roles):
    out = []
    def walk(b):
        out.append(b.get("text", ""))
        for c in b.get("children", []):
            walk(c)
    for s in t["sections"]:
        if s["role"] in roles:
            for st in s["subtasks"]:
                for b in st["blocks"]:
                    walk(b)
    return " ".join(out)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("fim"); ap.add_argument("mel"); ap.add_argument("-o", "--out", default="fim_mel.json")
    a = ap.parse_args()
    fim = json.load(open(a.fim, encoding="utf-8"))
    mel = json.load(open(a.mel, encoding="utf-8"))
    tasks = fim["tasks"]

    strong, weak = {}, {}
    for t in tasks:
        strong[t["id"]] = set(words(t["title"] + " " + (t["message"] or "") + " " + " ".join(f[1] + " " + f[3] for f in t.get("faults", []))))
        weak[t["id"]] = set(words(task_text(t, {"info"})))
    df = Counter(w for t in tasks for w in strong[t["id"]] | weak[t["id"]])
    N = len(tasks)
    idf = lambda w: math.log((N + 1) / (df.get(w, 0) + 1)) + 0.5

    for t in tasks:
        t["mel"] = []
    by_id = {t["id"]: t for t in tasks}
    items = []
    for i, c in enumerate(mel["mel"]):
        ch, sec = c["s"].split("-")[0], c["s"].split("-")[1]
        name_words = set(words(c["n"]))
        for w in list(name_words):
            name_words |= set(SYN.get(w, []))
        scored = []
        for t in tasks:
            if t["chapter"] != ch:
                continue
            sc = 0.0
            for w in name_words:
                if w in strong[t["id"]]:
                    sc += 3 * idf(w)
                elif w in weak[t["id"]]:
                    sc += idf(w)
            if sc <= 0:
                continue
            if t["id"][3:4] == sec[0:1]:
                sc *= 1.5
            scored.append((sc, t["id"]))
        scored.sort(reverse=True)
        best = scored[0][0] if scored else 0
        keep = [tid for sc, tid in scored if sc >= max(4.0, best * 0.45)][:12]
        item = dict(c)
        item["id"] = c["s"]
        item["fim"] = keep
        items.append(item)
        for tid in keep:
            by_id[tid]["mel"].append(c["s"])

    fim["mel"] = {"ata": mel["ata"], "items": items}
    fim["meta"]["melItems"] = len(items)
    json.dump(fim, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    linked = sum(1 for x in items if x["fim"])
    print(f"MEL items: {len(items)}, linked to FIM: {linked}, FIM tasks with MEL links: {sum(1 for t in tasks if t['mel'])}")
    print(f"-> {a.out}")

if __name__ == "__main__":
    main()
