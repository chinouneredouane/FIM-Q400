# FIM Q400

Guided fault-isolation web app for the **De Havilland Dash 8-400 (Q400) Fault Isolation Manual**.

* **Three ways in:** fault / message text (with CDS codes), **MEL / ATA**, or **task number** (`TASK 79−30−00−810−806`, `79-30-00-810-806` or `7930008108 06` all work).
* **Guided mode:** one step at a time with *Fault corrected → Close Out* / *Fault continues → next*. When a step says *Refer to FIM TASK …*, the app opens that task as a guided sub-task, then brings you back to the parent task.
* **Effectivity:** enter the aircraft **MSN** and only the `**ON A/C …` blocks for that aircraft are shown.
* **Job log:** every action is time-stamped; export as .txt, print or copy for the tech log.
* Works offline once loaded; data stays in your browser.

> ⚠️ **Navigation aid only.** Always work to the current, approved FIM/AMM revision for your aircraft. Check the page revision shown on every task.

## ⚖️ The FIM content is NOT in this repository

This repo is **public**. It holds only the app code and a few **invented demo tasks**. The FIM PDFs and the generated `fim.json` belong to the manufacturer and stay on your PC. `.gitignore` blocks `*.pdf`, `fim.json` and `app/public/data/`. Do not remove those lines.

## 1. Convert your FIM PDFs (one time, and after each FIM revision)

Requires Python 3.10+.

```bat
cd ingest
pip install -r requirements.txt
python fim_ingest.py "C:\Users\pc\Dropbox\PC\Desktop\FIM Q400" -o fim.json
```

* Output: `fim.json` (all tasks) + `fim_report.json` (files that need a manual check).
* If **poppler's `pdftotext`** is on your PATH, it's used automatically (best wire-table layout). Otherwise the script uses `pdfplumber`.

## 2. Run the app

Requires Node 20+.

```bat
cd app
npm install
npm run dev        REM -> http://localhost:5173
```

Then **Settings → Load fim.json…**. The data is stored in the browser (IndexedDB) and is never uploaded.

For a shared intranet copy: `npm run build`, copy `app/dist/` to your server, and put `fim.json` in `dist/data/fim.json` **on that private server only**. The app loads it automatically.

## 2b. Offline single file (no internet, no install)

```bat
cd app
npm install
npm run build:offline -- "C:\path\to\fim.json"
```

This makes `app/offline/FIM-Q400-offline.html`: the whole app **with your FIM inside**. Double-click it on any PC, or copy it to a tablet or phone. It works with no internet and needs no "Load fim.json". The file contains FIM content, so keep it private. `.gitignore` already blocks it.

The hosted site also works offline after the first visit (service worker plus data saved in the browser). On a phone you can use "Add to Home screen".

## 2c. Station copy on the website (encrypted)

The hosted app includes `app/public/fim.enc`: the full FIM, **encrypted** (gzip + AES-256-GCM, key from PBKDF2-SHA256, 600,000 iterations). Without the station access code the file can't be read. Station users open the site, enter the code **once per device**, and the FIM is saved in the browser and works offline.

To update after a new FIM revision, or to change the code:

```bat
cd app
node scripts/encrypt-fim.mjs "C:\path\to\fim.json" "NEW-ACCESS-CODE"
git add public/fim.enc && git commit -m "FIM update" && git push
```

Share the code only with station staff. **Never** commit the code, `fim.json` or the PDFs.

## 3. Settings

| Setting | Purpose |
|---|---|
| Aircraft MSN / registration / engineer | Effectivity filter + job-log header |
| Load fim.json | Your converted FIM |
| Load MEL CSV | `mel_item,title,ata,fim_tasks` (see `ingest/mel_map_example.csv`). Without it, MEL items map to FIM tasks by ATA chapter-section |
| Link FIM PDF folder | Chrome/Edge: "Open original PDF" opens the source page from your own folder |
| AMM / WM / FIM URL templates | Turn AMM/WM references into links to your document system (`{id}`, `{compact}`, `{file}`) |

## Project layout

```
ingest/fim_ingest.py   PDF -> fim.json parser (tasks, subtasks, steps, effectivity, CDS codes, links)
app/src/lib.ts         search index, task-id normalisation, effectivity, guided-step builder
app/src/Guide.tsx      guided troubleshooting (sub-task stack, close-out, job log)
app/src/TaskView.tsx   full task view
app/src/App.tsx        search (text / MEL-ATA / task), ATA browser, settings
app/public/demo.json   invented demo tasks (no FIM content)
```

## How the parser reads a task

`TASK id` → title `MESSAGE (Type) - Fault Isolation` → sections `1. General … 5. Close Out` → `Subtask` → steps `A.` / `(1)` / `(a)`.
Steps ending with *Do the Close Out* become decision points. `Refer to FIM TASK …` becomes a link to a guided sub-task. Wire-test tables are kept as fixed-width text. `**ON A/C` markers set the effectivity of everything that follows them.
