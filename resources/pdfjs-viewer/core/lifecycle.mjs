// App lifecycle: options that must exist before PDF.js initializes, plus a
// small guard that runs our overlay once the viewer is reachable.
export function configureBeforeRun() {
  const options = globalThis.PDFViewerApplicationOptions;
  if (!options) {
    return;
  }

  options.set("disablePreferences", true);
  options.set("disableHistory", true);
  options.set("historyUpdateUrl", false);
  // Lyceum owns the persisted position. PDF.js must not restore a competing
  // ViewHistory position after the user or Lyceum navigates.
  options.set("viewOnLoad", 1); // ViewOnLoad.INITIAL in PDF.js 4.10.
  // The viewer speaks Lyceum's interface language, not the OS one.
  const lang = new URLSearchParams(window.location.search).get("lang");
  if (lang && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang)) options.set("localeProperties", { lang });
}

export function onViewerBooted(callback) {
  const app = globalThis.PDFViewerApplication ?? null;
  // PDF.js resolves initializedPromise with no value, so hand the app object
  // to the callback explicitly. Callers in this overlay rely on receiving it
  // (eventBus wiring, reset of per-document state like the zoom accumulators).
  app?.initializedPromise?.then(() => callback(app)).catch(() => {});
}