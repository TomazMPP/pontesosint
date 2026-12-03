/**
 * Global search over every item type. Two FTS5 indexes share the same
 * documents: unicode61 for words (ranked by bm25, prefix matching) and
 * trigram for substrings inside usernames, URLs, hashes and IDs. Columns:
 * title, body (readable, used for snippets) and keys (machine values such
 * as dedupe keys and hashes: searchable, never shown).
 */
import type { SqlDriver, SqlParam } from "@/lib/db/driver";
import { entityName, type EntityType, type Status } from "@/domain/model";
import { normalizeText } from "@/domain/normalize";
import { nameData, platformSql, type NameData, type Origin, type ReviewState } from "./core";

/** Snippet highlight markers. Control characters never occur in user text. */
export const HL_START = "\u0002";
export const HL_END = "\u0003";

export type SearchKind = "entity" | "attribute" | "relation" | "evidence" | "note" | "investigation";

export interface SearchHit {
  kind: SearchKind;
  entityType: EntityType | null;
  refId: string;
  parentId: string | null;
  parentLabel: string | null;
  parentType: EntityType | null;
  /**
   * Platform of the entity a statement belongs to, when it is an account: with
   * the label and type, all its on-screen name needs (`entityName`). Always
   * set by `search`; optional only for hits built by hand.
   */
  parentPlatform?: string | null;
  /** Raw title: entity label, attribute prop, relation type, evidence/note title. */
  title: string;
  /** Title with highlight markers, for rendering with snippetParts. */
  titleHl: string;
  snippet: string;
  /** Platform of an account hit, so equal handles on different sites differ. */
  platform: string | null;
  /** An entity the note is linked to, where it can be opened when it has no investigation. */
  noteEntityId: string | null;
  /** Attributes and relations only. */
  status: Status | null;
  confidence: number | null;
  /** Null for evidence and investigations, which nobody reviews. */
  reviewState: ReviewState | null;
  origin: Origin | null;
  retracted: boolean;
  updatedAt: string | null;
  score: number;
  match: "word" | "substring";
}

interface RawHit {
  kind: string;
  ref_id: string;
  parent_id: string | null;
  parent_label: string | null;
  parent_type: EntityType | null;
  parent_platform: string | null;
  title: string;
  title_hl: string;
  snippet: string;
  platform: string | null;
  note_entity: string | null;
  status: Status | null;
  confidence: number | null;
  review_state: ReviewState | null;
  origin: Origin | null;
  retracted: number;
  updated_at: string | null;
  score: number;
}

/** Quotes every token so FTS syntax in user input is inert; adds prefix match. */
export function ftsQuery(q: string): string | null {
  const tokens = q
    .normalize("NFKC")
    .split(/\s+/)
    .map((t) => t.replace(/["\u0000-\u001f]/g, ""))
    .filter(Boolean);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(" ");
}

/** Trigram needs ≥3 characters per term; shorter terms are dropped. */
export function trigramQuery(q: string): string | null {
  const tokens = q
    .normalize("NFKC")
    .split(/\s+/)
    .map((t) => t.replace(/["\u0000-\u001f]/g, ""))
    .filter((t) => [...t].length >= 3);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"`).join(" AND ");
}

export interface SearchOptions {
  kinds?: SearchKind[];
  investigationId?: string;
  /** Keeps only statements with one of these; other kinds have no status. */
  statuses?: Status[];
  /** Adds rejected items and retracted statements. */
  includeInactive?: boolean;
  limit?: number;
}

function scopeSql(investigationId: string | undefined): { sql: string; params: SqlParam[] } {
  if (!investigationId) return { sql: "", params: [] };
  return {
    sql: `AND (CASE
      WHEN d.kind LIKE 'entity:%' THEN EXISTS (SELECT 1 FROM investigation_entity x WHERE x.investigation_id = ? AND x.entity_id = d.ref_id)
      WHEN d.kind IN ('attribute', 'relation') THEN EXISTS (SELECT 1 FROM investigation_entity x WHERE x.investigation_id = ? AND x.entity_id = d.parent_id)
      WHEN d.kind = 'evidence' THEN EXISTS (SELECT 1 FROM investigation_evidence x WHERE x.investigation_id = ? AND x.evidence_id = d.ref_id)
      WHEN d.kind = 'note' THEN d.parent_id = ?
      WHEN d.kind = 'investigation' THEN d.ref_id = ?
      ELSE 0 END)`,
    params: [investigationId, investigationId, investigationId, investigationId, investigationId],
  };
}

function kindsSql(kinds: SearchKind[] | undefined): { sql: string; params: SqlParam[] } {
  if (!kinds?.length) return { sql: "", params: [] };
  const parts = kinds.map((k) => (k === "entity" ? "d.kind LIKE 'entity:%'" : "d.kind = ?"));
  return { sql: `AND (${parts.join(" OR ")})`, params: kinds.filter((k) => k !== "entity") };
}

function statusSql(column: string, statuses: Status[] | undefined): { sql: string; params: SqlParam[] } {
  if (!statuses?.length) return { sql: "", params: [] };
  return { sql: `AND ${column} IN (${statuses.map(() => "?").join(", ")})`, params: statuses };
}

/** The platform of the parent `p`, when it is an account. */
const PARENT_PLATFORM = `CASE WHEN p.type = 'account' THEN ${platformSql("p")} END`;

async function runIndex(
  db: SqlDriver,
  table: "search_fts" | "search_tri",
  match: string,
  opts: SearchOptions,
): Promise<RawHit[]> {
  const scope = scopeSql(opts.investigationId);
  const kinds = kindsSql(opts.kinds);
  const status = statusSql("coalesce(att.status, rel.status)", opts.statuses);
  const review = "coalesce(att.review_state, rel.review_state, ent.review_state, n.review_state)";
  const active = opts.includeInactive ? "" : `AND coalesce(${review}, 'accepted') <> 'rejected'`;
  return db.select<RawHit>(
    `SELECT d.kind, d.ref_id, d.parent_id, p.label AS parent_label, p.type AS parent_type,
            ${PARENT_PLATFORM} AS parent_platform,
            CASE WHEN d.kind = 'note' AND d.title = '' THEN substr(n.body, 1, 200) ELSE d.title END AS title,
            highlight(${table}, 0, ?, ?) AS title_hl,
            snippet(${table}, 1, ?, ?, '…', 14) AS snippet, bm25(${table}, 4.0, 1.0, 2.0) AS score,
            CASE WHEN ent.type = 'account' THEN json_extract(ent.data, '$.platform') END AS platform,
            (SELECT ne.entity_id FROM note_entity ne JOIN entity x ON x.id = ne.entity_id
              WHERE ne.note_id = n.id AND x.deleted_at IS NULL ORDER BY x.created_at, x.id LIMIT 1) AS note_entity,
            coalesce(att.status, rel.status) AS status,
            coalesce(att.confidence, rel.confidence, n.confidence) AS confidence,
            ${review} AS review_state,
            coalesce(att.origin, rel.origin, ent.origin, n.origin, ev.origin) AS origin,
            0 AS retracted,
            coalesce(att.updated_at, rel.updated_at, ent.updated_at, n.updated_at, ev.collected_at) AS updated_at
     FROM ${table} JOIN search_doc d ON d.rowid = ${table}.rowid
     LEFT JOIN entity p ON p.id = d.parent_id
     LEFT JOIN entity ent ON ent.id = d.ref_id
     LEFT JOIN attribute att ON att.id = d.ref_id
     LEFT JOIN relation rel ON rel.id = d.ref_id
     LEFT JOIN note n ON n.id = d.ref_id
     LEFT JOIN evidence ev ON ev.id = d.ref_id
     WHERE ${table} MATCH ? AND (p.id IS NULL OR p.deleted_at IS NULL) ${active}
       ${kinds.sql} ${scope.sql} ${status.sql}
     ORDER BY score LIMIT ?`,
    [
      HL_START,
      HL_END,
      HL_START,
      HL_END,
      match,
      ...kinds.params,
      ...scope.params,
      ...status.params,
      opts.limit ?? 50,
    ],
  );
}

/** Retracted statements leave the index, so they are read from their tables. */
async function retractedHits(db: SqlDriver, q: string, opts: SearchOptions): Promise<RawHit[]> {
  const terms = normalizeText(q).split(" ").filter(Boolean);
  if (terms.length === 0) return [];
  const scope = scopeSql(opts.investigationId);
  const kinds = kindsSql(opts.kinds);
  const status = statusSql("d.status", opts.statuses);
  const rows = await db.select<RawHit>(
    `SELECT d.kind, d.ref_id, d.parent_id, p.label AS parent_label, p.type AS parent_type,
            ${PARENT_PLATFORM} AS parent_platform,
            d.title, d.title AS title_hl, d.snippet, NULL AS platform, d.status, d.confidence,
            NULL AS note_entity, d.review_state, d.origin, 1 AS retracted, d.updated_at, 0 AS score
     FROM (
       SELECT 'attribute' AS kind, id AS ref_id, entity_id AS parent_id, prop AS title, value AS snippet,
              status, confidence, review_state, origin, updated_at
       FROM attribute WHERE retracted_at IS NOT NULL
       UNION ALL
       SELECT 'relation', id, source_id, type, coalesce(label, ''), status, confidence, review_state, origin, updated_at
       FROM relation WHERE retracted_at IS NOT NULL
     ) d JOIN entity p ON p.id = d.parent_id
     WHERE p.deleted_at IS NULL ${kinds.sql} ${scope.sql} ${status.sql}
     ORDER BY d.updated_at DESC`,
    [...kinds.params, ...scope.params, ...status.params],
  );
  // Compared here: SQLite's lower() folds only ASCII and keeps accents.
  return rows
    .filter((r) => {
      const text = normalizeText(r.kind === "relation" ? `${r.title} ${r.snippet}` : r.snippet);
      return terms.every((t) => text.includes(t));
    })
    .slice(0, opts.limit ?? 50);
}

function firstWords(text: string, max = 60): string {
  const line = text.trim().split(/\s+/).join(" ");
  return line.length <= max ? line : `${line.slice(0, max).replace(/\s\S*$/, "")}…`;
}

export async function search(db: SqlDriver, q: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
  const fts = ftsQuery(q);
  const tri = trigramQuery(q);
  if (!fts && !tri) return [];
  const [words, subs, retracted] = await Promise.all([
    fts ? runIndex(db, "search_fts", fts, opts).catch(() => [] as RawHit[]) : Promise.resolve([] as RawHit[]),
    tri ? runIndex(db, "search_tri", tri, opts).catch(() => [] as RawHit[]) : Promise.resolve([] as RawHit[]),
    opts.includeInactive ? retractedHits(db, q, opts) : Promise.resolve([] as RawHit[]),
  ]);
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  const push = (h: RawHit, match: SearchHit["match"]) => {
    if (seen.has(h.ref_id)) return;
    seen.add(h.ref_id);
    const isEntity = h.kind.startsWith("entity:");
    // A note without a title goes by its first words.
    const title = h.kind === "note" ? firstWords(h.title) : h.title;
    out.push({
      kind: (isEntity ? "entity" : h.kind) as SearchKind,
      entityType: isEntity ? (h.kind.slice(7) as EntityType) : null,
      refId: h.ref_id,
      parentId: h.parent_id,
      parentLabel: h.parent_label,
      parentType: h.parent_type,
      parentPlatform: h.parent_platform ?? null,
      title,
      titleHl: h.title_hl || title,
      snippet: h.snippet,
      platform: h.platform ?? null,
      noteEntityId: h.note_entity ?? null,
      status: h.status,
      confidence: h.confidence,
      reviewState: h.review_state,
      origin: h.origin,
      retracted: h.retracted === 1,
      updatedAt: h.updated_at,
      score: h.score,
      match,
    });
  };
  for (const h of words) push(h, "word");
  for (const h of subs) push(h, "substring");
  for (const h of retracted) push(h, "substring");
  return out.slice(0, opts.limit ?? 50);
}

/** Splits a snippet into plain and highlighted parts for safe rendering. */
export function snippetParts(snippet: string): { text: string; hl: boolean }[] {
  const parts: { text: string; hl: boolean }[] = [];
  let rest = snippet;
  while (rest.length) {
    const s = rest.indexOf(HL_START);
    if (s === -1) {
      parts.push({ text: rest, hl: false });
      break;
    }
    if (s > 0) parts.push({ text: rest.slice(0, s), hl: false });
    const e = rest.indexOf(HL_END, s + 1);
    const end = e === -1 ? rest.length : e;
    parts.push({ text: rest.slice(s + 1, end), hl: true });
    rest = e === -1 ? "" : rest.slice(e + 1);
  }
  return parts;
}

// ------------------------------------------------------------------ duplicates

export interface DuplicateGroup {
  reason: "same_label" | "same_attribute" | "same_selector";
  /** Attribute property, or type of the relation to the shared record. */
  prop: string | null;
  /** The shared name or value; for a selector, the on-screen name of the shared record. */
  value: string;
  /** `data` is what the on-screen name needs (entityName): the platform of an account. */
  entities: { id: string; label: string; type: EntityType; data: NameData }[];
}

type GroupEntity = DuplicateGroup["entities"][number];
const GROUP_ENTITY_COLUMNS = `id, label, type, ${platformSql("entity")} AS platform`;
const groupEntity = ({ platform, ...e }: Omit<GroupEntity, "data"> & { platform: unknown }): GroupEntity => ({
  ...e,
  data: nameData(platform),
});

/** Props whose equal values across entities are worth a human look. */
const IDENTIFYING_PROPS = ["full_name", "username", "alias", "platform_id", "avatar_hash", "website", "display_name"];

/** Relations to a record that usually has one owner. */
const SELECTOR_RELATIONS = ["owns_account", "uses_email", "uses_phone", "owns_domain"];

/**
 * Candidate duplicates for the review queue. These are suggestions only:
 * equal names or usernames never prove two records are the same person.
 */
export async function findDuplicateCandidates(db: SqlDriver, limit = 200): Promise<DuplicateGroup[]> {
  const named = (
    await db.select<Omit<GroupEntity, "data"> & { platform: unknown }>(
      `SELECT ${GROUP_ENTITY_COLUMNS} FROM entity
       WHERE deleted_at IS NULL AND dedupe_key IS NULL AND review_state <> 'rejected'
         AND type IN ('person', 'organization') ORDER BY label`,
    )
  ).map(groupEntity);
  // Grouped here: SQLite's lower() folds only ASCII and keeps accents.
  const byName = new Map<string, DuplicateGroup>();
  for (const e of named) {
    const key = `${e.type}:${normalizeText(e.label)}`;
    const group = byName.get(key);
    if (group) group.entities.push(e);
    else byName.set(key, { reason: "same_label", prop: null, value: e.label, entities: [e] });
  }
  const attrRows = await db.select<{ prop: string; value: string; ids: string }>(
    `SELECT a.prop, min(a.value) AS value, group_concat(DISTINCT e.id) AS ids
     FROM attribute a JOIN entity e ON e.id = a.entity_id
     WHERE a.retracted_at IS NULL AND e.deleted_at IS NULL AND a.value_norm IS NOT NULL
       AND a.review_state <> 'rejected' AND e.review_state <> 'rejected'
       AND a.prop IN (${IDENTIFYING_PROPS.map(() => "?").join(", ")})
     GROUP BY a.prop, a.value_norm HAVING count(DISTINCT e.id) > 1 LIMIT ?`,
    [...IDENTIFYING_PROPS, limit],
  );
  const selectorRows = await db.select<{
    prop: string;
    value: string;
    value_type: EntityType;
    value_platform: unknown;
    ids: string;
  }>(
    `SELECT r.type AS prop, t.label AS value, t.type AS value_type, ${platformSql("t")} AS value_platform,
            group_concat(DISTINCT s.id) AS ids
     FROM relation r JOIN entity s ON s.id = r.source_id JOIN entity t ON t.id = r.target_id
     WHERE r.retracted_at IS NULL AND r.review_state <> 'rejected'
       AND s.deleted_at IS NULL AND s.review_state <> 'rejected'
       AND t.deleted_at IS NULL AND t.review_state <> 'rejected'
       AND r.type IN (${SELECTOR_RELATIONS.map(() => "?").join(", ")})
     GROUP BY r.type, r.target_id HAVING count(DISTINCT s.id) > 1 LIMIT ?`,
    [...SELECTOR_RELATIONS, limit],
  );
  const groups = [...byName.values()].filter((g) => g.entities.length > 1).slice(0, limit);
  const found = [
    ...attrRows.map((r) => ({ ...r, reason: "same_attribute" as const })),
    ...selectorRows.map(({ value_type, value_platform, ...r }) => ({
      ...r,
      value: entityName({ type: value_type, label: r.value, data: { platform: value_platform } }),
      reason: "same_selector" as const,
    })),
  ];
  for (const { reason, prop, value, ids: list } of found) {
    const ids = list.split(",");
    const entities = await db.select<Omit<GroupEntity, "data"> & { platform: unknown }>(
      `SELECT ${GROUP_ENTITY_COLUMNS} FROM entity WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY label`,
      ids,
    );
    groups.push({ reason, prop, value, entities: entities.map(groupEntity) });
  }
  return groups;
}
