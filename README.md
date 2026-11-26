# WB Section — Profile Drawing Editor

A small **static web app** (no build step, no server, no dependencies to install) for the
*Profile of Trunk Main — Section WB* drawing set (DWASA, Package WD2).

Type the **Ground Level / Pipe Invert Level / Pipe Length** of every WB station (or paste the
column from Excel) and the app **draws the whole profile** — level axis, ground line, red pipe
band, station masts, utility call-outs, the value table and the chainage row. Title block,
revision schedule and dates are editable as before; export is **vector PDF** or **DXF**.

You can still fall back to the original drawing any time with the *Auto-generate* checkbox.

```
index.html          ← the app (open this)
css/style.css
js/data.js          ← the whole original drawing as vector data (~3.5 MB)
js/seed.js          ← per-sheet geometry: plot box, level range, table rows, station numbers
js/core.js          ← document model (what you edit) + localStorage
js/geom.js          ← profile generator: axis, ground line, pipe band, table, stations, utilities
js/render.js        ← draws a sheet into an <svg>
js/exporter.js      ← PDF (jsPDF) + DXF (R12 ASCII) writers
js/ui.js            ← sidebar, sheet tabs, inline editing
js/app.js           ← wiring / buttons
vendor/jspdf.umd.min.js   ← bundled so it works offline
source/             ← the original PDF, kept for reference
tools/              ← optional: regenerate js/data.js from a new PDF
```

---

## 1. Run it

**Locally** – just double-click `index.html`.
Everything is loaded with relative paths, so it also works from `file://`.

**On GitHub Pages**

1. push this folder to a repo,
2. *Settings → Pages → Source: Deploy from a branch → main / (root)*,
3. open `https://<user>.github.io/<repo>/`.

(All paths are relative — no configuration needed. If you prefer to serve it locally:
`python3 -m http.server` and open <http://localhost:8000>.)

---

## 2. Input the profile data (the main workflow)

The first panel on every sheet tab is **Input data — this sheet**.

| Column | Meaning | Notes |
|---|---|---|
| **Stn** | station number (WB-9, WB-10 …) | read-only, follows the row order |
| **GL** | ground level (m) | |
| **Invert** | pipe invert level (m) | |
| **Depth** | cover depth (m) | *linked*: type a depth and the invert is recalculated (GL − depth); leave it empty and the depth is computed from GL − invert |
| **Length** | pipe length to the next station (m) | drives the chainage (**Dist**) |
| **Dia** | diameter text (DN1200, Ø800 …) | also sets the thickness of the red pipe band |
| **Mat** | pipe material (GRP, HDPE …) | |
| **Dist** | running chainage (m) | calculated; type a new value and the *previous* length is adjusted |

* **+ Row** adds a station at the end (the next WB number is generated automatically).
* **Paste from Excel** accepts a block copied straight out of Excel/Sheets — one station per
  line, `GL  Invert  (Depth)  Length`, tab / comma / space separated, header line optional.
* **CSV** downloads the current table (opens in Excel), so the data can be checked and archived.
* Utility chips under each row (`1HDPEØ110`, `dn800`, `Air Valve-2` …) can be deleted with ✕ and
  new ones added with **+ utility**; the full editor is in **Utilities / connections**
  (type *label* for air valves / washouts / bridge names, *connection* for pipe stubs, with a
  station, an offset in metres and an optional end level).
* Untick **Auto-generate the profile from this data** to see the untouched original PDF sheet
  again (per drawing, not per sheet — untick it for all of them).

Everything is recalculated live: change a level and the ground line, the pipe band, the
rotated values in the table and the chainage row all move together.

---

## 3. What you can edit besides the profile

| Where | What |
|---|---|
| **Revision schedule** panel | Rev / Description / Date rows — add a row (up to 5 fit in the title block), delete a row, or edit the text freely. |
| **Auto-set sheet DATE + REVISION** | When ticked (default), every sheet's `DATE` and `REVISION` boxes follow the *last* row of the schedule. Untick it to type each sheet's date/revision by hand. |
| **This sheet** panel | Drawing title (2 lines), drawing number, sheet date, sheet revision. |
| **Title block — project** | Contract title (3 lines), contract number, employer (2 lines), engineer, contractor, stage, speciality, scale. Changes apply to **all** sheets at once. |
| **Signatures** | Designed by / role, checked by, agreed by, submitted by. |
| **On the drawing** | Hover a title-block text → click it to select → edit in the *Selected text* panel, **or simply double-click the text on the sheet** and type. Clearing the box hides that text. |
| **Cover tab** | Cover title lines and the cover date. |
| Sheet tabs 1–8 | Move between sheets (`PageUp` / `PageDown` also work). Zoom with `+` / `−` / *Fit* / *1:1*. |
| **Auto-generate** checkbox | Per drawing: unticked ⇒ every sheet shows the untouched original PDF content again (and exports it that way). |

The **Revised Drawing** blue block of the source PDF is not reproduced — the value table and the
revision schedule carry that information.

Every edit is stored in your browser (`localStorage`), so it is still there after a reload.
The **⋮** menu can save the edits as a JSON file, load them again, or reset everything back
to the default content.

---

## 4. Exports

**PDF** – 9 pages, A1 landscape (1190.5 × 842 pt), **vector** lines and real text (searchable,
selectable, zoomable), same geometry and lettering widths as the original drawing. The three
logos come along as images.

**DXF** – AutoCAD R12 ASCII, one layer per pen style (`FRAME`, `GRID`, `DRAWING-*`, `TEXT`)
plus one layer per generated pen (`GEN-FRAME` ground line & masts, `GEN-GRID` level rules,
`GEN-GRIDV` hatching + station lines, `GEN-RED` pipe and invert band, `GEN-THICK` thick table
rules). Lines are polylines, labels are `TEXT` entities with the right height/rotation/alignment.
The DXF button exports the current sheet; the small **▾** next to it also offers
*all 8 sheets side by side*.

Both exports follow the data you typed — a sheet whose *Auto-generate* is unticked exports the
original linework instead.
Because the sheet is a profile drawing, 1 DXF unit = 1 PDF point; insert/scale it into your
template as you like (the drawing is *not* placed at drawing scale, the same as the source PDF).

> The DXF has no dimension/annotation style, it is plain geometry + text — that is what makes
> it reliable in every CAD version (AutoCAD, ZWCAD, BricsCAD, QCAD, LibreCAD, …).

---

## 5. Updating the drawing content itself

`js/data.js` (and `js/seed.js`, which holds the plot box / table row positions / station
numbers of every sheet) is generated from the source PDF, so if a *new revision of the PDF*
arrives with a different **layout**, rebuild both instead of starting over:

```bash
pip install -r tools/requirements.txt      # PyMuPDF

python3 tools/extract.py "source/V4 Profile of Trunk Main WB Section 20260729.pdf" tools/out
python3 tools/build_data.py tools/out/drawing.json .
```

If you only want the *data* of a new issue (same layout), you don't need any of this — just type
the new levels/lengths in the tables, or paste them from Excel.

That rewrites `js/data.js` (≈ 3.5 MB) and keeps everything else — the UI, the exports and your
saved edits (they are keyed by sheet, so they survive).

The extractor assumes the same title-block layout as this drawing. If a future sheet moves the
revision schedule, adjust the `SCHED_*` constants and `FIELD_DEFS` at the top of
`tools/build_data.py`.

---

## 6. Notes / limitations

* The optional cover tab stays a title page; profile generation applies to sheets 1–8.
* Editing directly *on* the sheet is limited to **text**; the profile itself comes from the
  input table (that is what the generator is for).
* The revision schedule fits **5 rows** in the title block — that is the physical space.
* Fonts: Arial / Times New Roman are used, exactly like the source drawing. They are system
  fonts in the PDF export, so no font files need to be shipped.
* Keep `js/data.js` in the repo — the app needs it (it *is* the drawing).
