# WB Section — Profile Drawing Editor

A small **static web app** (no build step, no server, no dependencies to install) for the
*Profile of Trunk Main — Section WB* drawing set (DWASA, Package WD2).

Type the **Ground Level / Pipe Invert Level / Pipe Length** of every WB station (or paste the
column from Excel) and the app **draws the whole profile** — level axis, ground line, red pipe
band, station masts, utility call-outs, the value table and the chainage row. Title block,
revision schedule and dates are editable as before; export is **vector PDF** or **DXF**.

The profile is **always** generated from the data table (the old *Auto-generate*
checkbox is gone); the original sheet stays underneath for reference only.

**Scale is honest 1 : 100** — the level axis is 28.35 pt per metre *and* the pipe band is
drawn from the same 28.35 pt/m, so a DN1200 + 30 mm wall (1.260 m outside) is 35.7 pt thick,
exactly as thick as 1.260 m of level. Utilities are drawn section-true as well, each with a
dotted rail from the ground level down through its invert to the ±0.000 line. Its note is
written **horizontally, just under the ±0.000 line, in two stacked lines** — the **name**
(bold, 6.2 pt) and below it `PI=<invert>   GL=<ground level over the pipe>` (5.8 pt). The
dotted rail comes down from the utility pipe, crosses ±0.000 and **ends on its own note
with a small solid arrow-head**, so the name is unmistakably the one that belongs to that
line; a crowded station simply takes a lower row. The lettering sits on a white mask, so no
dotted line ever runs through it. A utility's
**wall is never used** — only its diameter (PI ⇄ GL: `GL = PI + Ø`, `PI = GL − Ø`). Every station also carries a **black vertical line straight down to ±0.000**
(the station line of a profile: it ties the ground level, the invert and the chainage of
that WB together; it steps aside for a utility section or its note and carries on below).
Every station of the main pipe carries a **dotted vertical line at its own WB point** (WB-1, WB-2 …),
and its **name is written vertically above its own mast** (WB-1, WB-2, WB-8A …), read
bottom → top, so the narrowest reach never pushes one name onto another;
with the invert written vertically inside the pipe (`PI=3.149`) on that same line — the pipe
takes its slope from those points, and the chainage row of the table sits on the same columns.
Level rulings are horizontal dotted lines.

The level axis always starts at **−2.000** (and only reaches lower when a pipe really runs
below it); the profile is **centred in the free band above the value table**, so the plot
sits in the middle of the page instead of hugging the caption. The sheet header is one clean
block: `PROFILE · SECTION WB · V 1:100 H 1:n` on the caption row, call-outs on the next row,
and the **station names on the same row as `LEVEL (m)`**. The LEGEND and SUMMARY boxes are
compact (104 pt tall) and sit between the profile and the table; the legend also spells out
the abbreviations (`PI = invert level   GL = ground level   CV = cover over pipe top`).

```
index.html          ← the app (open this)
css/style.css
js/data.js          ← the whole original drawing as vector data (~3.5 MB)
js/seed.js          ← per-sheet seed read from the new PDFs: axis, plot box, table rows, stations, utilities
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
| **Depth** | cover depth (m) | *linked*: type a depth and the invert is recalculated (GL − depth − 1.206); leave it empty and the depth is computed as **GL − PI − 1.206** (1.206 m = outside Ø of the DN1200 main pipe) |
| **Length** | pipe length to the next station (m) | drives the chainage (**Dist**) |
| **Dia** | diameter text (DN1200, Ø800 …) | also sets the thickness of the red pipe band |
| **Mat** | pipe material (GRP, HDPE …) | |
| **Dist** | running chainage (m) | calculated; type a new value and the *previous* length is adjusted |

* **+ Add station** adds the next WB point (WB-9 after WB-8A) at the end of the sheet and
  fills every value the drawing needs the same way the drawing does it: the ground level is
  carried on, the invert continues the slope of the last real reach, the diameter / wall /
  material come from the previous reach and the new length starts at 10 m (type over any of
  them — the cover depth, the slope, the chainage row and the distance row all follow at once).
  If the last station had no length yet, that reach is closed with the same 10 m so the
  chainage keeps growing.
* A station is also added by **Paste from Excel** (a longer block than the current table: the
  extra lines become new stations with the next WB numbers). There is no ✕ on the data rows
  (the old “+ Row” that copied a level is gone), so one stray click cannot delete a station;
  a row only ever disappears through **Paste from Excel**, which replaces the whole table.
* **Paste from Excel** accepts a block copied straight out of Excel/Sheets — one station per
  line, `GL  Invert  (Depth)  Length`, tab / comma / space separated, header line optional.
* **CSV** downloads the current table (opens in Excel), so the data can be checked and archived.
* **Rows are never deleted by accident:** the data table has no ✕ buttons any more (a row
  only ever disappears through **Paste from Excel**, which replaces the whole table).
  Utilities still have their own ✕ — they can be removed one by one.
* Utility chips under each row (`1HDPEØ110`, `dn800`, `Air Valve-2` …) can be removed with ✕
  and new ones added with **+ utility**; the full editor is in **Utilities / connections**
  (the panel **opens by itself, scrolls to the new box and puts the cursor in its name**):

  | field | meaning |
  |---|---|
  | type | *connection* (pipe stub, drawn as a section circle) or *label* (air valve / washout / bridge name) |
  | **UTILITY NAME** | text printed on the rail, e.g. `dn300`, `1HDPEØ110`, `Air Valve-4` |
  | **DIA (mm)** | pipe diameter in millimetres — the section is drawn at that size (see below) |
  | **SHAFT** | which WB station the utility is referenced to |
  | **AHEAD OF SHAFT (m)** | distance along the main from that station (+ forward, − backward) — the placement |
  | **PIPE INVERT LEVEL** | invert of the utility pipe (PI); the ground level is then computed (`GL = PI + Ø`) |
  | **GROUND LEVEL** | or type the ground level; the invert is then computed (`PI = GL − Ø`) |

  The wall of a utility is **not** part of anything — no field, no arithmetic. The utility
  sits **exactly at that chainage** (the offset is interpolated along the reach in metres,
  not snapped to the nearest station). **Any diameter from 10 mm to 4000 mm** is accepted and
  **the circle is always the pipe's own size at 1 : 100** — a DN1800 is 51 pt across, a
  DN400 is 11 pt, a Ø40 is 1.1 pt — the shape is a circle at every size, only the diameter
  changes. The ring sits **on its invert** (bottom of the circle = PI). A grey line under
  each utility box repeats the arithmetic, e.g.
  *PI 7.240 m · GL 7.750 m · Ø450 mm · drawn 450 mm at 1:100*.

* **The pipe is drawn to scale from its diameter + wall.** The band thickness is
  `(dia + 2 × wall) × 28.35 pt/m` — i.e. exactly the sheet's vertical scale (V 1:100,
  1 m = 28.35 pt) — so DN1200 with a 30 mm wall is 1.26 m = 35.7 pt thick and DN300 is
  0.36 m = 10.2 pt thick. **Wall** is a per-row column (blank = 30 mm) and the same wall
  is used for the utility circles.
* **The chainage is drawn to its own scale.** Every reach keeps its real length on
  paper: `x = chainage × (pt per metre)`, with the same factor for the whole sheet — a 2.5 m
  reach is a quarter of a 10 m reach, so the Distance row, the station columns and the pipe
  slopes all carry the exact distances of the data. The horizontal scale of each sheet is
  printed on it (`V 1:100  H 1:9`), and a small line under it says what the two numbers mean.
* **Drawing data = rev. 3** (drawings DC101D-05-01 / -02): the station and utility
  tables of sheets 1 and 2 were re-read from the current issue — sheet 1 utility levels
  (5.309 / 4.898 / 5.446 / 5.357 / 5.263 / 5.422 / 4.944 / 5.354 m) and sheet 2
  (dn800 4.358, 1HDPE 5.478, 1HDPE 5.314, dn1000 3.310, dn1800 2.519) plus the invert of
  WB-12 (0.865) and WB-12A (0.843). A document saved by an older build is rebuilt from
  this data on first start (titles / cover / schedule are kept).
* **Cover depth = GL − Invert − (Dia + 2 × wall).** The *Depth* column (and the value
  table, the summary and the utility level) all use it: sheet 1, GL 6.222 / IL 3.100 with
  DN1200 + 30 mm wall → 6.222 − 3.100 − 1.260 = **1.862 m** (the plain GL−IL is 3.122 m).
  Type a depth to override — the invert is then recalculated from the same formula.
* When one sheet carries **more than one diameter**, a **DIAMETER SCHEDULE** box appears in the
  free area just above the SUMMARY box: `WB-9 – WB-12 | DN1200 | 1200 | ▬` (with a thickness
  swatch). Sheets with a single diameter skip the box.
* The *Auto-generate* switch no longer exists: the table is the only source, and the original
  PDF linework stays visible around the regenerated profile area.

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
| **Utilities / connections** | Name, dia (mm), the shaft it belongs to + distance ahead of it, then EITHER the pipe invert level OR the ground level — the other one is calculated (`invert = GL − (dia + 2 × wall)`). The drawing puts the invert next to the crossing and the name on the dotted rail at ±0.000. |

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
*all 8 sheets side by side*. A `STYLE` table is written (`STANDARD`, `arial.ttf`) and special
glyphs are escaped as CAD codes (`Ø → %%c`, `‰ → o/oo`, `° → %%d`), so text stays editable and
reads correctly instead of falling back to `?` boxes.

Both exports follow the data you typed. Level rulings and the utility rails are written as real
hatch-free **dashed** entities (DXF layer names end in `-DASH` with the `DASHED` linetype; the PDF
uses a line-dash pattern), so they stay dotted in any CAD.
Because the sheet is a profile drawing, 1 DXF unit = 1 PDF point; insert/scale it into your
template as you like (the drawing is *not* placed at drawing scale, the same as the source PDF).

> The DXF has no dimension/annotation style, it is plain geometry + text — that is what makes
> it reliable in every CAD version (AutoCAD, ZWCAD, BricsCAD, QCAD, LibreCAD, …).

---

If a sheet is left without stations (or with blank lengths) the generator no longer stops the
program: that one sheet falls back to the original PDF drawing and the reason is shown in a
toast. Saved edits from an older build are normalised on load (rows, `len`, utility fields), and
if the app still cannot start it offers a **Reset saved edits and reload** button instead of a
dead error page.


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
