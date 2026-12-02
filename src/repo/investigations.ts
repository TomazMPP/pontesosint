/**
 * Investigations are workspaces over the global knowledge base: they group
 * entities, evidence, notes, canvases and reports without owning the facts.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import type { Investigation } from "@/domain/model";
import {
  auditStmt,
  changed,
  commit,
  deleteStmt,
  insertStmt,
  isMachine,
  mustGet,
  newId,
  one,
  PermissionError,
  updateStmt,
  type Ctx,
} from "./core";

export const INVESTIGATION_TABLES = ["investigation", "search_doc"];

export interface InvestigationSummary extends Investigation {
  entity_count: number;
  person_count: number;
  evidence_count: number;
  note_count: number;
}

export async function listInvestigations(
  db: SqlDriver,
  f: { status?: Investigation["status"][]; includeDeleted?: boolean } = {},
): Promise<InvestigationSummary[]> {
  const where: string[] = [];
  const params: string[] = [];
  if (!f.includeDeleted) where.push("i.deleted_at IS NULL");
  if (f.status?.length) {
    where.push(`i.status IN (${f.status.map(() => "?").join(", ")})`);
    params.push(...f.status);
  }
  return db.select<InvestigationSummary>(
    `SELECT i.*,
       (SELECT count(*) FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
         WHERE ie.investigation_id = i.id AND e.deleted_at IS NULL) AS entity_count,
       (SELECT count(*) FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
         WHERE ie.investigation_id = i.id AND e.deleted_at IS NULL AND e.type = 'person') AS person_count,
       (SELECT count(*) FROM investigation_evidence ie JOIN evidence ev ON ev.id = ie.evidence_id
         WHERE ie.investigation_id = i.id AND ev.deleted_at IS NULL) AS evidence_count,
       (SELECT count(*) FROM note n WHERE n.investigation_id = i.id AND n.deleted_at IS NULL) AS note_count
     FROM investigation i
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY CASE i.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'closed' THEN 2 ELSE 3 END,
              i.updated_at DESC`,
    params,
  );
}

export async function getInvestigation(db: SqlDriver, id: string): Promise<Investigation | null> {
  return one<Investigation>(db, "SELECT * FROM investigation WHERE id = ?", [id]);
}

export interface NewInvestigation {
  title: string;
  purpose?: string | null;
  summary?: string | null;
}

export async function createInvestigation(ctx: Ctx, input: NewInvestigation): Promise<Investigation> {
  const title = input.title.trim();
  if (!title) throw new Error("O título é obrigatório");
  const now = nowIso();
  const row: Investigation = {
    id: newId(),
    title,
    purpose: input.purpose?.trim() || null,
    summary: input.summary?.trim() || null,
    status: "active",
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  // Every investigation starts with one canvas so the graph is one click away.
  const canvas = {
    id: newId(),
    investigation_id: row.id,
    name: "Canvas principal",
    created_at: now,
    updated_at: now,
  };
  await commit(
    ctx,
    [
      insertStmt("investigation", row as unknown as Record<string, string | null>),
      insertStmt("canvas", canvas),
      auditStmt(ctx, "create", "investigation", row.id, null, row),
    ],
    [...INVESTIGATION_TABLES, "canvas"],
  );
  return row;
}

export interface InvestigationPatch {
  title?: string;
  purpose?: string | null;
  summary?: string | null;
  status?: Investigation["status"];
}

export async function updateInvestigation(ctx: Ctx, id: string, patch: InvestigationPatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "investigation", id);
  if (patch.title !== undefined && !patch.title.trim()) throw new Error("O título é obrigatório");
  const next = {
    title: patch.title?.trim(),
    purpose: patch.purpose === undefined ? undefined : patch.purpose?.trim() || null,
    summary: patch.summary === undefined ? undefined : patch.summary?.trim() || null,
    status: patch.status,
  };
  const diff = changed(current, next);
  if (!diff.any) return;
  await commit(
    ctx,
    [
      updateStmt("investigation", { id }, { ...next, updated_at: nowIso() }),
      auditStmt(ctx, "update", "investigation", id, diff.before, diff.after),
    ],
    INVESTIGATION_TABLES,
  );
}

export async function deleteInvestigation(ctx: Ctx, id: string): Promise<void> {
  if (isMachine(ctx.actor)) throw new PermissionError("Exclusão exige aprovação humana");
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("investigation", { id }, { deleted_at: now, updated_at: now }),
      auditStmt(ctx, "delete", "investigation", id, { deleted_at: null }, { deleted_at: now }),
    ],
    INVESTIGATION_TABLES,
  );
}

export async function restoreInvestigation(ctx: Ctx, id: string): Promise<void> {
  await commit(
    ctx,
    [
      updateStmt("investigation", { id }, { deleted_at: null, updated_at: nowIso() }),
      auditStmt(ctx, "restore", "investigation", id, null, { deleted_at: null }),
    ],
    INVESTIGATION_TABLES,
  );
}

// ------------------------------------------------------------------ membership

export type MemberRole = "subject" | "related" | "reference";

export async function addToInvestigation(
  ctx: Ctx,
  investigationId: string,
  entityIds: string[],
  role: MemberRole = "related",
): Promise<void> {
  if (entityIds.length === 0) return;
  const now = nowIso();
  await commit(
    ctx,
    entityIds.flatMap((entityId) => [
      {
        sql: `INSERT INTO investigation_entity (investigation_id, entity_id, role, added_at, added_by)
              VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        params: [investigationId, entityId, role, now, ctx.actor],
      },
      auditStmt(ctx, "link", "investigation_entity", `${investigationId}:${entityId}`, null, { role }),
    ]),
    ["investigation_entity"],
  );
}

export async function setMemberRole(ctx: Ctx, investigationId: string, entityId: string, role: MemberRole) {
  await commit(
    ctx,
    [
      updateStmt("investigation_entity", { investigation_id: investigationId, entity_id: entityId }, { role }),
      auditStmt(ctx, "update", "investigation_entity", `${investigationId}:${entityId}`, null, { role }),
    ],
    ["investigation_entity"],
  );
}

export async function removeFromInvestigation(ctx: Ctx, investigationId: string, entityId: string) {
  await commit(
    ctx,
    [
      deleteStmt("investigation_entity", { investigation_id: investigationId, entity_id: entityId }),
      auditStmt(ctx, "unlink", "investigation_entity", `${investigationId}:${entityId}`, null, null),
    ],
    ["investigation_entity"],
  );
}

export async function memberRoles(db: SqlDriver, investigationId: string) {
  const rows = await db.select<{ entity_id: string; role: MemberRole }>(
    "SELECT entity_id, role FROM investigation_entity WHERE investigation_id = ?",
    [investigationId],
  );
  return new Map(rows.map((r) => [r.entity_id, r.role]));
}

export async function addEvidenceToInvestigation(ctx: Ctx, investigationId: string, evidenceIds: string[]) {
  if (evidenceIds.length === 0) return;
  const now = nowIso();
  await commit(
    ctx,
    evidenceIds.map((evidenceId) => ({
      sql: `INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at)
            VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
      params: [investigationId, evidenceId, now],
    })),
    ["investigation_evidence"],
  );
}

export async function removeEvidenceFromInvestigation(ctx: Ctx, investigationId: string, evidenceId: string) {
  await commit(
    ctx,
    [deleteStmt("investigation_evidence", { investigation_id: investigationId, evidence_id: evidenceId })],
    ["investigation_evidence"],
  );
}
