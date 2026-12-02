/**
 * Dev-only driver for previewing the UI in a plain browser (no Tauri).
 * An in-memory SQLite compiled to WASM, with the same migrations and the
 * same contract as the test driver. It is loaded through a dynamic import
 * guarded by `import.meta.env.DEV`, so production builds never include it.
 *
 * Nothing here is persisted: a reload starts from the migrations (plus the
 * fictitious demo data unless the URL carries `?empty`).
 */
import sqlite3InitModule, { type Database, type SqlValue } from "@sqlite.org/sqlite-wasm";
import { normalizeParams, type ExecResult, type Row, type SqlDriver, type SqlParam, type Statement } from "./driver";

const MIGRATIONS = import.meta.glob<string>("../../../src-tauri/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function toJsonValue(v: SqlValue): unknown {
  if (v instanceof Uint8Array) return toHex(v);
  if (typeof v === "bigint") return Number(v);
  return v;
}

export class BrowserDriver implements SqlDriver {
  constructor(
    private readonly raw: Database,
    private readonly isReadonly: (sql: string) => boolean,
  ) {}

  async select<T = Row>(sql: string, params?: SqlParam[]): Promise<T[]> {
    if (!this.isReadonly(sql)) throw new Error("select() only accepts read-only statements");
    const rows = this.raw.selectObjects(sql, normalizeParams(params));
    return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toJsonValue(v)]))) as T[];
  }

  async execute(sql: string, params?: SqlParam[]): Promise<ExecResult> {
    return this.run({ sql, params });
  }

  async batch(statements: Statement[]): Promise<ExecResult[]> {
    if (statements.length === 0) return [];
    return this.raw.transaction(() => statements.map((s) => this.run(s)));
  }

  private run(s: Statement): ExecResult {
    const bind = normalizeParams(s.params);
    this.raw.exec({ sql: s.sql, bind: bind.length ? bind : undefined });
    return {
      changes: Number(this.raw.changes()),
      lastInsertRowid: Number(this.raw.selectValue("SELECT last_insert_rowid()") ?? 0),
    };
  }
}

export async function openBrowserDriver(): Promise<BrowserDriver> {
  const sqlite3 = await sqlite3InitModule();
  const raw = new sqlite3.oo1.DB(":memory:", "c");
  raw.exec("PRAGMA foreign_keys = ON;");
  raw.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     );`,
  );
  for (const path of Object.keys(MIGRATIONS).sort()) {
    const name = path.split("/").pop()!.replace(/\.sql$/, "");
    raw.transaction(() => {
      raw.exec(MIGRATIONS[path]!);
      raw.exec({ sql: "INSERT INTO _migrations(name) VALUES (?)", bind: [name] });
    });
  }

  // sqlite3_stmt_readonly, same guard the Rust bridge applies to db_select.
  const isReadonly = (sql: string): boolean => {
    const stmt = raw.prepare(sql);
    try {
      return sqlite3.capi.sqlite3_stmt_readonly(stmt.pointer!) !== 0;
    } finally {
      stmt.finalize();
    }
  };

  const driver = new BrowserDriver(raw, isReadonly);
  if (!new URLSearchParams(window.location.search).has("empty")) {
    const { seedDemo } = await import("./demo-seed");
    await seedDemo(driver);
  }
  return driver;
}
