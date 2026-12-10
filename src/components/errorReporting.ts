// Renderer error reporting to the main-process log. Kept apart from
// ErrorBoundary.tsx so that module only exports components (Fast Refresh).

interface DiagnosticsApi {
  reportRendererError?: (input: { message: string; stack?: string | null; componentStack?: string | null; source?: string | null; route?: string | null }) => Promise<unknown>;
  openLogs?: () => Promise<{ success: boolean; error?: string }>;
}

export function diagnostics(): DiagnosticsApi {
  return (typeof window !== "undefined" ? (window.api as unknown as DiagnosticsApi) : undefined) || {};
}

/** Sends a renderer error to the main-process log (best effort). */
export function reportRendererError(error: unknown, extra: { componentStack?: string | null; source?: string } = {}) {
  const asError = error instanceof Error ? error : new Error(typeof error === "string" ? error : JSON.stringify(error));
  try {
    void diagnostics().reportRendererError?.({
      message: asError.message || asError.name || "Erro",
      stack: asError.stack || null,
      componentStack: extra.componentStack || null,
      source: extra.source || null,
      route: typeof window !== "undefined" ? window.location.hash || window.location.pathname : null,
    })?.catch?.(() => undefined);
  } catch {
    // Reporting must never throw from an error handler.
  }
}

let globalHandlersInstalled = false;

/** Logs errors that escape React (event handlers, async code). */
export function installGlobalErrorReporting() {
  if (globalHandlersInstalled || typeof window === "undefined") return;
  globalHandlersInstalled = true;
  window.addEventListener("error", (event) => reportRendererError(event.error || event.message, { source: "window.onerror" }));
  window.addEventListener("unhandledrejection", (event) => reportRendererError(event.reason, { source: "unhandledrejection" }));
}
