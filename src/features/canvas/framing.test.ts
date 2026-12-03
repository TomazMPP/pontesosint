import { describe, expect, it } from "vitest";
import { placed, placesOf } from "./framing";

const measured = { width: 200, height: 56 };

describe("placesOf", () => {
  it("takes the places from the data, in the order asked, without the ones that are gone", () => {
    const nodes = [
      { id: "a", x: 10, y: 20 },
      { id: "b", x: 30, y: 40 },
    ];
    expect(placesOf(nodes, ["b", "gone", "a"])).toEqual([
      { id: "b", x: 30, y: 40 },
      { id: "a", x: 10, y: 20 },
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
      ["a", { position: { x: 10, y: 20 }, measured }],
      ["b", { position: { x: 300.2, y: 40 }, measured }],
    ]);
    expect(placed(places, lookup)).toBe(true);
  });

  it("waits for a node that is not in React Flow yet", () => {
    const lookup = new Map([["a", { position: { x: 10, y: 20 }, measured }]]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("waits for a node that is still at its old place", () => {
    const lookup = new Map([
      ["a", { position: { x: 10, y: 20 }, measured }],
      ["b", { position: { x: 0, y: 0 }, measured }],
    ]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("waits for a node that has no size yet", () => {
    const lookup = new Map([
      ["a", { position: { x: 10, y: 20 }, measured }],
      ["b", { position: { x: 300, y: 40 }, measured: {} }],
    ]);
    expect(placed(places, lookup)).toBe(false);
  });

  it("does not hold for nothing", () => {
    expect(placed([], new Map())).toBe(false);
  });
});
