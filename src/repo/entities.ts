/**
 * Entities: people, accounts, organizations and selectors. Selectors dedupe on
 * a normalized key, so creating an e-mail that already exists returns the
 * existing row instead of a duplicate.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { dedupeKey, defaultLabel } from "@/domain/normalize";
import type { Entity, EntityData, EntityType } from "@/domain/model";
import {
  assertEditable,
  assertHuman,
  auditStmt,
  changed,
  commit,
  defaultReviewState,
  insertStmt,
  mustGet,
  newId,
  one,
  originOf,
  originRef,
  parseJson,
  updateStmt,
  type Ctx,
  type ReviewState,
} from "./core";

export const ENTITY_TABLES = ["entity", "search_doc"];

type EntityRow = Omit<Entity, "data"> & { data: string };

export function parseEntity(row: EntityRow | Record<string, unknown>): Entity {
  const r = row as EntityRow;
  return { ...r, data: parseJson<EntityData>(r.data, {}) };
}

export interface NewEntity {
  type: EntityType;
  label?: string;
  data?: EntityData;
  summary?: string | null;
  /** Adds the entity to this investigation in the same transaction. */
  investigationId?: string;
  role?: "subject" | "related" | "reference";
}

export interface CreateResult {
  entity: Entity;
  /** False when a selector with the same dedupe key already existed. */
  created: boolean;
}

export async function getEntity(db: SqlDriver, id: string): Promise<Entity | null> {
  const row = await one<EntityRow>(db, "SELECT * FROM entity WHERE id = ?", [id]);
  return row ? parseEntity(row) : null;
}

export async function mustGetEntity(db: SqlDriver, id: string): Promise<Entity> {
  return parseEntity(await mustGet<EntityRow>(db, "entity", id));
}

export async function findByDedupeKey(db: SqlDriver, key: string): Promise<Entity | null> {
  const row = await one<EntityRow>(db, "SELECT * FROM entity WHERE dedupe_key = ?", [key]);
  return row ? parseEntity(row) : null;
}

export interface EntityFilter {
  type?: EntityType | EntityType[];
  investigationId?: string;
  includeDeleted?: boolean;
  reviewState?: ReviewState;
  /** Case-insensitive substring on label or dedupe key. */
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listEntities(db: SqlDriver, f: EntityFilter = {}): Promise<Entity[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (!f.includeDeleted) where.push("e.deleted_at IS NULL");
  if (f.type) {
    const types = Array.isArray(f.type) ? f.type : [f.type];
    where.push(`e.type IN (${types.map(() => "?").join(", ")})`);
    params.push(...types);
  }
  if (f.reviewState) {
    where.push("e.review_state = ?");
    params.push(f.reviewState);
  }
  if (f.q?.trim()) {
    where.push("(e.label LIKE ? ESCAPE '\\' OR e.dedupe_key LIKE ? ESCAPE '\\')");
    const like = `%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    params.push(like, like);
  }
  let from = "entity e";
  if (f.investigationId) {
    from += " JOIN investigation_entity ie ON ie.entity_id = e.id AND ie.investigation_id = ?";
    params.unshift(f.investigationId);
  }
  const sql = `SELECT e.* FROM ${from}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
    ORDER BY e.updated_at DESC LIMIT ? OFFSET ?`;
  params.push(f.limit ?? 500, f.offset ?? 0);
  const rows = await db.select<EntityRow>(sql, params);
  return rows.map(parseEntity);
}

export async function countEntitiesByType(db: SqlDriver, investigationId?: string) {
  const rows = investigationId
    ? await db.select<{ type: EntityType; n: number }>(
        `SELECT e.type, count(*) AS n FROM entity e
         JOIN investigation_entity ie ON ie.entity_id = e.id AND ie.investigation_id = ?
         WHERE e.deleted_at IS NULL GROUP BY e.type`,
        [investigationId],
      )
    : await db.select<{ type: EntityType; n: number }>(
        "SELECT type, count(*) AS n FROM entity WHERE deleted_at IS NULL GROUP BY type",
      );
  return Object.fromEntries(rows.map((r) => [r.type, r.n])) as Partial<Record<EntityType, number>>;
}

/** The membership row and its audit row. */
export function membershipStmts(ctx: Ctx, investigationId: string, entityId: string, role: string): Statement[] {
  return [
    insertStmt("investigation_entity", {
      investigation_id: investigationId,
      entity_id: entityId,
      role,
      added_at: nowIso(),
      added_by: ctx.actor,
    }),
    auditStmt(ctx, "link", "investigation_entity", `${investigationId}:${entityId}`, null, { role }),
  ];
}

async function isMember(db: SqlDriver, investigationId: string, entityId: string): Promise<boolean> {
  const row = await one(db, "SELECT 1 FROM investigation_entity WHERE investigation_id = ? AND entity_id = ?", [
    investigationId,
    entityId,
  ]);
  return row !== null;
}

/**
 * Creates an entity, or returns the existing selector with the same dedupe
 * key (restoring it if it had been deleted by a human is left to the caller).
 */
export async function createEntity(ctx: Ctx, input: NewEntity): Promise<CreateResult> {
  const data = input.data ?? {};
  const label = (input.label?.trim() || defaultLabel(input.type, data)).trim();
  if (!label) throw new Error("O rótulo é obrigatório");
  const key = dedupeKey(input.type, label, data);

  if (key) {
    const existing = await findByDedupeKey(ctx.db, key);
    if (existing) {
      if (input.investigationId && !(await isMember(ctx.db, input.investigationId, existing.id))) {
        await commit(ctx, membershipStmts(ctx, input.investigationId, existing.id, input.role ?? "related"), [
          "investigation_entity",
        ]);
      }
      return { entity: existing, created: false };
    }
  }

  const now = nowIso();
  const row = {
    id: newId(),
    type: input.type,
    label,
    dedupe_key: key,
    summary: input.summary?.trim() || null,
    data,
    origin: originOf(ctx.actor),
    origin_ref: originRef(ctx.actor),
    review_state: defaultReviewState(ctx.actor),
    canonical_id: null,
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    deleted_at: null,
  };
  const stmts: Statement[] = [insertStmt("entity", row), auditStmt(ctx, "create", "entity", row.id, null, row)];
  const tables = [...ENTITY_TABLES];
  if (input.investigationId) {
    stmts.push(...membershipStmts(ctx, input.investigationId, row.id, input.role ?? "related"));
    tables.push("investigation_entity");
  }
  await commit(ctx, stmts, tables);
  return { entity: row as Entity, created: true };
}

export interface EntityPatch {
  label?: string;
  summary?: string | null;
  data?: EntityData;
}

export async function updateEntity(ctx: Ctx, id: string, patch: EntityPatch): Promise<Entity> {
  const current = await mustGet<EntityRow>(ctx.db, "entity", id);
  assertEditable(ctx, current);
  const parsed = parseEntity(current);
  const data = patch.data ?? parsed.data;
  const label = patch.label !== undefined ? patch.label.trim() : parsed.label;
  if (!label) throw new Error("O rótulo é obrigatório");
  const key = dedupeKey(parsed.type, label, data);
  if (key && key !== parsed.dedupe_key) {
    const clash = await findByDedupeKey(ctx.db, key);
    if (clash && clash.id !== id) {
      throw new Error(`Já existe uma entidade com esse identificador: ${clash.label}`);
    }
  }
  const next = {
    label,
    summary: patch.summary !== undefined ? patch.summary?.trim() || null : undefined,
    data: patch.data,
    dedupe_key: key,
  };
  const diff = changed(current as unknown as Record<string, unknown>, next);
  if (!diff.any) return parsed;
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("entity", { id }, { ...next, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, "update", "entity", id, diff.before, diff.after),
    ],
    ENTITY_TABLES,
  );
  return mustGetEntity(ctx.db, id);
}

/** Soft delete: hides the entity everywhere but keeps it recoverable. */
export async function deleteEntity(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const current = await mustGet<EntityRow>(ctx.db, "entity", id);
  if (current.deleted_at) return;
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("entity", { id }, { deleted_at: now, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, "delete", "entity", id, { deleted_at: null }, { deleted_at: now }),
    ],
    [...ENTITY_TABLES, "investigation_entity"],
  );
}

export async function restoreEntity(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Restauração exige aprovação humana");
  const current = await mustGet<EntityRow>(ctx.db, "entity", id);
  if (!current.deleted_at) return;
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("entity", { id }, { deleted_at: null, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, "restore", "entity", id, { deleted_at: current.deleted_at }, { deleted_at: null }),
    ],
    [...ENTITY_TABLES, "investigation_entity"],
  );
}

/** Accepts or rejects an entity proposed by the agent or a tool. Human only. */
export async function reviewEntity(ctx: Ctx, id: string, state: "accepted" | "rejected"): Promise<void> {
  assertHuman(ctx, "Revisão é uma decisão humana");
  const current = await mustGet<EntityRow>(ctx.db, "entity", id);
  if (current.review_state === state) return;
  await commit(
    ctx,
    [
      updateStmt("entity", { id }, { review_state: state, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "review", "entity", id, { review_state: current.review_state }, { review_state: state }),
    ],
    ENTITY_TABLES,
  );
}

/** Investigations where an entity appears (cross-investigation occurrences). */
export async function entityInvestigations(db: SqlDriver, entityId: string) {
  return db.select<{ id: string; title: string; status: string; role: string; added_at: string }>(
    `SELECT i.id, i.title, i.status, ie.role, ie.added_at
     FROM investigation_entity ie JOIN investigation i ON i.id = ie.investigation_id
     WHERE ie.entity_id = ? AND i.deleted_at IS NULL ORDER BY ie.added_at DESC`,
    [entityId],
  );
}

/** Labels for a set of ids, used to render references compactly. */
export async function entityLabels(db: SqlDriver, ids: string[]) {
  if (ids.length === 0) return new Map<string, { label: string; type: EntityType }>();
  const unique = [...new Set(ids)];
  const rows = await db.select<{ id: string; label: string; type: EntityType }>(
    `SELECT id, label, type FROM entity WHERE id IN (${unique.map(() => "?").join(", ")})`,
    unique,
  );
  return new Map(rows.map((r) => [r.id, { label: r.label, type: r.type }]));
}
