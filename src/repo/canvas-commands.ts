/**
 * Runs a batch of canvas commands as one atomic commit. People and the agent
 * use the same path; the agent gets fewer commands and limits, and what it
 * asserts waits for review. The actor is set by our code, never by the model.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import {
  AGENT_LIMITS,
  AGENT_OPS,
  DRAFT_STATUSES,
  EXPAND_LIMIT,
  relationTypesBetween,
  type CanvasCommand,
  type CanvasOp,
  type CommandBatch,
  type CommandResult,
  type EphemeralCommand,
  type NodeRef,
} from "@/domain/canvas";
import {
  absoluteAt,
  boundsOf,
  freeSpot,
  GROUP_PADDING,
  layoutCanvas,
  NODE_SIZE,
  nodeSize,
  ring,
  type LayoutRunner,
} from "@/domain/canvas-layout";
import type { EntityType } from "@/domain/model";
import { ConflictError, isMachine, newId, NotFoundError, PermissionError, type Ctx } from "./core";
import { canvasNeighbors, linksAmong, liveRefs, reachableRefs, type CanvasNode, type NodePatch } from "./canvas";
import { CanvasDraft, CommandFailure, type Step } from "./canvas-steps";

/** Commands that change what is on the canvas, and so its version. */
const STRUCTURAL: ReadonlySet<CanvasOp> = new Set<CanvasOp>([
  "add_nodes",
  "remove_nodes",
  "connect",
  "link_evidence",
  "annotate",
  "add_text",
  "group",
  "ungroup",
  "hide_relations",
  "expand",
]);

export interface BatchOutcome {
  result: CommandResult;
  /** Nodes that were not there before. */
  addedNodeIds: string[];
  /** Steps that undo the batch. Empty when nothing was written. */
  inverse: Step[];
  /** View commands, for who has the canvas open. */
  effects: EphemeralCommand[];
}

type Command<O extends CanvasOp> = Extract<CanvasCommand, { op: O }>;

const invalid = (message: string) => new CommandFailure("invalid", message);

// ------------------------------------------------------------------ batch

export async function runBatch(db: SqlDriver, batch: CommandBatch, layout: LayoutRunner): Promise<BatchOutcome> {
  const ctx: Ctx = { db, actor: batch.actor, reason: batch.rationale };
  try {
    checkAgent(batch);
    const draft = await CanvasDraft.load(ctx, batch.canvasId);
    if (batch.commands.some((c) => STRUCTURAL.has(c.op)) && draft.canvas.version !== batch.baseVersion) {
      throw new ConflictError("O canvas mudou em outro lugar; recarregue e tente de novo");
    }
    if (isMachine(batch.actor)) await checkReach(draft, batch.commands);

    const nodeIds: string[] = [];
    const effects: EphemeralCommand[] = [];
    for (const command of batch.commands) {
      if (command.op === "highlight" || command.op === "focus") {
        command.nodeIds?.forEach((id) => draft.node(id));
        effects.push(command);
        continue;
      }
      nodeIds.push(...(await runCommand(draft, command, layout)));
      if (isMachine(batch.actor) && draft.addedNodeIds.length > AGENT_LIMITS.nodes) {
        throw new CommandFailure("limit", `No máximo ${AGENT_LIMITS.nodes} nós por vez`);
      }
    }
    const version = await draft.commit();
    const relationIds = draft.addedRelations.map((r) => r.id);
    const { addedNodeIds, inverse } = draft;
    return { result: { ok: true, version, nodeIds, relationIds }, addedNodeIds, inverse, effects };
  } catch (e) {
    return { result: failure(e), addedNodeIds: [], inverse: [], effects: [] };
  }
}

/** Errors the sender can act on become a result; anything else is a bug and goes up. */
export function failure(e: unknown): CommandResult & { ok: false } {
  const result = (error: (CommandResult & { ok: false })["error"]) => ({
    ok: false as const,
    error,
    message: (e as Error).message,
  });
  if (e instanceof CommandFailure) return result(e.code);
  if (e instanceof ConflictError) return result("version_conflict");
  if (e instanceof PermissionError) return result("forbidden");
  if (e instanceof NotFoundError) return result("not_found");
  throw e;
}

// ------------------------------------------------------------------ what the agent may do

function checkAgent({ actor, commands }: CommandBatch) {
  if (!isMachine(actor)) return;
  const refused = commands.find((c) => !(AGENT_OPS as readonly string[]).includes(c.op));
  if (refused) throw new CommandFailure("forbidden", `O agente não pode usar o comando ${refused.op}`);
  if (commands.length > AGENT_LIMITS.commands) {
    throw new CommandFailure("limit", `No máximo ${AGENT_LIMITS.commands} comandos por vez`);
  }
  if (commands.some((c) => c.op === "highlight" && (c.ttlMs ?? 0) > AGENT_LIMITS.highlightMs)) {
    throw new CommandFailure("limit", `Um destaque dura no máximo ${AGENT_LIMITS.highlightMs / 1000} s`);
  }
}

/** The agent only brings in what the investigation or the canvas already reaches. */
async function checkReach(draft: CanvasDraft, commands: CanvasCommand[]) {
  const refs = commands.flatMap((c): NodeRef[] => {
    if (c.op === "add_nodes") return c.nodes.map((n) => n.ref);
    if (c.op === "connect") return (c.evidenceIds ?? []).map((id) => ({ kind: "evidence", id }));
    return [];
  });
  const reach = await reachableRefs(draft.ctx.db, draft.canvas, refs);
  const far = refs.find((r) => !reach.has(`${r.kind}:${r.id}`));
  if (far) {
    throw new CommandFailure("forbidden", `O item ${far.id} não é da investigação nem vizinho do canvas`);
  }
}

// ------------------------------------------------------------------ commands

/** Runs one command on the draft; returns the nodes it added or found. */
async function runCommand(
  draft: CanvasDraft,
  c: Exclude<CanvasCommand, EphemeralCommand>,
  layout: LayoutRunner,
): Promise<string[]> {
  switch (c.op) {
    case "add_nodes":
      return addNodes(draft, c);
    case "expand":
      return expand(draft, c);
    case "group":
      return makeGroup(draft, c);
    case "add_text":
      return addText(draft, c);
    case "remove_nodes":
      c.nodeIds.forEach((id) => draft.node(id));
      await draft.apply({ step: "delete_nodes", ids: c.nodeIds });
      return [];
    case "ungroup":
      mustBe(draft, c.groupId, "group");
      await draft.apply({ step: "delete_nodes", ids: [c.groupId] });
      return [];
    case "connect":
      await connect(draft, c);
      return [];
    case "link_evidence":
      await linkEvidence(draft, c);
      return [];
    case "annotate":
      await annotate(draft, c);
      return [];
    case "hide_relations":
      await hideRelations(draft, c);
      return [];
    case "move_nodes":
      return patch(draft, c.moves.map((m) => ({ id: m.nodeId, x: finite(m.x), y: finite(m.y) })));
    case "resize_node":
      if (!(c.w > 0 && c.h > 0)) throw invalid("O tamanho do nó precisa ser maior que zero");
      return patch(draft, [{ id: c.nodeId, w: finite(c.w), h: finite(c.h) }]);
    case "set_style":
      return patch(draft, c.nodeIds.map((id) => ({ id, style: { color: c.color } })));
    case "pin":
      return patch(draft, c.nodeIds.map((id) => ({ id, pinned: c.pinned })));
    case "collapse":
      mustBe(draft, c.groupId, "group");
      return patch(draft, [{ id: c.groupId, collapsed: c.collapsed }]);
    case "layout":
      return runLayout(draft, c, layout);
  }
}

function finite(n: number): number {
  if (!Number.isFinite(n)) throw invalid("Posição inválida");
  return n;
}

function text(value: string, what: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw invalid(`${what} é obrigatório`);
  return trimmed;
}

function mustBe(draft: CanvasDraft, id: string, kind: CanvasNode["kind"]): CanvasNode {
  const n = draft.node(id);
  if (n.kind !== kind) throw invalid("Este comando não vale para este tipo de nó");
  return n;
}

async function patch(draft: CanvasDraft, patches: NodePatch[]): Promise<string[]> {
  patches.forEach((p) => draft.node(p.id));
  await draft.apply({ step: "patch_nodes", patches });
  return [];
}

function newNode(draft: CanvasDraft, node: Pick<CanvasNode, "kind" | "x" | "y"> & Partial<CanvasNode>): CanvasNode {
  const now = nowIso();
  return {
    id: newId(),
    canvas_id: draft.canvas.id,
    ref_id: null,
    parent_id: null,
    label: null,
    w: null,
    h: null,
    pinned: false,
    collapsed: false,
    style: {},
    z: 0,
    added_by: draft.ctx.actor,
    created_at: now,
    updated_at: now,
    ...node,
  };
}

/** Puts refs on the canvas; entities join the investigation in the same commit. */
async function placeRefs(draft: CanvasDraft, refs: (Pick<CanvasNode, "x" | "y"> & { ref: NodeRef; parentId?: string })[]) {
  const nodes = refs.map(({ ref, parentId, x, y }) =>
    newNode(draft, { kind: ref.kind, ref_id: ref.id, parent_id: parentId ?? null, x, y }),
  );
  if (nodes.length === 0) return [];
  const entityIds = refs.filter((r) => r.ref.kind === "entity").map((r) => r.ref.id);
  await draft.apply({ step: "add_members", entityIds });
  await draft.apply({ step: "insert_nodes", nodes });
  return nodes.map((n) => n.id);
}

async function addNodes(draft: CanvasDraft, c: Command<"add_nodes">): Promise<string[]> {
  const live = await liveRefs(draft.ctx.db, c.nodes.map((n) => n.ref));
  const missing = c.nodes.find(({ ref }) => !live.has(`${ref.kind}:${ref.id}`));
  if (missing) throw new CommandFailure("not_found", `O item ${missing.ref.id} não existe mais`);

  const ids: string[] = [];
  for (const { ref, at, parentId } of c.nodes) {
    const existing = draft.findRef(ref.kind, ref.id);
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    if (parentId) mustBe(draft, parentId, "group");
    const spot = at ?? (parentId ? groupSpot(draft, parentId) : freeSpot([...draft.nodes.values()]));
    ids.push(...(await placeRefs(draft, [{ ref, parentId, x: finite(spot.x), y: finite(spot.y) }])));
  }
  return ids;
}

function groupSpot(draft: CanvasDraft, groupId: string) {
  const row = draft.childrenOf(groupId).length;
  return { x: GROUP_PADDING.side, y: GROUP_PADDING.top + row * (NODE_SIZE.evidence.h + GROUP_PADDING.side) };
}

async function expand(draft: CanvasDraft, c: Command<"expand">): Promise<string[]> {
  const node = mustBe(draft, c.nodeId, "entity");
  const limit = c.limit ?? EXPAND_LIMIT;
  if (!(limit >= 1 && limit <= EXPAND_LIMIT)) throw invalid(`Expandir traz de 1 a ${EXPAND_LIMIT} vizinhos`);
  const found = await canvasNeighbors(draft.ctx.db, draft.canvas.id, node.ref_id!, {
    relationTypes: c.relationTypes,
  });
  const refs = new Map<string, NodeRef>();
  for (const { kind, id } of found) {
    if (!draft.findRef(kind, id)) refs.set(id, { kind, id });
  }
  const chosen = [...refs.values()].slice(0, limit);
  const spots = ring(absoluteAt(node, draft.nodes), chosen.length);
  return placeRefs(draft, chosen.map((ref, i) => ({ ref, ...spots[i]! })));
}

async function makeGroup(draft: CanvasDraft, c: Command<"group">): Promise<string[]> {
  const label = text(c.label, "O nome do grupo");
  const members = [...new Set(c.nodeIds)].map((id) => draft.node(id));
  if (members.length === 0) throw invalid("Um grupo precisa de pelo menos um nó");
  if (members.some((n) => n.kind === "group")) throw invalid("Um grupo não pode entrar em outro grupo");
  const boxes = members.map((n) => ({ ...absoluteAt(n, draft.nodes), ...nodeSize(n) }));
  const bounds = boundsOf(boxes);
  const { side, top } = GROUP_PADDING;
  const group = newNode(draft, {
    kind: "group",
    label,
    x: bounds.x - side,
    y: bounds.y - top,
    w: bounds.w + 2 * side,
    h: bounds.h + top + side,
    z: -1,
    style: c.color ? { color: c.color } : {},
  });
  await draft.apply({ step: "insert_nodes", nodes: [group] });
  const moves = members.map((n, i) => ({
    id: n.id,
    parent_id: group.id,
    x: boxes[i]!.x - group.x,
    y: boxes[i]!.y - group.y,
  }));
  await draft.apply({ step: "set_parent", moves });
  return [group.id];
}

async function addText(draft: CanvasDraft, c: Command<"add_text">): Promise<string[]> {
  const node = newNode(draft, {
    kind: "text",
    label: text(c.label, "O texto"),
    x: finite(c.at.x),
    y: finite(c.at.y),
  });
  await draft.apply({ step: "insert_nodes", nodes: [node] });
  return [node.id];
}

async function connect(draft: CanvasDraft, c: Command<"connect">) {
  const db = draft.ctx.db;
  const [from, to] = [mustBe(draft, c.from, "entity"), mustBe(draft, c.to, "entity")];
  if (from.id === to.id) throw invalid("Uma ligação precisa de dois nós diferentes");
  const ends = [from.ref_id!, to.ref_id!];
  const rows = await db.select<{ id: string; type: EntityType }>(
    "SELECT id, type FROM entity WHERE id IN (?, ?) AND deleted_at IS NULL",
    ends,
  );
  const [source, target] = ends.map((id) => rows.find((r) => r.id === id));
  if (!source || !target) throw new CommandFailure("not_found", "Uma das entidades foi excluída");
  if (!relationTypesBetween(source.type, target.type).some((r) => r.type === c.type)) {
    throw invalid("Este tipo de relação não vale entre essas entidades");
  }
  const status = c.status ?? "hypothesis";
  if (!DRAFT_STATUSES.includes(status)) {
    throw new CommandFailure("forbidden", "Uma ligação desenhada nunca nasce como fato");
  }
  if (c.confidence !== undefined && !(c.confidence >= 0 && c.confidence <= 100)) {
    throw invalid("A confiança vai de 0 a 100");
  }
  const evidenceIds = c.evidenceIds ?? [];
  const live = await liveRefs(db, evidenceIds.map((id) => ({ kind: "evidence", id })));
  if (evidenceIds.some((id) => !live.has(`evidence:${id}`))) {
    throw new CommandFailure("not_found", "Uma das evidências não existe mais");
  }
  await draft.apply({
    step: "create_relation",
    input: {
      sourceId: source.id,
      targetId: target.id,
      type: c.type,
      status,
      confidence: c.confidence,
      evidenceIds,
      investigationId: draft.canvas.investigation_id,
    },
  });
}

async function linkEvidence(draft: CanvasDraft, c: Command<"link_evidence">) {
  const evidence = mustBe(draft, c.evidenceNode, "evidence");
  const entity = mustBe(draft, c.entityNode, "entity");
  await draft.apply({
    step: "set_evidence_link",
    evidenceId: evidence.ref_id!,
    entityId: entity.ref_id!,
    linked: true,
  });
}

async function annotate(draft: CanvasDraft, c: Command<"annotate">) {
  if (c.from === c.to) throw invalid("Uma ligação precisa de dois nós diferentes");
  const now = nowIso();
  const annotation = {
    id: newId(),
    canvas_id: draft.canvas.id,
    from_node: draft.node(c.from).id,
    to_node: draft.node(c.to).id,
    label: c.label?.trim() || null,
    style: {},
    created_by: draft.ctx.actor,
    created_at: now,
    updated_at: now,
  };
  await draft.apply({ step: "insert_annotations", annotations: [annotation] });
}

async function hideRelations(draft: CanvasDraft, c: Command<"hide_relations">) {
  const rows = await draft.ctx.db.select<{ id: string }>(
    "SELECT id FROM relation WHERE id IN (SELECT value FROM json_each(?))",
    [c.relationIds],
  );
  if (rows.length < new Set(c.relationIds).size) {
    throw new CommandFailure("not_found", "Uma das relações não existe mais");
  }
  await draft.apply({ step: "set_hidden", relationIds: c.relationIds, hidden: c.hidden });
}

async function runLayout(draft: CanvasDraft, c: Command<"layout">, layout: LayoutRunner): Promise<string[]> {
  if (c.algorithm === "radial" && !c.rootNodeId) throw invalid("O layout radial precisa de um nó central");
  if (c.rootNodeId) draft.node(c.rootNodeId);
  if (c.scope.kind === "nodes") c.scope.nodeIds.forEach((id) => draft.node(id));

  const nodes = [...draft.nodes.values()];
  const nodeOf = new Map(nodes.flatMap((n) => (n.ref_id ? [[n.ref_id, n.id]] : [])));
  const links = await linksAmong(draft.ctx.db, draft.canvas, [...nodeOf.keys()]);
  const edges = [
    ...links.filter((l) => !l.relation_id || !draft.hidden.has(l.relation_id)),
    ...draft.addedRelations.map((r) => ({ from_id: r.source_id, to_id: r.target_id })),
  ].map((l) => ({ from: nodeOf.get(l.from_id)!, to: nodeOf.get(l.to_id)! }));

  const { algorithm, scope, rootNodeId } = c;
  const moves = await layoutCanvas({ algorithm, scope, rootNodeId, nodes, edges }, layout);
  return patch(draft, moves);
}
