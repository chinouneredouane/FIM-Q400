import json, re, collections, sys
d = json.load(open(sys.argv[1])); T = d["tasks"]; ids = {t["id"] for t in T}
def blocks(t, roles=None):
    for s in t["sections"]:
        for st in s["subtasks"]:
            role = st.get("role") or s["role"]
            if roles and role not in roles: continue
            stack = list(st["blocks"])
            while stack:
                b = stack.pop(); yield role, b; stack += b.get("children", [])
rep = collections.defaultdict(list)
NOISE = re.compile(r"FAULT ISOLATION MANUAL|EFFECTIVITY:|\bPage \d{3}\b|^Subtask |\*\*ON A/C|\d\d-\d\d-\d\d Page")
for t in T:
    steps = [b for r, b in blocks(t, {"confirm", "isolate"})]
    if not steps: rep["no guided steps"].append(t["id"])
    if not any(b.get("closeout") or b.get("fix") for r, b in blocks(t, {"isolate", "confirm"})): rep["no fix / close-out decision point"].append(t["id"])
    for r, b in blocks(t):
        if NOISE.search(b.get("text", "")) or NOISE.search(b.get("table", "") or ""): rep["page header/footer inside a step"].append(t["id"]); break
    for r, b in blocks(t):
        if b.get("table") and b["table"].count("\n") > 80: rep["very long table (check)"].append(t["id"]); break
    for r, b in blocks(t):
        if len(b.get("text", "")) > 1500: rep["very long step text (check)"].append(t["id"]); break
    for l in t["links"]:
        if l not in ids: rep["FIM link to a task not in folder"].append(f"{t['id']}->{l}")
    if not t["title"]: rep["no title"].append(t["id"])
    if not t["rev"]: rep["no revision date"].append(t["id"])
    for k, v in t["effMap"].items():
        if isinstance(v, dict) and v["c"]: rep["SB-conditional effectivity (warn in app)"].append(t["id"]); break
for k, v in rep.items():
    print(f"{len(v):5d}  {k}: {v[:8]}")
print("tasks", len(T))
