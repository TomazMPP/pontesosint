/**
 * Evidence and citations. Evidence is immutable where it matters (content
 * hash, collection time); descriptive fields can be edited and every edit is
 * audited. Content bytes live in the content-addressed vault (Rust side).
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { normalizeDomain } from "@/domain/normalize";
import type {
  AuditEntry,
  Citation,
  CitationTarget,
  EntityType,
  Evidence,
  EvidenceKind,
  Source,
  Stance,
  Status,
} from "@/domain/model";
import {
  assertEditable,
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
  originOf,
  originRef,
  platformSql,
  updateStmt,
  type Ctx,
} from "./core";

export const EVIDENCE_TABLES = ["evidence", "search_doc"];

export interface NewEvidence {
  kind: EvidenceKind;
  title: string;
  url?: string | null;
  finalUrl?: string | null;
  publishedAt?: string | null;
  tool?: string | null;
  toolVersion?: string | null;
  sha256?: string | null;
  mime?: string | null;
  size?: number | null;
  filename?: string | null;
  contentText?: string | null;
  description?: string | null;
  derivedFrom?: string | null;
  /** Explicit collection time (e.g. from a tool run); defaults to now. */
  collectedAt?: string;
  entityIds?: string[];
  investigationId?: string;
}

/** Finds or creates the source row for a URL's domain. */
async function sourceForUrl(ctx: Ctx, url: string | null | undefined, stmts: Statement[]): Promise<string | null> {
  if (!url) return null;
  const domain = normalizeDomain(url);
  if (!domain || !domain.includes(".")) return null;
  const existing = await one<{ id: string }>(ctx.db, "SELECT id FROM source WHERE domain = ?", [domain]);
  if (existing) return existing.id;
  const id = newId();
  const now = nowIso();
  const row = { id, name: domain, kind: "website", domain, reliability: "F", created_at: now, updated_at: now };
  stmts.push(insertStmt("source", row), auditStmt(ctx, "create", "source", id, null, row));
  return id;
}

/** The link row and its audit row. */
function evidenceEntityStmts(ctx: Ctx, evidenceId: string, entityId: string): Statement[] {
  return [
    insertStmt("evidence_entity", { evidence_id: evidenceId, entity_id: entityId, created_at: nowIso() }),
    auditStmt(ctx, "link", "evidence_entity", `${evidenceId}:${entityId}`, null, { entity_id: entityId }),
  ];
}

/** The membership row and its audit row. */
export function evidenceMembershipStmts(ctx: Ctx, investigationId: string, evidenceId: string): Statement[] {
  return [
    insertStmt("investigation_evidence", {
      investigation_id: investigationId,
      evidence_id: evidenceId,
      added_at: nowIso(),
    }),
    auditStmt(ctx, "link", "investigation_evidence", `${investigationId}:${evidenceId}`, null, {
      evidence_id: evidenceId,
    }),
  ];
}

export async function createEvidence(ctx: Ctx, input: NewEvidence): Promise<Evidence> {
  const title = input.title.trim();
  if (!title) throw new Error("O título da evidência é obrigatório");
  if (input.sha256 && !/^[0-9a-f]{64}$/.test(input.sha256)) throw new Error("Hash SHA-256 inválido");
  const stmts: Statement[] = [];
  const sourceId = await sourceForUrl(ctx, input.finalUrl || input.url, stmts);
  const now = nowIso();
  const row: Evidence = {
    id: newId(),
    kind: input.kind,
    title,
    url: input.url?.trim() || null,
    final_url: input.finalUrl?.trim() || null,
    source_id: sourceId,
    collected_at: input.collectedAt ?? now,
    published_at: input.publishedAt || null,
    collector: ctx.actor,
    tool: input.tool ?? null,
    tool_version: input.toolVersion ?? null,
    sha256: input.sha256 ?? null,
    mime: input.mime ?? null,
    size: input.size ?? null,
    filename: input.filename ?? null,
    content_text: input.contentText ?? null,
    description: input.description?.trim() || null,
    origin: originOf(ctx.actor),
    origin_ref: originRef(ctx.actor),
    derived_from: input.derivedFrom ?? null,
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    deleted_at: null,
  };
  stmts.push(insertStmt("evidence", row as unknown as Record<string, SqlParam>));
  // Audit without the (possibly large) extracted text.
  stmts.push(auditStmt(ctx, "create", "evidence", row.id, null, { ...row, content_text: undefined }));
  for (const entityId of new Set(input.entityIds ?? [])) {
    stmts.push(...evidenceEntityStmts(ctx, row.id, entityId));
  }
  if (input.investigationId) stmts.push(...evidenceMembershipStmts(ctx, input.investigationId, row.id));
  await commit(ctx, stmts, [...EVIDENCE_TABLES, "source", "evidence_entity", "investigation_evidence"]);
  return row;
}

export interface EvidenceView extends Evidence {
  source_name: string | null;
  source_reliability: Source["reliability"] | null;
  citation_count: number;
  /** In a list by entity: 1 when linked to it, 0 when only cited by what is said about it. */
  linked?: 0 | 1;
}

export interface EvidenceFilter {
  investigationId?: string;
  entityId?: string;
  kind?: EvidenceKind;
  /** The deleted rows instead of the live ones. */
  onlyDeleted?: boolean;
  limit?: number;
}

/** Evidence about an entity: linked to it, or cited by it or by its live statements. */
export const EVIDENCE_ABOUT = `SELECT evidence_id FROM evidence_entity WHERE entity_id = ?
       UNION SELECT evidence_id FROM citation WHERE target_type = 'entity' AND target_id = ?
       UNION SELECT c.evidence_id FROM citation c JOIN attribute a ON a.id = c.target_id
         WHERE c.target_type = 'attribute' AND a.entity_id = ? AND a.retracted_at IS NULL AND a.review_state <> 'rejected'
       UNION SELECT c.evidence_id FROM citation c JOIN relation r ON r.id = c.target_id
         WHERE c.target_type = 'relation' AND (r.source_id = ? OR r.target_id = ?)
           AND r.retracted_at IS NULL AND r.review_state <> 'rejected'`;

export const aboutParams = (entityId: string): string[] => Array<string>(5).fill(entityId);

export async function listEvidence(db: SqlDriver, f: EvidenceFilter = {}): Promise<EvidenceView[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  let from = "evidence ev LEFT JOIN source s ON s.id = ev.source_id";
  if (f.investigationId) {
    from += " JOIN investigation_evidence ie ON ie.evidence_id = ev.id AND ie.investigation_id = ?";
    params.push(f.investigationId);
  }
  if (f.entityId) {
    from += " LEFT JOIN evidence_entity ee ON ee.evidence_id = ev.id AND ee.entity_id = ?";
    params.push(f.entityId);
    where.push(`ev.id IN (${EVIDENCE_ABOUT})`);
    params.push(...aboutParams(f.entityId));
  }
  where.push(f.onlyDeleted ? "ev.deleted_at IS NOT NULL" : "ev.deleted_at IS NULL");
  if (f.kind) {
    where.push("ev.kind = ?");
    params.push(f.kind);
  }
  params.push(f.limit ?? 1000);
  // content_text is left out of lists; fetch it with getEvidence.
  return db.select<EvidenceView>(
    `SELECT ev.id, ev.kind, ev.title, ev.url, ev.final_url, ev.source_id, ev.collected_at, ev.published_at,
            ev.collector, ev.tool, ev.tool_version, ev.sha256, ev.mime, ev.size, ev.filename,
            NULL AS content_text, ev.description, ev.origin, ev.origin_ref, ev.derived_from,
            ev.created_at, ev.updated_at, ev.updated_by, ev.deleted_at,
            s.name AS source_name, s.reliability AS source_reliability,
            (SELECT count(*) FROM citation c WHERE c.evidence_id = ev.id) AS citation_count${f.entityId ? ", ee.entity_id IS NOT NULL AS linked" : ""}
     FROM ${from} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY ev.collected_at DESC LIMIT ?`,
    params,
  );
}

export async function getEvidence(db: SqlDriver, id: string): Promise<EvidenceView | null> {
  return one<EvidenceView>(
    db,
    `SELECT ev.*, s.name AS source_name, s.reliability AS source_reliability,
            (SELECT count(*) FROM citation c WHERE c.evidence_id = ev.id) AS citation_count
     FROM evidence ev LEFT JOIN source s ON s.id = ev.source_id WHERE ev.id = ?`,
    [id],
  );
}

export interface EvidenceCopy {
  id: string;
  title: string;
  sha256: string;
  deleted_at: string | null;
}

/** Evidence that already holds one of these blobs, live rows first. */
export async function evidenceByHash(db: SqlDriver, hashes: string[]): Promise<EvidenceCopy[]> {
  if (hashes.length === 0) return [];
  return db.select<EvidenceCopy>(
    `SELECT id, title, sha256, deleted_at FROM evidence
     WHERE sha256 IN (${hashes.map(() => "?").join(", ")})
     ORDER BY deleted_at IS NOT NULL, collected_at`,
    hashes,
  );
}

/** Full history of an evidence: the row, its links, tags, memberships and citations, removed ones included. */
export async function evidenceHistory(db: SqlDriver, evidenceId: string, limit = 500): Promise<AuditEntry[]> {
  return db.select<AuditEntry>(
    `SELECT * FROM audit_log
     WHERE (tbl = 'evidence' AND row_id = ?)
        OR (tbl = 'evidence_entity' AND row_id LIKE ?)
        OR (tbl IN ('investigation_evidence', 'tagging') AND row_id LIKE ?)
        OR (tbl = 'citation' AND json_extract(coalesce(after, before), '$.evidence_id') = ?)
     ORDER BY id DESC LIMIT ?`,
    [evidenceId, `${evidenceId}:%`, `%:${evidenceId}`, evidenceId, limit],
  );
}

export interface EvidencePatch {
  title?: string;
  description?: string | null;
  publishedAt?: string | null;
  kind?: EvidenceKind;
}

export async function updateEvidence(ctx: Ctx, id: string, patch: EvidencePatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "evidence", id);
  assertEditable(ctx, current);
  if (patch.title !== undefined && !patch.title.trim()) throw new Error("O título da evidência é obrigatório");
  const next = {
    title: patch.title?.trim(),
    description: patch.description === undefined ? undefined : patch.description?.trim() || null,
    published_at: patch.publishedAt === undefined ? undefined : patch.publishedAt || null,
    kind: patch.kind,
  };
  const diff = changed(current, next);
  if (!diff.any) return;
  await commit(
    ctx,
    [
      updateStmt("evidence", { id }, { ...next, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "update", "evidence", id, diff.before, diff.after),
    ],
    EVIDENCE_TABLES,
  );
}

export async function deleteEvidence(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const current = await mustGet<Evidence>(ctx.db, "evidence", id);
  if (current.deleted_at) return;
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("evidence", { id }, { deleted_at: now, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, "delete", "evidence", id, { deleted_at: null }, { deleted_at: now }),
    ],
    EVIDENCE_TABLES,
  );
}

export async function restoreEvidence(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Restauração exige aprovação humana");
  const current = await mustGet<Evidence>(ctx.db, "evidence", id);
  if (!current.deleted_at) return;
  await commit(
    ctx,
    [
      updateStmt("evidence", { id }, { deleted_at: null, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "restore", "evidence", id, { deleted_at: current.deleted_at }, { deleted_at: null }),
    ],
    EVIDENCE_TABLES,
  );
}

async function isLinked(db: SqlDriver, evidenceId: string, entityId: string): Promise<boolean> {
  const row = await one(db, "SELECT 1 FROM evidence_entity WHERE evidence_id = ? AND entity_id = ?", [
    evidenceId,
    entityId,
  ]);
  return row !== null;
}

export async function linkEvidenceEntity(ctx: Ctx, evidenceId: string, entityId: string) {
  if (await isLinked(ctx.db, evidenceId, entityId)) return;
  await commit(ctx, evidenceEntityStmts(ctx, evidenceId, entityId), ["evidence_entity"]);
}

export async function unlinkEvidenceEntity(ctx: Ctx, evidenceId: string, entityId: string) {
  assertHuman(ctx, "Desvincular exige aprovação humana");
  if (!(await isLinked(ctx.db, evidenceId, entityId))) return;
  await commit(
    ctx,
    [
      deleteStmt("evidence_entity", { evidence_id: evidenceId, entity_id: entityId }),
      auditStmt(ctx, "unlink", "evidence_entity", `${evidenceId}:${entityId}`, { entity_id: entityId }, null),
    ],
    ["evidence_entity"],
  );
}

export async function evidenceEntities(db: SqlDriver, evidenceId: string) {
  const rows = await db.select<{ id: string; label: string; type: EntityType; platform: unknown }>(
    `SELECT e.id, e.label, e.type, ${platformSql("e")} AS platform
     FROM evidence_entity ee JOIN entity e ON e.id = ee.entity_id
     WHERE ee.evidence_id = ? AND e.deleted_at IS NULL ORDER BY e.label`,
    [evidenceId],
  );
  // `data` is what the on-screen name needs (entityName): the platform of an account.
  return rows.map(({ platform, ...e }) => ({ ...e, data: nameData(platform) }));
}

// ------------------------------------------------------------------ citations

export interface NewCitation {
  evidenceId: string;
  targetType: CitationTarget;
  targetId: string;
  stance?: Stance;
  locator?: string | null;
  quote?: string | null;
}

export async function cite(ctx: Ctx, input: NewCitation): Promise<Citation> {
  const row: Citation = {
    id: newId(),
    evidence_id: input.evidenceId,
    target_type: input.targetType,
    target_id: input.targetId,
    stance: input.stance ?? "supports",
    locator: input.locator?.trim() || null,
    quote: input.quote?.trim() || null,
    created_at: nowIso(),
    created_by: ctx.actor,
  };
  await commit(
    ctx,
    [
      insertStmt("citation", row as unknown as Record<string, SqlParam>),
      auditStmt(ctx, "create", "citation", row.id, null, row),
    ],
    ["citation"],
  );
  return row;
}

export async function uncite(ctx: Ctx, citationId: string): Promise<void> {
  assertHuman(ctx, "Remover uma citação exige aprovação humana");
  const current = await mustGet<Record<string, unknown>>(ctx.db, "citation", citationId);
  await commit(
    ctx,
    [deleteStmt("citation", { id: citationId }), auditStmt(ctx, "delete", "citation", citationId, current, null)],
    ["citation"],
  );
}

export interface CitationView extends Citation {
  evidence_title: string;
  evidence_kind: EvidenceKind;
  evidence_url: string | null;
  evidence_collected_at: string;
  evidence_deleted_at: string | null;
  source_reliability: Source["reliability"] | null;
}

export async function citationsFor(db: SqlDriver, targetType: CitationTarget, targetIds: string[]) {
  if (targetIds.length === 0) return [] as CitationView[];
  return db.select<CitationView>(
    `SELECT c.*, ev.title AS evidence_title, ev.kind AS evidence_kind, ev.url AS evidence_url,
            ev.collected_at AS evidence_collected_at, ev.deleted_at AS evidence_deleted_at,
            s.reliability AS source_reliability
     FROM citation c JOIN evidence ev ON ev.id = c.evidence_id LEFT JOIN source s ON s.id = ev.source_id
     WHERE c.target_type = ? AND c.target_id IN (${targetIds.map(() => "?").join(", ")})
     ORDER BY c.created_at`,
    [targetType, ...targetIds],
  );
}

/** A citation read from the evidence side: what it is about and who owns that. */
export interface CitationUse extends Citation {
  /** The value, the note's title, or the name of the entity; `null` when the target is gone. */
  target_label: string | null;
  /** Attribute property or relation type, as stored. */
  prop: string | null;
  /** The entity (attribute, relation, entity, match) or investigation (note) to open. */
  owner_id: string | null;
  owner_label: string | null;
  /** Type and platform of an owner that is an entity, for its on-screen name (entityName). */
  owner_type: EntityType | null;
  owner_platform: string | null;
  /** The other end of a relation or of a match. */
  other_label: string | null;
  other_type: EntityType | null;
  other_platform: string | null;
  retracted_at: string | null;
  /** Epistemic status, for attributes and relations. */
  status: Status | null;
}

/** What an evidence item supports or contradicts. */
export async function citationsOfEvidence(db: SqlDriver, evidenceId: string): Promise<CitationUse[]> {
  return db.select<CitationUse>(
    `SELECT c.*,
            coalesce(a.value, rs.label, n.title, substr(n.body, 1, 80), e.label, ma.label) AS target_label,
            coalesce(a.prop, r.type) AS prop,
            coalesce(a.entity_id, r.source_id, n.investigation_id, e.id, m.a_id) AS owner_id,
            coalesce(ao.label, rs.label, i.title, e.label, ma.label) AS owner_label,
            coalesce(ao.type, rs.type, e.type, ma.type) AS owner_type,
            coalesce(${["ao", "rs", "e", "ma"].map(platformSql).join(", ")}) AS owner_platform,
            coalesce(rt.label, mb.label) AS other_label,
            coalesce(rt.type, mb.type) AS other_type,
            coalesce(${platformSql("rt")}, ${platformSql("mb")}) AS other_platform,
            coalesce(a.retracted_at, r.retracted_at) AS retracted_at,
            coalesce(a.status, r.status) AS status
     FROM citation c
     LEFT JOIN attribute a ON c.target_type = 'attribute' AND a.id = c.target_id
     LEFT JOIN entity ao ON ao.id = a.entity_id
     LEFT JOIN relation r ON c.target_type = 'relation' AND r.id = c.target_id
     LEFT JOIN entity rs ON rs.id = r.source_id
     LEFT JOIN entity rt ON rt.id = r.target_id
     LEFT JOIN note n ON c.target_type = 'note' AND n.id = c.target_id
     LEFT JOIN investigation i ON i.id = n.investigation_id
     LEFT JOIN entity e ON c.target_type = 'entity' AND e.id = c.target_id
     LEFT JOIN match_judgement m ON c.target_type = 'match' AND m.id = c.target_id
     LEFT JOIN entity ma ON ma.id = m.a_id
     LEFT JOIN entity mb ON mb.id = m.b_id
     WHERE c.evidence_id = ? ORDER BY c.created_at`,
    [evidenceId],
  );
}

// ------------------------------------------------------------------ sources

export async function listSources(db: SqlDriver) {
  return db.select<Source & { evidence_count: number }>(
    `SELECT s.*, (SELECT count(*) FROM evidence ev WHERE ev.source_id = s.id AND ev.deleted_at IS NULL) AS evidence_count
     FROM source s ORDER BY s.name`,
  );
}

export async function setSourceReliability(ctx: Ctx, sourceId: string, reliability: Source["reliability"]) {
  assertHuman(ctx, "Avaliar a confiabilidade de uma fonte é uma decisão humana");
  const current = await mustGet<Record<string, unknown>>(ctx.db, "source", sourceId);
  if (current.reliability === reliability) return;
  await commit(
    ctx,
    [
      updateStmt("source", { id: sourceId }, { reliability, updated_at: nowIso() }),
      auditStmt(ctx, "update", "source", sourceId, { reliability: current.reliability }, { reliability }),
    ],
    ["source"],
  );
}
