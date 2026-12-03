import { describe, expect, it } from "vitest";
import { framing, REPORT_SIDE } from "./export-image";

describe("the frame of a picture", () => {
  it("keeps a small canvas at its size, with a margin around it", () => {
    const frame = framing({ x: 100, y: 50, width: 300, height: 200 }, REPORT_SIDE);
    expect(frame).toMatchObject({ width: 380, height: 280, viewport: { zoom: 1 } });
    // The corner of the canvas lands on the margin.
    expect(frame.viewport.x + 100 * frame.viewport.zoom).toBeCloseTo(40);
    expect(frame.viewport.y + 50 * frame.viewport.zoom).toBeCloseTo(40);
  });

  it("scales a large canvas down to the longest side it may have", () => {
    const frame = framing({ x: -2000, y: 0, width: 6000, height: 1500 }, REPORT_SIDE);
    expect(Math.max(frame.width, frame.height)).toBeLessThanOrEqual(REPORT_SIDE);
    expect(frame.width).toBe(REPORT_SIDE);
    expect(frame.viewport.zoom).toBeCloseTo((REPORT_SIDE - 80) / 6000);
    const right = frame.viewport.x + (-2000 + 6000) * frame.viewport.zoom;
    expect(right).toBeLessThanOrEqual(frame.width - 40 + 1);
  });

  it("refuses a canvas with nothing shown, which has no size to frame", () => {
    // Every card hidden by a filter or a closed group: the bounds are empty.
    for (const bounds of [
      { x: 0, y: 0, width: 0, height: 0 },
      { x: 10, y: 10, width: 200, height: 0 },
    ]) {
      expect(() => framing(bounds, REPORT_SIDE)).toThrow("Nenhum item está visível no canvas");
    }
  });
});
