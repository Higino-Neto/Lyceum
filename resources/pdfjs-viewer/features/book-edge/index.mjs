import {
  bookSections, edgePage, rifflePages, formatPageRanges, pageRuns, isPagePicksCommand,
  CMD_SET_BOOK_LANDMARKS, CMD_SET_STRINGS, CMD_SET_PAGE_PICKS, CMD_SET_PAGE_PICK_STATE,
  EVT_EXPORT_PAGES, EVT_REQUEST_EXERCISE_PAGES, isBookLandmark, CMD_VIEWER_ACTION, isViewerActionCommand } from "../../lyceum-core.mjs";

// BookEdge has three layers, from quick to thorough:
//  1. the edge: a neutral strip beside the pages (the book seen from the side)
//     with chapters, notes, highlights and bookmarks always visible;
//  2. the peek: hovering the edge slides a card out like the tab of a hanging
//     folder (chapter, page and a live preview); the mouse wheel magnifies the
//     edge around the pointer so nearby pages can be reached one by one;
//     a click goes there and leaves a "back" tab to return;
//  3. the riffle: a dialog with a grid of pages and a close look.

const DEFAULT_STRINGS = {
  edgeAriaLabel: "BookEdge — browse the book without leaving reading",
  edgeTitle: "Click to go · right-click to riffle · scroll to zoom in",
  dialogTitle: "Riffle through the book",
  closeLabel: "Back to reading · Esc",
  gridAriaLabel: "Nearby pages",
  closeLookAriaLabel: "Close look",
  bookmarkAdd: "Add bookmark",
  bookmarkRemove: "Remove bookmark",
  openPage: "Open this page",
  openShort: "Open",
  previous: "Previous pages",
  next: "Next pages",
  help: "Scroll or arrows to riffle · PageUp / PageDown to jump · select a page to inspect",
  contextFallback: "Book",
  inspectPage: "Inspect page {{page}}",
  loading: "Loading page…",
  loadError: "Could not load. Select the page to try again.",
  previewPage: "Preview of page {{page}}",
  bookmarkSavedSession: "Bookmark available this session; could not save on this device.",
  landmarkNote: "Note · {{page}}",
  landmarkHighlight: "Highlight · {{page}}",
  bookmarkTitle: "Bookmark · {{page}}",
  pageShort: "p. {{page}}",
  back: "Back to page {{page}}",
  backDismiss: "Forget the way back",
  zoomHint: "Scroll to zoom in · right-click to riffle",
  riffleOpen: "Riffle these pages",
  pickHint: "Right-click a page to pick it for export · right-drag to pick several · Ctrl+click toggles · Shift+click picks a range · Space picks the inspected page",
  pickSummary: "{{count}} picked · {{ranges}}",
  pickClear: "Clear",
  pickExport: "Export pages",
  pickExercises: "Pick exercises",
  pickAdd: "Pick for export",
  pickRemove: "Unpick",
  pickBusyExport: "Exporting…",
  pickBusyExercises: "Finding exercises…",
};

const ICONS = {
  chevronLeft: "m15 18-6-6 6-6",
  chevronRight: "m9 18 6-6-6-6",
  close: "M18 6 6 18 M6 6l12 12",
  bookmark: "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z",
  pick: "M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  open: "M5 12h14 M12 5l7 7-7 7",
  back: "M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3",
  sparkles: "M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z",
  note: "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  highlight: "m9 11-6 6v3h9l3-3 M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
  wheel: "M12 6v4 M12 2a7 7 0 0 1 7 7v6a7 7 0 0 1-14 0V9a7 7 0 0 1 7-7z",
  book: "M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z",
};

function svg(name, size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
}

function formatString(template, values = {}) {
  if (!template) return "";
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? "");
}

/** Narrow dialogs show one big page with a filmstrip under it. */
const FILMSTRIP_BELOW = 720;
/** Pixels a page gets at most when the edge is fully magnified. */
const MAX_PAGE_PX = 30;
/** How close (px) the pointer must be to a note to snap to it. */
const SNAP_PX = 6;
/** The first and the last page get this much of the edge, however long the book. */
const END_PX = 16;
const PEEK_WIDTH = 150;
const BACK_LIMIT = 20;
const BACK_REST_MS = 4000;

// Independent canvases share the open PDF document, never the reader's page or zoom.
export function installBookEdgeFeature({ facade, app, bus, flashNote = null }) {
  let strings = { ...DEFAULT_STRINGS };
  const page = value => formatString(strings.pageShort, { page: value });

  // --- Edge -----------------------------------------------------------------
  const edge = document.createElement("button");
  edge.id = "lyceumBookEdge";
  edge.type = "button";
  edge.hidden = true;
  const track = document.createElement("span");
  track.className = "bookEdgeTrack";
  const minimap = document.createElement("span");
  minimap.className = "bookEdgeMinimap";
  minimap.innerHTML = '<span class="bookEdgeMinimapWindow"></span>';
  const body = document.createElement("span");
  body.className = "bookEdgeBody";
  body.append(track, minimap);
  edge.append(body);
  document.body.append(edge);

  // --- Peek (hover card), pointer bubble and the way back ---------------------
  const peek = document.createElement("div");
  peek.id = "lyceumEdgePeek";
  peek.hidden = true;
  peek.innerHTML = `<p class="peekChapter"></p>
    <button type="button" class="peekSheet" data-peek="go"></button>
    <div class="peekFoot"><span class="peekPage"></span><span class="peekMarks"></span><button type="button" class="peekRiffle" data-peek="riffle">${svg("grid", 14)}</button></div>
    <p class="peekHint">${svg("wheel", 12)}<span></span></p>`;
  document.body.append(peek);
  const bubble = document.createElement("div");
  bubble.id = "lyceumEdgeBubble";
  bubble.hidden = true;
  document.body.append(bubble);
  const backTab = document.createElement("div");
  backTab.id = "lyceumEdgeBack";
  backTab.hidden = true;
  backTab.innerHTML = `<button type="button" class="backGo">${svg("back", 13)}<span class="backPage"></span><span class="backCount"></span></button><button type="button" class="backDismiss">${svg("close", 11)}</button>`;
  document.body.append(backTab);

  // --- Riffle dialog -------------------------------------------------------------
  const dialog = document.createElement("dialog");
  dialog.id = "lyceumRiffle";
  dialog.setAttribute("aria-labelledby", "riffleTitle");
  dialog.innerHTML = `<header>
      <div class="riffleHeading"><span class="riffleHeadingIcon">${svg("book", 16)}</span><div class="riffleHeadingText"><h2 id="riffleTitle"></h2><p class="riffleContext"></p></div></div>
      <div class="riffleTools">
        <button type="button" class="iconButton" data-action="previous">${svg("chevronLeft")}</button>
        <span class="riffleRange" aria-live="polite"></span>
        <button type="button" class="iconButton" data-action="next">${svg("chevronRight")}</button>
        <span class="riffleDivider"></span>
        <button type="button" class="iconButton" data-action="close">${svg("close")}</button>
      </div>
    </header>
    <div class="riffleBody">
      <div class="riffleGrid"></div>
      <section class="riffleLook">
        <div class="rifflePreview"></div>
        <div class="riffleActions">
          <div class="riffleIconRow">
            <button type="button" class="iconButton" data-action="pick" aria-pressed="false">${svg("pick")}</button>
            <button type="button" class="iconButton" data-action="bookmark" aria-pressed="false">${svg("bookmark")}</button>
          </div>
          <button type="button" class="primary" data-action="open">${svg("open", 15)}<span class="openLabel"></span></button>
        </div>
      </section>
    </div>
    <div class="rifflePickBar" data-empty="true" hidden>
      <span class="rifflePickCount"></span><p class="rifflePickSummary" aria-live="polite"></p>
      <div class="rifflePickActions">
        <button type="button" data-action="pick-exercises" hidden>${svg("sparkles", 14)}<span></span></button>
        <button type="button" class="iconButton" data-action="pick-clear">${svg("close", 14)}</button>
        <button type="button" class="secondary" data-action="pick-export">${svg("download", 14)}<span></span></button>
      </div>
    </div>`;
  document.body.append(dialog);
  const grid = dialog.querySelector(".riffleGrid");
  const preview = dialog.querySelector(".rifflePreview");
  const button = action => dialog.querySelector(`[data-action="${action}"]`);

  function label(element, text) {
    if (!element) return;
    element.title = text;
    element.setAttribute("aria-label", text);
  }

  function applyStrings(next = {}) {
    strings = { ...DEFAULT_STRINGS, ...(next.bookEdge || next) };
    edge.setAttribute("aria-label", strings.edgeAriaLabel);
    // No hover text on the edge: it only got in the way. Screen readers still get the how-to.
    edge.setAttribute("aria-description", strings.edgeTitle);
    grid.setAttribute("aria-label", strings.gridAriaLabel);
    grid.setAttribute("aria-description", strings.help);
    dialog.querySelector(".riffleLook").setAttribute("aria-label", strings.closeLookAriaLabel);
    label(button("close"), strings.closeLabel);
    label(button("previous"), strings.previous);
    label(button("next"), strings.next);
    label(button("pick-clear"), strings.pickClear);
    dialog.querySelector(".openLabel").textContent = strings.openShort;
    button("open").title = strings.openPage;
    button("pick-exercises").querySelector("span").textContent = strings.pickExercises;
    label(peek.querySelector(".peekRiffle"), strings.riffleOpen);
    peek.querySelector(".peekHint span").textContent = strings.zoomHint;
    label(backTab.querySelector(".backDismiss"), strings.backDismiss);
    refreshBookmarkButton();
    refreshPicks();
    renderBack();
  }

  let total = 0, selected = 1, origin = 1, generation = 0, loadGeneration = 0;
  let landmarks = [];
  let sections = [], bookmarks = new Set(), bookmarkKey = "", previousFocus;
  const tasks = new Set();
  const cache = new Map();
  // Pages picked for export (one-based). Survive closing the dialog and are kept per book on this device.
  let picked = new Set(), pickKey = "", anchor = null, paint = null;
  let pickState = { exportAvailable: false, exercisesAvailable: false, busy: null };
  let layout = { count: 12, cols: 4, rows: 3, film: false };
  const count = () => layout.count;
  const clamp = value => Math.max(1, Math.min(total, value));

  // --- Edge view: which part of the book the strip shows (zoomable) ---------
  // In page units, zero-based and continuous: [0, total] is the whole book.
  let view = { from: 0, to: 0 };
  let target = { from: 0, to: 0 };
  let animation = 0;
  const span = () => view.to - view.from;
  const zoomed = () => total > 0 && span() < total - 0.01;
  /** Where the pages are: the edge without the room at its ends, which stands for the first and the last page. */
  const pagesBox = () => {
    const box = edge.getBoundingClientRect();
    return { top: box.top + END_PX, bottom: box.bottom - END_PX, height: Math.max(1, box.height - END_PX * 2) };
  };
  const edgeHeight = () => pagesBox().height;
  const minSpan = () => Math.min(total, Math.max(4, edgeHeight() / MAX_PAGE_PX));
  /** Fraction (0..1) of the strip for a continuous page position. */
  const fractionOf = position => (position - view.from) / Math.max(1e-6, span());
  const pageAtFraction = fraction => clamp(Math.floor(view.from + Math.max(0, Math.min(0.9999, fraction)) * span()) + 1);
  /** The page under the pointer; the ends of the strip are the ends of what it shows. */
  const pageAtPointer = y => {
    const box = pagesBox();
    return pageAtFraction((y - box.top) / box.height);
  };
  const markPosition = mark => mark.page - 1 + (Number.isFinite(mark.offset) ? Math.max(0, Math.min(1, mark.offset)) : 0.5);

  function setView(next, animate = true) {
    const width = Math.max(minSpan(), Math.min(total, next.to - next.from));
    let from = Math.max(0, Math.min(total - width, next.from));
    if (!Number.isFinite(from)) from = 0;
    target = { from, to: from + width };
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduce) {
      view = { ...target };
      paintEdge();
      return;
    }
    if (animation) return;
    const step = () => {
      const k = 0.35;
      view = { from: view.from + (target.from - view.from) * k, to: view.to + (target.to - view.to) * k };
      const done = Math.abs(view.from - target.from) < 0.01 && Math.abs(view.to - target.to) < 0.01;
      if (done) view = { ...target };
      paintEdge();
      if (pointer) updatePeek(pointer.y, false);
      animation = done ? 0 : requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  function stopRendering() {
    generation++;
    for (const task of tasks) task.cancel();
    tasks.clear();
  }

  function stripBox(top, height, className) {
    const element = document.createElement("span");
    element.className = className;
    element.style.top = `${top * 100}%`;
    element.style.height = `${height * 100}%`;
    return element;
  }

  function paintEdge() {
    if (!total) return;
    edge.hidden = false;
    document.body.classList.add("lyceumHasBookEdge");
    track.replaceChildren();
    const current = facade.readCurrentPage(app);
    const visible = (a, b) => b >= view.from && a <= view.to;
    edge.classList.toggle("isZoomed", zoomed());

    // Read part of the book (above the current page) is a slightly lighter grey.
    const readTo = Math.max(0, Math.min(1, fractionOf(current - 0.5)));
    track.append(stripBox(0, readTo, "bookEdgeRead"));

    for (const section of sections) {
      if (!visible(section.page - 1, section.end) || section.page === 1) continue;
      const cut = document.createElement("span");
      cut.className = "bookEdgeSection";
      cut.style.top = `${fractionOf(section.page - 1) * 100}%`;
      track.append(cut);
    }
    // Magnified: every page gets its own hairline, like the leaves of a book.
    const pagesShown = span();
    if (zoomed() && edgeHeight() / pagesShown >= 6) {
      for (let p = Math.ceil(view.from); p <= Math.floor(view.to); p++) {
        const leaf = document.createElement("span");
        leaf.className = "bookEdgeLeaf";
        leaf.style.top = `${fractionOf(p) * 100}%`;
        track.append(leaf);
      }
    }
    for (const run of pageRuns(picked)) {
      if (run.from > total || !visible(run.from - 1, run.to)) continue;
      const top = Math.max(0, fractionOf(run.from - 1));
      const bottom = Math.min(1, fractionOf(run.to));
      const block = stripBox(top, Math.max(0.004, bottom - top), "bookEdgePicked");
      block.title = formatPageRanges(range(run.from, run.to));
      track.append(block);
    }
    // Notes and highlights in their own colours; nearby ones merge when zoomed out.
    const height = edgeHeight();
    let lastY = { note: -99, highlight: -99, bookmark: -99 };
    for (const mark of sortedLandmarks()) {
      const position = markPosition(mark);
      if (position < view.from || position > view.to) continue;
      const y = fractionOf(position) * height;
      if (y - lastY[mark.kind] < 3) continue;
      lastY[mark.kind] = y;
      const node = document.createElement("span");
      node.className = `bookEdgeLandmark ${mark.kind}`;
      node.style.top = `${(y / height) * 100}%`;
      if (mark.color) node.style.setProperty("--mark", mark.color);
      track.append(node);
    }
    const now = document.createElement("span");
    now.className = "bookEdgeNow";
    now.style.top = `${fractionOf(current - 0.5) * 100}%`;
    if (visible(current - 1, current)) track.append(now);

    const windowEl = minimap.firstElementChild;
    windowEl.style.top = `${(view.from / total) * 100}%`;
    windowEl.style.height = `${Math.max(1.5, (span() / total) * 100)}%`;
    minimap.style.setProperty("--now", `${((current - 0.5) / total) * 100}%`);
    positionBack();
  }

  let sortedCache = null;
  function sortedLandmarks() {
    if (!sortedCache) {
      // Bookmarks set in the riffle live on the edge too, as their own kind of mark.
      const ribbons = [...bookmarks].map(value => ({ kind: "bookmark", page: value, offset: 0.08 }));
      sortedCache = [...landmarks, ...ribbons].filter(mark => mark.page <= total).sort((a, b) => markPosition(a) - markPosition(b));
    }
    return sortedCache;
  }

  // --- Peek -----------------------------------------------------------------
  let pointer = null; // { y } relative to the viewport while over the edge
  let hideTimer = 0, resetTimer = 0, renderTimer = 0;
  let peekState = { page: 0, section: null, snapped: null, rendered: 0 };

  function nearestLandmark(y) {
    const box = pagesBox();
    if (y < box.top || y > box.bottom) return null;
    let best = null, distance = SNAP_PX + 1;
    for (const mark of sortedLandmarks()) {
      const position = markPosition(mark);
      if (position < view.from || position > view.to) continue;
      const markY = box.top + fractionOf(position) * box.height;
      const d = Math.abs(markY - y);
      if (d < distance) { best = mark; distance = d; }
    }
    return best;
  }

  function updatePeek(y, fromPointer = true) {
    if (!total || dialog.open) return;
    const box = pagesBox();
    const fraction = (y - box.top) / box.height;
    const snapped = nearestLandmark(y);
    const target = snapped ? snapped.page : pageAtPointer(y);
    const section = sections.find(item => target >= item.page && target <= item.end) ?? null;
    peekState = { ...peekState, page: target, section, snapped };

    // Scrub bar: from the start of the chapter down to the pointer.
    let scrub = edge.querySelector(".bookEdgeScrub");
    if (!scrub) {
      scrub = document.createElement("span");
      scrub.className = "bookEdgeScrub";
      body.append(scrub);
    }
    const start = section ? Math.max(0, fractionOf(section.page - 1)) : 0;
    const end = Math.max(start, Math.min(1, fraction));
    scrub.style.top = `${start * 100}%`;
    scrub.style.height = `${(end - start) * 100}%`;

    // Bubble at the pointer: the page, or the note it snapped to.
    bubble.hidden = false;
    bubble.style.top = `${Math.max(box.top, Math.min(box.bottom, y))}px`;
    bubble.replaceChildren();
    if (snapped) {
      bubble.classList.add("isMark");
      bubble.style.setProperty("--mark", snapped.color || "currentColor");
      bubble.insertAdjacentHTML("beforeend", svg(snapped.kind === "note" ? "note" : snapped.kind === "bookmark" ? "bookmark" : "highlight", 12));
      const text = document.createElement("span");
      const fallback = snapped.kind === "note" ? strings.landmarkNote : snapped.kind === "bookmark" ? strings.bookmarkTitle : strings.landmarkHighlight;
      text.textContent = snapped.label || formatString(fallback, { page: snapped.page });
      bubble.append(text);
    } else {
      bubble.classList.remove("isMark");
      bubble.textContent = String(target);
    }

    // The card stays put at the start of the chapter, like the tab of a folder.
    peek.hidden = false;
    edge.classList.add("isPeeking");
    wakeBack();
    peek.querySelector(".peekChapter").textContent = section?.title ?? strings.contextFallback;
    peek.querySelector(".peekPage").textContent = page(target);
    paintPeekMarks(section);
    const sectionTop = box.top + start * box.height;
    const cardHeight = peek.offsetHeight || 260;
    peek.style.top = `${Math.max(8, Math.min(window.innerHeight - cardHeight - 8, sectionTop - 10))}px`;
    peek.querySelector(".peekHint").hidden = zoomed() || !fromPointer;
    positionBack();
    schedulePeekRender();
  }

  function paintPeekMarks(section) {
    const host = peek.querySelector(".peekMarks");
    host.replaceChildren();
    if (!section) return;
    const marks = sortedLandmarks().filter(mark => mark.page >= section.page && mark.page <= section.end);
    for (const mark of marks.slice(0, 8)) {
      const dot = document.createElement("span");
      dot.className = `peekDot ${mark.kind}`;
      if (mark.color) dot.style.setProperty("--mark", mark.color);
      host.append(dot);
    }
    if (marks.length > 8) {
      const more = document.createElement("span");
      more.className = "peekMore";
      more.textContent = `+${marks.length - 8}`;
      host.append(more);
    }
  }

  let peekToken = 0;
  function schedulePeekRender() {
    window.clearTimeout(renderTimer);
    const wanted = peekState.page;
    if (wanted === peekState.rendered) return;
    // Show the cached canvas at once; render new pages only once the pointer slows down.
    const key = `${wanted}:${PEEK_WIDTH * 2}`;
    if (cache.has(key)) {
      void renderPage(wanted, peek.querySelector(".peekSheet"), PEEK_WIDTH * 2, () => true).then(() => { peekState.rendered = wanted; });
      return;
    }
    renderTimer = window.setTimeout(() => {
      const token = ++peekToken;
      void renderPage(wanted, peek.querySelector(".peekSheet"), PEEK_WIDTH * 2, () => token === peekToken && peekState.page === wanted && !peek.hidden)
        .then(() => { if (token === peekToken) peekState.rendered = wanted; });
    }, 70);
  }

  function showPeekFor(y) {
    window.clearTimeout(hideTimer);
    window.clearTimeout(resetTimer);
    pointer = { y };
    updatePeek(y);
  }

  function hidePeek(immediate = false) {
    window.clearTimeout(hideTimer);
    const run = () => {
      pointer = null;
      peek.hidden = true;
      edge.classList.remove("isPeeking");
      positionBack();
      restBackSoon();
      bubble.hidden = true;
      edge.querySelector(".bookEdgeScrub")?.remove();
      peekState.rendered = 0;
      peek.querySelector(".peekSheet").replaceChildren();
      // Back to the whole book a moment after leaving.
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => { if (!pointer && zoomed()) setView({ from: 0, to: total }); }, 600);
    };
    if (immediate) run(); else hideTimer = window.setTimeout(run, 420);
  }

  edge.addEventListener("pointermove", event => showPeekFor(event.clientY));
  edge.addEventListener("pointerenter", event => showPeekFor(event.clientY));
  edge.addEventListener("pointerleave", () => hidePeek());
  peek.addEventListener("pointerenter", () => { window.clearTimeout(hideTimer); window.clearTimeout(resetTimer); });
  peek.addEventListener("pointerleave", () => hidePeek());

  // The wheel magnifies the edge around the pointer instead of scrolling.
  function onWheel(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!total) return;
    const box = pagesBox();
    const y = pointer?.y ?? event.clientY;
    const fraction = Math.max(0, Math.min(1, (y - box.top) / box.height));
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
    const factor = Math.exp(Math.max(-300, Math.min(300, delta * unit)) * 0.004);
    const base = animation ? target : view;
    const width = base.to - base.from;
    const at = base.from + fraction * width;
    const nextWidth = Math.max(minSpan(), Math.min(total, width * factor));
    setView({ from: at - fraction * nextWidth, to: at - fraction * nextWidth + nextWidth });
  }
  edge.addEventListener("wheel", onWheel, { passive: false });
  peek.addEventListener("wheel", onWheel, { passive: false });

  // --- Going somewhere and coming back ------------------------------------------------
  let backStack = [];

  async function goTo(target, note = null) {
    const from = facade.readCurrentPage(app);
    if (target !== from) {
      if (backStack.at(-1) !== from) backStack.push(from);
      if (backStack.length > BACK_LIMIT) backStack.shift();
      renderBack();
      wakeBack();
      if (!pointer) restBackSoon();
      await facade.applyPageAndScroll(app, { page: target });
    }
    if (note?.noteId) flashNote?.(note.noteId);
    paintEdge();
  }

  function renderBack() {
    const last = backStack.at(-1);
    backTab.hidden = !last || !total;
    if (!last) return;
    backTab.querySelector(".backPage").textContent = String(last);
    const more = backStack.length - 1;
    const countEl = backTab.querySelector(".backCount");
    countEl.textContent = more > 0 ? `+${more}` : "";
    countEl.hidden = more <= 0;
    label(backTab.querySelector(".backGo"), formatString(strings.back, { page: last }));
    positionBack();
  }

  function positionBack() {
    const last = backStack.at(-1);
    if (!last || backTab.hidden) return;
    const box = pagesBox();
    // Next to where it points on the edge (clamped when that part is outside the zoom).
    const fraction = Math.max(0, Math.min(1, fractionOf(last - 0.5)));
    const y = box.top + fraction * box.height;
    let top = Math.max(box.top, Math.min(box.bottom - 26, y - 13));
    // While the card is out the tab always docks at the same corner of it, like a second
    // tab of the same folder: it must not move while the pointer is on its way to it.
    let right = "";
    let docked = false;
    if (!peek.hidden) {
      const card = peek.getBoundingClientRect();
      docked = true;
      right = `${window.innerWidth - card.left - 1}px`;
      top = card.top + 10;
    }
    backTab.style.top = `${top}px`;
    backTab.style.right = right;
    backTab.classList.toggle("isDocked", docked);
  }

  // The way back stays while the reader uses the edge, then rests out of the way.
  let backRestTimer = 0;
  function wakeBack() {
    window.clearTimeout(backRestTimer);
    backTab.classList.remove("isResting");
  }
  function restBackSoon(delay = BACK_REST_MS) {
    window.clearTimeout(backRestTimer);
    backRestTimer = window.setTimeout(() => {
      if (!pointer && !backTab.matches(":hover, :focus-within")) backTab.classList.add("isResting");
    }, delay);
  }
  // Part of the card while the pointer is on it: the preview stays, the tab stays put.
  backTab.addEventListener("pointerenter", () => {
    window.clearTimeout(hideTimer);
    window.clearTimeout(resetTimer);
    wakeBack();
  });
  backTab.addEventListener("pointerleave", () => { if (peek.hidden) restBackSoon(); else hidePeek(); });

  backTab.querySelector(".backGo").onclick = async () => {
    const last = backStack.pop();
    renderBack();
    if (last) await facade.applyPageAndScroll(app, { page: last });
    paintEdge();
  };
  backTab.querySelector(".backDismiss").onclick = () => { backStack = []; renderBack(); };

  edge.onclick = event => {
    // Keyboard (Enter/Space) and scripted clicks open the riffle at the reading page.
    if (event.detail === 0) { open(facade.readCurrentPage(app)); return; }
    const snapped = nearestLandmark(event.clientY);
    if (snapped) { void goTo(snapped.page, snapped); return; }
    void goTo(pageAtPointer(event.clientY));
  };
  edge.addEventListener("contextmenu", event => {
    event.preventDefault();
    const snapped = nearestLandmark(event.clientY);
    const target = snapped ? snapped.page : pageAtPointer(event.clientY);
    hidePeek(true);
    open(target);
  });
  peek.addEventListener("contextmenu", event => {
    event.preventDefault();
    const target = peekState.page || facade.readCurrentPage(app);
    hidePeek(true);
    open(target);
  });
  peek.querySelector('[data-peek="go"]').onclick = () => {
    const { page: target, snapped } = peekState;
    if (target) void goTo(target, snapped);
  };
  peek.querySelector('[data-peek="riffle"]').onclick = () => {
    const target = peekState.page || facade.readCurrentPage(app);
    hidePeek(true);
    open(target);
  };

  bus?.onCommand(CMD_VIEWER_ACTION, data => {
    if (!isViewerActionCommand(data) || !total) return;
    if (data.action === "riffle") open(facade.readCurrentPage(app));
    if (data.action !== "go") return;
    const page = facade.resolvePageText(app, data.text ?? "");
    if (page) void goTo(page);
  });

  // --- Loading a document ---------------------------------------------------
  async function load() {
    const revision = ++loadGeneration;
    close();
    cache.clear();
    backStack = [];
    renderBack();
    total = facade.readPageCount(app);
    sortedCache = null;
    if (!total) { edge.hidden = true; document.body.classList.remove("lyceumHasBookEdge"); return; }
    view = { from: 0, to: total };
    target = { ...view };
    bookmarkKey = `lyceum:book-edge:v1:${app.pdfDocument.fingerprints?.[0] ?? new URL(location.href).searchParams.get("file")}`;
    try {
      const saved = JSON.parse(localStorage.getItem(bookmarkKey) ?? "[]");
      bookmarks = new Set(Array.isArray(saved) ? saved.filter(value => Number.isInteger(value) && value >= 1 && value <= total) : []);
    } catch { bookmarks = new Set(); }
    sortedCache = null;
    pickKey = bookmarkKey.replace("lyceum:book-edge:v1:", "lyceum:book-edge:picks:v1:");
    try {
      const saved = JSON.parse(localStorage.getItem(pickKey) ?? "[]");
      picked = new Set(Array.isArray(saved) ? saved.filter(value => Number.isInteger(value) && value >= 1 && value <= total) : []);
    } catch { picked = new Set(); }
    anchor = null;
    refreshPicks();
    sections = bookSections([], total);
    paintEdge();
    try {
      const outline = await facade.getOutline();
      if (revision !== loadGeneration) return;
      sections = bookSections(outline ?? [], total);
      paintEdge();
    } catch { /* An unstructured book still has a spatial edge. */ }
  }

  async function renderPage(pageNumber, host, width, isCurrent) {
    const key = `${pageNumber}:${width}`;
    try {
      let canvas = cache.get(key);
      if (!canvas) {
        const pdfPage = await app.pdfDocument.getPage(pageNumber);
        if (!isCurrent()) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const scale = Math.min(width / natural.width, (width * 1.5) / natural.height);
        const viewport = pdfPage.getViewport({ scale });
        canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const task = pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport });
        tasks.add(task);
        try { await task.promise; } finally { tasks.delete(task); }
        if (!isCurrent()) return;
        cache.set(key, canvas);
        // Bounded bitmap cache; no whole-book rendering or duplicate PDF loading.
        while (cache.size > 48) cache.delete(cache.keys().next().value);
      }
      if (!isCurrent()) return;
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d").drawImage(canvas, 0, 0);
      copy.setAttribute("aria-label", formatString(strings.previewPage, { page: pageNumber }));
      host.replaceChildren(copy);
    } catch (error) {
      if (isCurrent() && error?.name !== "RenderingCancelledException") host.textContent = strings.loadError;
    }
  }

  // --- Riffle ---------------------------------------------------------------------
  function measure() {
    const film = dialog.getBoundingClientRect().width < FILMSTRIP_BELOW;
    dialog.classList.toggle("isFilm", film);
    const box = grid.getBoundingClientRect();
    if (film) {
      const fit = Math.floor((box.width + 8) / 84);
      return { film, cols: fit, rows: 1, count: Math.max(3, Math.min(12, fit || 4)) };
    }
    const cols = Math.max(2, Math.min(6, Math.floor((box.width + 12) / 132) || 4));
    const rows = Math.max(1, Math.min(4, Math.floor((box.height + 12) / 196) || 3));
    return { film, cols, rows, count: cols * rows };
  }

  function landmarksOn(target) {
    return sortedLandmarks().filter(mark => mark.page === target);
  }

  async function show() {
    stopRendering();
    const token = generation;
    const isCurrent = () => token === generation;
    layout = measure();
    grid.style.gridTemplateColumns = layout.film ? "" : `repeat(${layout.cols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = layout.film ? "" : `repeat(${layout.rows}, minmax(0, 1fr))`;
    const pages = rifflePages(selected, total, count());
    grid.replaceChildren();
    preview.textContent = strings.loading;
    const section = sections.find(item => selected >= item.page && selected <= item.end);
    dialog.querySelector("#riffleTitle").textContent = section?.title ?? strings.contextFallback;
    dialog.querySelector(".riffleContext").textContent = `${page(selected)} / ${total}`;
    dialog.querySelector(".riffleRange").textContent = `${pages[0]}–${pages.at(-1)}`;
    refreshBookmarkButton();
    refreshPickButton();
    button("previous").disabled = pages[0] === 1;
    button("next").disabled = pages.at(-1) === total;
    const hosts = pages.map(number => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "riffleTile";
      tile.setAttribute("aria-label", formatString(strings.inspectPage, { page: number }));
      tile.setAttribute("aria-pressed", String(number === selected));
      tile.dataset.page = String(number);
      tile.classList.toggle("isPicked", picked.has(number));
      const sheet = document.createElement("span");
      sheet.className = "riffleSheet";
      const meta = document.createElement("span");
      meta.className = "riffleTileMeta";
      const check = document.createElement("span");
      check.className = "rifflePickCheck";
      check.setAttribute("aria-hidden", "true");
      check.innerHTML = svg("pick", 12);
      tile.append(sheet, meta, check);
      paintTileMeta(tile);
      tile.onclick = event => {
        // Once something is picked, a plain click picks too.
        if (event.ctrlKey || event.metaKey || (picked.size > 0 && !event.shiftKey)) { togglePick(number); anchor = number; return; }
        if (event.shiftKey) { pickRange(anchor ?? selected, number, true); anchor = number; return; }
        selected = number; void show(); grid.querySelector('[aria-pressed="true"]')?.focus();
      };
      grid.append(tile);
      return { page: number, sheet };
    });
    // Two workers at most, including the close look, even for huge documents.
    const jobs = [{ page: selected, sheet: preview, width: 900 }, ...hosts.map(item => ({ ...item, width: layout.film ? 160 : 260 }))];
    const worker = async () => {
      while (jobs.length && isCurrent()) {
        const item = jobs.shift();
        await renderPage(item.page, item.sheet, item.width, isCurrent);
      }
    };
    await Promise.all([worker(), worker()]);
  }

  function paintTileMeta(tile) {
    const number = Number(tile.dataset.page);
    const meta = tile.querySelector(".riffleTileMeta");
    if (!meta) return;
    meta.replaceChildren();
    const no = document.createElement("span");
    no.className = "riffleTileNo";
    no.textContent = String(number);
    meta.append(no);
    if (bookmarks.has(number)) meta.insertAdjacentHTML("beforeend", `<span class="riffleTileBookmark">${svg("bookmark", 11)}</span>`);
    const marks = landmarksOn(number).slice(0, 4);
    for (const mark of marks) {
      const dot = document.createElement("span");
      dot.className = `riffleTileDot ${mark.kind}`;
      if (mark.color) dot.style.setProperty("--mark", mark.color);
      meta.append(dot);
    }
    tile.classList.toggle("isPicked", picked.has(number));
  }

  function range(from, to) {
    const pages = [];
    for (let value = Math.min(from, to); value <= Math.max(from, to); value += 1) pages.push(value);
    return pages;
  }
  function savePicks() {
    // Pages set again for each look are not the same page tomorrow.
    if (!pickKey || document.documentElement.dataset.lyceumPages) return;
    try { localStorage.setItem(pickKey, JSON.stringify([...picked].sort((a, b) => a - b))); } catch { /* Session-only picks still work. */ }
  }
  function refreshBookmarkButton() {
    const bookmark = button("bookmark");
    if (!bookmark) return;
    const on = bookmarks.has(selected);
    label(bookmark, on ? strings.bookmarkRemove : strings.bookmarkAdd);
    bookmark.setAttribute("aria-pressed", String(on));
  }
  function refreshPickButton() {
    const pick = button("pick");
    if (!pick) return;
    label(pick, picked.has(selected) ? strings.pickRemove : strings.pickAdd);
    pick.title = `${picked.has(selected) ? strings.pickRemove : strings.pickAdd}\n${strings.pickHint}`;
    pick.setAttribute("aria-pressed", String(picked.has(selected)));
  }
  // Updates marks in place: no re-render, so picking stays instant while riffling.
  function refreshPicks() {
    for (const tile of grid?.querySelectorAll(".riffleTile") ?? []) paintTileMeta(tile);
    refreshPickButton();
    const bar = dialog.querySelector(".rifflePickBar");
    const summary = dialog.querySelector(".rifflePickSummary");
    if (!bar || !summary) return;
    const pickedCount = picked.size;
    bar.dataset.empty = String(pickedCount === 0);
    bar.hidden = pickedCount === 0 && !pickState.exercisesAvailable && !pickState.busy;
    dialog.querySelector(".rifflePickCount").textContent = pickedCount ? String(pickedCount) : "";
    summary.textContent = pickState.busy === "export" ? strings.pickBusyExport
      : pickState.busy === "exercises" ? strings.pickBusyExercises
        : pickedCount ? formatPageRanges(picked) : "";
    summary.title = pickedCount ? formatString(strings.pickSummary, { count: pickedCount, ranges: formatPageRanges(picked) }) : strings.pickHint;
    const exportButton = button("pick-export");
    exportButton.hidden = !pickState.exportAvailable || !pickedCount;
    exportButton.disabled = !pickedCount || Boolean(pickState.busy);
    exportButton.querySelector("span").textContent = strings.pickExport;
    button("pick-clear").hidden = !pickedCount;
    button("pick-clear").disabled = Boolean(pickState.busy);
    const exercises = button("pick-exercises");
    exercises.hidden = !pickState.exercisesAvailable;
    exercises.disabled = Boolean(pickState.busy);
  }
  function setPicks(pages, mode) {
    if (mode === "replace") picked = new Set();
    for (const value of pages) {
      if (value < 1 || value > total) continue;
      if (mode === "remove") picked.delete(value); else picked.add(value);
    }
    savePicks();
    refreshPicks();
    paintEdge();
  }
  function togglePick(value) {
    setPicks([value], picked.has(value) ? "remove" : "add");
  }
  function pickRange(from, to, add) {
    setPicks(range(clamp(from), clamp(to)), add ? "add" : "remove");
  }

  function open(target) {
    if (!total) return;
    hidePeek(true);
    origin = facade.readCurrentPage(app);
    selected = clamp(target);
    previousFocus = document.activeElement;
    dialog.showModal();
    edge.classList.add("isExpanded");
    void show();
    button("close").focus();
  }
  function close() {
    stopRendering();
    if (dialog.open) { dialog.close(); previousFocus?.focus?.(); }
    edge.classList.remove("isExpanded");
  }
  function move(delta) {
    const next = clamp(selected + delta);
    if (next === selected) return;
    const gridFocused = grid.contains(document.activeElement);
    selected = next;
    void show();
    if (gridFocused) grid.querySelector('[aria-pressed="true"]')?.focus();
  }

  button("close").onclick = close;
  button("open").onclick = () => { const target = selected; close(); if (target !== origin) void goTo(target); };
  button("previous").onclick = () => move(-count());
  button("next").onclick = () => move(count());
  button("bookmark").onclick = () => {
    if (bookmarks.has(selected)) bookmarks.delete(selected); else bookmarks.add(selected);
    try { localStorage.setItem(bookmarkKey, JSON.stringify([...bookmarks])); }
    catch { button("bookmark").title = strings.bookmarkSavedSession; }
    sortedCache = null;
    paintEdge();
    refreshBookmarkButton();
    refreshPicks();
  };
  button("pick").onclick = () => { togglePick(selected); anchor = selected; };
  button("pick-clear").onclick = () => { setPicks([], "replace"); anchor = null; };
  button("pick-export").onclick = () => {
    if (picked.size) bus?.emit(EVT_EXPORT_PAGES, { pages: [...picked].sort((a, b) => a - b) });
  };
  button("pick-exercises").onclick = () => bus?.emit(EVT_REQUEST_EXERCISE_PAGES, {});
  // Right button: click toggles, drag paints the same state over every tile it crosses.
  grid.addEventListener("contextmenu", event => event.preventDefault());
  preview.addEventListener("contextmenu", event => { event.preventDefault(); togglePick(selected); anchor = selected; });
  grid.addEventListener("pointerdown", event => {
    if (event.button !== 2) return;
    const tile = event.target.closest?.(".riffleTile");
    if (!tile) return;
    event.preventDefault();
    const value = Number(tile.dataset.page);
    if (event.shiftKey) { pickRange(anchor ?? selected, value, true); anchor = value; return; }
    paint = picked.has(value) ? "remove" : "add";
    setPicks([value], paint);
    anchor = value;
  });
  grid.addEventListener("pointerover", event => {
    if (!paint || !(event.buttons & 2)) return;
    const tile = event.target.closest?.(".riffleTile");
    if (tile) setPicks([Number(tile.dataset.page)], paint);
  });
  window.addEventListener("pointerup", () => { paint = null; });
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("keydown", event => {
    // Keep PDF.js global shortcuts from moving/zooming the underlying reader.
    event.stopPropagation();
    const onActionButton = event.target instanceof HTMLButtonElement && !event.target.classList.contains("riffleTile");
    if ((event.key === " " && !onActionButton) || (event.key.toLowerCase() === "x" && !event.ctrlKey && !event.metaKey)) {
      event.preventDefault();
      togglePick(selected);
      anchor = selected;
      return;
    }
    const deltas = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, PageUp: -count(), PageDown: count(), Home: -total, End: total };
    if (event.key in deltas) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey && ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(event.key)) {
        // Shift+arrows pick as they move, like extending a selection in a file manager.
        const from = selected;
        move(deltas[event.key]);
        pickRange(from, selected, true);
        anchor = selected;
        return;
      }
      move(deltas[event.key]);
    }
  });
  dialog.addEventListener("wheel", event => {
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  }, { passive: false });
  let lastWheel = 0;
  grid.addEventListener("wheel", event => {
    event.preventDefault();
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (Math.abs(delta) < 2 || Date.now() - lastWheel < 120) return;
    lastWheel = Date.now();
    move(Math.sign(delta) * Math.max(1, layout.film ? 1 : Math.floor(count() / 2)));
  }, { passive: false });
  let touchX = null;
  grid.addEventListener("pointerdown", event => { if (event.pointerType === "touch") touchX = event.clientX; });
  grid.addEventListener("pointerup", event => {
    if (touchX !== null && Math.abs(event.clientX - touchX) > 50) move(event.clientX < touchX ? count() : -count());
    touchX = null;
  });
  // The grid follows the dialog's size (split panes, small windows).
  if (typeof ResizeObserver === "function") {
    let resizeTimer = 0;
    new ResizeObserver(() => {
      if (!dialog.open) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const next = measure();
        if (next.count !== layout.count || next.film !== layout.film || next.cols !== layout.cols) void show();
      }, 120);
    }).observe(dialog);
  }
  window.addEventListener("resize", () => { paintEdge(); });

  bus?.onCommand(CMD_SET_BOOK_LANDMARKS, data => {
    landmarks = Array.isArray(data.landmarks) ? data.landmarks.filter(isBookLandmark) : [];
    sortedCache = null;
    paintEdge();
    if (dialog.open) refreshPicks();
  });
  bus?.onCommand(CMD_SET_STRINGS, data => {
    applyStrings(data?.strings || data);
    paintEdge();
    // Only re-render previews when the dialog is visible.
    if (dialog.open) void show();
  });
  bus?.onCommand(CMD_SET_PAGE_PICKS, data => {
    if (!isPagePicksCommand(data)) return;
    setPicks(data.pages, data.mode);
    // Jump the riffle to the first newly picked page so the result is visible.
    if (dialog.open && data.mode !== "remove" && data.pages.length) { selected = clamp(Math.min(...data.pages)); void show(); }
  });
  bus?.onCommand(CMD_SET_PAGE_PICK_STATE, data => {
    pickState = {
      exportAvailable: data?.exportAvailable === true,
      exercisesAvailable: data?.exercisesAvailable === true,
      busy: data?.busy === "export" || data?.busy === "exercises" ? data.busy : null,
    };
    refreshPicks();
  });
  app.eventBus.on("pagesinit", load);
  app.eventBus.on("pagechanging", () => {
    // Reading back to where the way back points makes it unnecessary.
    if (backStack.length && backStack.at(-1) === facade.readCurrentPage(app)) { backStack.pop(); renderBack(); }
    paintEdge();
  });
  applyStrings();
  if (app.pdfDocument) void load();
  return { open, close };
}
