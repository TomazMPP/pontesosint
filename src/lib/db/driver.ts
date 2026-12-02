/**
 * The SQL driver contract shared by the app (Tauri bridge) and the tests
 * (better-sqlite3 over the same migration files).
 *
 * Parameter conversion is identical on both sides: booleans become 0/1 and
 * objects/arrays become JSON text. BLOBs come back as lowercase hex.
 */

export type SqlParam = string | number | boolean | null | undefined | Record<string, unknown> | unknown[];
export type Row = Record<string, unknown>;

export interface Statement {
  sql: string;
  params?: SqlParam[];
}

export interface ExecResult {
  changes: number;
  lastInsertRowid: number;
}

export interface SqlDriver {
  /** Read-only statement. Rejects anything that writes. */
  select<T = Row>(sql: string, params?: SqlParam[]): Promise<T[]>;
  /** Single write statement. */
  execute(sql: string, params?: SqlParam[]): Promise<ExecResult>;
  /** Several write statements in one transaction: all or nothing. */
  batch(statements: Statement[]): Promise<ExecResult[]>;
}

/** Normalizes params the same way the Rust side does. */
export function normalizeParams(params: SqlParam[] | undefined): (string | number | null)[] {
  return (params ?? []).map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (typeof p === "number" || typeof p === "string") return p;
    return JSON.stringify(p);
  });
}
