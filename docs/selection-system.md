# Text selection system

Many readers drag a selection over the passage they are reading to guide their
eyes, sentence after sentence. Selection therefore has to be exact (on the
glyphs, nothing else), stable (zoom, page changes, re-renders) and cheap. This
document records the audit of December 2026, the root cause of each defect and
the design that replaced it.

## Audit: defects and root causes

Measured with a headless Chromium harness that loads the real PDF.js viewer
build (`public/pdfjs`), drives real pointer events and counts overlay boxes and
overlap area. Fixtures: a two-column LaTeX paper with ligatures and inline math,
the PDF.js `tracemonkey` paper (Type 1 fonts that are not installed on the
system), a scanned page OCR'd by Tesseract (invisible GlyphLessFont text), and a
LuaLaTeX page with Hebrew (one text span per glyph) and tightly leaded 28 pt
display type.

### Desktop PDF (custom overlay inside the PDF.js iframe)

| Defect | Root cause |
| --- | --- |
| Lines broken into fragments with visible gaps (". Excepteur", every Hebrew letter, math) | Rects of one line were merged only when they touched within 1.5 px. PDF text layers leave real gaps between runs (LaTeX emits no space glyphs; RTL text is one span per glyph). |
| Every line drawn as a separate outlined "button" with a gap below it | Each box had an inset 1 px border, and boxes were shrunk 12 % vertically to hide overlaps. |
| Darker bands where boxes overlap (tight leading: 2 694 px² of double fill; OCR page: 3 526 px²) | Box heights came from `Range.getClientRects()`, which returns the fallback font's content area (about 1.16 em for DejaVu), taller than the line pitch of tight type; overlapping translucent boxes paint twice. |
| Math lines: a dozen small overlapping boxes | Lines were grouped by vertical centre distance, so exponents, fractions and subscripts formed their own "lines". |
| Selection stops following the pointer between lines, in margins and off the page | A pointer that was not within 2 px of a line returned no position and the previous focus was kept; outside every text layer only the event target (pointer capture) was tried. |
| Triple click did nothing; no keyboard extension; touch long-press absent | Only `dblclick` was handled; the native selection is disabled on the text layer, so nothing else existed. |
| Every pointer move rebuilt all overlay elements | `renderCustomSelection` cleared and recreated every box and the toolbar each frame (DOM churn, 166 forced layouts per 120 moves). |
| Overlay drifted during zoom until the next render | Boxes were positioned in px while PDF.js scales the text layer through CSS (`--scale-factor`). |
| Idle work on every page render | Each `pagerendered`/`textlayerrendered` scheduled a frame that queried the DOM even with nothing selected, and invalidated the text model of every page. |
| Per-character layout reads on each move | The offset under the pointer was found by measuring every character of the run. |

PDF.js itself was not misaligned: the 4.10 text layer sizes spans with
`--scale-factor`, sets the font size to the PDF font height with `line-height:
1`, places the top at `baseline − ascent` and stretches each run with `scaleX`
to the PDF advance width. Our CSS does not override font family, line height,
letter spacing or padding inside `.textLayer`, and no filter is applied to the
text layer. The span box is therefore a reliable glyph band; only the Range
rects (content area of the fallback font) are too tall.

### EPUB, learning reader, web reading mode (native selection)

| Defect | Root cause |
| --- | --- |
| Different colour in every reader: system blue (opaque) in EPUB, learning reader and web mode; translucent accent in the PDF; ad-hoc literals in the mobile EPUB | No shared token; `::selection` was never styled outside the PDF and mobile panes. The opaque system highlight also hid the vocabulary state colours under the selection. |
| Hairline gaps between selected lines (learning reader, web mode) | Chromium paints one selection box per line box; with fractional line heights (19 px × 1.7 = 32.3 px) the pixel-snapped boxes leave a 1 px seam on some lines. |
| Hover underline/background flashing under every word while dragging | `.lx-w:hover` / `.word:hover` (with a 120 ms transition) apply during a drag. |
| EPUB: double/triple click and a drag inside one word lost the selection (and re-ran the word action) | The word click handler always called `removeAllRanges()` and acted on the word, including for the second click of a double click. |
| Learning reader: each mouseup with a selection scanned every word of the mounted chapter | `querySelectorAll(".lx-w")` over the whole content plus `intersectsNode` per word. |

## Design

### Shared pieces

- `src/core/selection/geometry.ts` (pure, unit-tested): turns raw rects into
  per-line boxes. Lines are grouped by vertical overlap (≥ 50 % of the smaller
  height), so sub/superscripts join their line; only "core" rects (≥ 75 % of
  the tallest) set the line's height. Gaps up to 0.9 × line height are bridged,
  wider ones (columns) are kept; whitespace runs may bridge but never extend a
  box. Overlaps are removed (similar lines split half-way, small boxes yield to
  large ones), the leading between consecutive lines of a paragraph (gap ≤ 0.6
  × line height) is closed half-way, and each box reports which corners are
  exposed so only outer corners are rounded.
- `src/core/selection/text.ts`: sentence boundaries (triple click), aware of
  PDF line starts that carry no newline character.
- `src/features/selection/`: visual tokens. `resolveSelectionColor(surface,
  accent)` is the app's `selection` token (accent at 30 %) for light/dark paper
  and a warm amber for sepia; radius 3 px; fade 120 ms.
  `buildSelectionCss()` returns a CSS string (native `::selection` plus the
  tokens as custom properties) for documents that cannot see the app's
  variables: EPUB section iframes today, and a future live-page `<webview>`
  (inject it with `webContents.insertCSS` / `<webview>.insertCSS`).
  `selection.css` + the `lyceum-reading-selection` class style readers in the
  app document.
- Setting: *Settings → Appearance → Performance → Selection animation* (`selectionAnimation`,
  default on). The effective value (setting on and effects not reduced) is
  written to `<html data-lyceum-selection-motion>` and sent to the PDF iframe
  in the theme command (`selectionMotion`). `prefers-reduced-motion` always
  wins.

### Desktop PDF: custom overlay (kept, rebuilt)

The PDF keeps its own overlay because PDF.js text layers make native selection
unreliable (whole-page jumps, invisible spans, `endOfContent` tricks) and the
notes need page-relative rects. Changes in
`resources/pdfjs-viewer/features/selection/index.mjs`:

- Vertical extent from each span's em box, horizontal extent from Range rects;
  boxes from the shared geometry.
- Boxes positioned in % of the text layer, so they follow CSS zoom with no JS;
  elements are reconciled in place (no flicker; only new line boxes are
  created, and only they fade in).
- Pointer resolution never returns "nothing": glyph hit → nearest line in the
  pointer's column → first/last line of the column when above/below all text;
  off-page while dragging resolves against the page the selection ends on.
  Offsets inside a run are found by binary search.
- Double click = word, triple click = sentence; dragging after either extends
  by whole words/sentences. Shift+click extends. Shift+←/→ (Ctrl/Alt: by word),
  Shift+↑/↓ (line, keeps the column x), Shift+Home/End. Touch: long press
  selects the word (scrolling stays native).
- Idle cost removed: no frame is scheduled when nothing is selected or drawn; a
  page render only invalidates that page's text model.
- The fade is a compositor-only opacity animation on newly inserted boxes;
  boxes that only grow are updated in place and do not animate.

### HTML readers: native `::selection`

EPUB, the learning reader, the web reading mode and the mobile panes keep the
browser's selection: it is painted per glyph run and line box, so it is always
aligned, survives reflow, zoom and virtualization for free, and keeps native
copy, find, handles and the dictionary/word menus. They now share the colour
token; the learning reader and web mode use whole-pixel line heights so the
line boxes meet without seams; hover effects are suppressed while the button
is held; EPUB keeps double/triple click and in-word drag selections; the
learning reader scans only the selected subtree on mouseup.

`::selection` cannot be animated, so the fade applies to the PDF overlay only.

## Measurements

Headless Chromium 131, 1400 × 1000, two-column LaTeX page at 150 %, a 120-step
drag across a column and a half (three runs each, DevTools `Performance`
metrics, renderer main thread):

| | Script | Layout | Forced layouts | Total tasks |
| --- | --- | --- | --- | --- |
| Before | 60–84 ms | 51–69 ms | 166 | 228–296 ms |
| After | 50–68 ms | 10–12 ms | 82 | 196–231 ms |

About 1.7–1.9 ms of main-thread work per pointer move (pointer events, hit testing, overlay update, style and paint), well within a 16 ms frame.
Idle scrolling through the 14-page `tracemonkey` PDF with nothing selected
costs the same before and after (dominated by PDF.js rendering).

## Remaining gaps

- The EPUB reader still uses unitless line heights inside the book's own CSS,
  so native selection can show hairline seams on some lines; rounding there
  would need per-element font sizes.
- A double click on an EPUB word still runs the word click action once (the
  first click); previously it ran twice.
- Electron-only paths (detached reader window, split panes, real app zoom) were
  not exercised by the harness.
