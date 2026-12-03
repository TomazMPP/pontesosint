/**
 * What a session may reach, checked again on every call: the person picked it
 * when starting, but it may have been deleted or moved since.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { getCanvas, type Canvas } from "@/repo/canvas";
import { one } from "@/repo/core";
import { getReport, type Report } from "@/repo/reports";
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

/**
 * Attributes and relations that still stand and belong to the investigation:
 * of its entities, and global or of this investigation.
 */
export async function statementsInScope(
  db: SqlDriver,
  investigationId: string,
  table: "attribute" | "relation",
  ids: string[],
): Promise<void> {
  const member = "IN (SELECT entity_id FROM investigation_entity WHERE investigation_id = ?)";
  const ends = table === "attribute" ? [`s.entity_id ${member}`] : [`s.source_id ${member}`, `s.target_id ${member}`];
  for (const id of new Set(ids)) {
    const row = await one<{ id: string }>(
      db,
      `SELECT s.id FROM ${table} s
       WHERE s.id = ? AND s.retracted_at IS NULL AND s.review_state <> 'rejected'
         AND (s.investigation_id IS NULL OR s.investigation_id = ?) AND ${ends.join(" AND ")}`,
      [id, investigationId, ...ends.map(() => investigationId)],
    );
    const what = table === "attribute" ? "O atributo" : "A relação";
    if (!row) throw new Error(`${what} ${id} não existe ou não é desta investigação.`);
  }
}

/** The draft report the person picked, live, still a draft and of the session's investigation. */
export async function sessionReport(ctx: ToolCtx): Promise<Report> {
  const investigationId = sessionInvestigation(ctx);
  const { reportId } = ctx.target;
  if (!reportId) {
    throw new Error("Esta sessão não tem relatório. Peça à pessoa para começar uma com a tarefa de relatório.");
  }
  const report = await getReport(ctx.db, reportId);
  if (!report || report.deleted_at) throw new Error("O relatório desta sessão foi excluído.");
  if (report.investigation_id !== investigationId) throw new Error("O relatório desta sessão não é desta investigação.");
  if (report.status !== "draft") {
    throw new Error("O relatório desta sessão foi finalizado; só um rascunho recebe sugestões.");
  }
  return report;
}
