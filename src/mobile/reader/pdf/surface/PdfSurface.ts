import {
  type Camera,
  type SurfaceLayout,
  type SurfaceMode,
  type Viewport,
  captureAnchor,
  cameraWithPagePointAt,
  pagePointAt,
  zoomAfterResize,
  cameraForPage,
  clamp,
  clampCamera,
  currentPageIndex,
  layoutPages,
  pinchFrame,
  renderWidth,
  restoreAnchor,
  visiblePages,
  zoomAround,
} from "./geometry";
import type { PageImageSource, TileRect } from "./pageImages";

/**
 * The PDF reading surface: pages as images on one GPU layer, moved by a
 * single transform.
 *
 * Every gesture (pan, pinch, both at once, fling) only changes the camera and
 * writes one `transform` per frame, so it never waits for anything else. When
 * the fingers lift, the zoom is committed (the few page boxes on screen are
 * resized) and sharper images are requested for what is visible; they swap in
 * when decoded. Nothing that draws a page ever runs inside a gesture.
 */
export interface PdfSurfaceOptions {
  viewport: HTMLElement;
  source: PageImageSource;
  mode: SurfaceMode;
  rotation: number;
  /** Fraction of the page removed on each side. */
  crop: number;
  initialPage: number;
  initialZoom: number;
  /** Fraction of the initial page height already scrolled past. */
  initialOffset?: number;
  onPageChange?: (page: number) => void;
  onZoomChange?: (zoom: number) => void;
  /** A page box was created (text layer, links and highlights go in `layers`). */
  onPageMount?: (page: number, pageElement: HTMLElement, layers: HTMLElement) => void;
  onPageUnmount?: (page: number) => void;
  /** Called when a gesture starts (the reader resets tap detection). */
  onGestureStart?: () => void;
  /** The page the reader opened on has an image on screen (or it is known that none will come soon). */
  onFirstImage?: () => void;
}

interface PageView {
  index: number;
  slot: HTMLDivElement;
  page: HTMLDivElement;
  layers: HTMLDivElement;
  preview: HTMLImageElement;
  sharp: HTMLImageElement | null;
  sharpWidth: number;
  sharpPending: number;
  detail: HTMLImageElement | null;
  detailKey: string;
  detailRect: TileRect | null;
  previewState: "none" | "loading" | "shown";
}

interface PointerState { x: number; y: number }

const TAP_SLOP = 8;
const SETTLE_MS = 90;
const FLING_TIME_CONSTANT = 325;

export class PdfSurface {
  private readonly viewport: HTMLElement;
  private readonly stage: HTMLDivElement;
  private source: PageImageSource;
  private mode: SurfaceMode;
  private rotation: number;
  private crop: number;
  private size: Viewport = { width: 1, height: 1 };
  private layout: SurfaceLayout = { mode: "continuous", slots: [], width: 1, height: 1 };
  private camera: Camera = { zoom: 1, tx: 0, ty: 0 };
  private committedZoom = 1;
  private readonly views = new Map<number, PageView>();
  private frame = 0;
  private settleTimer = 0;
  private generation = 0;
  private lastPage = -1;
  private lastReportedZoom = -1;
  private destroyed = false;
  private firstImageShown = false;
  private readonly pointers = new Map<number, PointerState>();
  private gesture: null | {
    kind: "pan" | "pinch";
    start: Camera;
    startX: number;
    startY: number;
    moved: boolean;
    mid?: { x: number; y: number };
    distance?: number;
  } = null;
  private samples: Array<{ t: number; x: number; y: number }> = [];
  private animation: null | { cancel: () => void } = null;
  private readonly resizeObserver: ResizeObserver;
  private readonly dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));

  constructor(private readonly options: PdfSurfaceOptions) {
    this.viewport = options.viewport;
    this.source = options.source;
    this.mode = options.mode;
    this.rotation = options.rotation;
    this.crop = options.crop;
    this.stage = document.createElement("div");
    this.stage.className = "lyceum-pdf-stage";
    this.viewport.appendChild(this.stage);
    this.measure();
    this.relayout();
    this.camera = cameraForPage(this.layout, clampCamera({ zoom: options.initialZoom || 1, tx: 0, ty: 0 }, this.layout, this.size), this.size, options.initialPage - 1, options.initialOffset || 0);
    this.committedZoom = this.camera.zoom;
    this.lastReportedZoom = this.camera.zoom;
    this.applyCommittedZoom();
    this.renderFrame();
    this.scheduleSettle(0);
    // Never keep the reader waiting on an image that might not come.
    window.setTimeout(() => this.markFirstImage(this.lastPage), 1200);

    this.viewport.addEventListener("pointerdown", this.onPointerDown);
    this.viewport.addEventListener("pointermove", this.onPointerMove);
    this.viewport.addEventListener("pointerup", this.onPointerUp);
    this.viewport.addEventListener("pointercancel", this.onPointerUp);
    this.viewport.addEventListener("wheel", this.onWheel, { passive: false });
    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(this.viewport);
  }

  // ---------------------------------------------------------------- public API

  get pageCount() { return this.source.pageCount; }
  get currentPage() { return currentPageIndex(this.layout, this.camera, this.size) + 1; }
  get zoom() { return this.camera.zoom; }
  get pageRotation() { return this.rotation; }
  /** True while a finger is down or the view is moving on its own. */
  get busy() { return this.interacting; }

  goToPage(page: number, offsetFraction = 0) {
    this.stopAnimation();
    this.camera = cameraForPage(this.layout, this.camera, this.size, clamp(Math.round(page), 1, this.pageCount) - 1, offsetFraction);
    this.requestFrame();
    this.scheduleSettle();
  }

  /** Animated zoom (buttons, double tap). Focus defaults to the screen centre. */
  zoomTo(zoom: number, focus?: { x: number; y: number }, duration = 180) {
    const point = focus || { x: this.size.width / 2, y: this.size.height / 2 };
    const target = clampCamera(zoomAround(this.camera, zoom, point), this.layout, this.size);
    this.animateTo(target, duration);
  }

  /** Back to the page width, keeping the current page. */
  fit() {
    const anchor = captureAnchor(this.layout, this.camera, this.size);
    const page = this.layout.slots[anchor.page];
    if (!page) return;
    const target = clampCamera({ zoom: 1, tx: 0, ty: -(page.y + Math.max(0, anchor.fy) * page.height) }, this.layout, this.size);
    this.animateTo(target, 200);
  }

  /** Two-column PDFs: shows one column of the current page at twice the width. */
  showColumn(side: "left" | "right" | "full") {
    if (side === "full") { this.fit(); return; }
    const anchor = captureAnchor(this.layout, this.camera, this.size);
    const slot = this.layout.slots[anchor.page];
    if (!slot) return;
    const zoom = 2;
    const contentX = side === "left" ? slot.x : slot.x + slot.width / 2;
    const target = clampCamera({ zoom, tx: -contentX * zoom, ty: -(slot.y + Math.max(0, anchor.fy) * slot.height) * zoom }, this.layout, this.size);
    this.animateTo(target, 220);
  }

  setMode(mode: SurfaceMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.relayoutKeepingAnchor(true);
  }

  setRotation(rotation: number) {
    const next = ((rotation % 360) + 360) % 360;
    if (next === this.rotation) return;
    this.rotation = next;
    this.relayoutKeepingAnchor(true);
  }

  setCrop(crop: number) {
    const next = clamp(crop, 0, 0.3);
    if (next === this.crop) return;
    this.crop = next;
    for (const view of this.views.values()) this.placePage(view);
  }

  /** The page box (`.page[data-page-number]`) of a mounted page. */
  pageElement(page: number) {
    return this.views.get(page - 1)?.page || null;
  }

  mountedPages() {
    return [...this.views.keys()].map((index) => index + 1);
  }

  /** Paged flow: animate to the neighbouring page. */
  turn(direction: 1 | -1) {
    const target = cameraForPage(this.layout, this.camera, this.size, this.currentPage - 1 + direction);
    this.animateTo(target, 220);
  }

  /** A long press took over the finger: the page stops following it. */
  cancelGesture() {
    this.pointers.clear();
    this.gesture = null;
    this.scheduleSettle();
  }

  destroy() {
    this.destroyed = true;
    this.stopAnimation();
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.settleTimer);
    this.resizeObserver.disconnect();
    this.viewport.removeEventListener("pointerdown", this.onPointerDown);
    this.viewport.removeEventListener("pointermove", this.onPointerMove);
    this.viewport.removeEventListener("pointerup", this.onPointerUp);
    this.viewport.removeEventListener("pointercancel", this.onPointerUp);
    this.viewport.removeEventListener("wheel", this.onWheel);
    for (const index of [...this.views.keys()]) this.unmount(index);
    this.stage.remove();
  }

  // ------------------------------------------------------------------- layout

  private measure() {
    const rect = this.viewport.getBoundingClientRect();
    this.size = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  }

  private rotatedSizes() {
    const swap = this.rotation === 90 || this.rotation === 270;
    return this.source.sizes.map((size) => (swap ? { width: size.height, height: size.width } : size));
  }

  private relayout() {
    this.layout = layoutPages(this.rotatedSizes(), this.size, this.mode);
  }

  private relayoutKeepingAnchor(dropImages: boolean) {
    const anchor = captureAnchor(this.layout, this.camera, this.size);
    this.relayout();
    this.camera = restoreAnchor(this.layout, { ...anchor, zoom: this.mode === "paged" && this.layout.mode !== "paged" ? 1 : anchor.zoom }, this.size);
    this.committedZoom = this.camera.zoom;
    if (dropImages) for (const index of [...this.views.keys()]) this.unmount(index);
    this.applyCommittedZoom();
    this.requestFrame();
    this.scheduleSettle();
  }

  private onResize() {
    if (this.destroyed) return;
    const rect = this.viewport.getBoundingClientRect();
    const next = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    if (Math.abs(next.width - this.size.width) < 1 && Math.abs(next.height - this.size.height) < 1) return;
    this.stopAnimation();
    // The point at the centre of the screen stays at the centre.
    const centre = pagePointAt(this.layout, this.camera, { x: this.size.width / 2, y: this.size.height / 2 });
    const zoom = zoomAfterResize(this.camera.zoom, this.size.width, next.width);
    this.size = next;
    this.relayout();
    this.camera = cameraWithPagePointAt(this.layout, this.size, centre, { x: next.width / 2, y: next.height / 2 }, zoom);
    this.committedZoom = this.camera.zoom;
    this.applyCommittedZoom();
    this.requestFrame();
    this.scheduleSettle();
  }

  private applyCommittedZoom() {
    this.stage.style.setProperty("--pdf-zoom", String(this.committedZoom));
    for (const view of this.views.values()) this.placePage(view);
  }

  private placePage(view: PageView) {
    const slot = this.layout.slots[view.index];
    if (!slot) return;
    const zoom = this.committedZoom;
    const keep = Math.max(0.4, 1 - 2 * this.crop);
    const style = view.slot.style;
    style.left = `${slot.x * zoom}px`;
    style.top = `${slot.y * zoom}px`;
    style.width = `${slot.width * zoom}px`;
    style.height = `${slot.height * zoom}px`;
    const fullWidth = slot.width / keep;
    const fullHeight = slot.height / keep;
    const pageStyle = view.page.style;
    pageStyle.left = `${-this.crop * fullWidth * zoom}px`;
    pageStyle.top = `${-this.crop * fullHeight * zoom}px`;
    pageStyle.width = `${fullWidth * zoom}px`;
    pageStyle.height = `${fullHeight * zoom}px`;
    // The text was laid out for the width the page had then. When the phone is
    // turned the whole layer is scaled, so the text stays on the glyphs.
    const built = Number(view.layers.dataset.builtWidth) || fullWidth;
    view.layers.style.width = `${built}px`;
    view.layers.style.height = `${fullHeight * (built / fullWidth)}px`;
    view.layers.style.setProperty("--pdf-fit", String(fullWidth / built));
  }

  /** CSS width of the whole (uncropped) page at zoom 1. */
  baseWidth(page: number) {
    const slot = this.layout.slots[page - 1];
    if (!slot) return 0;
    return slot.width / Math.max(0.4, 1 - 2 * this.crop);
  }

  // ------------------------------------------------------------------- frames

  private requestFrame() {
    if (this.frame || this.destroyed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderFrame();
    });
  }

  private renderFrame() {
    const k = this.camera.zoom / this.committedZoom;
    this.stage.style.transform = `translate3d(${this.camera.tx}px, ${this.camera.ty}px, 0) scale(${k})`;
    const wanted = new Set(visiblePages(this.layout, this.camera, this.size, Math.max(this.size.height * 0.6, 300)));
    for (const index of [...this.views.keys()]) if (!wanted.has(index)) this.unmount(index);
    for (const index of wanted) if (!this.views.has(index)) this.mount(index);
    const page = currentPageIndex(this.layout, this.camera, this.size);
    if (page !== this.lastPage) {
      this.lastPage = page;
      this.options.onPageChange?.(page + 1);
    }
  }

  private mount(index: number) {
    const slot = document.createElement("div");
    slot.className = "lyceum-pdf-slot";
    const page = document.createElement("div");
    page.className = "page lyceum-pdf-page";
    page.dataset.pageNumber = String(index + 1);
    const preview = document.createElement("img");
    preview.className = "lyceum-pdf-img";
    preview.alt = "";
    preview.decoding = "async";
    preview.draggable = false;
    const layers = document.createElement("div");
    layers.className = "lyceum-pdf-layers";
    page.append(preview, layers);
    slot.appendChild(page);
    const view: PageView = { index, slot, page, layers, preview, sharp: null, sharpWidth: 0, sharpPending: 0, detail: null, detailKey: "", detailRect: null, previewState: "none" };
    this.placePage(view);
    this.stage.appendChild(slot);
    this.views.set(index, view);
    this.loadPreview(view);
    this.options.onPageMount?.(index + 1, page, layers);
  }

  private unmount(index: number) {
    const view = this.views.get(index);
    if (!view) return;
    this.views.delete(index);
    view.slot.remove();
    this.options.onPageUnmount?.(index + 1);
  }

  // ------------------------------------------------------------------- images

  private loadPreview(view: PageView) {
    if (this.source.kind !== "native") return;
    const url = this.source.previewUrl(view.index + 1, this.rotation);
    if (!url) return;
    view.previewState = "loading";
    view.preview.onerror = () => {
      view.preview.onerror = null;
      view.preview.removeAttribute("src");
      void this.source.renderPreview(view.index + 1, this.rotation)
        .then((rendered) => { if (this.views.get(view.index) === view) view.preview.src = rendered; })
        .catch(() => undefined);
    };
    view.preview.onload = () => {
      view.previewState = "shown";
      this.markFirstImage(view.index);
    };
    view.preview.src = url;
  }

  private scheduleSettle(delay = SETTLE_MS) {
    window.clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), delay);
  }

  private get interacting() {
    return this.pointers.size > 0 || this.animation !== null;
  }

  /** Fingers are up and nothing animates: commit the zoom and sharpen what is on screen. */
  private settle() {
    if (this.destroyed || this.interacting) return;
    if (this.committedZoom !== this.camera.zoom) {
      this.committedZoom = this.camera.zoom;
      this.applyCommittedZoom();
      this.renderFrame();
    }
    if (Math.abs(this.lastReportedZoom - this.camera.zoom) > 0.001) {
      this.lastReportedZoom = this.camera.zoom;
      this.options.onZoomChange?.(this.camera.zoom);
    }
    this.generation += 1;
    this.source.setGeneration(this.generation);
    const visible = visiblePages(this.layout, this.camera, this.size, 0);
    const nearby = visiblePages(this.layout, this.camera, this.size, this.size.height * 0.6).filter((index) => !visible.includes(index));
    for (const index of [...visible, ...nearby]) {
      const view = this.views.get(index);
      if (view) this.sharpen(view, visible.includes(index));
    }
    this.prefetchPreviews();
  }

  private maxFullWidth() {
    return Math.round(clamp(Math.min(this.size.width, this.size.height) * this.dpr * 1.6, 720, 1800));
  }

  private sharpen(view: PageView, onScreen: boolean) {
    const generation = this.generation;
    const cssWidth = this.baseWidth(view.index + 1) * this.committedZoom;
    const wanted = renderWidth(cssWidth, this.dpr, Number.POSITIVE_INFINITY);
    const fullWidth = Math.min(wanted, this.maxFullWidth());
    if (view.sharpWidth < fullWidth && view.sharpPending < fullWidth) {
      view.sharpPending = fullWidth;
      this.source.render(view.index + 1, fullWidth, this.rotation, generation)
        .then((url) => this.swapImage(view, "sharp", url, () => { view.sharpWidth = fullWidth; }))
        .catch(() => undefined)
        .finally(() => { if (view.sharpPending === fullWidth) view.sharpPending = 0; });
    }
    // Deep zoom: the whole page at full resolution would not fit in memory,
    // so only the visible part is drawn sharp, on top.
    if (!onScreen || wanted <= fullWidth * 1.05) {
      if (view.detail) { view.detail.remove(); view.detail = null; view.detailKey = ""; view.detailRect = null; }
      return;
    }
    const rect = this.visibleRect(view);
    if (!rect) return;
    if (view.detailRect && view.detailKey.startsWith(`${wanted}:`) && contains(view.detailRect, rect)) return;
    const tile = expandTile(rect);
    const key = `${wanted}:${tile.x},${tile.y},${tile.width},${tile.height}`;
    if (key === view.detailKey) return;
    view.detailKey = key;
    this.source.render(view.index + 1, wanted, this.rotation, generation, tile)
      .then((url) => this.swapImage(view, "detail", url, (image) => {
        view.detailRect = tile;
        Object.assign(image.style, { left: `${tile.x * 100}%`, top: `${tile.y * 100}%`, width: `${tile.width * 100}%`, height: `${tile.height * 100}%` });
      }))
      .catch(() => { if (view.detailKey === key) view.detailKey = ""; });
  }

  /** Part of the page (normalized to the whole, uncropped page) that is on screen. */
  private visibleRect(view: PageView): TileRect | null {
    const slot = this.layout.slots[view.index];
    if (!slot) return null;
    const keep = Math.max(0.4, 1 - 2 * this.crop);
    const fullWidth = slot.width / keep;
    const fullHeight = slot.height / keep;
    const pageLeft = slot.x - this.crop * fullWidth;
    const pageTop = slot.y - this.crop * fullHeight;
    const z = this.camera.zoom;
    const left = (-this.camera.tx / z - pageLeft) / fullWidth;
    const top = (-this.camera.ty / z - pageTop) / fullHeight;
    const right = ((this.size.width - this.camera.tx) / z - pageLeft) / fullWidth;
    const bottom = ((this.size.height - this.camera.ty) / z - pageTop) / fullHeight;
    const x = clamp(left, 0, 1);
    const y = clamp(top, 0, 1);
    const width = clamp(right, 0, 1) - x;
    const height = clamp(bottom, 0, 1) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  }

  private swapImage(view: PageView, kind: "sharp" | "detail", url: string, ready: (image: HTMLImageElement) => void) {
    if (this.views.get(view.index) !== view) return;
    const image = new Image();
    image.className = kind === "sharp" ? "lyceum-pdf-img" : "lyceum-pdf-img lyceum-pdf-img--detail";
    image.alt = "";
    image.draggable = false;
    image.decoding = "async";
    image.src = url;
    const insert = () => {
      if (this.views.get(view.index) !== view) return;
      ready(image);
      const previous = kind === "sharp" ? view.sharp : view.detail;
      if (kind === "sharp") {
        // The sharp image sits above the preview, below any detail tile and the text layer.
        view.page.insertBefore(image, view.detail || view.layers);
        view.sharp = image;
      } else {
        view.page.insertBefore(image, view.layers);
        view.detail = image;
      }
      previous?.remove();
      this.markFirstImage(view.index);
    };
    image.decode().then(insert, insert);
  }

  private markFirstImage(index: number) {
    if (this.firstImageShown || index !== this.lastPage) return;
    this.firstImageShown = true;
    this.options.onFirstImage?.();
  }

  /** While idle, stored previews are made for the pages just ahead, so fast scrolling never shows white. */
  private prefetchTimer = 0;
  private prefetchPreviews() {
    if (this.source.kind !== "native") return;
    window.clearTimeout(this.prefetchTimer);
    const current = this.currentPage;
    const pages: number[] = [];
    for (let distance = 1; distance <= 12; distance += 1) {
      if (current + distance <= this.pageCount) pages.push(current + distance);
      if (distance <= 4 && current - distance >= 1) pages.push(current - distance);
    }
    let cursor = 0;
    const next = () => {
      if (this.destroyed || cursor >= pages.length) return;
      if (this.interacting) { this.prefetchTimer = window.setTimeout(next, 400); return; }
      const page = pages[cursor++];
      void this.source.renderPreview(page, this.rotation).catch(() => undefined).finally(() => {
        this.prefetchTimer = window.setTimeout(next, 30);
      });
    };
    this.prefetchTimer = window.setTimeout(next, 250);
  }

  // ----------------------------------------------------------------- gestures

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if ((event.target as Element | null)?.closest?.("a, button, input, textarea, select")) return;
    this.stopAnimation();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { this.viewport.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    this.beginGesture();
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer || !this.gesture) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    const gesture = this.gesture;
    if (gesture.kind === "pinch") {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const mid = this.local((a.x + b.x) / 2, (a.y + b.y) / 2);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      this.camera = clampCamera(pinchFrame(gesture.start, gesture.mid!, gesture.distance!, mid, distance), this.layout, this.size);
      this.requestFrame();
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.moved) {
      if (Math.hypot(dx, dy) < TAP_SLOP) return;
      // Start from where the finger is now, so the page doesn't jump by the slop.
      gesture.moved = true;
      gesture.startX = event.clientX;
      gesture.startY = event.clientY;
      gesture.start = this.camera;
      this.samples = [];
      this.options.onGestureStart?.();
      return;
    }
    this.camera = clampCamera({ zoom: gesture.start.zoom, tx: gesture.start.tx + dx, ty: gesture.start.ty + dy }, this.layout, this.size);
    this.track(event.clientX, event.clientY);
    this.requestFrame();
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return;
    this.pointers.delete(event.pointerId);
    const gesture = this.gesture;
    if (this.pointers.size > 0) {
      // One finger of a pinch lifted: carry on as a pan from where the other is.
      this.beginGesture(true);
      return;
    }
    this.gesture = null;
    if (gesture?.kind === "pan" && gesture.moved) this.release(event.clientX, event.clientY);
    else if (gesture?.kind === "pinch" && this.mode === "paged" && this.camera.zoom <= 1.05) this.snapToPage(0);
    else this.scheduleSettle();
  };

  private beginGesture(continuing = false) {
    const points = [...this.pointers.values()];
    if (points.length >= 2) {
      const [a, b] = points;
      this.gesture = {
        kind: "pinch",
        start: this.camera,
        startX: 0,
        startY: 0,
        moved: true,
        mid: this.local((a.x + b.x) / 2, (a.y + b.y) / 2),
        distance: Math.hypot(a.x - b.x, a.y - b.y),
      };
      this.options.onGestureStart?.();
      return;
    }
    const [point] = points;
    if (!point) return;
    this.gesture = { kind: "pan", start: this.camera, startX: point.x, startY: point.y, moved: continuing };
    this.samples = [];
    this.track(point.x, point.y);
  }

  private local(x: number, y: number) {
    const rect = this.viewport.getBoundingClientRect();
    return { x: x - rect.left, y: y - rect.top };
  }

  private track(x: number, y: number) {
    const t = performance.now();
    this.samples.push({ t, x, y });
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift();
  }

  private velocity() {
    const samples = this.samples;
    if (samples.length < 2) return { vx: 0, vy: 0 };
    const first = samples[0];
    const last = samples[samples.length - 1];
    const dt = Math.max(1, last.t - first.t);
    if (performance.now() - last.t > 80) return { vx: 0, vy: 0 };
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }

  private release(x: number, y: number) {
    this.track(x, y);
    const { vx, vy } = this.velocity();
    if (this.mode === "paged" && this.camera.zoom <= 1.05) {
      this.snapToPage(vx);
      return;
    }
    if (Math.hypot(vx, vy) < 0.15) {
      this.scheduleSettle();
      return;
    }
    this.fling(vx, vy);
  }

  private fling(vx: number, vy: number) {
    let velocityX = vx;
    let velocityY = vy;
    let last = performance.now();
    let handle = 0;
    const step = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const decay = Math.exp(-dt / FLING_TIME_CONSTANT);
      const next = clampCamera({ zoom: this.camera.zoom, tx: this.camera.tx + velocityX * dt, ty: this.camera.ty + velocityY * dt }, this.layout, this.size);
      if (Math.abs(next.tx - (this.camera.tx + velocityX * dt)) > 0.5) velocityX = 0;
      if (Math.abs(next.ty - (this.camera.ty + velocityY * dt)) > 0.5) velocityY = 0;
      this.camera = next;
      velocityX *= decay;
      velocityY *= decay;
      this.renderFrame();
      if (Math.hypot(velocityX, velocityY) < 0.02) {
        this.animation = null;
        this.scheduleSettle();
        return;
      }
      handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    this.animation = { cancel: () => cancelAnimationFrame(handle) };
  }

  private snapToPage(vx: number) {
    const cell = this.layout.width / Math.max(1, this.layout.slots.length);
    const position = -this.camera.tx / (cell * this.camera.zoom);
    let index = Math.round(position);
    if (vx < -0.25) index = Math.ceil(position);
    else if (vx > 0.25) index = Math.floor(position);
    const target = cameraForPage(this.layout, { ...this.camera, zoom: 1 }, this.size, clamp(index, 0, this.layout.slots.length - 1));
    this.animateTo(target, 220);
  }

  private animateTo(target: Camera, duration: number) {
    this.stopAnimation();
    const from = this.camera;
    const started = performance.now();
    let handle = 0;
    const step = (now: number) => {
      const t = clamp((now - started) / duration, 0, 1);
      const eased = 1 - (1 - t) ** 3;
      this.camera = {
        zoom: from.zoom + (target.zoom - from.zoom) * eased,
        tx: from.tx + (target.tx - from.tx) * eased,
        ty: from.ty + (target.ty - from.ty) * eased,
      };
      this.renderFrame();
      if (t >= 1) {
        this.camera = target;
        this.animation = null;
        this.scheduleSettle(0);
        return;
      }
      handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    this.animation = { cancel: () => cancelAnimationFrame(handle) };
  }

  private stopAnimation() {
    if (!this.animation) return;
    this.animation.cancel();
    this.animation = null;
  }

  private readonly onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.stopAnimation();
    if (event.ctrlKey) {
      const focus = this.local(event.clientX, event.clientY);
      this.camera = clampCamera(zoomAround(this.camera, this.camera.zoom * Math.exp(-event.deltaY / 300), focus), this.layout, this.size);
    } else {
      this.camera = clampCamera({ ...this.camera, tx: this.camera.tx - event.deltaX, ty: this.camera.ty - event.deltaY }, this.layout, this.size);
    }
    this.requestFrame();
    this.scheduleSettle(140);
  };
}

function contains(outer: TileRect, inner: TileRect) {
  return inner.x >= outer.x - 0.001 && inner.y >= outer.y - 0.001
    && inner.x + inner.width <= outer.x + outer.width + 0.001
    && inner.y + inner.height <= outer.y + outer.height + 0.001;
}

/** Grows the visible part a little (small pans stay sharp) and snaps it to a grid (cache hits). */
export function expandTile(rect: TileRect): TileRect {
  const grid = 64;
  const marginX = rect.width * 0.2;
  const marginY = rect.height * 0.2;
  const x = Math.floor(clamp(rect.x - marginX, 0, 1) * grid) / grid;
  const y = Math.floor(clamp(rect.y - marginY, 0, 1) * grid) / grid;
  const right = Math.ceil(clamp(rect.x + rect.width + marginX, 0, 1) * grid) / grid;
  const bottom = Math.ceil(clamp(rect.y + rect.height + marginY, 0, 1) * grid) / grid;
  return { x, y, width: right - x, height: bottom - y };
}
