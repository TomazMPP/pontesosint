/**
 * What a session may reach, checked again on every call: the person picked it
 * when starting, but it may have been deleted or moved since.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { getCanvas, type Canvas } from "@/repo/canvas";
import { one } from "@/repo/core";
import type { ToolCtx } from "../types";

export function sessionInvestigation(ctx: Pick<ToolCtx, "investigationId">): string {
  if (!ctx.investigationId) throw new Error("Esta sessão não tem investigação.");
  return ctx.investigationId;
}

/** The canvas the person picked, live and still of the session's investigation. */
export async function sessionCanvas(ctx: ToolCtx): Promise<Canvas> {
  const investigationId = sessionInvestigation(ctx);
  const { canvasId } = ctx.target;
  if (!canvasId) throw new Error("Esta sessão não tem canvas. Peça à pessoa para começar uma com a tarefa de canvas.");
  const canvas = await getCanvas(ctx.db, canvasId);
  if (!canvas || canvas.deleted_at) throw new Error("O canvas desta sessão foi excluído.");
  if (canvas.investigation_id !== investigationId) throw new Error("O canvas desta sessão não é desta investigação.");
  return canvas;
}

/** Evidence that is live and part of the investigation. Names the first one that is not. */
export async function evidenceInScope(db: SqlDriver, investigationId: string, ids: string[]): Promise<void> {
  for (const id of new Set(ids)) {
    const row = await one<{ id: string }>(
      db,
      `SELECT e.id FROM evidence e JOIN investigation_evidence ie ON ie.evidence_id = e.id
       WHERE e.id = ? AND ie.investigation_id = ? AND e.deleted_at IS NULL`,
      [id, investigationId],
    );
    if (!row) throw new Error(`A evidência ${id} não existe ou não é desta investigação.`);
  }
}

/** Entities that are live and part of the investigation. Names the first one that is not. */
export async function entitiesInScope(db: SqlDriver, investigationId: string, ids: string[]): Promise<void> {
  for (const id of new Set(ids)) {
    const row = await one<{ id: string }>(
      db,
      `SELECT e.id FROM entity e JOIN investigation_entity ie ON ie.entity_id = e.id
       WHERE e.id = ? AND ie.investigation_id = ? AND e.deleted_at IS NULL`,
      [id, investigationId],
    );
    if (!row) throw new Error(`A entidade ${id} não existe ou não é desta investigação.`);
  }
}
