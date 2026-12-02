/**
 * Read side of the audit trail, plus key/value settings.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { propLabel, relationLabel, type AuditEntry } from "@/domain/model";
import { assertHuman, auditStmt, commit, one, parseJson, type Ctx } from "./core";

/**
 * Full history of an entity: the row, its statements, citations, tags and
 * links. What was deleted for good is found through the trail itself.
 */
export async function entityHistory(db: SqlDriver, entityId: string, limit = 500): Promise<AuditEntry[]> {
  return db.select<AuditEntry>(
    `WITH attr AS (
            SELECT id FROM attribute WHERE entity_id = ?
            UNION SELECT row_id FROM audit_log
             WHERE tbl = 'attribute' AND action = 'delete' AND json_extract(before, '$.entity_id') = ?),
          rel AS (
            SELECT id FROM relation WHERE source_id = ? OR target_id = ?
            UNION SELECT row_id FROM audit_log
             WHERE tbl = 'relation' AND action = 'delete'
               AND (json_extract(before, '$.source_id') = ? OR json_extract(before, '$.target_id') = ?))
     SELECT * FROM audit_log
     WHERE (tbl = 'entity' AND row_id = ?)
        OR (tbl = 'attribute' AND row_id IN (SELECT id FROM attr))
        OR (tbl = 'relation' AND row_id IN (SELECT id FROM rel))
        OR (tbl = 'citation' AND row_id IN (
             SELECT row_id FROM audit_log
             WHERE tbl = 'citation' AND action = 'create'
               AND (json_extract(after, '$.target_id') = ?
                 OR json_extract(after, '$.target_id') IN (SELECT id FROM attr)
                 OR json_extract(after, '$.target_id') IN (SELECT id FROM rel))))
        OR (tbl = 'match_judgement' AND row_id IN (SELECT id FROM match_judgement WHERE a_id = ? OR b_id = ?))
        OR (tbl IN ('investigation_entity', 'evidence_entity', 'note_entity', 'tagging') AND row_id LIKE ?)
     ORDER BY id DESC LIMIT ?`,
    [...Array<string>(10).fill(entityId), `%:${entityId}`, limit],
  );
}

/** Activity of an investigation: the row, its membership, its notes and what was said about its members. */
export async function investigationHistory(
  db: SqlDriver,
  investigationId: string,
  limit = 200,
): Promise<AuditEntry[]> {
  return db.select<AuditEntry>(
    `WITH member AS (SELECT entity_id AS id FROM investigation_entity WHERE investigation_id = ?)
     SELECT * FROM audit_log
     WHERE (tbl = 'investigation' AND row_id = ?)
        OR (tbl IN ('investigation_entity', 'investigation_evidence') AND row_id LIKE ?)
        OR (tbl = 'note' AND row_id IN (SELECT id FROM note WHERE investigation_id = ?))
        OR (tbl = 'entity' AND row_id IN (SELECT id FROM member))
        OR (tbl = 'attribute' AND row_id IN (
             SELECT id FROM attribute WHERE entity_id IN (SELECT id FROM member)
             UNION SELECT row_id FROM audit_log
              WHERE tbl = 'attribute' AND action = 'delete'
                AND json_extract(before, '$.entity_id') IN (SELECT id FROM member)))
        OR (tbl = 'relation' AND row_id IN (
             SELECT id FROM relation
             WHERE source_id IN (SELECT id FROM member) AND target_id IN (SELECT id FROM member)
             UNION SELECT row_id FROM audit_log
              WHERE tbl = 'relation' AND action = 'delete'
                AND json_extract(before, '$.source_id') IN (SELECT id FROM member)
                AND json_extract(before, '$.target_id') IN (SELECT id FROM member)))
     ORDER BY id DESC LIMIT ?`,
    [investigationId, investigationId, `${investigationId}:%`, investigationId, limit],
  );
}

export async function rowHistory(db: SqlDriver, table: string, rowId: string): Promise<AuditEntry[]> {
  return db.select<AuditEntry>("SELECT * FROM audit_log WHERE tbl = ? AND row_id = ? ORDER BY id DESC", [table, rowId]);
}

export interface AuditFilter {
  actorPrefix?: string;
  table?: string;
  limit?: number;
  beforeId?: number;
}

export async function recentAudit(db: SqlDriver, f: AuditFilter = {}): Promise<AuditEntry[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (f.actorPrefix) {
    where.push("actor LIKE ?");
    params.push(`${f.actorPrefix}%`);
  }
  if (f.table) {
    where.push("tbl = ?");
    params.push(f.table);
  }
  if (f.beforeId) {
    where.push("id < ?");
    params.push(f.beforeId);
  }
  params.push(f.limit ?? 200);
  return db.select<AuditEntry>(
    `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`,
    params,
  );
}

export function auditPayload(entry: AuditEntry) {
  return {
    before: parseJson<Record<string, unknown> | null>(entry.before, null),
    after: parseJson<Record<string, unknown> | null>(entry.after, null),
  };
}

// ------------------------------------------------------------------ subjects

/** Reads the rows' names, one query per table. Hard-deleted rows are simply absent. */
const SUBJECT_SQL: Record<string, string> = {
  entity: "SELECT id, label AS text FROM entity",
  investigation: "SELECT id, title AS text FROM investigation",
  evidence: "SELECT id, title AS text FROM evidence",
  note: "SELECT id, coalesce(title, substr(body, 1, 60)) AS text FROM note",
  source: "SELECT id, name AS text FROM source",
  tag: "SELECT id, name AS text FROM tag",
  canvas: "SELECT id, name AS text FROM canvas",
  report: "SELECT id, title AS text FROM report",
  tool_run: "SELECT id, json_extract(input, '$.username') AS text FROM tool_run",
  tool_result: "SELECT id, site AS text FROM tool_result",
  attribute: "SELECT id, prop, value AS text FROM attribute",
  relation: `SELECT id, type AS prop,
      (SELECT label FROM entity WHERE id = source_id) AS text,
      (SELECT label FROM entity WHERE id = target_id) AS other FROM relation`,
  match_judgement: `SELECT id,
      (SELECT label FROM entity WHERE id = a_id) AS text,
      (SELECT label FROM entity WHERE id = b_id) AS other FROM match_judgement`,
};

/** Tables the two halves of an `a:b` row id point to. */
const LINK_ENDS: Record<string, [string, string]> = {
  investigation_entity: ["investigation", "entity"],
  investigation_evidence: ["investigation", "evidence"],
  evidence_entity: ["evidence", "entity"],
  note_entity: ["note", "entity"],
};

/** The rows an entry is about, as `[table, id]` pairs. */
function references(e: AuditEntry): [string, string][] {
  const ends = LINK_ENDS[e.tbl];
  if (ends) {
    const [a, b] = e.row_id.split(":");
    return [
      [ends[0], a],
      [ends[1], b],
    ];
  }
  if (e.tbl === "tagging") {
    const [tag, item] = e.row_id.split(":");
    const { after, before } = auditPayload(e);
    return [
      ["tag", tag],
      [String((after ?? before)?.item_type ?? "entity"), item],
    ];
  }
  if (e.tbl === "citation") {
    const { after, before } = auditPayload(e);
    return [["evidence", String((after ?? before)?.evidence_id ?? "")]];
  }
  return [[e.tbl, e.row_id]];
}

/** The ends of a relation as the entry recorded them: they outlive the relation. */
function recordedEnds(e: AuditEntry): { type: string; ends: [string, string][] } | null {
  if (e.tbl !== "relation") return null;
  const { after, before } = auditPayload(e);
  const row = after?.source_id ? after : before;
  if (!row?.source_id || !row.target_id) return null;
  return {
    type: String(row.type),
    ends: [
      ["entity", String(row.source_id)],
      ["entity", String(row.target_id)],
    ],
  };
}

/** What each entry is about, in words, keyed by entry id. */
export async function auditSubjects(db: SqlDriver, entries: AuditEntry[]): Promise<Map<number, string>> {
  const ids = new Map<string, Set<string>>();
  for (const [tbl, id] of entries.flatMap((e) => [...references(e), ...(recordedEnds(e)?.ends ?? [])])) {
    if (!SUBJECT_SQL[tbl]) continue;
    ids.set(tbl, (ids.get(tbl) ?? new Set<string>()).add(id));
  }

  const names = new Map<string, string>();
  for (const [tbl, set] of ids) {
    const list = [...set];
    const rows = await db.select<{ id: string; prop?: string; text: string | null; other?: string | null }>(
      `${SUBJECT_SQL[tbl]} WHERE id IN (${list.map(() => "?").join(", ")})`,
      list,
    );
    for (const r of rows) {
      const text =
        tbl === "attribute"
          ? `${propLabel(r.prop ?? "")}: ${r.text}`
          : tbl === "relation"
            ? `${r.text} ${relationLabel(r.prop ?? "")} ${r.other}`
            : [r.text, r.other].filter(Boolean).join(" · ");
      names.set(`${tbl}:${r.id}`, text);
    }
  }

  const out = new Map<number, string>();
  for (const e of entries) {
    const text = references(e)
      .map(([tbl, id]) => names.get(`${tbl}:${id}`))
      .filter(Boolean)
      .join(" · ");
    const gone = recordedEnds(e);
    const [from, to] = gone?.ends.map(([tbl, id]) => names.get(`${tbl}:${id}`)) ?? [];
    if (text) out.set(e.id, text);
    else if (gone && from && to) out.set(e.id, `${from} ${relationLabel(gone.type)} ${to}`);
    else {
      const { after, before } = auditPayload(e);
      const row = after ?? before;
      const fallback = row?.label ?? row?.title ?? row?.name ?? row?.value;
      if (typeof fallback === "string") out.set(e.id, fallback);
    }
  }
  return out;
}

// ------------------------------------------------------------------ settings

export async function getSetting<T>(db: SqlDriver, key: string, fallback: T): Promise<T> {
  const rows = await db.select<{ value: string }>("SELECT value FROM setting WHERE key = ?", [key]);
  return rows[0] ? parseJson<T>(rows[0].value, fallback) : fallback;
}

export async function setSetting(ctx: Ctx, key: string, value: unknown): Promise<void> {
  assertHuman(ctx, "Preferências só mudam por decisão humana");
  const current = await one<{ value: string }>(ctx.db, "SELECT value FROM setting WHERE key = ?", [key]);
  const next = JSON.stringify(value);
  if (current?.value === next) return;
  await commit(
    ctx,
    [
      {
        sql: "INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params: [key, next],
      },
      auditStmt(ctx, current ? "update" : "create", "setting", key, parseJson(current?.value, null), value),
    ],
    ["setting"],
  );
}
