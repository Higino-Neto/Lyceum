import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App.tsx";
import "./index.css";
import { HashRouter, BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppSettingsProvider, useAppSettings } from "./contexts/AppSettingsContext.tsx";
import { i18nReady } from "./i18n/index.ts";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import { installGlobalErrorReporting } from "./components/errorReporting";
import { markPerf } from "./lib/perfMarks";

installGlobalErrorReporting();

const isDev = import.meta.env.DEV;

const Router = isDev ? BrowserRouter : HashRouter;

const queryClient = new QueryClient();

function Root() {
  const { effectiveReducedEffects } = useAppSettings();
  return (
    <MotionConfig reducedMotion={effectiveReducedEffects ? "always" : "never"}>
      <Router>
        <App />
      </Router>
    </MotionConfig>
  );
}

function FirstRenderMark() {
  React.useEffect(() => {
    requestAnimationFrame(() => markPerf("lyceum:first-render"));
  }, []);
  return null;
}

// Wait for the UI language chunk (a few ms, it is a local file) so the first
// paint is already in the user's language.
void i18nReady.then(() => ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary variant="app">
      <QueryClientProvider client={queryClient}>
        <AppSettingsProvider>
          <Root />
          <FirstRenderMark />
        </AppSettingsProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
));

// // Use contextBridge
// window.ipcRenderer.on("main-process-message", (_event, message) => {
//   console.log(message);
// });
