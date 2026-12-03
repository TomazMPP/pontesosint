/**
 * The agent's side of the canvas: what `canvas_read` answers and what
 * `canvas_apply` runs (docs/canvas.md, section 11). The canvas and the actor
 * come from the session; the model only writes the request.
 */
import { z } from "zod";
import type { SqlDriver } from "@/lib/db/driver";
import {
  AGENT_LIMITS,
  COLOR_TOKENS,
  DRAFT_STATUSES,
  EXPAND_LIMIT,
  LAYOUT_ALGORITHMS,
  type AgentCanvasRequest,
  type CommandResult,
  type NodeId,
} from "@/domain/canvas";
import { entityName, NOTE_KIND_LABEL, type Status } from "@/domain/model";
import { PermissionError, type Ctx } from "./core";
import { getCanvas, loadCanvas, type CanvasNodeKind, type CanvasNodeView } from "./canvas";
import { canvasBus } from "./canvas-bus";

// ------------------------------------------------------------------ request

const id = z.string().min(1);
const ids = z.array(id).max(AGENT_LIMITS.nodes);
const point = z.strictObject({ x: z.number(), y: z.number() });
const ref = z.strictObject({ kind: z.enum(["entity", "evidence", "note"]), id });

const command = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add_nodes"),
    nodes: z
      .array(z.strictObject({ ref, at: point.optional(), parentId: id.optional() }))
      .min(1)
      .max(AGENT_LIMITS.nodes),
  }),
  z.strictObject({
    op: z.literal("connect"),
    from: id,
    to: id,
    type: id,
    status: z.enum(DRAFT_STATUSES).optional(),
    // `refine`, so that 101 is a wrong value and not a limit of the tool.
    confidence: z.number().refine((n) => n >= 0 && n <= 100, "A confiança vai de 0 a 100").optional(),
    evidenceIds: ids.optional(),
  }),
  z.strictObject({
    op: z.literal("group"),
    nodeIds: ids.min(1),
    label: z.string().min(1).max(200),
    color: z.enum(COLOR_TOKENS).optional(),
  }),
  z.strictObject({
    op: z.literal("layout"),
    algorithm: z.enum(LAYOUT_ALGORITHMS),
    scope: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("unpinned") }),
      z.strictObject({ kind: z.literal("nodes"), nodeIds: ids }),
    ]),
    rootNodeId: id.optional(),
  }),
  z.strictObject({
    op: z.literal("expand"),
    nodeId: id,
    relationTypes: z.array(id).max(50).optional(),
    limit: z.int().min(1).max(EXPAND_LIMIT).optional(),
  }),
  z.strictObject({
    op: z.literal("highlight"),
    nodeIds: ids.optional(),
    relationIds: ids.optional(),
    ttlMs: z.int().min(0).max(AGENT_LIMITS.highlightMs).optional(),
  }),
  z.strictObject({ op: z.literal("focus"), nodeIds: ids.min(1) }),
]);

/** Input of `canvas_apply`: no actor, no canvas id, no version. */
export const agentCanvasRequest = z.strictObject({
  rationale: z.string().trim().min(1).max(2000),
  commands: z.array(command).min(1).max(AGENT_LIMITS.commands),
}) satisfies z.ZodType<AgentCanvasRequest>;

// ------------------------------------------------------------------ canvas_read

/** Never evidence content nor the body of a note: this leaves the machine. */
export interface AgentCanvasView {
  id: string;
  name: string;
  version: number;
  nodes: {
    id: NodeId;
    kind: CanvasNodeKind;
    refId: string | null;
    type: string | null;
    label: string;
    pinned: boolean;
    parentId: NodeId | null;
  }[];
  relations: { id: string; from: NodeId; to: NodeId; type: string; status: Status; confidence: number | null }[];
}

/** An entity goes by its name on screen (`entityName`): an account says its platform. */
function labelOf(n: CanvasNodeView): { type: string | null; label: string } {
  if (n.entity) return { type: n.entity.type, label: entityName(n.entity) };
  if (n.evidence) return { type: n.evidence.kind, label: n.evidence.title };
  if (n.note) return { type: n.note.kind, label: n.note.title || NOTE_KIND_LABEL[n.note.kind] };
  return { type: null, label: n.label ?? "" };
}

/** What `canvas_read` answers. Null when the canvas is gone. */
export async function readCanvasForAgent(db: SqlDriver, canvasId: string): Promise<AgentCanvasView | null> {
  const data = await loadCanvas(db, canvasId);
  if (!data || data.canvas.deleted_at) return null;
  const live = data.nodes.filter((n) => !(n.entity ?? n.evidence ?? n.note)?.deleted_at);
  const nodeOf = new Map(live.filter((n) => n.kind === "entity").map((n) => [n.ref_id, n.id]));
  return {
    id: data.canvas.id,
    name: data.canvas.name,
    version: data.canvas.version,
    nodes: live.map((n) => ({
      id: n.id,
      kind: n.kind,
      refId: n.ref_id,
      ...labelOf(n),
      pinned: n.pinned,
      parentId: n.parent_id,
    })),
    relations: data.relations.flatMap((r) => {
      const [from, to] = [nodeOf.get(r.source_id), nodeOf.get(r.target_id)];
      return from && to ? [{ id: r.id, from, to, type: r.type, status: r.status, confidence: r.confidence }] : [];
    }),
  };
}

// ------------------------------------------------------------------ canvas_apply

export interface AgentCanvasTarget {
  canvasId: string;
  /** The version the agent read. Without it, the current one. */
  baseVersion?: number;
}

/**
 * On a conflict it carries the canvas as it is now, so the agent can retry.
 * `dropped` counts the view commands nobody was there to see.
 */
export type AgentCanvasResult = CommandResult & { canvas?: AgentCanvasView | null; dropped?: number };

export async function applyAgentCanvas(ctx: Ctx, target: AgentCanvasTarget, input: unknown): Promise<AgentCanvasResult> {
  if (!ctx.actor.startsWith("agent:")) throw new PermissionError("Só um run do agente usa este caminho");
  const request = agentCanvasRequest.safeParse(input);
  if (!request.success) return refusal(request.error);

  const { rationale } = request.data;
  const { canvasId } = target;
  const bus = canvasBus(ctx.db, canvasId);
  // Highlight and focus live only on an open screen; with none they go nowhere.
  const commands = bus.watched ? request.data.commands : request.data.commands.filter((c) => !isEphemeral(c));
  const dropped = request.data.commands.length - commands.length;
  if (commands.length === 0) {
    const canvas = await getCanvas(ctx.db, canvasId);
    if (!canvas || canvas.deleted_at) return { ok: false, error: "not_found", message: "O canvas não existe mais" };
    return { ok: true, version: canvas.version, nodeIds: [], relationIds: [], dropped };
  }
  const baseVersion = target.baseVersion ?? (await getCanvas(ctx.db, canvasId))?.version ?? 0;
  const label = `Agente: ${rationale.length > 60 ? `${rationale.slice(0, 59).trimEnd()}…` : rationale}`;
  const result = await bus.apply({
    canvasId,
    baseVersion,
    actor: ctx.actor,
    label,
    rationale,
    commands,
  });
  if (result.ok) return dropped ? { ...result, dropped } : result;
  if (result.error !== "version_conflict") return result;
  return { ...result, canvas: await readCanvasForAgent(ctx.db, canvasId) };
}

const isEphemeral = (c: { op: string }) => c.op === "highlight" || c.op === "focus";

function refusal(error: z.ZodError): AgentCanvasResult {
  const [issue] = error.issues;
  return {
    ok: false,
    error: issue?.code === "too_big" ? "limit" : "invalid",
    message: `${issue?.path.join(".") || "pedido"}: ${issue?.message ?? "inválido"}`,
  };
}
