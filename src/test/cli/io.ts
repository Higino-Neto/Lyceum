import type { CliIO } from "../../cli/framework/types";

export interface CapturedIO extends CliIO {
  out: () => string;
  err: () => string;
}

export function captureIO(overrides: Partial<CliIO> = {}): CapturedIO {
  let out = "";
  let err = "";
  return {
    stdout: (text) => { out += text; },
    stderr: (text) => { err += text; },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    env: {},
    cwd: process.cwd(),
    ...overrides,
    out: () => out,
    err: () => err,
  };
}
