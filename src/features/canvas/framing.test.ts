import { describe, expect, it } from "vitest";
import { placed, placesOf } from "./framing";

const measured = { width: 200, height: 56 };

/** A node as React Flow's store holds it: relative position, and the absolute one. */
const stored = (x: number, y: number, over: { abs?: { x: number; y: number }; measured?: object; hidden?: boolean } = {}) => ({
  position: { x, y },
  measured: over.measured ?? measured,
  hidden: over.hidden,
  internals: { positionAbsolute: over.abs ?? { x, y } },
});

describe("placesOf", () => {
  it("takes the places from the data, in the order asked, without the ones that are gone", () => {
    const nodes = [
      { id: "a", parent_id: null, x: 10, y: 20 },
      { id: "b", parent_id: null, x: 30, y: 40 },
    ];
    expect(placesOf(nodes, ["b", "gone", "a"])).toEqual([
      { id: "b", x: 30, y: 40 },
      { id: "a", x: 10, y: 20 },
    ]);
  });

  it("places a node in a group where it is on the canvas", () => {
    const nodes = [
      { id: "g", parent_id: null, x: 500, y: 100 },
      { id: "c", parent_id: "g", x: 24, y: 44 },
    ];
    expect(placesOf(nodes, ["c", "g"])).toEqual([
      { id: "c", x: 524, y: 144 },
      { id: "g", x: 500, y: 100 },
    ]);
  });
});

describe("placed", () => {
  const places = [
    { id: "a", x: 10, y: 20 },
    { id: "b", x: 300, y: 40 },
  ];

  it("holds when every node is in React Flow, at its place and measured", () => {
    const lookup = new Map([
      ["a", stored(10, 20)],
      ["b", stored(300.2, 40)],
    ]);
    expect(placed(places, lookup)).toBe(true);
  });

  it("waits for a node that is not in React Flow yet", () => {
    const lookup = new Map([["a", stored(10, 20)]]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("waits for a node that is still at its old place", () => {
    const lookup = new Map([
      ["a", stored(10, 20)],
      ["b", stored(0, 0)],
    ]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("waits for a node that has no size yet", () => {
    const lookup = new Map([
      ["a", stored(10, 20)],
      ["b", stored(300, 40, { measured: {} })],
    ]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("waits for a node whose group moved, though its place in the group is the same", () => {
    // The layout moved the group from (0, 0) to (500, 100); the child kept (24, 44) in it.
    const data = [
      { id: "g", parent_id: null, x: 500, y: 100 },
      { id: "c", parent_id: "g", x: 24, y: 44 },
    ];
    const before = new Map([["c", stored(24, 44, { abs: { x: 24, y: 44 } })]]);
    const after = new Map([["c", stored(24, 44, { abs: { x: 524, y: 144 } })]]);
    expect(placed(placesOf(data, ["c"]), before)).toBe(false);
    expect(placed(placesOf(data, ["c"]), after)).toBe(true);
  });

  it("does not wait for a hidden node, which is never measured and never framed", () => {
    // In a collapsed group, or out by the filters.
    const lookup = new Map([
      ["a", stored(10, 20)],
      ["b", stored(0, 0, { measured: {}, hidden: true })],
    ]);
    expect(placed(places, lookup)).toBe(true);
  });

  it("does not hold for nothing", () => {
    expect(placed([], new Map())).toBe(false);
  });
});
