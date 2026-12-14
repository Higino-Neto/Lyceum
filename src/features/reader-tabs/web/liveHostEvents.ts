import type { LiveBridgeMessage, LiveScrollTarget } from "./liveSelectionBridge";

/** IPC channel on which a window hears about the live pages it embeds. */
export const WEB_LIVE_EVENT_CHANNEL = "web-live:event";

/** What the main process reports about a live page to the window embedding it. */
export type WebLiveHostEvent =
  | LiveBridgeMessage
  | { type: "open-url"; url: string; background: boolean }
  | { type: "zoom"; action: "in" | "out" | "reset" }
  | { type: "pdf"; document: { fileHash: string; title: string; filePath: string; fileType: "pdf" } }
  | { type: "download-blocked"; fileName: string }
  | { type: "download-failed" };

/** What a window may ask of the live page it embeds. */
export type WebLiveCommand =
  | { type: "restore"; target: LiveScrollTarget }
  | { type: "clear-selection" }
  | { type: "goto-heading"; index: number; label: string };
