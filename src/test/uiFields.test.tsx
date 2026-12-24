import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberField } from "../components/ui/NumberField";
import { hexToHsv, hsvToHex } from "../lib/hsv";
import { outlinePaths } from "../../resources/pdfjs-viewer/features/annotations/ring.mjs";

function Field({ step = 1 }: { step?: number }) {
  const [value, setValue] = useState(5);
  return <><NumberField label="Copies" min={1} max={20} step={step} value={value} onChange={setValue} /><output>{value}</output></>;
}
const shown = () => document.querySelector("output")!.textContent;

describe("NumberField", () => {
  it("keeps what is typed within the limits, on Enter", () => {
    render(<Field />);
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "99x" } });
    expect(shown()).toBe("5");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(shown()).toBe("20");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(shown()).toBe("20");
  });

  it("steps with arrows and buttons, and takes a comma", () => {
    render(<Field step={0.05} />);
    const input = screen.getByRole("spinbutton");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(shown()).toBe("5.05");
    fireEvent.click(screen.getAllByRole("button")[0]!);
    expect(shown()).toBe("5");
    fireEvent.change(input, { target: { value: "1,25" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(shown()).toBe("1.25");
  });
});

it("turns colours into hue, saturation and value and back", () => {
  for (const color of ["#e8e0d0", "#000000", "#ffffff", "#1d1d20", "#ff0080"]) expect(hsvToHex(hexToHsv(color))).toBe(color);
});

it("draws one line around a passage of several lines", () => {
  const boxes = [
    { left: 50, right: 100, top: 0, bottom: 10 },
    { left: 0, right: 60, top: 14, bottom: 24 },
    { left: 60, right: 100, top: 14, bottom: 24 },
    { left: 0, right: 70, top: 28, bottom: 38 },
  ];
  expect(outlinePaths(boxes, 0)).toEqual(["M50 0H100V12H100V26H70V38H0V26H0V12H50Z"]);
  // The next column is another shape.
  expect(outlinePaths([...boxes, { left: 200, right: 260, top: 0, bottom: 10 }], 0)).toHaveLength(2);
});
