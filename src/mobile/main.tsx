import { registerCapacitorPlatform } from "../platform/capacitor/register";
import { ReaderDataProvider } from "./ReaderData";
import { MobileConfirmProvider } from "./MobileConfirmDialog";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../theme/boot";
import "../index.css";
import "./mobile.css";
import NewAppNotice from "./NewAppNotice";
import MobileApp from "./MobileApp";
import MobileErrorBoundary from "./MobileErrorBoundary";
import { initializeMobileUpdater } from "./mobileUpdater";
import { i18nReady } from "../i18n";
import { installToastGuard } from "./toastGuard";

registerCapacitorPlatform();
installToastGuard();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => navigator.onLine !== false && failureCount < 2 && !(error instanceof Error && /auth|jwt|permission|not configured/i.test(error.message)),
      refetchOnWindowFocus: false,
      staleTime: 1000 * 30,
      networkMode: "online",
    },
    mutations: { networkMode: "online" },
  },
});

// Wait for the UI language chunk so the first paint is in the user's language.
void i18nReady.then(() => ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MobileErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <MobileConfirmProvider><ReaderDataProvider><MobileApp /><NewAppNotice /></ReaderDataProvider></MobileConfirmProvider>
      </QueryClientProvider>
    </MobileErrorBoundary>
  </React.StrictMode>,
));

requestAnimationFrame(() => {
  void initializeMobileUpdater();
});
