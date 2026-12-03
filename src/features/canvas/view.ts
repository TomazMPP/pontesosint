/**
 * What a canvas looks like, as React Flow nodes and edges. Pure: the screen
 * adds selection, motion and what is being dragged.
 */
import type { Edge, Node, XYPosition } from "@xyflow/react";
import { filteredOut, type CanvasFilters, type ColorToken } from "@/domain/canvas";
import { nodeSize } from "@/domain/canvas-layout";
import {
  ENTITY_TYPE_LABEL,
  entityName,
  EVIDENCE_KIND_LABEL,
  NOTE_KIND_LABEL,
  RELATION_TYPE_MAP,
  relationLabel,
  STATUS_LABEL,
  type Relation,
  type Status,
} from "@/domain/model";
import type { CanvasAnnotation, CanvasData, CanvasNodeView } from "@/repo/canvas";

// Aliases, not interfaces: React Flow wants index signatures.

export type NodeData = {
  view: CanvasNodeView;
  /** Left out by the filters. */
  dim: boolean;
  /** Pointed out by the agent. */
  mark: boolean;
  /** Children of a group. */
  count: number;
};

/** "cluster" is our group: React Flow styles its own "group" type. */
export type FlowNodeType = "entity" | "evidence" | "note" | "cluster" | "text";
export type FlowNode = Node<NodeData, FlowNodeType>;

export type RelationEdgeData = {
  /** More than one is a bundle. */
  relations: Relation[];
  /** The weakest of them, so that the line never says more than one of them does. */
  status: Status;
  arrow: boolean;
  pending: boolean;
  dim: boolean;
  mark: boolean;
  showConfidence: boolean;
};
export type LinkEdgeData = { dim: boolean };
export type AnnotationEdgeData = { label: string | null; dim: boolean };

export type RelationFlowEdge = Edge<RelationEdgeData, "relation">;
export type LinkFlowEdge = Edge<LinkEdgeData, "link">;
export type AnnotationFlowEdge = Edge<AnnotationEdgeData, "annotation">;
export type FlowEdge = RelationFlowEdge | LinkFlowEdge | AnnotationFlowEdge;

/** Ids the agent points at. */
export interface Marks {
  nodeIds: ReadonlySet<string>;
  relationIds: ReadonlySet<string>;
}

export const NO_MARKS: Marks = { nodeIds: new Set(), relationIds: new Set() };

/** A collapsed group shows only its header. */
export const COLLAPSED_SIZE = { w: 200, h: 44 };

// ------------------------------------------------------------------ words

/** The name of a node. An account says its platform: "@ana (GitHub)", on the card and everywhere else. */
export function nodeTitle(n: CanvasNodeView): string {
  if (n.entity) return entityName(n.entity);
  if (n.evidence) return n.evidence.title;
  if (n.note) return n.note.title || n.note.excerpt || NOTE_KIND_LABEL[n.note.kind];
  return n.label ?? "Item removido da base";
}

/**
 * The title in two parts for a narrow card: the card shows the platform of
 * an account on its own line, so a long name cannot push it out of sight and
 * two equal handles still read apart.
 */
export function nodeTitleParts(n: CanvasNodeView): [name: string, platform: string | null] {
  const title = nodeTitle(n);
  const label = n.entity?.label;
  if (label === undefined || title === label || !title.startsWith(label)) return [title, null];
  return [label, title.slice(label.length).trim()];
}

/** The kind of the node in words, for lists and screen readers. */
export function nodeKindLabel(n: CanvasNodeView): string {
  if (n.entity) return ENTITY_TYPE_LABEL[n.entity.type];
  if (n.evidence) return `Evidência, ${EVIDENCE_KIND_LABEL[n.evidence.kind].toLowerCase()}`;
  if (n.note) return NOTE_KIND_LABEL[n.note.kind];
  return n.kind === "group" ? "Grupo" : n.kind === "text" ? "Texto" : "Item";
}

export function isDeleted(n: CanvasNodeView): boolean {
  return Boolean((n.entity ?? n.evidence ?? n.note)?.deleted_at);
}

export function isPending(n: CanvasNodeView): boolean {
  return (n.entity ?? n.note)?.review_state === "pending";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function nodeAria(n: CanvasNodeView, relations: number, children: number): string {
  const parts = [`${nodeKindLabel(n)}: ${nodeTitle(n)}`];
  if (n.kind === "entity") parts.push(plural(relations, "relação", "relações"));
  if (n.kind === "group") parts.push(plural(children, "item", "itens"));
  if (n.kind === "group" && n.collapsed) parts.push("recolhido");
  if (isPending(n)) parts.push("aguardando revisão");
  if (isDeleted(n)) parts.push("excluído da base");
  if (n.pinned) parts.push("fixado");
  return parts.join(", ");
}

/** "Ana é dona de @ana" in the words of the model. */
export function relationSentence(r: Relation, nameOf: (entityId: string) => string): string {
  return `${nameOf(r.source_id)} ${relationLabel(r.type)} ${nameOf(r.target_id)}`;
}

/** The names of the entities on a canvas, by entity id. */
export function entityNames(data: CanvasData): (entityId: string) => string {
  const names = new Map(data.nodes.flatMap((n) => (n.entity ? [[n.ref_id, entityName(n.entity)]] : [])));
  return (id) => names.get(id) ?? "entidade fora do canvas";
}

function relationAria(relations: Relation[], nameOf: (entityId: string) => string): string {
  const [r] = relations;
  if (!r) return "";
  if (relations.length > 1) {
    return `${relations.length} relações entre ${nameOf(r.source_id)} e ${nameOf(r.target_id)}`;
  }
  const parts = [relationSentence(r, nameOf), STATUS_LABEL[r.status]];
  if (r.confidence != null) parts.push(`confiança ${r.confidence}%`);
  if (r.review_state === "pending") parts.push("aguardando revisão");
  return parts.join(", ");
}

export function nodeColor(n: CanvasNodeView): ColorToken {
  return n.style.color ?? (n.entity ? `cat-${n.entity.type}` : "neutral");
}

export const colorVar = (token: ColorToken) => (token === "neutral" ? "var(--muted-foreground)" : `var(--${token})`);

// ------------------------------------------------------------------ nodes

function displaySize(n: CanvasNodeView) {
  return n.kind === "group" && n.collapsed ? COLLAPSED_SIZE : nodeSize(n);
}

function countBy<T>(items: T[], keys: (item: T) => (string | null)[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    for (const key of keys(item)) if (key) out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

function buildNodes(data: CanvasData, filters: CanvasFilters, out: ReadonlySet<string>, marks: Marks): FlowNode[] {
  const children = countBy(data.nodes, (n) => [n.parent_id]);
  const relations = countBy(data.relations, (r) => [r.source_id, r.target_id]);
  const collapsed = new Set(data.nodes.filter((n) => n.kind === "group" && n.collapsed).map((n) => n.id));
  return data.nodes.map((n) => {
    const { w, h } = displaySize(n);
    const dim = out.has(n.id);
    return {
      id: n.id,
      type: n.kind === "group" ? "cluster" : n.kind,
      position: { x: n.x, y: n.y },
      parentId: n.parent_id ?? undefined,
      width: w,
      height: h,
      zIndex: n.z,
      hidden: (dim && filters.mode === "hide") || (n.parent_id !== null && collapsed.has(n.parent_id)),
      ariaLabel: nodeAria(n, relations.get(n.ref_id ?? "") ?? 0, children.get(n.id) ?? 0),
      data: { view: n, dim, mark: marks.nodeIds.has(n.id), count: children.get(n.id) ?? 0 },
    };
  });
}

// ------------------------------------------------------------------ edges

const STRENGTH: Status[] = ["hypothesis", "inference", "claim", "fact"];

function weakest(relations: Relation[]): Status {
  return STRENGTH.find((s) => relations.some((r) => r.status === s)) ?? "hypothesis";
}

const isSymmetric = (r: Relation) => {
  const def = RELATION_TYPE_MAP.get(r.type);
  return Boolean(def && def.label === def.inverse);
};

function relationEdge(
  source: string,
  target: string,
  relations: Relation[],
  ctx: { filters: CanvasFilters; out: ReadonlySet<string>; marks: Marks; nameOf: (id: string) => string },
): RelationFlowEdge {
  const sameWay = relations.every((r) => r.source_id === relations[0].source_id && !isSymmetric(r));
  const dim = relations.every((r) => ctx.out.has(r.id));
  return {
    id: `relation:${[source, target].sort().join("|")}`,
    type: "relation",
    source,
    target,
    ariaLabel: relationAria(relations, ctx.nameOf),
    data: {
      relations,
      status: weakest(relations),
      arrow: sameWay,
      pending: relations.every((r) => r.review_state === "pending"),
      dim,
      mark: relations.some((r) => ctx.marks.relationIds.has(r.id)),
      showConfidence: ctx.filters.showConfidence,
    },
  };
}

function buildEdges(
  data: CanvasData,
  nodes: FlowNode[],
  filters: CanvasFilters,
  out: ReadonlySet<string>,
  marks: Marks,
): FlowEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groupOf = new Map(data.nodes.filter((n) => n.kind === "group").map((n) => [n.id, n]));
  /** The node that stands for this one: the group, when it is collapsed. */
  const stands = (n: { id: string; parent_id: string | null }) => {
    const group = n.parent_id ? groupOf.get(n.parent_id) : undefined;
    return group?.collapsed ? group.id : n.id;
  };
  const standIn = new Map(data.nodes.map((n) => [n.id, stands(n)]));
  const standInOfRef = new Map(data.nodes.flatMap((n) => (n.kind === "entity" ? [[n.ref_id, stands(n)]] : [])));
  const gone = (id: string) => byId.get(id)?.hidden ?? true;
  const dimmed = (id: string) => byId.get(id)?.data.dim ?? false;

  const bundles = new Map<string, { source: string; target: string; relations: Relation[] }>();
  for (const r of data.relations) {
    if (filters.mode === "hide" && out.has(r.id)) continue;
    const source = standInOfRef.get(r.source_id);
    const target = standInOfRef.get(r.target_id);
    if (!source || !target || source === target) continue;
    const key = [source, target].sort().join("|");
    const bundle = bundles.get(key);
    if (bundle) bundle.relations.push(r);
    else bundles.set(key, { source, target, relations: [r] });
  }
  const ctx = { filters, out, marks, nameOf: entityNames(data) };
  const relations = [...bundles.values()].map((b) => relationEdge(b.source, b.target, b.relations, ctx));

  const links = new Map<string, LinkFlowEdge>();
  for (const l of data.links) {
    const [source, target] = [standIn.get(l.from_node), standIn.get(l.to_node)];
    if (!source || !target || source === target || gone(source) || gone(target)) continue;
    links.set(`link:${source}|${target}`, {
      id: `link:${source}|${target}`,
      type: "link",
      source,
      target,
      selectable: false,
      focusable: false,
      ariaLabel: l.kind === "evidence" ? "Evidência ligada à entidade" : "Nota ligada à entidade",
      data: { dim: dimmed(l.from_node) || dimmed(l.to_node) },
    });
  }

  const annotations = data.annotations.flatMap((a: CanvasAnnotation): AnnotationFlowEdge[] => {
    const [source, target] = [standIn.get(a.from_node), standIn.get(a.to_node)];
    if (!source || !target || source === target || gone(source) || gone(target)) return [];
    return [
      {
        id: `annotation:${a.id}`,
        type: "annotation",
        source,
        target,
        selectable: false,
        focusable: false,
        ariaLabel: a.label ? `Anotação: ${a.label}` : "Anotação",
        data: { label: a.label, dim: dimmed(a.from_node) || dimmed(a.to_node) },
      },
    ];
  });

  return [...relations, ...links.values(), ...annotations];
}

/** The whole picture. Groups come before their children, as React Flow needs. */
export function buildView(data: CanvasData, marks: Marks = NO_MARKS): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const out = filteredOut(data, data.filters);
  const nodes = buildNodes(data, data.filters, out.nodeIds, marks);
  return { nodes, edges: buildEdges(data, nodes, data.filters, out.relationIds, marks) };
}

// ------------------------------------------------------------------ what the screen keeps

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  return Object.is(a, b);
}

/** Keeps the old object when nothing in it changed, so memoized cards stay put. */
function keep<T extends object>(old: T | undefined, next: T): T {
  if (!old) return next;
  return (Object.keys(next) as (keyof T)[]).every((key) => sameValue(old[key], next[key])) ? old : next;
}

/** The old list, when nothing in it changed. */
function keepList<T>(old: T[], next: T[]): T[] {
  return sameValue(old, next) ? old : next;
}

const samePlace = (a: XYPosition, b: XYPosition) => a.x === b.x && a.y === b.y;

/** New data over what is on the screen: selection stays, and so does what is being moved. */
export function mergeNodes(shown: FlowNode[], next: FlowNode[], held: (id: string) => boolean): FlowNode[] {
  const byId = new Map(shown.map((n) => [n.id, n]));
  const merged = next.map((n) => {
    const old = byId.get(n.id);
    if (!old) return n;
    const position = held(n.id) || samePlace(old.position, n.position) ? old.position : n.position;
    return keep(old, { ...old, ...n, data: keep(old.data, n.data), position });
  });
  return keepList(shown, merged);
}

export function mergeEdges(shown: FlowEdge[], next: FlowEdge[]): FlowEdge[] {
  const byId = new Map(shown.map((e) => [e.id, e]));
  const merged = next.map((e) => {
    const old = byId.get(e.id);
    if (!old || old.type !== e.type) return e;
    const data = keep<Record<string, unknown>>(old.data, e.data!);
    return keep(old, { ...old, ...e, data } as FlowEdge);
  });
  return keepList(shown, merged);
}

/** Whether something that was already on the screen, and is not held, goes to another place. */
export function movesNodes(shown: FlowNode[], next: FlowNode[], held: (id: string) => boolean): boolean {
  const byId = new Map(shown.map((n) => [n.id, n]));
  return next.some((n) => {
    const old = byId.get(n.id);
    if (!old || held(n.id) || old.parentId !== n.parentId) return false;
    return Math.abs(old.position.x - n.position.x) + Math.abs(old.position.y - n.position.y) > 2;
  });
}
