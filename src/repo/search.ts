/**
 * Global search over every item type. Two FTS5 indexes share the same
 * documents: unicode61 for words (ranked by bm25, prefix matching) and
 * trigram for substrings inside usernames, URLs, hashes and IDs. Columns:
 * title, body (readable, used for snippets) and keys (machine values such
 * as dedupe keys and hashes: searchable, never shown).
 */
import type { SqlDriver, SqlParam } from "@/lib/db/driver";
import type { EntityType } from "@/domain/model";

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
  /** Raw title: entity label, attribute prop, relation type, evidence/note title. */
  title: string;
  /** Title with highlight markers, for rendering with snippetParts. */
  titleHl: string;
  snippet: string;
  /** Platform of an account hit, so equal handles on different sites differ. */
  platform: string | null;
  score: number;
  match: "word" | "substring";
}

interface RawHit {
  kind: string;
  ref_id: string;
  parent_id: string | null;
  parent_label: string | null;
  parent_type: EntityType | null;
  title: string;
  title_hl: string;
  snippet: string;
  platform: string | null;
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

async function runIndex(
  db: SqlDriver,
  table: "search_fts" | "search_tri",
  match: string,
  opts: SearchOptions,
): Promise<RawHit[]> {
  const scope = scopeSql(opts.investigationId);
  const kinds = kindsSql(opts.kinds);
  return db.select<RawHit>(
    `SELECT d.kind, d.ref_id, d.parent_id, p.label AS parent_label, p.type AS parent_type,
            d.title, highlight(${table}, 0, ?, ?) AS title_hl,
            snippet(${table}, 1, ?, ?, '…', 14) AS snippet, bm25(${table}, 4.0, 1.0, 2.0) AS score,
            CASE WHEN d.kind = 'entity:account' THEN json_extract(self.data, '$.platform') END AS platform
     FROM ${table} JOIN search_doc d ON d.rowid = ${table}.rowid
     LEFT JOIN entity p ON p.id = d.parent_id
     LEFT JOIN entity self ON self.id = d.ref_id AND d.kind = 'entity:account'
     WHERE ${table} MATCH ? AND (p.id IS NULL OR p.deleted_at IS NULL) ${kinds.sql} ${scope.sql}
     ORDER BY score LIMIT ?`,
    [HL_START, HL_END, HL_START, HL_END, match, ...kinds.params, ...scope.params, opts.limit ?? 50],
  );
}

export async function search(db: SqlDriver, q: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
  const fts = ftsQuery(q);
  const tri = trigramQuery(q);
  if (!fts && !tri) return [];
  const [words, subs] = await Promise.all([
    fts ? runIndex(db, "search_fts", fts, opts).catch(() => [] as RawHit[]) : Promise.resolve([] as RawHit[]),
    tri ? runIndex(db, "search_tri", tri, opts).catch(() => [] as RawHit[]) : Promise.resolve([] as RawHit[]),
  ]);
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  const push = (h: RawHit, match: SearchHit["match"]) => {
    if (seen.has(h.ref_id)) return;
    seen.add(h.ref_id);
    const isEntity = h.kind.startsWith("entity:");
    out.push({
      kind: (isEntity ? "entity" : h.kind) as SearchKind,
      entityType: isEntity ? (h.kind.slice(7) as EntityType) : null,
      refId: h.ref_id,
      parentId: h.parent_id,
      parentLabel: h.parent_label,
      parentType: h.parent_type,
      title: h.title,
      titleHl: h.title_hl ?? h.title,
      snippet: h.snippet,
      platform: h.platform ?? null,
      score: h.score,
      match,
    });
  };
  for (const h of words) push(h, "word");
  for (const h of subs) push(h, "substring");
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
  reason: "same_label" | "same_attribute";
  prop: string | null;
  value: string;
  entities: { id: string; label: string; type: EntityType }[];
}

/** Props whose equal values across entities are worth a human look. */
const IDENTIFYING_PROPS = ["full_name", "username", "alias", "platform_id", "avatar_hash", "website", "display_name"];

/**
 * Candidate duplicates for the review queue. These are suggestions only:
 * equal names or usernames never prove two records are the same person.
 */
export async function findDuplicateCandidates(db: SqlDriver, limit = 200): Promise<DuplicateGroup[]> {
  const labelRows = await db.select<{ type: EntityType; norm: string; ids: string; labels: string }>(
    `SELECT type, lower(trim(label)) AS norm, group_concat(id, char(31)) AS ids, group_concat(label, char(31)) AS labels
     FROM entity WHERE deleted_at IS NULL AND dedupe_key IS NULL AND type IN ('person', 'organization')
     GROUP BY type, norm HAVING count(*) > 1 LIMIT ?`,
    [limit],
  );
  const attrRows = await db.select<{ prop: string; value: string; ids: string }>(
    `SELECT a.prop, min(a.value) AS value, group_concat(DISTINCT e.id) AS ids
     FROM attribute a JOIN entity e ON e.id = a.entity_id
     WHERE a.retracted_at IS NULL AND e.deleted_at IS NULL AND a.value_norm IS NOT NULL
       AND a.prop IN (${IDENTIFYING_PROPS.map(() => "?").join(", ")})
     GROUP BY a.prop, a.value_norm HAVING count(DISTINCT e.id) > 1 LIMIT ?`,
    [...IDENTIFYING_PROPS, limit],
  );
  const groups: DuplicateGroup[] = labelRows.map((r) => {
    const ids = r.ids.split("\u001f");
    const labels = r.labels.split("\u001f");
    return {
      reason: "same_label",
      prop: null,
      value: labels[0] ?? r.norm,
      entities: ids.map((id, i) => ({ id, label: labels[i] ?? "", type: r.type })),
    };
  });
  for (const r of attrRows) {
    const ids = r.ids.split(",");
    const entities = await db.select<{ id: string; label: string; type: EntityType }>(
      `SELECT id, label, type FROM entity WHERE id IN (${ids.map(() => "?").join(", ")}) ORDER BY label`,
      ids,
    );
    groups.push({ reason: "same_attribute", prop: r.prop, value: r.value, entities });
  }
  return groups;
}
