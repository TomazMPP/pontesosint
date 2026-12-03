/**
 * Investigations are workspaces over the global knowledge base: they group
 * entities, evidence, notes, canvases and reports without owning the facts.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { MEMBER_ROLES, type Entity, type Investigation, type MemberRole } from "@/domain/model";
import { membershipStmts } from "./entities";
import { evidenceMembershipStmts } from "./evidence";
import { PENDING_ATTRIBUTE, PENDING_RELATION, type PendingCounts } from "./review";
import {
  assertHuman,
  auditStmt,
  changed,
  commit,
  deleteStmt,
  insertStmt,
  mustGet,
  nameData,
  newId,
  one,
  platformSql,
  updateStmt,
  type Ctx,
  type NameData,
} from "./core";

export const INVESTIGATION_TABLES = ["investigation", "search_doc"];

/** Tables behind `InvestigationSummary`. */
export const INVESTIGATION_SUMMARY_TABLES = [
  "investigation",
  "investigation_entity",
  "investigation_evidence",
  "entity",
  "evidence",
  "note",
];

export interface InvestigationSummary extends Investigation {
  entity_count: number;
  person_count: number;
  evidence_count: number;
  note_count: number;
}

const SUMMARY_SELECT = `SELECT i.*,
       (SELECT count(*) FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
         WHERE ie.investigation_id = i.id AND e.deleted_at IS NULL) AS entity_count,
       (SELECT count(*) FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
         WHERE ie.investigation_id = i.id AND e.deleted_at IS NULL AND e.type = 'person') AS person_count,
       (SELECT count(*) FROM investigation_evidence ie JOIN evidence ev ON ev.id = ie.evidence_id
         WHERE ie.investigation_id = i.id AND ev.deleted_at IS NULL) AS evidence_count,
       (SELECT count(*) FROM note n WHERE n.investigation_id = i.id AND n.deleted_at IS NULL) AS note_count
     FROM investigation i`;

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
    `${SUMMARY_SELECT}
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY CASE i.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'closed' THEN 2 ELSE 3 END,
              i.updated_at DESC`,
    params,
  );
}

export async function getInvestigation(db: SqlDriver, id: string): Promise<Investigation | null> {
  return one<Investigation>(db, "SELECT * FROM investigation WHERE id = ?", [id]);
}

/** One investigation with its counts. Deleted ones are returned too, so the page can offer to restore them. */
export async function getInvestigationSummary(db: SqlDriver, id: string): Promise<InvestigationSummary | null> {
  return one<InvestigationSummary>(db, `${SUMMARY_SELECT} WHERE i.id = ?`, [id]);
}

/** Proposals waiting for a decision here: members, what was said about them and the notes. */
export async function investigationPending(db: SqlDriver, id: string): Promise<PendingCounts> {
  const [row] = await db.select<Omit<PendingCounts, "total">>(
    `WITH member AS (
       SELECT ie.entity_id AS id FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
       WHERE ie.investigation_id = ? AND e.deleted_at IS NULL)
     SELECT
       (SELECT count(*) FROM entity WHERE review_state = 'pending' AND id IN (SELECT id FROM member)) AS entities,
       (SELECT count(*) FROM attribute a JOIN entity e ON e.id = a.entity_id WHERE ${PENDING_ATTRIBUTE}
         AND (a.investigation_id = ? OR (a.investigation_id IS NULL AND e.id IN (SELECT id FROM member)))) AS attributes,
       (SELECT count(*) FROM relation r JOIN entity s ON s.id = r.source_id JOIN entity t ON t.id = r.target_id
         WHERE ${PENDING_RELATION} AND (r.investigation_id = ? OR (r.investigation_id IS NULL
           AND (s.id IN (SELECT id FROM member) OR t.id IN (SELECT id FROM member))))) AS relations,
       (SELECT count(*) FROM note WHERE review_state = 'pending' AND deleted_at IS NULL AND investigation_id = ?) AS notes`,
    [id, id, id, id],
  );
  return { ...row, total: row.entities + row.attributes + row.relations + row.notes };
}

export interface InvestigationCanvas {
  id: string;
  name: string;
  updated_at: string;
  node_count: number;
}

export async function investigationCanvases(db: SqlDriver, id: string): Promise<InvestigationCanvas[]> {
  return db.select<InvestigationCanvas>(
    `SELECT c.id, c.name, c.updated_at,
       (SELECT count(*) FROM canvas_node n WHERE n.canvas_id = c.id) AS node_count
     FROM canvas c WHERE c.investigation_id = ? AND c.deleted_at IS NULL
     ORDER BY c.updated_at DESC, c.id`,
    [id],
  );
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

/** Changes the role of one or more members, all in one transaction. */
export async function setMemberRole(
  ctx: Ctx,
  investigationId: string,
  entityIds: string | string[],
  role: MemberRole,
): Promise<void> {
  assertHuman(ctx, "Mudar o papel na investigação exige aprovação humana");
  const members = await memberRoles(ctx.db, investigationId);
  const ids = [...new Set([entityIds].flat())];
  if (ids.some((id) => !members.has(id))) throw new Error("A entidade não faz parte desta investigação");
  const moving = ids.filter((id) => members.get(id) !== role);
  if (moving.length === 0) return;
  await commit(
    ctx,
    moving.flatMap((id) => [
      updateStmt("investigation_entity", { investigation_id: investigationId, entity_id: id }, { role }),
      auditStmt(ctx, "update", "investigation_entity", `${investigationId}:${id}`, { role: members.get(id) }, { role }),
    ]),
    ["investigation_entity"],
  );
}

/** Takes members out of the investigation. The entities stay in the global base. */
export async function removeFromInvestigation(
  ctx: Ctx,
  investigationId: string,
  entityIds: string | string[],
): Promise<void> {
  assertHuman(ctx, "Remover da investigação exige aprovação humana");
  const members = await memberRoles(ctx.db, investigationId);
  const leaving = [...new Set([entityIds].flat())].filter((id) => members.has(id));
  if (leaving.length === 0) return;
  await commit(
    ctx,
    leaving.flatMap((id) => [
      deleteStmt("investigation_entity", { investigation_id: investigationId, entity_id: id }),
      auditStmt(ctx, "unlink", "investigation_entity", `${investigationId}:${id}`, { role: members.get(id) }, null),
    ]),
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

export interface RoleMembers {
  role: MemberRole;
  total: number;
  /** The most recently changed ones, up to the limit asked for; `data` names an account (entityName). */
  members: (Pick<Entity, "id" | "type" | "label"> & { data: NameData })[];
}

/** How many members each role has, with the first ones. Roles nobody has and deleted entities are left out. */
export async function membersByRole(db: SqlDriver, investigationId: string, perRole: number): Promise<RoleMembers[]> {
  const rows = await db.select<Pick<Entity, "id" | "type" | "label"> & { platform: unknown; role: MemberRole; total: number }>(
    `SELECT id, type, label, platform, role, total FROM (
       SELECT e.id, e.type, e.label, ${platformSql("e")} AS platform, ie.role,
         count(*) OVER (PARTITION BY ie.role) AS total,
         row_number() OVER (PARTITION BY ie.role ORDER BY e.updated_at DESC, e.id) AS n
       FROM investigation_entity ie JOIN entity e ON e.id = ie.entity_id
       WHERE ie.investigation_id = ? AND e.deleted_at IS NULL)
     WHERE n <= ? ORDER BY n`,
    [investigationId, perRole],
  );
  return MEMBER_ROLES.flatMap((role) => {
    const of = rows.filter((r) => r.role === role);
    const members = of.map(({ id, type, label, platform }) => ({ id, type, label, data: nameData(platform) }));
    return of.length > 0 ? [{ role, total: of[0].total, members }] : [];
  });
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
