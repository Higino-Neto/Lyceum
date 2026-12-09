/**
 * Progress on stderr: a single updating line on a terminal, plain lines
 * (one per step change) when stderr is redirected. Silent with --quiet/--json.
 */
import type { CliIO } from "./types";

export interface ProgressReporter {
  update(fraction: number, message: string): void;
  done(): void;
}

export function createProgressReporter(io: CliIO, enabled: boolean): ProgressReporter {
  if (!enabled) return { update: () => undefined, done: () => undefined };
  let lastMessage = "";
  let lastPercent = -1;
  let wroteLine = false;
  return {
    update(fraction, message) {
      const percent = Math.max(0, Math.min(100, Math.round(fraction * 100)));
      const text = message.replace(/\s+/g, " ").trim();
      if (io.stderrIsTTY) {
        if (percent === lastPercent && text === lastMessage) return;
        const line = `${String(percent).padStart(3)}% ${text}`.slice(0, 100);
        io.stderr(`\r\x1b[2K${line}`);
        wroteLine = true;
      } else if (text !== lastMessage) {
        io.stderr(`${String(percent).padStart(3)}% ${text}\n`);
      }
      lastPercent = percent;
      lastMessage = text;
    },
    done() {
      if (io.stderrIsTTY && wroteLine) io.stderr("\r\x1b[2K");
    },
  };
}
