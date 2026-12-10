import { describe, expect, it } from "vitest";
import { createTapSequencer } from "../../mobile/reader/tapSequence";

function setup() {
  let clock = 0;
  const log: string[] = [];
  const sequencer = createTapSequencer({
    onSingle: () => log.push("single"),
    onDouble: () => log.push("double"),
    now: () => clock,
  });
  return { sequencer, log, advance: (ms: number) => { clock += ms; } };
}

describe("tap sequencing", () => {
  it("acts on the first tap at once, without waiting for a second", () => {
    const { sequencer, log } = setup();
    expect(sequencer.tap(100, 100)).toBe("single");
    expect(log).toEqual(["single"]);
  });

  it("turns a quick second tap at the same spot into a double tap", () => {
    const { sequencer, log, advance } = setup();
    sequencer.tap(100, 100);
    advance(180);
    expect(sequencer.tap(110, 104)).toBe("double");
    expect(log).toEqual(["single", "double"]);
  });

  it("keeps slow or distant taps single", () => {
    const { sequencer, log, advance } = setup();
    sequencer.tap(100, 100);
    advance(400);
    sequencer.tap(100, 100);
    advance(100);
    sequencer.tap(300, 100);
    expect(log).toEqual(["single", "single", "single"]);
  });

  it("starts over after a double tap or a reset", () => {
    const { sequencer, log, advance } = setup();
    sequencer.tap(0, 0); advance(50); sequencer.tap(0, 0); advance(50);
    expect(sequencer.tap(0, 0)).toBe("single");
    sequencer.reset(); advance(50);
    expect(sequencer.tap(0, 0)).toBe("single");
    expect(log).toEqual(["single", "double", "single", "single"]);
  });
});
