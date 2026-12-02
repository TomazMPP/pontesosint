/**
 * The small steps canvas commands are made of. A `CanvasDraft` applies steps
 * to a copy of the canvas in memory, collects the statements for one atomic
 * commit and works out, before each step, the steps that undo it.
 */
import type { Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { absoluteAt } from "@/domain/canvas-layout";
import type { CommandError } from "@/domain/canvas";
import type { Relation } from "@/domain/model";
import { assertHuman, auditStmt, commit, deleteStmt, insertStmt, one, updateStmt, type Ctx } from "./core";
import {
  getCanvas,
  hiddenRelationIds,
  listAnnotations,
  listNodes,
  patchNodeStmt,
  type Canvas,
  type CanvasAnnotation,
  type CanvasNode,
  type NodePatch,
} from "./canvas";
import { membershipStmts } from "./entities";
import { RELATION_TABLES, relationStmts, type NewRelation } from "./statements";

export const UNDO_REASON = "Desfeito no canvas";

/** Enough of a relation to notice that somebody edited it since. */
export type RelationStamp = Pick<
  Relation,
  "status" | "type" | "label" | "confidence" | "review_state" | "retracted_at" | "updated_at"
>;

export type Step =
  | { step: "insert_nodes"; nodes: CanvasNode[] }
  | { step: "delete_nodes"; ids: string[] }
  | { step: "patch_nodes"; patches: NodePatch[] }
  | { step: "set_parent"; moves: { id: string; parent_id: string | null; x: number; y: number }[] }
  | { step: "insert_annotations"; annotations: CanvasAnnotation[] }
  | { step: "delete_annotations"; ids: string[] }
  | { step: "set_hidden"; relationIds: string[]; hidden: boolean }
  | { step: "create_relation"; input: NewRelation }
  | { step: "set_retracted"; id: string; retracted: boolean; expected: RelationStamp }
  | { step: "add_members"; entityIds: string[] }
  | { step: "remove_members"; entityIds: string[] }
  | { step: "set_evidence_link"; evidenceId: string; entityId: string; linked: boolean };

/** Why a command cannot run, as the result reports it. */
export class CommandFailure extends Error {
  constructor(
    readonly code: CommandError,
    message: string,
  ) {
    super(message);
  }
}

function stampOf(r: RelationStamp): RelationStamp {
  const { status, type, label, confidence, review_state, retracted_at, updated_at } = r;
  return { status, type, label, confidence, review_state, retracted_at, updated_at };
}

export class CanvasDraft {
  /** Undoes what was applied so far. */
  readonly inverse: Step[] = [];
  readonly addedNodeIds: string[] = [];
  readonly addedRelations: Relation[] = [];
  private readonly stmts: Statement[] = [];
  private readonly tables = new Set<string>();
  private structural = false;
  /** Rows written by this draft, which the database does not have yet. */
  private readonly members = new Map<string, boolean>();
  private readonly stamps = new Map<string, RelationStamp>();

  private constructor(
    readonly ctx: Ctx,
    readonly canvas: Canvas,
    readonly nodes: Map<string, CanvasNode>,
    readonly annotations: Map<string, CanvasAnnotation>,
    readonly hidden: Set<string>,
  ) {}

  static async load(ctx: Ctx, canvasId: string): Promise<CanvasDraft> {
    const canvas = await getCanvas(ctx.db, canvasId);
    if (!canvas || canvas.deleted_at) throw new CommandFailure("not_found", "Este canvas não existe mais");
    const [nodes, annotations, hidden] = await Promise.all([
      listNodes(ctx.db, canvasId),
      listAnnotations(ctx.db, canvasId),
      hiddenRelationIds(ctx.db, canvasId),
    ]);
    return new CanvasDraft(
      ctx,
      canvas,
      new Map(nodes.map((n) => [n.id, n])),
      new Map(annotations.map((a) => [a.id, a])),
      new Set(hidden),
    );
  }

  node(id: string): CanvasNode {
    const n = this.nodes.get(id);
    if (!n) throw new CommandFailure("not_found", `O nó ${id} não está mais no canvas`);
    return n;
  }

  findRef(kind: string, refId: string): CanvasNode | undefined {
    return [...this.nodes.values()].find((n) => n.kind === kind && n.ref_id === refId);
  }

  childrenOf(id: string): CanvasNode[] {
    return [...this.nodes.values()].filter((n) => n.parent_id === id);
  }

  async isMember(entityId: string): Promise<boolean> {
    const known = this.members.get(entityId);
    return known ?? (await this.memberRole(entityId)) !== null;
  }

  async apply(step: Step): Promise<void> {
    // Position, size and look are not part of the version.
    if (step.step !== "patch_nodes") this.structural = true;
    switch (step.step) {
      case "insert_nodes":
        return this.insertNodes(step.nodes);
      case "delete_nodes":
        return this.deleteNodes(step.ids);
      case "patch_nodes":
        return this.patchNodes(step.patches);
      case "set_parent":
        return this.setParent(step.moves);
      case "insert_annotations":
        return this.insertAnnotations(step.annotations);
      case "delete_annotations":
        return this.deleteAnnotations(step.ids);
      case "set_hidden":
        return this.setHidden(step.relationIds, step.hidden);
      case "create_relation":
        return this.createRelation(step.input);
      case "set_retracted":
        return this.setRetracted(step.id, step.retracted, step.expected);
      case "add_members":
        return this.addMembers(step.entityIds);
      case "remove_members":
        return this.removeMembers(step.entityIds);
      case "set_evidence_link":
        return this.setEvidenceLink(step.evidenceId, step.entityId, step.linked);
    }
  }

  /** Writes everything in one transaction and returns the canvas version. */
  async commit(): Promise<number> {
    const { id, version } = this.canvas;
    if (this.stmts.length === 0) return version;
    if (!this.structural) {
      await commit(this.ctx, this.stmts, [...this.tables]);
      return version;
    }
    const bump = updateStmt("canvas", { id }, { version: version + 1, updated_at: nowIso() });
    await commit(this.ctx, [bump, ...this.stmts], [...this.tables, "canvas"]);
    return version + 1;
  }

  // ---------------------------------------------------------------- nodes

  private write(table: string, ...stmts: Statement[]) {
    this.tables.add(table);
    this.stmts.push(...stmts);
  }

  /** The last step applied is the first one undone. */
  private undoWith(step: Step) {
    this.inverse.unshift(step);
  }

  private insertNodes(nodes: CanvasNode[]) {
    for (const n of nodes) {
      if (n.ref_id && this.findRef(n.kind, n.ref_id)) {
        throw new CommandFailure("version_conflict", "Um dos itens já voltou ao canvas por outro caminho");
      }
      if (n.parent_id && this.nodes.get(n.parent_id)?.kind !== "group") {
        throw new CommandFailure("not_found", "O grupo não está mais no canvas");
      }
      this.nodes.set(n.id, n);
      this.addedNodeIds.push(n.id);
      this.write(
        "canvas_node",
        insertStmt("canvas_node", { ...n }),
        auditStmt(this.ctx, "create", "canvas_node", n.id, null, n),
      );
    }
    this.undoWith({ step: "delete_nodes", ids: nodes.map((n) => n.id) });
  }

  private deleteNodes(ids: string[]) {
    const gone = new Set(ids.filter((id) => this.nodes.has(id)));
    const released = [...this.nodes.values()].filter((n) => n.parent_id && gone.has(n.parent_id) && !gone.has(n.id));
    if (released.length > 0) {
      this.setParent(released.map((n) => ({ id: n.id, parent_id: null, ...absoluteAt(n, this.nodes) })));
    }
    const loose = [...this.annotations.values()].filter((a) => gone.has(a.from_node) || gone.has(a.to_node));
    if (loose.length > 0) this.deleteAnnotations(loose.map((a) => a.id));

    const nodes = [...this.nodes.values()].filter((n) => gone.has(n.id));
    for (const n of nodes) {
      this.nodes.delete(n.id);
      this.write(
        "canvas_node",
        deleteStmt("canvas_node", { id: n.id }),
        auditStmt(this.ctx, "delete", "canvas_node", n.id, n, null),
      );
    }
    // Groups come back before what is inside them.
    const order = [...nodes].sort((a, b) => Number(a.kind !== "group") - Number(b.kind !== "group"));
    if (nodes.length > 0) this.undoWith({ step: "insert_nodes", nodes: order });
  }

  private patchNodes(patches: NodePatch[]) {
    const before: NodePatch[] = [];
    for (const patch of patches) {
      const n = this.nodes.get(patch.id);
      if (!n) continue;
      const keys = Object.keys(patch) as (keyof NodePatch)[];
      before.push(Object.fromEntries(keys.map((k) => [k, n[k]])) as unknown as NodePatch);
      this.nodes.set(n.id, { ...n, ...patch });
      this.write("canvas_node", patchNodeStmt(this.canvas.id, patch));
    }
    if (before.length > 0) this.undoWith({ step: "patch_nodes", patches: before });
  }

  private setParent(moves: { id: string; parent_id: string | null; x: number; y: number }[]) {
    const before: typeof moves = [];
    for (const { id, parent_id, x, y } of moves) {
      const n = this.nodes.get(id);
      if (!n) continue;
      if (parent_id && this.nodes.get(parent_id)?.kind !== "group") {
        throw new CommandFailure("not_found", "O grupo não está mais no canvas");
      }
      before.push({ id, parent_id: n.parent_id, x: n.x, y: n.y });
      this.nodes.set(id, { ...n, parent_id, x, y });
      this.write(
        "canvas_node",
        updateStmt("canvas_node", { id }, { parent_id, x, y, updated_at: nowIso() }),
        auditStmt(
          this.ctx,
          parent_id ? "link" : "unlink",
          "canvas_node",
          id,
          { parent_id: n.parent_id },
          { parent_id },
        ),
      );
    }
    if (before.length > 0) this.undoWith({ step: "set_parent", moves: before });
  }

  // ---------------------------------------------------------------- annotations

  private insertAnnotations(annotations: CanvasAnnotation[]) {
    for (const a of annotations) {
      this.node(a.from_node);
      this.node(a.to_node);
      this.annotations.set(a.id, a);
      this.write(
        "canvas_annotation",
        insertStmt("canvas_annotation", { ...a }),
        auditStmt(this.ctx, "create", "canvas_annotation", a.id, null, a),
      );
    }
    this.undoWith({ step: "delete_annotations", ids: annotations.map((a) => a.id) });
  }

  private deleteAnnotations(ids: string[]) {
    const gone = ids.flatMap((id) => this.annotations.get(id) ?? []);
    for (const a of gone) {
      this.annotations.delete(a.id);
      this.write(
        "canvas_annotation",
        deleteStmt("canvas_annotation", { id: a.id }),
        auditStmt(this.ctx, "delete", "canvas_annotation", a.id, a, null),
      );
    }
    if (gone.length > 0) this.undoWith({ step: "insert_annotations", annotations: gone });
  }

  // ---------------------------------------------------------------- relations

  private setHidden(relationIds: string[], hidden: boolean) {
    const canvasId = this.canvas.id;
    const ids = [...new Set(relationIds)].filter((id) => this.hidden.has(id) !== hidden);
    for (const id of ids) {
      const key = { canvas_id: canvasId, relation_id: id };
      if (hidden) this.hidden.add(id);
      else this.hidden.delete(id);
      this.write(
        "canvas_hidden_relation",
        hidden ? insertStmt("canvas_hidden_relation", key) : deleteStmt("canvas_hidden_relation", key),
        auditStmt(
          this.ctx,
          hidden ? "link" : "unlink",
          "canvas_hidden_relation",
          `${canvasId}:${id}`,
          hidden ? null : { relation_id: id },
          hidden ? { relation_id: id } : null,
        ),
      );
    }
    if (ids.length > 0) this.undoWith({ step: "set_hidden", relationIds: ids, hidden: !hidden });
  }

  private createRelation(input: NewRelation) {
    const { relation, stmts, tables } = relationStmts(this.ctx, input);
    this.addedRelations.push(relation);
    this.stmts.push(...stmts);
    for (const t of tables) this.tables.add(t);
    this.stamps.set(relation.id, stampOf(relation));
    this.undoWith({ step: "set_retracted", id: relation.id, retracted: true, expected: stampOf(relation) });
  }

  /** Undo and redo of a drawn link. Refuses when the relation changed meanwhile. */
  private async setRetracted(id: string, retracted: boolean, expected: RelationStamp) {
    const current =
      this.stamps.get(id) ?? (await one<RelationStamp>(this.ctx.db, "SELECT * FROM relation WHERE id = ?", [id]));
    if (!current) throw new CommandFailure("not_found", "A relação não existe mais");
    if (JSON.stringify(stampOf(current)) !== JSON.stringify(expected)) {
      throw new CommandFailure("version_conflict", "A relação foi alterada depois deste passo");
    }
    const now = nowIso();
    const next = { retracted_at: retracted ? now : null, updated_at: now };
    const reason = retracted ? UNDO_REASON : null;
    this.stamps.set(id, { ...expected, ...next });
    for (const t of RELATION_TABLES) this.tables.add(t);
    this.stmts.push(
      updateStmt("relation", { id }, { ...next, retraction_reason: reason, updated_by: this.ctx.actor }),
      auditStmt(
        { ...this.ctx, reason: reason ?? undefined },
        retracted ? "retract" : "restore",
        "relation",
        id,
        { retracted_at: expected.retracted_at },
        { retracted_at: next.retracted_at },
      ),
    );
    this.undoWith({ step: "set_retracted", id, retracted: !retracted, expected: { ...expected, ...next } });
  }

  // ---------------------------------------------------------------- investigation and evidence

  private async memberRole(entityId: string): Promise<string | null> {
    const row = await one<{ role: string }>(
      this.ctx.db,
      "SELECT role FROM investigation_entity WHERE investigation_id = ? AND entity_id = ?",
      [this.canvas.investigation_id, entityId],
    );
    return row?.role ?? null;
  }

  private async addMembers(entityIds: string[]) {
    const added: string[] = [];
    for (const id of new Set(entityIds)) {
      if (await this.isMember(id)) continue;
      added.push(id);
      this.members.set(id, true);
      this.write("investigation_entity", ...membershipStmts(this.ctx, this.canvas.investigation_id, id, "related"));
    }
    if (added.length > 0) this.undoWith({ step: "remove_members", entityIds: added });
  }

  /** Only memberships that are still as the canvas left them. */
  private async removeMembers(entityIds: string[]) {
    const inv = this.canvas.investigation_id;
    const removed: string[] = [];
    for (const id of entityIds) {
      if ((await this.memberRole(id)) !== "related") continue;
      removed.push(id);
      this.members.set(id, false);
      this.write(
        "investigation_entity",
        deleteStmt("investigation_entity", { investigation_id: inv, entity_id: id }),
        auditStmt(this.ctx, "unlink", "investigation_entity", `${inv}:${id}`, { role: "related" }, null),
      );
    }
    if (removed.length > 0) this.undoWith({ step: "add_members", entityIds: removed });
  }

  private async setEvidenceLink(evidenceId: string, entityId: string, linked: boolean) {
    const key = { evidence_id: evidenceId, entity_id: entityId };
    const exists = await one(this.ctx.db, "SELECT 1 FROM evidence_entity WHERE evidence_id = ? AND entity_id = ?", [
      evidenceId,
      entityId,
    ]);
    if ((exists !== null) === linked) return;
    this.write(
      "evidence_entity",
      linked ? insertStmt("evidence_entity", { ...key, created_at: nowIso() }) : deleteStmt("evidence_entity", key),
      auditStmt(
        this.ctx,
        linked ? "link" : "unlink",
        "evidence_entity",
        `${evidenceId}:${entityId}`,
        linked ? null : { entity_id: entityId },
        linked ? { entity_id: entityId } : null,
      ),
    );
    this.undoWith({ step: "set_evidence_link", evidenceId, entityId, linked: !linked });
  }
}

/** Runs the steps of an undo or a redo as one commit; returns their inverse. */
export async function runSteps(ctx: Ctx, canvasId: string, steps: Step[]) {
  assertHuman(ctx, "Desfazer e refazer são ações de uma pessoa");
  const draft = await CanvasDraft.load(ctx, canvasId);
  for (const step of steps) await draft.apply(step);
  return { version: await draft.commit(), inverse: draft.inverse };
}
