#!/usr/bin/env python3
"""
Build the Schematics catalogue for FIM Q400 from the Q400 Maintenance Schematic Manual PDF.

    python build_schematics.py MSM.pdf fim.json -o schem_build/

Output (keep private, never commit):
  schem_build/index.json      figures: no, ata, title, chapter, page, words with boxes, FIM / MEL links
  schem_build/img/<no>.d.webp  detail image (200 dpi)
  schem_build/img/<no>.v.webp  view image (110 dpi)
  schem_build/img/<no>.t.webp  thumbnail
Then encrypt with:  node app/scripts/encrypt-schem.mjs schem_build "STATION-CODE"
"""
import argparse, html, json, math, os, re, subprocess, tempfile
from collections import Counter
from PIL import Image

FIG_RE = re.compile(r"Figure\s+(\d\d-\d+)\s+\(\s*(\d\d-\d\d-\d\d)\s*\)\s+(.+)")
FIG_NO = re.compile(r"Figure\s+(\d\d-\d+)\b")
WORD_RE = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
STOP = set("the and for with from that this not are all any one two its into per of to on in or by at a an is be as sheet".split())

def sh(*a):
    return subprocess.run(a, capture_output=True, text=True, check=True).stdout

def toc(pdf, first, last):
    """Figure titles from the two-column table of contents, read column by column (titles can wrap)."""
    out = {}
    for p in range(first, last + 1):
        lines = sh("pdftotext", "-layout", "-f", str(p), "-l", str(p), pdf, "-").split("\n")
        starts = [m.start() for l in lines for m in re.finditer(r"Figure\s+\d\d-\d+", l)]
        if not starts:
            continue
        mid = (min(starts) + max(starts)) / 2 if max(starts) - min(starts) > 40 else 10**6
        cur = {0: None, 1: None}
        for l in lines:
            cols = [(l[:int(mid)], 0), (l[int(mid):], 1)] if len(l) > mid else [(l, 0)]
            for seg, c in cols:
                seg = seg.strip()
                if not seg:
                    continue
                m = re.match(r"Figure\s+(\d\d-\d+)\s+\(\s*(\d\d-\d\d-\d\d)\s*\)\s*(.*)", seg)
                if m:
                    cur[c] = m.group(1)
                    out[m.group(1)] = [m.group(2), m.group(3)]
                elif cur[c] and not seg.startswith("Table of"):
                    out[cur[c]][1] += " " + seg
    for k, (ata, t) in out.items():
        t = re.sub(r"\s*\.{3,}.*$", "", t)  # dot leaders and page number
        out[k] = (ata, re.sub(r"\s+", " ", t).strip(" .-"))
    return out

def clean_title(t):
    t = re.sub(r"\s{3,}.*$", "", t.strip())          # anything after a wide gap (page marks)
    return re.sub(r"\s+\d{1,3}$", "", t).strip(" .-")

def page_words(pdf, p):
    with tempfile.NamedTemporaryFile(suffix=".html") as f:
        subprocess.run(["pdftotext", "-bbox", "-f", str(p), "-l", str(p), pdf, f.name], check=True)
        raw = open(f.name, encoding="utf-8").read()
    words = []
    for m in WORD_RE.finditer(raw):
        x0, y0, x1, y1 = map(float, m.groups()[:4])
        words.append((html.unescape(m.group(5)), x0, y0, x1, y1))
    return words

def words_tokens(s):
    return [w for w in re.findall(r"[a-z0-9]+", s.lower()) if len(w) >= 3 and w not in STOP]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf"); ap.add_argument("fim"); ap.add_argument("-o", "--out", default="schem_build")
    ap.add_argument("--first", type=int, default=11); ap.add_argument("--last", type=int, default=141)
    a = ap.parse_args()
    os.makedirs(os.path.join(a.out, "img"), exist_ok=True)
    titles = {}
    W, H = 1224.0, 792.0  # landscape page in points (word boxes use this frame)
    figs = []
    for p in range(a.first, a.last + 1):
        text = sh("pdftotext", "-layout", "-f", str(p), "-l", str(p), a.pdf, "-")
        m = FIG_RE.search(text)
        if m:
            no, ata, title = m.group(1), m.group(2), clean_title(m.group(3))
        else:
            # caption split into blocks: in raw order "(29-11-00) Title" sits next to "Figure 29-9"
            raw = sh("pdftotext", "-raw", "-f", str(p), "-l", str(p), a.pdf, "-").split("\n")
            no = ata = title = None
            for k, l in enumerate(raw):
                n = re.match(r"^\s*Figure\s+(\d\d-\d+)\s*$", l)
                if n:
                    for near in (raw[k - 1] if k else "", raw[k + 1] if k + 1 < len(raw) else ""):
                        c = re.match(r"^\s*\(\s*(\d\d-\d\d-\d\d)\s*\)\s*(.+)$", near)
                        if c:
                            no, ata, title = n.group(1), c.group(1), clean_title(c.group(2))
                            break
                if no:
                    break
            if not no:
                print(f"  page {p}: no figure caption, skipped")
                continue

        # images
        tmp = tempfile.mkdtemp()
        for tag, dpi in (("d", 200), ("v", 110)):
            sh("pdftoppm", "-f", str(p), "-l", str(p), "-r", str(dpi), "-png", a.pdf, os.path.join(tmp, tag))
            src = [f for f in os.listdir(tmp) if f.startswith(tag)][0]
            im = Image.open(os.path.join(tmp, src)).convert("RGB")
            im.save(os.path.join(a.out, "img", f"{no}.{tag}.webp"), "WEBP", quality=78, method=4)
            if tag == "v":
                th = im.copy(); th.thumbnail((420, 420))
                th.save(os.path.join(a.out, "img", f"{no}.t.webp"), "WEBP", quality=70, method=4)
        # words (drop page header/footer/title band), normalised 0..1
        ws = []
        for t, x0, y0, x1, y1 in page_words(a.pdf, p):
            if y1 < 88 or y0 > 700:
                continue
            ws.append([t, round(x0 / W, 4), round(y0 / H, 4), round(x1 / W, 4), round(y1 / H, 4)])
        figs.append({"no": no, "ata": ata, "chapter": no[:2], "title": title, "page": p, "words": ws})
        print(f"  {no:6s} {ata}  {title[:70]}  ({len(ws)} words)")

    # ---------------- links to FIM tasks and MEL items ----------------
    fim = json.load(open(a.fim, encoding="utf-8"))
    tasks = fim["tasks"]
    mel = (fim.get("mel") or {}).get("items", [])
    df = Counter(w for t in tasks for w in set(words_tokens(t["title"])))
    N = len(tasks)
    idf = lambda w: math.log((N + 1) / (df.get(w, 0) + 1)) + 0.3
    for f in figs:
        ch, sec = f["ata"][:2], f["ata"][3:5]
        tw = set(words_tokens(f["title"]))
        lab = Counter(w for x in f["words"] for w in words_tokens(x[0]))
        scored = []
        for t in tasks:
            if t["chapter"] != ch:
                continue
            tt = set(words_tokens(t["title"] + " " + (t["message"] or "")))
            sc = sum(3 * idf(w) for w in tw & tt) + sum(min(lab[w], 3) * 0.6 * idf(w) for w in tt if w in lab)
            if t["id"][3:5] == sec:
                sc += 6
            elif t["id"][3] == sec[0]:
                sc += 2.5
            else:
                sc *= 0.5
            if sc > 0:
                scored.append((sc, t["id"]))
        scored.sort(reverse=True)
        best = scored[0][0] if scored else 0
        f["fim"] = [tid for sc, tid in scored if sc >= max(7, best * 0.5)][:15]
        f["mel"] = [m["id"] for m in mel if m["s"].split("-")[0] == ch and (m["s"].split("-")[1][:1] == sec[:1])][:20]
    json.dump({"source": os.path.basename(a.pdf), "figures": figs}, open(os.path.join(a.out, "index.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    tot = sum(os.path.getsize(os.path.join(a.out, "img", x)) for x in os.listdir(os.path.join(a.out, "img")))
    print(f"{len(figs)} figures, images {tot/1e6:.1f} MB, linked to FIM: {sum(1 for f in figs if f['fim'])}")

if __name__ == "__main__":
    main()
