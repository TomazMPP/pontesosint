/**
 * Investigations are workspaces over the global knowledge base: they group
 * entities, evidence, notes, canvases and reports without owning the facts.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import type { Investigation } from "@/domain/model";
import { membershipStmts } from "./entities";
import { evidenceMembershipStmts } from "./evidence";
import {
  assertHuman,
  auditStmt,
  changed,
  commit,
  deleteStmt,
  insertStmt,
  mustGet,
  newId,
  one,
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
      auditStmt(ctx, "create", "investigation", row.id, null, row),
      insertStmt("canvas", canvas),
      auditStmt(ctx, "create", "canvas", canvas.id, null, canvas),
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
  assertHuman(ctx, "Editar a investigação exige aprovação humana");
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
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const current = await mustGet<Investigation>(ctx.db, "investigation", id);
  if (current.deleted_at) return;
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
  assertHuman(ctx, "Restauração exige aprovação humana");
  const current = await mustGet<Investigation>(ctx.db, "investigation", id);
  if (!current.deleted_at) return;
  await commit(
    ctx,
    [
      updateStmt("investigation", { id }, { deleted_at: null, updated_at: nowIso() }),
      auditStmt(ctx, "restore", "investigation", id, { deleted_at: current.deleted_at }, { deleted_at: null }),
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
  const members = await memberRoles(ctx.db, investigationId);
  const fresh = [...new Set(entityIds)].filter((id) => !members.has(id));
  if (fresh.length === 0) return;
  await commit(
    ctx,
    fresh.flatMap((entityId) => membershipStmts(ctx, investigationId, entityId, role)),
    ["investigation_entity"],
  );
}

async function memberRole(db: SqlDriver, investigationId: string, entityId: string): Promise<MemberRole | null> {
  const row = await one<{ role: MemberRole }>(
    db,
    "SELECT role FROM investigation_entity WHERE investigation_id = ? AND entity_id = ?",
    [investigationId, entityId],
  );
  return row?.role ?? null;
}

export async function setMemberRole(ctx: Ctx, investigationId: string, entityId: string, role: MemberRole) {
  assertHuman(ctx, "Mudar o papel na investigação exige aprovação humana");
  const before = await memberRole(ctx.db, investigationId, entityId);
  if (!before) throw new Error("A entidade não faz parte desta investigação");
  if (before === role) return;
  await commit(
    ctx,
    [
      updateStmt("investigation_entity", { investigation_id: investigationId, entity_id: entityId }, { role }),
      auditStmt(ctx, "update", "investigation_entity", `${investigationId}:${entityId}`, { role: before }, { role }),
    ],
    ["investigation_entity"],
  );
}

export async function removeFromInvestigation(ctx: Ctx, investigationId: string, entityId: string) {
  assertHuman(ctx, "Remover da investigação exige aprovação humana");
  const role = await memberRole(ctx.db, investigationId, entityId);
  if (!role) return;
  await commit(
    ctx,
    [
      deleteStmt("investigation_entity", { investigation_id: investigationId, entity_id: entityId }),
      auditStmt(ctx, "unlink", "investigation_entity", `${investigationId}:${entityId}`, { role }, null),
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
  const members = await memberEvidence(ctx.db, investigationId);
  const fresh = [...new Set(evidenceIds)].filter((id) => !members.has(id));
  if (fresh.length === 0) return;
  await commit(
    ctx,
    fresh.flatMap((evidenceId) => evidenceMembershipStmts(ctx, investigationId, evidenceId)),
    ["investigation_evidence"],
  );
}

export async function removeEvidenceFromInvestigation(ctx: Ctx, investigationId: string, evidenceId: string) {
  assertHuman(ctx, "Remover da investigação exige aprovação humana");
  if (!(await memberEvidence(ctx.db, investigationId)).has(evidenceId)) return;
  await commit(
    ctx,
    [
      deleteStmt("investigation_evidence", { investigation_id: investigationId, evidence_id: evidenceId }),
      auditStmt(
        ctx,
        "unlink",
        "investigation_evidence",
        `${investigationId}:${evidenceId}`,
        { evidence_id: evidenceId },
        null,
      ),
    ],
    ["investigation_evidence"],
  );
}

async function memberEvidence(db: SqlDriver, investigationId: string): Promise<Set<string>> {
  const rows = await db.select<{ evidence_id: string }>(
    "SELECT evidence_id FROM investigation_evidence WHERE investigation_id = ?",
    [investigationId],
  );
  return new Set(rows.map((r) => r.evidence_id));
}
