import { describe, expect, it } from "vitest";
import { elkLayout } from "@/lib/elk";
import type { LayoutAlgorithm } from "./canvas";
import { freeSpot, layoutCanvas, layoutGraphs, ring, type LayoutInput, type LayoutMove, type LayoutNode } from "./canvas-layout";

function node(id: string, x: number, y: number, extra: Partial<LayoutNode> = {}): LayoutNode {
  return { id, kind: "entity", parent_id: null, x, y, w: null, h: null, pinned: false, ...extra };
}

function input(nodes: LayoutNode[], edges: [string, string][], extra: Partial<LayoutInput> = {}): LayoutInput {
  return {
    algorithm: "stress",
    scope: { kind: "unpinned" },
    nodes,
    edges: edges.map(([from, to]) => ({ from, to })),
    ...extra,
  };
}

/** Every node at the same place, which is what a layout has to fix. */
const pile = (...ids: string[]) => ids.map((id) => node(id, 0, 0));

const movedIds = (moves: LayoutMove[]) => moves.map((m) => m.id).sort();

describe("layout input", () => {
  it("sends only the moving nodes when nothing is pinned", () => {
    const [graph] = layoutGraphs(input(pile("a", "b", "c"), [["a", "b"]]));
    expect(graph!.children!.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(graph!.edges).toEqual([{ id: "e0", sources: ["a"], targets: ["b"] }]);
    expect(graph!.children![0]).toMatchObject({ width: 200, height: 56 });
  });

  it("runs each component with a pinned node apart and marks it fixed", () => {
    const nodes = [node("a", 10, 20, { pinned: true }), ...pile("b", "c", "d")];
    const graphs = layoutGraphs(input(nodes, [["a", "b"], ["c", "d"]]));
    expect(graphs.map((g) => g.children!.map((c) => c.id))).toEqual([["b", "a"], ["c", "d"]]);
    const pinned = graphs[0]!.children!.find((c) => c.id === "a")!;
    expect(pinned.layoutOptions).toEqual({ "org.eclipse.elk.stress.fixed": "true" });
  });

  it("merges parallel edges and drops edges to nodes that are not there", () => {
    const [graph] = layoutGraphs(input(pile("a", "b"), [["a", "b"], ["b", "a"], ["a", "gone"], ["a", "a"]]));
    expect(graph!.edges).toHaveLength(1);
  });

  it("stands a group in for its children", () => {
    const nodes = [
      node("g", 0, 0, { kind: "group", w: 320, h: 200 }),
      node("a", 24, 44, { parent_id: "g" }),
      node("b", 600, 0),
    ];
    const [graph] = layoutGraphs(input(nodes, [["a", "b"]]));
    expect(graph!.children!.map((c) => c.id)).toEqual(["g", "b"]);
    expect(graph!.edges![0]).toMatchObject({ sources: ["g"], targets: ["b"] });
  });

  it("does not move a group that holds a pinned node", () => {
    const nodes = [
      node("g", 0, 0, { kind: "group" }),
      node("a", 24, 44, { parent_id: "g", pinned: true }),
      node("b", 600, 0),
    ];
    const [graph] = layoutGraphs(input(nodes, []));
    expect(graph!.children!.map((c) => c.id)).toEqual(["b"]);
  });

  it("gives the radial layout a tree even when the canvas has a cycle", () => {
    const [graph] = layoutGraphs(
      input(pile("a", "b", "c", "far"), [["a", "b"], ["b", "c"], ["c", "a"]], { algorithm: "radial", rootNodeId: "a" }),
    );
    expect(graph!.children!.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(graph!.edges!.map((e) => [e.sources[0], e.targets[0]])).toEqual([["a", "b"], ["a", "c"]]);
  });

  it("nests the children of a group in the layered layout", () => {
    const nodes = [node("g", 0, 0, { kind: "group" }), node("a", 24, 44, { parent_id: "g" }), node("b", 600, 0)];
    const [graph] = layoutGraphs(input(nodes, [["a", "b"]], { algorithm: "layered" }));
    const group = graph!.children!.find((c) => c.id === "g")!;
    expect(group.children!.map((c) => c.id)).toEqual(["a"]);
    expect(graph!.edges![0]).toMatchObject({ sources: ["a"], targets: ["b"] });
  });
});

describe("layout result", () => {
  it("never moves a pinned node, even when the scope names it", async () => {
    const nodes = [node("a", 900, -300, { pinned: true }), ...pile("b", "c", "d")];
    const edges: [string, string][] = [["a", "b"], ["b", "c"]];
    for (const algorithm of ["stress", "radial", "layered", "disco"] as LayoutAlgorithm[]) {
      const moves = await layoutCanvas(
        input(nodes, edges, { algorithm, rootNodeId: "a", scope: { kind: "nodes", nodeIds: ["a", "b", "c", "d"] } }),
        elkLayout,
      );
      expect(movedIds(moves)).not.toContain("a");
      expect(moves.length).toBeGreaterThan(0);
    }
  });

  it("keeps pinned nodes of one component and arranges the rest around them", async () => {
    const nodes = [
      node("a", 5000, 5000, { pinned: true }),
      node("b", 5600, 5000, { pinned: true }),
      ...pile("c"),
    ];
    const [move] = await layoutCanvas(input(nodes, [["a", "c"], ["c", "b"]]), elkLayout);
    expect(move!.id).toBe("c");
    expect(move!.x).toBeGreaterThan(5000);
    expect(move!.x).toBeLessThan(5600);
  });

  it("moves only the scope", async () => {
    const nodes = [node("a", 0, 0), node("b", 10, 0), node("c", 20, 0)];
    const moves = await layoutCanvas(
      input(nodes, [["a", "b"], ["b", "c"]], { scope: { kind: "nodes", nodeIds: ["c"] } }),
      elkLayout,
    );
    expect(movedIds(moves)).toEqual(["c"]);
  });

  it("is the same every time", async () => {
    const request = input(pile("a", "b", "c", "d"), [["a", "b"], ["b", "c"], ["c", "d"]]);
    expect(await layoutCanvas(request, elkLayout)).toEqual(await layoutCanvas(request, elkLayout));
  });

  it("separates what was piled up", async () => {
    const moves = await layoutCanvas(input(pile("a", "b", "c"), [["a", "b"], ["b", "c"]]), elkLayout);
    const at = new Map(moves.map((m) => [m.id, `${m.x},${m.y}`]));
    expect(new Set([at.get("a") ?? "0,0", at.get("b") ?? "0,0", at.get("c") ?? "0,0"]).size).toBe(3);
  });

  it("resizes a group around what the layered layout put in it", async () => {
    const nodes = [
      node("g", 0, 0, { kind: "group" }),
      node("a", 0, 0, { parent_id: "g" }),
      node("b", 0, 0, { parent_id: "g" }),
    ];
    const moves = await layoutCanvas(input(nodes, [["a", "b"]], { algorithm: "layered" }), elkLayout);
    const group = moves.find((m) => m.id === "g")!;
    expect(group.w).toBeGreaterThan(400);
    expect(movedIds(moves)).toEqual(["a", "b", "g"]);
  });

  it("has nothing to do without movable nodes", async () => {
    expect(await layoutCanvas(input([node("a", 0, 0, { pinned: true })], []), elkLayout)).toEqual([]);
    expect(await layoutCanvas(input(pile("a"), [], { algorithm: "radial" }), elkLayout)).toEqual([]);
  });
});

describe("placement", () => {
  it("puts a ring of neighbours around a point", () => {
    const spots = ring({ x: 0, y: 0 }, 4);
    expect(spots).toEqual([{ x: 0, y: -260 }, { x: 260, y: 0 }, { x: 0, y: 260 }, { x: -260, y: 0 }]);
    expect(ring({ x: 0, y: 0 }, 4)).toEqual(spots);
  });

  it("puts nodes without a position to the right of the others", () => {
    expect(freeSpot([], 0)).toEqual({ x: 0, y: 0 });
    expect(freeSpot([node("a", 100, 50)], 1)).toEqual({ x: 380, y: 162 });
  });
});
