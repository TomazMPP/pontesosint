/**
 * Test-only driver: an in-memory better-sqlite3 database with the real
 * migrations applied. Never imported by app code.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { normalizeParams, type ExecResult, type Row, type SqlDriver, type SqlParam, type Statement } from "./driver";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../../src-tauri/migrations");

function toJsonValue(v: unknown): unknown {
  if (Buffer.isBuffer(v)) return v.toString("hex");
  if (typeof v === "bigint") return Number(v);
  return v;
}

export class MemoryDriver implements SqlDriver {
  readonly raw: Database.Database;

  constructor() {
    this.raw = new Database(":memory:");
    this.raw.pragma("foreign_keys = ON");
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      this.raw.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    }
  }

  async select<T = Row>(sql: string, params?: SqlParam[]): Promise<T[]> {
    const stmt = this.raw.prepare(sql);
    if (!stmt.readonly) throw new Error("select() only accepts read-only statements");
    const rows = stmt.all(...normalizeParams(params)) as Row[];
    return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toJsonValue(v)]))) as T[];
  }

  async execute(sql: string, params?: SqlParam[]): Promise<ExecResult> {
    const info = this.raw.prepare(sql).run(...normalizeParams(params));
    return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
  }

  async batch(statements: Statement[]): Promise<ExecResult[]> {
    const run = this.raw.transaction((stmts: Statement[]) =>
      stmts.map((s) => {
        const info = this.raw.prepare(s.sql).run(...normalizeParams(s.params));
        return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
      }),
    );
    return run(statements);
  }
}
