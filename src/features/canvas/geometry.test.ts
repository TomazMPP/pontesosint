import { describe, expect, it } from "vitest";
import { edgeLine } from "./geometry";

const left = { x: 0, y: 0, w: 200, h: 56 };
const right = { x: 400, y: 0, w: 200, h: 56 };

describe("edgeLine", () => {
  it("runs from border to border", () => {
    const line = edgeLine(left, right);
    expect(line.from).toEqual({ x: 204, y: 28 });
    expect(line.to).toEqual({ x: 396, y: 28 });
    expect(line.middle).toEqual({ x: 300, y: 28 });
    expect(line.angle).toBe(0);
  });

  it("leaves through the top or bottom when the other node is above or below", () => {
    const line = edgeLine(left, { ...left, y: 300 });
    expect(line.from).toEqual({ x: 100, y: 60 });
    expect(line.to).toEqual({ x: 100, y: 296 });
    expect(line.angle).toBe(90);
  });

  it("reaches the dots instead of the cards when the zoom is far out", () => {
    const line = edgeLine({ ...left, dot: true }, { ...right, dot: true });
    expect(line.from).toEqual({ x: 124, y: 28 });
    expect(line.to).toEqual({ x: 476, y: 28 });
  });

  it("bends to the side and arrives from there", () => {
    const line = edgeLine(left, right, 40);
    expect(line.middle.y).toBeGreaterThan(28);
    expect(line.path).toContain("Q");
    expect(line.angle).toBeLessThan(0);
  });

  it("does not divide by zero when one node is on top of the other", () => {
    const line = edgeLine(left, left);
    expect(line.from).toEqual({ x: 100, y: 28 });
    expect(Number.isNaN(line.angle)).toBe(false);
  });
});
