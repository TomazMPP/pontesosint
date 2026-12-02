import { invoke } from "@tauri-apps/api/core";
import { normalizeParams, type ExecResult, type Row, type SqlDriver, type SqlParam, type Statement } from "./driver";

/** Driver over the hardened SQL bridge in the Rust core (see src-tauri/src/db.rs). */
export class TauriDriver implements SqlDriver {
  select<T = Row>(sql: string, params?: SqlParam[]): Promise<T[]> {
    return invoke<T[]>("db_select", { sql, params: normalizeParams(params) });
  }

  execute(sql: string, params?: SqlParam[]): Promise<ExecResult> {
    return invoke<ExecResult>("db_execute", { sql, params: normalizeParams(params) });
  }

  batch(statements: Statement[]): Promise<ExecResult[]> {
    if (statements.length === 0) return Promise.resolve([]);
    return invoke<ExecResult[]>("db_batch", {
      statements: statements.map((s) => ({ sql: s.sql, params: normalizeParams(s.params) })),
    });
  }
}
