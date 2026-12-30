import type { DragEvent } from "react";

/** The browser also says a drag left when it only went over something inside. */
export function dragLeft(event: DragEvent): boolean {
  return !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget));
}
