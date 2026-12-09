/** Flags that choose the Chromium engine used for PDF output. */
import { PDF_ENGINE_CHOICES } from "../../lib/lyceum/render/selectRenderer";
import type { OptionSpec } from "../framework/types";

const GROUP = "PDF engine";

export const ENGINE_OPTION_SPECS: OptionSpec[] = [
  {
    name: "pdf-engine", type: "enum", choices: PDF_ENGINE_CHOICES, group: GROUP, defaultText: "auto",
    description: "Chromium used to paginate PDF output: the Lyceum/Electron runtime, a system Chrome/Chromium, or auto (Electron first).",
  },
  { name: "chrome-path", type: "string", group: GROUP, valueName: "PATH", complete: "file", description: "Chrome, Chromium, Edge or Brave executable for --pdf-engine chromium." },
  { name: "electron-path", type: "string", group: GROUP, valueName: "PATH", complete: "file", description: "Lyceum or Electron executable for --pdf-engine electron." },
  { name: "allow-network", type: "boolean", group: GROUP, description: "Let the page load remote resources while printing (blocked by default)." },
];
