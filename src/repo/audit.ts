/**
 * Read side of the audit trail, plus key/value settings.
 */
import type { SqlDriver } from "@/lib/db/driver";
import type { AuditEntry } from "@/domain/model";
import { assertHuman, auditStmt, commit, one, parseJson, type Ctx } from "./core";

/** Full history of an entity: the entity row plus its statements. */
export async function entityHistory(db: SqlDriver, entityId: string, limit = 500): Promise<AuditEntry[]> {
  return db.select<AuditEntry>(
    `SELECT * FROM audit_log
     WHERE (tbl = 'entity' AND row_id = ?)
        OR (tbl = 'attribute' AND row_id IN (SELECT id FROM attribute WHERE entity_id = ?))
        OR (tbl = 'relation' AND row_id IN (SELECT id FROM relation WHERE source_id = ? OR target_id = ?))
        OR (tbl IN ('investigation_entity', 'evidence_entity', 'note_entity') AND row_id LIKE ?)
     ORDER BY id DESC LIMIT ?`,
    [entityId, entityId, entityId, entityId, `%:${entityId}`, limit],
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
