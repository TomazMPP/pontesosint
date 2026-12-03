/**
 * Statements about entities: attributes (entity has prop = value) and
 * relations (entity A —type→ entity B). Each carries its own epistemic
 * status, confidence and citations. Rules enforced here and in the schema:
 *
 * - The agent and tools never assert or promote a `fact`.
 * - The agent and tools edit only their own rows, and only while pending.
 * - Corrections are retractions with a reason, not silent edits.
 * - Retractions, restores, reviews and hard deletes are human-only.
 */
import type { SqlDriver, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { normalizeText } from "@/domain/normalize";
import type { Attribute, EntityData, EntityType, Evidence, Relation, Status } from "@/domain/model";
import {
  assertEditable,
  assertHuman,
  auditStmt,
  changed,
  commit,
  defaultReviewState,
  deleteStmt,
  insertStmt,
  isMachine,
  mustGet,
  newId,
  originOf,
  originRef,
  parseJson,
  PermissionError,
  platformSql,
  updateStmt,
  type Ctx,
} from "./core";
import { aboutParams, EVIDENCE_ABOUT } from "./evidence";

export const ATTRIBUTE_TABLES = ["attribute", "search_doc"];
export const RELATION_TABLES = ["relation", "search_doc"];

type JsonRow<T> = Omit<T, "qualifiers"> & { qualifiers: string };

function parseStatement<T extends { qualifiers: Record<string, unknown> }>(row: JsonRow<T>): T {
  return { ...row, qualifiers: parseJson(row.qualifiers, {}) } as unknown as T;
}

function assertStatusAllowed(ctx: Ctx, status: Status) {
  if (status === "fact" && isMachine(ctx.actor)) {
    throw new PermissionError("Somente uma pessoa pode registrar um fato");
  }
}

/** A proposal becomes a fact in two decisions: accepting it, then promoting it. */
function assertPromotable(current: Record<string, unknown>, status: Status | undefined) {
  if (status === "fact" && current.status !== "fact" && current.review_state !== "accepted") {
    throw new Error("Aceite a proposta antes de registrá-la como fato");
  }
}

function clampConfidence(v: number | null | undefined): number | null {
  if (v == null || Number.isNaN(v)) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function clampCredibility(v: number | null | undefined): number | null {
  if (v == null || Number.isNaN(v)) return null;
  return Math.max(1, Math.min(6, Math.round(v)));
}

export interface StatementInput {
  status?: Status;
  confidence?: number | null;
  credibility?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  investigationId?: string | null;
  qualifiers?: Record<string, unknown>;
  /** Evidence ids cited in support, created in the same transaction. */
  evidenceIds?: string[];
}

function citationStmts(ctx: Ctx, targetType: "attribute" | "relation", targetId: string, evidenceIds: string[] = []) {
  const now = nowIso();
  return [...new Set(evidenceIds)].flatMap((evidenceId) => {
    const row = {
      id: newId(),
      evidence_id: evidenceId,
      target_type: targetType,
      target_id: targetId,
      stance: "supports",
      created_at: now,
      created_by: ctx.actor,
    };
    return [insertStmt("citation", row), auditStmt(ctx, "create", "citation", row.id, null, row)];
  });
}

// ------------------------------------------------------------------ attributes

export interface NewAttribute extends StatementInput {
  entityId: string;
  prop: string;
  value: string;
  rank?: Attribute["rank"];
}

export async function addAttribute(ctx: Ctx, input: NewAttribute): Promise<Attribute> {
  const status = input.status ?? "claim";
  assertStatusAllowed(ctx, status);
  const prop = input.prop.trim();
  const value = input.value.trim();
  if (!prop || !value) throw new Error("Propriedade e valor são obrigatórios");
  const now = nowIso();
  const row = {
    id: newId(),
    entity_id: input.entityId,
    prop,
    value,
    value_norm: normalizeText(value),
    qualifiers: input.qualifiers ?? {},
    status,
    confidence: clampConfidence(input.confidence),
    credibility: clampCredibility(input.credibility),
    rank: input.rank ?? "normal",
    valid_from: input.validFrom || null,
    valid_to: input.validTo || null,
    investigation_id: input.investigationId ?? null,
    origin: originOf(ctx.actor),
    origin_ref: originRef(ctx.actor),
    review_state: defaultReviewState(ctx.actor),
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    retracted_at: null,
    retraction_reason: null,
  };
  const stmts: Statement[] = [
    insertStmt("attribute", row),
    auditStmt(ctx, "create", "attribute", row.id, null, row),
    ...citationStmts(ctx, "attribute", row.id, input.evidenceIds),
  ];
  await commit(ctx, stmts, input.evidenceIds?.length ? [...ATTRIBUTE_TABLES, "citation"] : ATTRIBUTE_TABLES);
  return row as Attribute;
}

export interface AttributeFilter {
  includeRetracted?: boolean;
  investigationId?: string;
  prop?: string;
}

export async function listAttributes(db: SqlDriver, entityId: string, f: AttributeFilter = {}): Promise<Attribute[]> {
  const where = ["entity_id = ?"];
  const params: (string | null)[] = [entityId];
  if (!f.includeRetracted) where.push("retracted_at IS NULL");
  if (f.prop) {
    where.push("prop = ?");
    params.push(f.prop);
  }
  if (f.investigationId) {
    where.push("(investigation_id IS NULL OR investigation_id = ?)");
    params.push(f.investigationId);
  }
  const rows = await db.select<JsonRow<Attribute>>(
    `SELECT * FROM attribute WHERE ${where.join(" AND ")}
     ORDER BY prop, CASE rank WHEN 'preferred' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at`,
    params,
  );
  return rows.map((r) => parseStatement<Attribute>(r));
}

export interface AttributePatch {
  value?: string;
  status?: Status;
  confidence?: number | null;
  credibility?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  investigationId?: string | null;
  rank?: Attribute["rank"];
  qualifiers?: Record<string, unknown>;
}

export async function updateAttribute(ctx: Ctx, id: string, patch: AttributePatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "attribute", id);
  if (patch.status) assertStatusAllowed(ctx, patch.status);
  assertEditable(ctx, current);
  assertPromotable(current, patch.status);
  const value = patch.value?.trim();
  if (patch.value !== undefined && !value) throw new Error("O valor é obrigatório");
  const next = {
    value,
    value_norm: value ? normalizeText(value) : undefined,
    status: patch.status,
    confidence: patch.confidence === undefined ? undefined : clampConfidence(patch.confidence),
    credibility: patch.credibility === undefined ? undefined : clampCredibility(patch.credibility),
    valid_from: patch.validFrom === undefined ? undefined : patch.validFrom || null,
    valid_to: patch.validTo === undefined ? undefined : patch.validTo || null,
    investigation_id: patch.investigationId,
    rank: patch.rank,
    qualifiers: patch.qualifiers,
  };
  const diff = changed(current, next);
  if (!diff.any) return;
  // Promotion by a human is recorded as its own audit action.
  const action = patch.status === "fact" && current.status !== "fact" ? "promote" : "update";
  await commit(
    ctx,
    [
      updateStmt("attribute", { id }, { ...next, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, action, "attribute", id, diff.before, diff.after),
    ],
    ATTRIBUTE_TABLES,
  );
}

async function retract(ctx: Ctx, table: "attribute" | "relation", id: string, reason: string) {
  assertHuman(ctx, "Retratação exige aprovação humana");
  const why = reason.trim();
  if (!why) throw new Error("Informe o motivo da retratação");
  const current = await mustGet<Record<string, unknown>>(ctx.db, table, id);
  if (current.retracted_at) return;
  const now = nowIso();
  await commit(
    { ...ctx, reason: why },
    [
      updateStmt(table, { id }, { retracted_at: now, retraction_reason: why, updated_at: now, updated_by: ctx.actor }),
      auditStmt({ ...ctx, reason: why }, "retract", table, id, { retracted_at: null }, { retracted_at: now }),
    ],
    [table, "search_doc"],
  );
}

async function restore(ctx: Ctx, table: "attribute" | "relation", id: string) {
  assertHuman(ctx, "Restauração exige aprovação humana");
  const current = await mustGet<Record<string, unknown>>(ctx.db, table, id);
  if (!current.retracted_at) return;
  await commit(
    ctx,
    [
      updateStmt(table, { id }, {
        retracted_at: null,
        retraction_reason: null,
        updated_at: nowIso(),
        updated_by: ctx.actor,
      }),
      auditStmt(ctx, "restore", table, id, { retracted_at: current.retracted_at }, { retracted_at: null }),
    ],
    [table, "search_doc"],
  );
}

async function hardDelete(ctx: Ctx, table: "attribute" | "relation", id: string) {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const current = await mustGet<Record<string, unknown>>(ctx.db, table, id);
  await commit(
    ctx,
    [deleteStmt(table, { id }), auditStmt(ctx, "delete", table, id, current, null)],
    [table, "search_doc", "citation"],
  );
}

async function review(ctx: Ctx, table: "attribute" | "relation", id: string, state: "accepted" | "rejected") {
  assertHuman(ctx, "Revisão é uma decisão humana");
  const current = await mustGet<Record<string, unknown>>(ctx.db, table, id);
  if (current.review_state === state) return;
  await commit(
    ctx,
    [
      updateStmt(table, { id }, { review_state: state, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "review", table, id, { review_state: current.review_state }, { review_state: state }),
    ],
    [table],
  );
}

export const retractAttribute = (ctx: Ctx, id: string, reason: string) => retract(ctx, "attribute", id, reason);
export const restoreAttribute = (ctx: Ctx, id: string) => restore(ctx, "attribute", id);
export const deleteAttribute = (ctx: Ctx, id: string) => hardDelete(ctx, "attribute", id);
export const reviewAttribute = (ctx: Ctx, id: string, s: "accepted" | "rejected") => review(ctx, "attribute", id, s);

// ------------------------------------------------------------------ relations

export interface NewRelation extends StatementInput {
  sourceId: string;
  targetId: string;
  type: string;
  label?: string | null;
}

/** A new relation with its audit row and citations, for callers that write a larger batch. */
export function relationStmts(ctx: Ctx, input: NewRelation) {
  const status = input.status ?? "claim";
  assertStatusAllowed(ctx, status);
  if (input.sourceId === input.targetId) throw new Error("Uma relação precisa de duas entidades diferentes");
  const type = input.type.trim();
  if (!type) throw new Error("O tipo da relação é obrigatório");
  const now = nowIso();
  const row = {
    id: newId(),
    source_id: input.sourceId,
    target_id: input.targetId,
    type,
    label: input.label?.trim() || null,
    qualifiers: input.qualifiers ?? {},
    status,
    confidence: clampConfidence(input.confidence),
    credibility: clampCredibility(input.credibility),
    valid_from: input.validFrom || null,
    valid_to: input.validTo || null,
    investigation_id: input.investigationId ?? null,
    origin: originOf(ctx.actor),
    origin_ref: originRef(ctx.actor),
    review_state: defaultReviewState(ctx.actor),
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    retracted_at: null,
    retraction_reason: null,
  };
  const stmts: Statement[] = [
    insertStmt("relation", row),
    auditStmt(ctx, "create", "relation", row.id, null, row),
    ...citationStmts(ctx, "relation", row.id, input.evidenceIds),
  ];
  const tables = input.evidenceIds?.length ? [...RELATION_TABLES, "citation"] : RELATION_TABLES;
  return { relation: row as Relation, stmts, tables };
}

export async function addRelation(ctx: Ctx, input: NewRelation): Promise<Relation> {
  const { relation, stmts, tables } = relationStmts(ctx, input);
  await commit(ctx, stmts, tables);
  return relation;
}

/** A relation seen from one entity, with the entity on the other end. */
export interface RelationView extends Relation {
  direction: "out" | "in";
  other_id: string;
  other_label: string;
  other_type: EntityType;
  /** Platform of the other end when it is an account, for its on-screen name (`entityName`). */
  other_platform: string | null;
}

export async function listRelations(
  db: SqlDriver,
  entityId: string,
  f: { includeRetracted?: boolean } = {},
): Promise<RelationView[]> {
  const live = f.includeRetracted ? "" : "AND r.retracted_at IS NULL";
  const rows = await db.select<JsonRow<RelationView>>(
    `SELECT r.*, 'out' AS direction, e.id AS other_id, e.label AS other_label, e.type AS other_type,
            ${platformSql("e")} AS other_platform
       FROM relation r JOIN entity e ON e.id = r.target_id
      WHERE r.source_id = ? AND e.deleted_at IS NULL ${live}
     UNION ALL
     SELECT r.*, 'in' AS direction, e.id AS other_id, e.label AS other_label, e.type AS other_type,
            ${platformSql("e")} AS other_platform
       FROM relation r JOIN entity e ON e.id = r.source_id
      WHERE r.target_id = ? AND e.deleted_at IS NULL ${live}
     ORDER BY type, created_at`,
    [entityId, entityId],
  );
  return rows.map((r) => parseStatement<RelationView>(r));
}

/** What an account row of a profile shows about the account itself. */
export interface AccountDetails {
  data: EntityData;
  /** Latest live `account_status` attribute, when the account has one. */
  statusClaim: string | null;
}

/** Profile fields of a set of accounts, by id. */
export async function accountDetails(db: SqlDriver, accountIds: string[]): Promise<Map<string, AccountDetails>> {
  if (accountIds.length === 0) return new Map();
  const rows = await db.select<{ id: string; data: string; status_claim: string | null }>(
    `SELECT e.id, e.data,
       (SELECT a.value FROM attribute a
         WHERE a.entity_id = e.id AND a.prop = 'account_status' AND a.retracted_at IS NULL AND a.review_state = 'accepted'
         ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS status_claim
     FROM entity e WHERE e.id IN (${accountIds.map(() => "?").join(", ")})`,
    accountIds,
  );
  return new Map(rows.map((r) => [r.id, { data: parseJson<EntityData>(r.data, {}), statusClaim: r.status_claim }]));
}

export type DatedEvidence = Pick<Evidence, "id" | "kind" | "title" | "published_at" | "collected_at">;

/** Evidence about an entity: linked to it, or cited by it or by its live statements. */
export async function evidenceAbout(db: SqlDriver, entityId: string): Promise<DatedEvidence[]> {
  return db.select<DatedEvidence>(
    `SELECT ev.id, ev.kind, ev.title, ev.published_at, ev.collected_at FROM evidence ev
     WHERE ev.deleted_at IS NULL AND ev.id IN (${EVIDENCE_ABOUT})
     ORDER BY ev.collected_at, ev.id`,
    aboutParams(entityId),
  );
}

/** Relations among a set of entities (canvas edges, report graph). */
export async function relationsAmong(db: SqlDriver, entityIds: string[]): Promise<Relation[]> {
  if (entityIds.length < 2) return [];
  const ph = entityIds.map(() => "?").join(", ");
  const rows = await db.select<JsonRow<Relation>>(
    `SELECT * FROM relation WHERE retracted_at IS NULL
       AND source_id IN (${ph}) AND target_id IN (${ph})`,
    [...entityIds, ...entityIds],
  );
  return rows.map((r) => parseStatement<Relation>(r));
}

export interface RelationPatch {
  type?: string;
  label?: string | null;
  status?: Status;
  confidence?: number | null;
  credibility?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  investigationId?: string | null;
  qualifiers?: Record<string, unknown>;
}

export async function updateRelation(ctx: Ctx, id: string, patch: RelationPatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "relation", id);
  if (patch.status) assertStatusAllowed(ctx, patch.status);
  assertEditable(ctx, current);
  assertPromotable(current, patch.status);
  const next = {
    type: patch.type?.trim() || undefined,
    label: patch.label === undefined ? undefined : patch.label?.trim() || null,
    status: patch.status,
    confidence: patch.confidence === undefined ? undefined : clampConfidence(patch.confidence),
    credibility: patch.credibility === undefined ? undefined : clampCredibility(patch.credibility),
    valid_from: patch.validFrom === undefined ? undefined : patch.validFrom || null,
    valid_to: patch.validTo === undefined ? undefined : patch.validTo || null,
    investigation_id: patch.investigationId,
    qualifiers: patch.qualifiers,
  };
  const diff = changed(current, next);
  if (!diff.any) return;
  const action = patch.status === "fact" && current.status !== "fact" ? "promote" : "update";
  await commit(
    ctx,
    [
      updateStmt("relation", { id }, { ...next, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, action, "relation", id, diff.before, diff.after),
    ],
    RELATION_TABLES,
  );
}

export const retractRelation = (ctx: Ctx, id: string, reason: string) => retract(ctx, "relation", id, reason);
export const restoreRelation = (ctx: Ctx, id: string) => restore(ctx, "relation", id);
export const deleteRelation = (ctx: Ctx, id: string) => hardDelete(ctx, "relation", id);
export const reviewRelation = (ctx: Ctx, id: string, s: "accepted" | "rejected") => review(ctx, "relation", id, s);

/** Everything the agent or tools proposed that still waits for a decision. */
export async function pendingReview(db: SqlDriver, investigationId?: string) {
  const scope = investigationId ? "AND (investigation_id IS NULL OR investigation_id = ?)" : "";
  const p = investigationId ? [investigationId] : [];
  const [attributes, relations] = await Promise.all([
    db.select<JsonRow<Attribute>>(
      `SELECT * FROM attribute WHERE review_state = 'pending' AND retracted_at IS NULL ${scope} ORDER BY created_at DESC`,
      p,
    ),
    db.select<JsonRow<Relation>>(
      `SELECT * FROM relation WHERE review_state = 'pending' AND retracted_at IS NULL ${scope} ORDER BY created_at DESC`,
      p,
    ),
  ]);
  return {
    attributes: attributes.map((r) => parseStatement<Attribute>(r)),
    relations: relations.map((r) => parseStatement<Relation>(r)),
  };
}
