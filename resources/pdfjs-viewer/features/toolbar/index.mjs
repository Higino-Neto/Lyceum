// What is left of PDF.js's chrome. The host draws the reader bar and the chapter
// panel, so the native sidebar must never open; its key (F4) toggles ours.
import { EVT_READY, EVT_TOGGLE_CHAPTERS } from "../../lyceum-core.mjs";

// PDF.js SidebarView.NONE (module-scoped in the viewer; never imported here).
const SIDEBAR_VIEW_NONE = 0;

export function installToolbarFeature({ bus, facade, title = "" }) {
  function closeNativeSidebar(app) {
    const sidebar = app?.pdfSidebar;
    if (sidebar?.isOpen && typeof sidebar.close === "function") {
      sidebar.close();
    }

    document.getElementById("outerContainer")?.classList.remove("sidebarMoving", "sidebarOpen");
  }

  // Lyceum owns the chapter panel, so the native PDF.js sidebar must never
  // open: PDF.js auto-opens it through setInitialView/preferences and through
  // page-mode hashes (switchView with forceOpen), so both are neutralized.
  function neutralizeNativeSidebar(app) {
    const sidebar = app?.pdfSidebar;
    if (!sidebar || app.__lyceumSidebarNeutralized) {
      return;
    }
    app.__lyceumSidebarNeutralized = true;

    const closeAndStayClosed = () => {
      closeNativeSidebar(app);
      if (typeof sidebar.switchView === "function" && sidebar.active !== SIDEBAR_VIEW_NONE) {
        try {
          sidebar.switchView(SIDEBAR_VIEW_NONE);
        } catch {
          // Best-effort: the overlay must never break during viewer lifecycle.
        }
      }
    };

    const originalSwitchView = sidebar.switchView.bind(sidebar);
    sidebar.switchView = function (view, forceOpen = false, ...rest) {
      if (forceOpen === true) {
        return originalSwitchView(SIDEBAR_VIEW_NONE);
      }
      return originalSwitchView(view, false, ...rest);
    };

    if (typeof sidebar.setInitialView === "function") {
      const originalSetInitialView = sidebar.setInitialView.bind(sidebar);
      sidebar.setInitialView = function (view = SIDEBAR_VIEW_NONE) {
        if (view === SIDEBAR_VIEW_NONE) {
          return originalSetInitialView(view);
        }
        closeAndStayClosed();
        return undefined;
      };
    }

    closeAndStayClosed();
    app.eventBus?.on?.("documentloaded", closeAndStayClosed);
    app.eventBus?.on?.("pagesinit", closeAndStayClosed);
  }

  function wrapNativeSidebarToggle(app) {
    const sidebar = app?.pdfSidebar;
    if (!sidebar || typeof sidebar.toggle !== "function" || sidebar.__lyceumToggleWrapped) {
      return;
    }

    sidebar.__lyceumToggleWrapped = true;
    sidebar.toggle = function () {
      closeNativeSidebar(app);
      bus.emit(EVT_TOGGLE_CHAPTERS);
    };
  }

  try {
    bus.emit(EVT_READY);
  } catch {
    // Ignore: Lyceum also syncs state from the iframe load handler.
  }
  facade.applyLyceumTitle(title);

  return {
    onAppReady(app) {
      wrapNativeSidebarToggle(app);
      neutralizeNativeSidebar(app);
      closeNativeSidebar(app);
      app.eventBus?.on?.("documentloaded", () => facade.applyLyceumTitle(title));
    },
  };
}
