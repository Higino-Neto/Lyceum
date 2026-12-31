import { describe, expect, it } from "vitest";
import { cloneThroughPort } from "../lib/lyceum/pdf/node16Globals";

describe("structured clone for Node.js 16", () => {
  it("keeps the exact bytes of a view, alone in its buffer", () => {
    const view = new Uint8Array([9, 1, 2, 3, 9]).slice(1, 4);
    const copy = cloneThroughPort({ data: view });
    expect([...copy.data]).toEqual([1, 2, 3]);
    expect([...new Uint8Array(copy.data.buffer)]).toEqual([1, 2, 3]);
    expect(copy.data).not.toBe(view);
  });

  it("takes the buffers it is told to transfer", () => {
    const data = new Uint8Array([1, 2, 3]);
    expect([...cloneThroughPort(data, { transfer: [data.buffer] })]).toEqual([1, 2, 3]);
    expect(data.byteLength).toBe(0);
  });

  it("refuses what cannot be cloned", () => {
    expect(() => cloneThroughPort({ run: () => 1 })).toThrow();
  });
});
