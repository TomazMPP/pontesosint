/**
 * Layout of the canvas as pure functions: what goes to ELK and what comes
 * back. The engine is a parameter (`src/lib/elk.ts` in the app).
 *
 * A layout moves top-level nodes; what is inside a group follows the group.
 * Pinned nodes, and groups that hold one, never move.
 */
import type { ElkNode } from "elkjs/lib/elk-api";
import type { LayoutAlgorithm, LayoutScope, Point } from "./canvas";

export interface LayoutNode {
  id: string;
  kind: "entity" | "evidence" | "note" | "group" | "text";
  parent_id: string | null;
  /** Relative to the parent, as stored. */
  x: number;
  y: number;
  w: number | null;
  h: number | null;
  pinned: boolean;
}

/** An edge between two nodes of the canvas, whatever it stands for. */
export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutInput {
  algorithm: LayoutAlgorithm;
  scope: LayoutScope;
  rootNodeId?: string;
  nodes: LayoutNode[];
  edges: LayoutEdge[];
}

export interface LayoutMove {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
}

export type LayoutRunner = (graph: ElkNode) => Promise<ElkNode>;

// ------------------------------------------------------------------ geometry

/** Size of a node that nobody resized. */
export const NODE_SIZE: Record<LayoutNode["kind"], { w: number; h: number }> = {
  entity: { w: 200, h: 56 },
  evidence: { w: 220, h: 88 },
  note: { w: 220, h: 88 },
  group: { w: 320, h: 200 },
  text: { w: 160, h: 40 },
};

/** Room a group leaves around its children; the top holds the label. */
export const GROUP_PADDING = { side: 24, top: 44 };

const EDGE_LENGTH = 260;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function nodeSize(n: Pick<LayoutNode, "kind" | "w" | "h">) {
  return { w: n.w ?? NODE_SIZE[n.kind].w, h: n.h ?? NODE_SIZE[n.kind].h };
}

/** Where the node is on the canvas, adding the group it is in. */
export function absoluteAt(n: LayoutNode, byId: ReadonlyMap<string, LayoutNode>): Point {
  const parent = n.parent_id ? byId.get(n.parent_id) : undefined;
  return parent ? { x: parent.x + n.x, y: parent.y + n.y } : { x: n.x, y: n.y };
}

export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

/** Evenly spread around a point, wider when there are more. Same input, same ring. */
export function ring(center: Point, count: number): Point[] {
  const radius = Math.max(EDGE_LENGTH, Math.ceil((count * NODE_SIZE.entity.w) / (2 * Math.PI)));
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    return {
      x: Math.round(center.x + radius * Math.cos(angle)),
      y: Math.round(center.y + radius * Math.sin(angle)),
    };
  });
}

/** Where the i-th node without a position goes: a column to the right of everything. */
export function freeSpot(nodes: LayoutNode[], i: number): Point {
  const top = nodes.filter((n) => !n.parent_id);
  const row = i * (NODE_SIZE.evidence.h + 24);
  if (top.length === 0) return { x: 0, y: row };
  const b = boundsOf(top.map((n) => ({ x: n.x, y: n.y, ...nodeSize(n) })));
  return { x: b.x + b.w + 80, y: b.y + row };
}

// ------------------------------------------------------------------ ELK graphs

const OPTIONS: Record<LayoutAlgorithm, Record<string, string>> = {
  stress: { "org.eclipse.elk.stress.desiredEdgeLength": String(EDGE_LENGTH) },
  radial: { "org.eclipse.elk.spacing.nodeNode": "40" },
  layered: {
    "org.eclipse.elk.hierarchyHandling": "INCLUDE_CHILDREN",
    "org.eclipse.elk.direction": "RIGHT",
    "org.eclipse.elk.spacing.nodeNode": "40",
    "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "120",
  },
  disco: { "org.eclipse.elk.disco.componentCompaction.componentLayoutAlgorithm": "stress" },
};

/** One call to the engine, and how to bring its result back to the canvas. */
interface Run {
  graph: ElkNode;
  /** The result is shifted so that this node (or the middle of all) stays put. */
  anchor: string | null;
  /** Nodes of the graph that must not move. */
  fixed: ReadonlySet<string>;
}

/** The top-level nodes with the edges between them. */
interface Items {
  nodes: LayoutNode[];
  children: Map<string, LayoutNode[]>;
  edges: LayoutEdge[];
  movable: ReadonlySet<string>;
  topOf: (id: string) => string;
}

function toItems(input: LayoutInput): Items {
  const byId = new Map(input.nodes.map((n) => [n.id, n]));
  const topOf = (id: string) => byId.get(id)?.parent_id ?? id;
  const children = new Map<string, LayoutNode[]>();
  for (const n of input.nodes) {
    if (n.parent_id) children.set(n.parent_id, [...(children.get(n.parent_id) ?? []), n]);
  }
  const nodes = input.nodes.filter((n) => !n.parent_id);
  const scope = input.scope.kind === "nodes" ? new Set(input.scope.nodeIds.map(topOf)) : null;
  const movable = new Set(
    nodes
      .filter((n) => !n.pinned && !children.get(n.id)?.some((c) => c.pinned) && (!scope || scope.has(n.id)))
      .map((n) => n.id),
  );
  const seen = new Set<string>();
  const edges: LayoutEdge[] = [];
  for (const e of input.edges) {
    const [from, to] = [topOf(e.from), topOf(e.to)];
    const key = [from, to].sort().join(" ");
    if (from === to || !byId.has(from) || !byId.has(to) || seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to });
  }
  return { nodes, children, edges, movable, topOf };
}

function elkNode(n: LayoutNode, layoutOptions?: Record<string, string>): ElkNode {
  const { w, h } = nodeSize(n);
  return { id: n.id, x: n.x, y: n.y, width: w, height: h, layoutOptions };
}

function elkGraph(algorithm: LayoutAlgorithm, children: ElkNode[], edges: LayoutEdge[], extra = {}): ElkNode {
  return {
    id: "canvas",
    layoutOptions: { "org.eclipse.elk.algorithm": algorithm, ...OPTIONS[algorithm], ...extra },
    children,
    edges: edges.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
  };
}

function within(edges: LayoutEdge[], ids: ReadonlySet<string>): LayoutEdge[] {
  return edges.filter((e) => ids.has(e.from) && ids.has(e.to));
}

function neighborMap(edges: LayoutEdge[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { from, to } of edges) {
    out.set(from, [...(out.get(from) ?? []), to]);
    out.set(to, [...(out.get(to) ?? []), from]);
  }
  return out;
}

/** The nodes reachable from `start`, and the edges a breadth-first walk used. */
function walk(start: string, next: Map<string, string[]>, allowed: ReadonlySet<string>) {
  const seen = new Set([start]);
  const tree: LayoutEdge[] = [];
  for (const id of seen) {
    for (const other of next.get(id) ?? []) {
      if (seen.has(other) || !allowed.has(other)) continue;
      seen.add(other);
      tree.push({ from: id, to: other });
    }
  }
  return { seen, tree };
}

/**
 * ELK keeps fixed nodes in place only when the graph is one connected
 * component and starts from the current positions, so each component that
 * holds a fixed node goes in a run of its own.
 */
function stressRuns({ nodes, edges, movable }: Items): Run[] {
  const all = new Set(nodes.map((n) => n.id));
  const next = neighborMap(edges);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pending = new Set(movable);
  const loose: string[] = [];
  const runs: Run[] = [];
  for (const start of pending) {
    const { seen } = walk(start, next, all);
    for (const id of seen) pending.delete(id);
    const fixed = new Set([...seen].filter((id) => !movable.has(id)));
    if (fixed.size === 0) {
      loose.push(...seen);
      continue;
    }
    const children = [...seen].map((id) =>
      elkNode(byId.get(id)!, fixed.has(id) ? { "org.eclipse.elk.stress.fixed": "true" } : undefined),
    );
    const graph = elkGraph("stress", children, within(edges, seen), {
      "org.eclipse.elk.interactive": "true",
      "org.eclipse.elk.separateConnectedComponents": "false",
    });
    runs.push({ graph, anchor: [...fixed][0]!, fixed });
  }
  if (loose.length > 0) {
    const ids = new Set(loose);
    const children = loose.map((id) => elkNode(byId.get(id)!));
    runs.push({ graph: elkGraph("stress", children, within(edges, ids)), anchor: null, fixed: new Set() });
  }
  return runs;
}

/** ELK's radial layout only takes a tree: the shortest way from the root to each node. */
function radialRun({ nodes, edges, movable, topOf }: Items, rootNodeId: string | undefined): Run[] {
  const root = rootNodeId && topOf(rootNodeId);
  if (!root) return [];
  const { seen, tree } = walk(root, neighborMap(edges), movable);
  const children = nodes.filter((n) => seen.has(n.id)).map((n) => elkNode(n));
  if (children.length < 2) return [];
  return [{ graph: elkGraph("radial", children, tree), anchor: root, fixed: new Set([root]) }];
}

function layeredRun({ nodes, children, movable }: Items, input: LayoutInput): Run[] {
  const ids = new Set(movable);
  const elkNodes = nodes
    .filter((n) => movable.has(n.id))
    .map((n) => {
      const inner = children.get(n.id);
      if (!inner) return elkNode(n);
      for (const c of inner) ids.add(c.id);
      const { side, top } = GROUP_PADDING;
      return {
        ...elkNode(n, { "org.eclipse.elk.padding": `[top=${top},left=${side},bottom=${side},right=${side}]` }),
        children: inner.map((c) => elkNode(c)),
      };
    });
  const edges = within(input.edges, ids).filter((e) => e.from !== e.to);
  return [{ graph: elkGraph("layered", elkNodes, edges), anchor: null, fixed: new Set() }];
}

function discoRun({ nodes, edges, movable }: Items): Run[] {
  const children = nodes.filter((n) => movable.has(n.id)).map((n) => elkNode(n));
  return [{ graph: elkGraph("disco", children, within(edges, movable)), anchor: null, fixed: new Set() }];
}

function layoutRuns(input: LayoutInput): Run[] {
  const items = toItems(input);
  if (items.movable.size === 0) return [];
  switch (input.algorithm) {
    case "stress":
      return stressRuns(items);
    case "radial":
      return radialRun(items, input.rootNodeId);
    case "layered":
      return layeredRun(items, input);
    case "disco":
      return discoRun(items);
  }
}

/** The graphs a layout sends to ELK. */
export function layoutGraphs(input: LayoutInput): ElkNode[] {
  return layoutRuns(input).map((r) => r.graph);
}

// ------------------------------------------------------------------ result

const boxOf = (n: ElkNode): Box => ({ x: n.x ?? 0, y: n.y ?? 0, w: n.width ?? 0, h: n.height ?? 0 });

const middle = (nodes: ElkNode[]): Point => {
  const b = boundsOf(nodes.map(boxOf));
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
};

function movesOf(run: Run, result: ElkNode): LayoutMove[] {
  const before = run.graph.children ?? [];
  const after = result.children ?? [];
  const at = (nodes: ElkNode[]) => {
    const n = nodes.find((c) => c.id === run.anchor);
    return n ? boxOf(n) : middle(nodes);
  };
  const [from, to] = [at(after), at(before)];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return after
    .filter((n) => !run.fixed.has(n.id))
    .flatMap((n) => {
      const box = boxOf(n);
      const move: LayoutMove = { id: n.id, x: Math.round(box.x + dx), y: Math.round(box.y + dy) };
      if (!n.children) return [move];
      // A group takes the size of what ELK arranged inside it.
      const inner = n.children.map((c) => ({ id: c.id, x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) }));
      return [{ ...move, w: Math.round(box.w), h: Math.round(box.h) }, ...inner];
    });
}

/** Runs the layout and returns only the nodes it moved. */
export async function layoutCanvas(input: LayoutInput, run: LayoutRunner): Promise<LayoutMove[]> {
  const byId = new Map(input.nodes.map((n) => [n.id, n]));
  const moves: LayoutMove[] = [];
  // Outside a worker ELK writes on the graph it gets, and the original is still needed.
  for (const r of layoutRuns(input)) moves.push(...movesOf(r, await run(structuredClone(r.graph))));
  return moves.filter((m) => {
    const n = byId.get(m.id)!;
    return m.x !== n.x || m.y !== n.y || (m.w !== undefined && m.w !== n.w) || (m.h !== undefined && m.h !== n.h);
  });
}
