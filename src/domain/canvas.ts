/**
 * Canvas vocabulary: the commands the bus runs (docs/canvas.md, section 11.3),
 * what the agent may ask for and the view filters of a canvas.
 */
import type { Actor, ReviewState } from "@/repo/core";
import { ENTITY_TYPES, RELATION_TYPES, STATUSES, type EntityType, type RelationTypeDef, type Status } from "./model";

// ------------------------------------------------------------------ commands

export type NodeId = string; // canvas_node.id
export type Point = { x: number; y: number };
export type ColorToken = "neutral" | `cat-${EntityType}`;

export const COLOR_TOKENS: ColorToken[] = ["neutral", ...ENTITY_TYPES.map((t): ColorToken => `cat-${t}`)];

/** A drawn link is never a fact: promotion needs evidence and the inspector. */
export const DRAFT_STATUSES = ["hypothesis", "inference", "claim"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export type NodeRef =
  | { kind: "entity"; id: string }
  | { kind: "evidence"; id: string }
  | { kind: "note"; id: string };

export const LAYOUT_ALGORITHMS = ["stress", "radial", "layered", "disco"] as const;
export type LayoutAlgorithm = (typeof LAYOUT_ALGORITHMS)[number];
export type LayoutScope = { kind: "unpinned" } | { kind: "nodes"; nodeIds: NodeId[] };

export type CanvasCommand =
  | { op: "add_nodes"; nodes: { ref: NodeRef; at?: Point; parentId?: NodeId }[] }
  | { op: "remove_nodes"; nodeIds: NodeId[] } // user only
  | { op: "move_nodes"; moves: { nodeId: NodeId; x: number; y: number }[] }
  | { op: "resize_node"; nodeId: NodeId; w: number; h: number }
  | {
      op: "connect"; // creates a relation in the knowledge base
      from: NodeId;
      to: NodeId;
      type: string; // RELATION_TYPES[].type
      status?: DraftStatus; // "hypothesis" by default
      confidence?: number; // 0 to 100
      evidenceIds?: string[];
    }
  | { op: "link_evidence"; evidenceNode: NodeId; entityNode: NodeId }
  | { op: "annotate"; from: NodeId; to: NodeId; label?: string } // user only
  | { op: "add_text"; label: string; at: Point } // user only
  | { op: "group"; nodeIds: NodeId[]; label: string; color?: ColorToken }
  | { op: "ungroup"; groupId: NodeId }
  | { op: "collapse"; groupId: NodeId; collapsed: boolean }
  | { op: "set_style"; nodeIds: NodeId[]; color: ColorToken }
  | { op: "pin"; nodeIds: NodeId[]; pinned: boolean }
  | { op: "hide_relations"; relationIds: string[]; hidden: boolean } // user only
  | { op: "layout"; algorithm: LayoutAlgorithm; scope: LayoutScope; rootNodeId?: NodeId } // root: radial
  | { op: "expand"; nodeId: NodeId; relationTypes?: string[]; limit?: number }
  | { op: "highlight"; nodeIds?: NodeId[]; relationIds?: string[]; ttlMs?: number } // ephemeral
  | { op: "focus"; nodeIds: NodeId[] }; // ephemeral

export type CanvasOp = CanvasCommand["op"];

/** What the bus runs. Our code sets `actor`, never the model. */
export interface CommandBatch {
  canvasId: string;
  baseVersion: number; // canvas.version the sender read
  actor: Actor;
  label: string; // name of the undo step
  rationale?: string; // agent only; shown as plain text
  commands: CanvasCommand[];
}

/** The subset the agent may ask for. */
export const AGENT_OPS = ["add_nodes", "connect", "group", "layout", "expand", "highlight", "focus"] as const;
export type AgentCanvasOp = (typeof AGENT_OPS)[number];
export type AgentCanvasCommand = Extract<CanvasCommand, { op: AgentCanvasOp }>;

/** Input of `canvas_apply`: no actor, no canvas id, no version. */
export interface AgentCanvasRequest {
  rationale: string;
  commands: AgentCanvasCommand[];
}

export type CommandError = "version_conflict" | "not_found" | "forbidden" | "invalid" | "limit";

export type CommandResult =
  | { ok: true; version: number; nodeIds: NodeId[]; relationIds: string[] }
  | { ok: false; error: CommandError; message: string };

/** Per call. Checked against what a batch does, not only against what it asks. */
export const AGENT_LIMITS = { commands: 50, nodes: 100, highlightMs: 10_000 };

/** Neighbours "Expandir" brings in directly; above this the person picks. */
export const EXPAND_LIMIT = 25;

/** Commands that only change the view of who has the canvas open. */
export type EphemeralCommand = Extract<CanvasCommand, { op: "highlight" | "focus" }>;

// ------------------------------------------------------------------ relations

/** Relation types that fit the two ends, in the order the popover lists them. */
export function relationTypesBetween(from: EntityType, to: EntityType): RelationTypeDef[] {
  return RELATION_TYPES.filter((r) => (!r.from || r.from.includes(from)) && (!r.to || r.to.includes(to)));
}

// ------------------------------------------------------------------ filters

export interface CanvasFilters {
  /** `null` means every type. */
  entityTypes: EntityType[] | null;
  /** `null` means every status. */
  statuses: Status[] | null;
  minConfidence: number;
  reviewStates: ReviewState[];
  /** Include relations that belong to other investigations. */
  otherInvestigations: boolean;
  membersOnly: boolean;
  mode: "dim" | "hide";
  /** Puts the confidence on the edge labels. */
  showConfidence: boolean;
}

export const DEFAULT_FILTERS: CanvasFilters = {
  entityTypes: null,
  statuses: null,
  minConfidence: 0,
  reviewStates: ["accepted", "pending"],
  otherInvestigations: false,
  membersOnly: false,
  mode: "dim",
  showConfidence: false,
};

function subset<T extends string>(value: unknown, allowed: readonly T[]): T[] | null {
  return Array.isArray(value) ? allowed.filter((v) => value.includes(v)) : null;
}

/** Reads `canvas.settings.filters`, falling back field by field. */
export function parseFilters(value: unknown): CanvasFilters {
  const f = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof CanvasFilters, unknown>>;
  const confidence = typeof f.minConfidence === "number" ? f.minConfidence : DEFAULT_FILTERS.minConfidence;
  return {
    entityTypes: subset(f.entityTypes, ENTITY_TYPES),
    statuses: subset(f.statuses, STATUSES),
    minConfidence: Math.max(0, Math.min(100, confidence)),
    reviewStates:
      subset<ReviewState>(f.reviewStates, ["accepted", "pending", "rejected"]) ?? DEFAULT_FILTERS.reviewStates,
    otherInvestigations: f.otherInvestigations === true,
    membersOnly: f.membersOnly === true,
    mode: f.mode === "hide" ? "hide" : "dim",
    showConfidence: f.showConfidence === true,
  };
}

interface FilterableCanvas {
  nodes: { id: string; ref_id: string | null; entity: { type: EntityType; review_state: ReviewState; member: boolean } | null }[];
  relations: { id: string; source_id: string; target_id: string; status: Status; confidence: number | null; review_state: ReviewState }[];
}

/**
 * What the filters leave out: the view dims it or hides it, and nothing is
 * deleted. A relation goes out with either of its ends.
 */
export function filteredOut(canvas: FilterableCanvas, f: CanvasFilters) {
  const nodeIds = new Set<string>();
  const entityIds = new Set<string>();
  for (const { id, ref_id, entity } of canvas.nodes) {
    if (!entity || !ref_id) continue;
    const keep =
      (!f.entityTypes || f.entityTypes.includes(entity.type)) &&
      f.reviewStates.includes(entity.review_state) &&
      (!f.membersOnly || entity.member);
    if (keep) continue;
    nodeIds.add(id);
    entityIds.add(ref_id);
  }
  const relationIds = new Set<string>();
  for (const r of canvas.relations) {
    const keep =
      (!f.statuses || f.statuses.includes(r.status)) &&
      f.reviewStates.includes(r.review_state) &&
      (r.confidence ?? 0) >= f.minConfidence &&
      !entityIds.has(r.source_id) &&
      !entityIds.has(r.target_id);
    if (!keep) relationIds.add(r.id);
  }
  return { nodeIds, relationIds };
}
