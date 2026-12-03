/**
 * Read side of the audit trail, plus key/value settings.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { entityName, propLabel, relationLabel, type AuditEntry } from "@/domain/model";
import { assertHuman, auditStmt, commit, one, parseJson, platformSql, type Ctx } from "./core";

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

/** An entity's label as `as`, with the type and platform its on-screen name needs (`entityName`). */
const named = (e: string, as: "text" | "other") =>
  `${e}.label AS ${as}, ${e}.type AS ${as}_type, ${platformSql(e)} AS ${as}_platform`;

/** Reads the rows' names, one query per table. Statements deleted for good are read from the trail. */
const SUBJECT_SQL: Record<string, string> = {
  entity: `SELECT id, ${named("entity", "text")} FROM entity`,
  investigation: "SELECT id, title AS text FROM investigation",
  evidence: "SELECT id, title AS text FROM evidence",
  note: "SELECT id, coalesce(title, substr(body, 1, 60)) AS text FROM note",
  source: "SELECT id, name AS text FROM source",
  tag: "SELECT id, name AS text FROM tag",
  canvas: "SELECT id, name AS text FROM canvas",
  report: "SELECT id, title AS text FROM report",
  tool_run: "SELECT id, json_extract(input, '$.username') AS text FROM tool_run",
  tool_result: "SELECT id, site AS text FROM tool_result",
  attribute: `SELECT id, prop, text FROM (
      SELECT row_id AS id, json_extract(before, '$.prop') AS prop, json_extract(before, '$.value') AS text
        FROM audit_log WHERE tbl = 'attribute' AND action = 'delete'
      UNION ALL SELECT id, prop, value FROM attribute)`,
  relation: `SELECT * FROM (
      SELECT x.id, x.prop, ${named("s", "text")}, ${named("t", "other")} FROM (
        SELECT row_id AS id, json_extract(before, '$.type') AS prop,
               json_extract(before, '$.source_id') AS source_id, json_extract(before, '$.target_id') AS target_id
          FROM audit_log WHERE tbl = 'relation' AND action = 'delete'
        UNION ALL SELECT id, type, source_id, target_id FROM relation) x
      LEFT JOIN entity s ON s.id = x.source_id LEFT JOIN entity t ON t.id = x.target_id)`,
  match_judgement: `SELECT * FROM (
      SELECT m.id, ${named("a", "text")}, ${named("b", "other")} FROM match_judgement m
      LEFT JOIN entity a ON a.id = m.a_id LEFT JOIN entity b ON b.id = m.b_id)`,
  agent_session: "SELECT id, title AS text FROM agent_session",
  agent_run: `SELECT id, text FROM (
      SELECT r.id, s.title AS text FROM agent_run r JOIN agent_session s ON s.id = r.session_id)`,
  approval: "SELECT id, title AS text FROM approval",
  canvas_node: `SELECT id, text, text_type, text_platform FROM (
      SELECT n.id, coalesce(n.label, e.label, v.title, t.title, substr(t.body, 1, 60)) AS text,
             CASE WHEN n.label IS NULL THEN e.type END AS text_type, ${platformSql("e")} AS text_platform FROM (
        SELECT row_id AS id, json_extract(before, '$.kind') AS kind, json_extract(before, '$.ref_id') AS ref_id,
               json_extract(before, '$.label') AS label
          FROM audit_log WHERE tbl = 'canvas_node' AND action = 'delete'
        UNION ALL SELECT id, kind, ref_id, label FROM canvas_node) n
      LEFT JOIN entity e ON n.kind = 'entity' AND e.id = n.ref_id
      LEFT JOIN evidence v ON n.kind = 'evidence' AND v.id = n.ref_id
      LEFT JOIN note t ON n.kind = 'note' AND t.id = n.ref_id)`,
  canvas_annotation: `SELECT id, text, other FROM (
      SELECT a.id, c.name AS text, a.label AS other FROM (
        SELECT row_id AS id, json_extract(before, '$.canvas_id') AS canvas_id, json_extract(before, '$.label') AS label
          FROM audit_log WHERE tbl = 'canvas_annotation' AND action = 'delete'
        UNION ALL SELECT id, canvas_id, label FROM canvas_annotation) a
      LEFT JOIN canvas c ON c.id = a.canvas_id)`,
  report_export: `SELECT id, text, other FROM (
      SELECT x.id, r.title AS text,
             CASE x.format WHEN 'md' THEN 'Markdown' ELSE upper(x.format) END
               || CASE x.version WHEN 0 THEN ' do rascunho' ELSE ' da versão ' || x.version END AS other
        FROM report_export x LEFT JOIN report r ON r.id = x.report_id)`,
};

/** Tables the two halves of an `a:b` row id point to. */
const LINK_ENDS: Record<string, [string, string]> = {
  investigation_entity: ["investigation", "entity"],
  investigation_evidence: ["investigation", "evidence"],
  evidence_entity: ["evidence", "entity"],
  note_entity: ["note", "entity"],
  canvas_hidden_relation: ["canvas", "relation"],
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
  if (e.tbl === "canvas_node") {
    const { after, before } = auditPayload(e);
    const node = after ?? before;
    // Taken into or let go by a group: the entry holds only the parent.
    if (node && !("kind" in node)) {
      const group = (e.action === "unlink" ? before : after)?.parent_id;
      return typeof group === "string"
        ? [
            ["canvas_node", e.row_id],
            ["canvas_node", group],
          ]
        : [["canvas_node", e.row_id]];
    }
    return [[String(node?.kind), String(node?.ref_id)]];
  }
  return [[e.tbl, e.row_id]];
}

type SubjectRow = {
  id: string;
  prop?: string;
  text: string | null;
  text_type?: string | null;
  text_platform?: string | null;
  other?: string | null;
  other_type?: string | null;
  other_platform?: string | null;
};

/** The label as a person reads it: an account also says its platform. */
function nameOf(label: string | null | undefined, type: string | null | undefined, platform: string | null | undefined) {
  return label != null && type ? entityName({ type, label, data: { platform } }) : label;
}

/** What each entry is about, in words, keyed by entry id. */
export async function auditSubjects(db: SqlDriver, entries: AuditEntry[]): Promise<Map<number, string>> {
  const ids = new Map<string, Set<string>>();
  for (const [tbl, id] of entries.flatMap(references)) {
    if (!SUBJECT_SQL[tbl]) continue;
    ids.set(tbl, (ids.get(tbl) ?? new Set<string>()).add(id));
  }

  const names = new Map<string, string>();
  for (const [tbl, set] of ids) {
    const list = [...set];
    const rows = await db.select<SubjectRow>(
      `${SUBJECT_SQL[tbl]} WHERE id IN (${list.map(() => "?").join(", ")})`,
      list,
    );
    for (const r of rows) {
      const text = nameOf(r.text, r.text_type, r.text_platform);
      const other = nameOf(r.other, r.other_type, r.other_platform);
      const line =
        tbl === "attribute"
          ? `${propLabel(r.prop ?? "")}: ${text}`
          : tbl === "relation"
            ? `${text} ${relationLabel(r.prop ?? "")} ${other}`
            : [text, other].filter(Boolean).join(" · ");
      names.set(`${tbl}:${r.id}`, line);
    }
  }

  const out = new Map<number, string>();
  for (const e of entries) {
    const text = references(e)
      .map(([tbl, id]) => names.get(`${tbl}:${id}`))
      .filter(Boolean)
      .join(" · ");
    if (text) out.set(e.id, text);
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
