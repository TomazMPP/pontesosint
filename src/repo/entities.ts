/**
 * Entities: people, accounts, organizations and selectors. Selectors dedupe on
 * a normalized key, so creating an e-mail that already exists returns the
 * existing row instead of a duplicate.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { dedupeKeys, defaultLabel, normalizeText } from "@/domain/normalize";
import { idsDiffer } from "@/domain/platform-id";
import type { Entity, EntityData, EntityType } from "@/domain/model";
import {
  assertEditable,
  assertHuman,
  auditStmt,
  changed,
  commit,
  defaultReviewState,
  deleteStmt,
  insertStmt,
  mustGet,
  nameData,
  newId,
  one,
  originOf,
  originRef,
  parseJson,
  platformSql,
  updateStmt,
  type Ctx,
  type NameData,
  type ReviewState,
} from "./core";
import { ftsQuery } from "./search";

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

/** The record that holds each of these keys. */
async function keyOwners(db: SqlDriver, keys: string[]): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const rows = await db.select<{ key: string; entity_id: string }>(
    `SELECT key, entity_id FROM entity_key WHERE key IN (${keys.map(() => "?").join(", ")})`,
    keys,
  );
  return new Map(rows.map((r) => [r.key, r.entity_id]));
}

/** The record named by the first key that names one, and who holds each key. */
async function lookup(db: SqlDriver, type: EntityType, data: EntityData, keys: string[]) {
  const owners = await keyOwners(db, keys);
  for (const key of keys) {
    const owner = owners.get(key);
    const entity = owner ? await getEntity(db, owner) : null;
    // Handles change hands and ids do not: the same handle with another id is another account.
    if (entity && !(type === "account" && idsDiffer(data, entity.data))) return { entity, owners };
  }
  return { entity: null, owners };
}

/**
 * The record a new one would repeat, deleted ones included: one that holds
 * any of its keys, the main key first. Null when nothing makes it unique.
 */
export async function findExisting(
  db: SqlDriver,
  type: EntityType,
  label: string,
  data: EntityData,
): Promise<Entity | null> {
  return (await lookup(db, type, data, dedupeKeys(type, label, data))).entity;
}

/**
 * Statements that make `keys` the keys of the record, less those another
 * record holds. None when they already are.
 */
async function keyStmts(db: SqlDriver, id: string, keys: string[], owners: Map<string, string>): Promise<Statement[]> {
  const want = keys.filter((k) => (owners.get(k) ?? id) === id);
  const have = await db.select<{ key: string }>("SELECT key FROM entity_key WHERE entity_id = ?", [id]);
  if (want.length === have.length && have.every((r) => want.includes(r.key))) return [];
  return [deleteStmt("entity_key", { entity_id: id }), ...want.map((key) => insertStmt("entity_key", { key, entity_id: id }))];
}

export interface EntityFilter {
  type?: EntityType | EntityType[];
  investigationId?: string;
  includeDeleted?: boolean;
  /** Only the deleted ones, so they can be restored. */
  deletedOnly?: boolean;
  reviewState?: ReviewState;
  tagId?: string;
  /** Substring of the label or dedupe key, or words of the label in any case and without accents. */
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listEntities(db: SqlDriver, f: EntityFilter = {}): Promise<Entity[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (f.deletedOnly) where.push("e.deleted_at IS NOT NULL");
  else if (!f.includeDeleted) where.push("e.deleted_at IS NULL");
  if (f.type) {
    const types = Array.isArray(f.type) ? f.type : [f.type];
    where.push(`e.type IN (${types.map(() => "?").join(", ")})`);
    params.push(...types);
  }
  if (f.reviewState) {
    where.push("e.review_state = ?");
    params.push(f.reviewState);
  }
  if (f.tagId) {
    where.push("EXISTS (SELECT 1 FROM tagging g WHERE g.item_type = 'entity' AND g.item_id = e.id AND g.tag_id = ?)");
    params.push(f.tagId);
  }
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const match = ["e.label LIKE ? ESCAPE '\\'", "e.dedupe_key LIKE ? ESCAPE '\\'"];
    params.push(like, like);
    // The index ignores accents, but it holds no substrings and no deleted rows.
    const words = ftsQuery(f.q);
    if (words) {
      match.push(`e.id IN (SELECT d.ref_id FROM search_fts JOIN search_doc d ON d.rowid = search_fts.rowid
        WHERE search_fts MATCH ? AND d.kind LIKE 'entity:%')`);
      params.push(`title : (${words})`);
    }
    where.push(`(${match.join(" OR ")})`);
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

/** Live people with this name in any case, with or without accents. Equal names never prove the same person. */
export async function peopleNamed(db: SqlDriver, name: string): Promise<Entity[]> {
  const wanted = normalizeText(name);
  if (!wanted) return [];
  const rows = await db.select<EntityRow>(
    "SELECT * FROM entity WHERE type = 'person' AND deleted_at IS NULL ORDER BY updated_at DESC",
  );
  return rows.filter((r) => normalizeText(r.label) === wanted).map(parseEntity);
}

/** How many investigations each entity belongs to. Entities in none are absent. */
export async function investigationCounts(db: SqlDriver, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select<{ entity_id: string; n: number }>(
    `SELECT ie.entity_id, count(*) AS n FROM investigation_entity ie
     JOIN investigation i ON i.id = ie.investigation_id AND i.deleted_at IS NULL
     WHERE ie.entity_id IN (${ids.map(() => "?").join(", ")}) GROUP BY ie.entity_id`,
    ids,
  );
  return new Map(rows.map((r) => [r.entity_id, r.n]));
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
 * Creates an entity, or returns the existing selector that holds one of its
 * keys, unchanged (restoring it if it had been deleted by a human is left to
 * the caller).
 */
export async function createEntity(ctx: Ctx, input: NewEntity): Promise<CreateResult> {
  const data = input.data ?? {};
  const label = (input.label?.trim() || defaultLabel(input.type, data)).trim();
  if (!label) throw new Error("O rótulo é obrigatório");
  const keys = dedupeKeys(input.type, label, data);
  const { entity: existing, owners } = await lookup(ctx.db, input.type, data, keys);

  if (existing) {
    if (input.investigationId && !(await isMember(ctx.db, input.investigationId, existing.id))) {
      await commit(ctx, membershipStmts(ctx, input.investigationId, existing.id, input.role ?? "related"), [
        "investigation_entity",
      ]);
    }
    return { entity: existing, created: false };
  }

  const now = nowIso();
  const row = {
    id: newId(),
    type: input.type,
    label,
    // Free: whoever held it would have been returned above.
    dedupe_key: keys[0] ?? null,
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
  const stmts: Statement[] = [
    insertStmt("entity", row),
    ...(await keyStmts(ctx.db, row.id, keys, owners)),
    auditStmt(ctx, "create", "entity", row.id, null, row),
  ];
  const tables = [...ENTITY_TABLES, "entity_key"];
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
  const keys = dedupeKeys(parsed.type, label, data);
  const owners = await keyOwners(ctx.db, keys);
  const free = keys.filter((k) => (owners.get(k) ?? id) === id);
  // The main key is the record's own; another key another record holds stays with it.
  const holder = keys[0] === undefined ? undefined : owners.get(keys[0]);
  const taken = holder !== undefined && holder !== id;
  // Only an edit that moves the main key is refused. A record keyed by older
  // rules can find its main key taken already, and it still has to be saved:
  // it keeps the keys nobody else holds.
  if (taken && keys[0] !== dedupeKeys(parsed.type, parsed.label, parsed.data)[0]) {
    const clash = await getEntity(ctx.db, holder);
    throw new Error(`Já existe uma entidade com esse identificador: ${clash?.label ?? keys[0]}`);
  }
  const next = {
    label,
    summary: patch.summary !== undefined ? patch.summary?.trim() || null : undefined,
    data: patch.data,
    dedupe_key: (taken ? free[0] : keys[0]) ?? null,
  };
  const diff = changed(current as unknown as Record<string, unknown>, next);
  // Keys are rewritten also when nothing else changed: saving a record mends them.
  const rekey = await keyStmts(ctx.db, id, keys, owners);
  if (!diff.any && rekey.length === 0) return parsed;
  const now = nowIso();
  const stmts = diff.any
    ? [
        updateStmt("entity", { id }, { ...next, updated_at: now, updated_by: ctx.actor }),
        auditStmt(ctx, "update", "entity", id, diff.before, diff.after),
      ]
    : [];
  await commit(ctx, [...stmts, ...rekey], [...ENTITY_TABLES, "entity_key"]);
  return mustGetEntity(ctx.db, id);
}

/** Soft delete: hides the entities everywhere but keeps them recoverable. */
export async function deleteEntities(ctx: Ctx, ids: string[]): Promise<void> {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  await setDeleted(ctx, ids, nowIso());
}

export async function restoreEntities(ctx: Ctx, ids: string[]): Promise<void> {
  assertHuman(ctx, "Restauração exige aprovação humana");
  await setDeleted(ctx, ids, null);
}

export async function deleteEntity(ctx: Ctx, id: string): Promise<void> {
  await deleteEntities(ctx, [id]);
}

export async function restoreEntity(ctx: Ctx, id: string): Promise<void> {
  await restoreEntities(ctx, [id]);
}

async function setDeleted(ctx: Ctx, ids: string[], deletedAt: string | null): Promise<void> {
  const action = deletedAt ? "delete" : "restore";
  const now = nowIso();
  const stmts: Statement[] = [];
  for (const id of new Set(ids)) {
    const { deleted_at } = await mustGet<EntityRow>(ctx.db, "entity", id);
    if (!!deleted_at === !!deletedAt) continue;
    stmts.push(
      updateStmt("entity", { id }, { deleted_at: deletedAt, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, action, "entity", id, { deleted_at }, { deleted_at: deletedAt }),
    );
  }
  if (stmts.length > 0) await commit(ctx, stmts, [...ENTITY_TABLES, "investigation_entity"]);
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

/**
 * Labels for a set of ids, used to render references compactly. `data` is
 * what the on-screen name needs (entityName): the platform of an account.
 */
export async function entityLabels(db: SqlDriver, ids: string[]) {
  if (ids.length === 0) return new Map<string, { label: string; type: EntityType; data: NameData }>();
  const unique = [...new Set(ids)];
  const rows = await db.select<{ id: string; label: string; type: EntityType; platform: unknown }>(
    `SELECT id, label, type, ${platformSql("entity")} AS platform
     FROM entity WHERE id IN (${unique.map(() => "?").join(", ")})`,
    unique,
  );
  return new Map(rows.map((r) => [r.id, { label: r.label, type: r.type, data: nameData(r.platform) }]));
}
