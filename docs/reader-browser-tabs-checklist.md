# Reader Browser Tabs Checklist

Rebuild of the `/reading` tab system as a browser for books: an omnibox,
browser-style tab history, split view by dragging tabs to the screen edges,
an immersive focus/fullscreen mode, a lean detached reading window and,
finally, opening web links and academic papers as reading tabs.

Decisions taken for this rebuild:

- One tab strip. A split view is a pair of tabs shown side by side (Chrome/Arc
  style), not independent editor groups.
- The tab strip stays inside the reading page (not in the window TitleBar).
- A book is open in at most one tab; opening it again switches to that tab.
- Flat, token-based styling: no shadows, at most one hairline divider.

## F0 — Audit

- [x] PDF.js bridge filters `message` events by its own iframe window, so two
      PDF viewers can coexist.
- [x] EPUB and learning readers only react to global keys with per-instance
      state (open overlays, selected word), so two instances are safe.
- [x] Reading position is persisted per file hash; one tab per book avoids two
      writers for the same position.
- [x] The old focus mode polled `localStorage` every 500 ms and only worked
      for EPUB; replaced by the workspace focus mode (F4).

## F1 — Tab model and visuals

- [x] Pure, unit-tested tab model (`src/features/reader-tabs/model`): open,
      close, activate, reorder, navigate with back/forward history, split pairs.
- [x] Tab kinds: `book`, `newtab`, `web`.
- [x] Persisted state v2 with migration of the v1 `lyceum_document_tabs` value.
- [x] Buffer eviction keeps every visible tab (both sides of a split).
- [x] New flat tab strip + toolbar; removed `shadow-xl`, `shadow-2xl` and the
      boxed borders around the strip and the book.

## F2 — Omnibox and new tab page

- [x] `Ctrl+T` opens a "New tab" with the omnibox focused; `Ctrl+L` focuses
      the omnibox from any tab.
- [x] Suggestions: open tabs (switch), library books (fuzzy), recent books,
      commands (open file) and links.
- [x] `Enter` opens in the current tab, `Alt+Enter` in a new tab,
      `Shift+Enter` in a split.
- [x] Back/forward through the tab's own history (`Alt+←` / `Alt+→`).
- [x] New tab page with "Continue reading" and recent books.

## F3 — Drag zones and split view

- [x] While dragging a tab, iframes and canvases stop capturing the pointer
      and an overlay shows the drop zones.
- [x] Drop on the left/right edge: split with the visible tab.
- [x] Drop in the center: show only that tab (leaves its split).
- [x] Drop on the strip: reorder (split pairs stay adjacent).
- [x] Drop outside the window: move to a new reading window.
- [x] Resizable divider (double click resets to 50/50), focused pane follows
      clicks, including clicks inside reader iframes.
- [x] Tab context menu: split, unsplit, new window, close, close others.
- [x] `Ctrl+\` toggles split.

## F4 — Focus / fullscreen

- [x] `F11` or the toolbar button enters focus mode: hides TitleBar, Sidebar,
      tab strip and toolbar and puts the window in real fullscreen.
- [x] Moving the pointer to the top edge reveals the toolbar temporarily.
- [x] `Esc` (also from inside reader iframes) and `F11` leave focus mode.
- [x] Leaving `/reading` always restores the normal chrome.

## F5 — Lean detached window

- [x] `/reader-window` renders only a slim window bar and the reading
      workspace, without the sidebar, dashboard dialogs or background jobs.
- [x] Main-process shortcuts (`Ctrl+W/T/L`, `F11`, …) also work there.
- [x] A detached window holds its own tabs and can open more books.

## F6 — Web links and papers

- [x] Omnibox recognizes URLs, DOIs and arXiv identifiers.
- [x] DOI → resolved through doi.org; arXiv → direct PDF.
- [x] HTML pages with `citation_pdf_url` (Highwire tags) open the paper PDF.
- [x] Direct PDF links are downloaded and opened as PDF tabs.
- [x] Other pages are extracted with Mozilla Readability, sanitized with
      DOMPurify and shown in a clean article reader.
- [x] Pages rendered by JavaScript fall back to a hidden, sandboxed window.
- [x] Article tabs: "Save to library" and "Open in browser".
- [x] Downloads are size- and time-limited and only `http(s)` is accepted.

## Follow-ups (not in this rebuild)

- [ ] Drag tabs between windows.
- [ ] Same book in both sides of a split.
- [ ] Tabs inside the window TitleBar.
- [ ] Authenticated web view for institutional access.
