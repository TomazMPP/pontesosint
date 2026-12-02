import { isTauri } from "@tauri-apps/api/core";
import type { Ctx } from "@/repo/core";
import type { ExecResult, Row, SqlDriver, SqlParam, Statement } from "./driver";
import { TauriDriver } from "./tauri-driver";

/**
 * Inside the desktop app this is the Rust SQL bridge. In `pnpm dev` opened
 * in a plain browser it falls back to an in-memory WASM database with demo
 * data, so the UI can be previewed and tested without Tauri. Production
 * builds outside Tauri have no database at all.
 */
function load(): Promise<SqlDriver> {
  if (isTauri()) return Promise.resolve(new TauriDriver());
  if (import.meta.env.DEV) return import("./browser-driver").then((m) => m.openBrowserDriver());
  return Promise.reject(new Error("O banco de dados só está disponível no app desktop."));
}

class LazyDriver implements SqlDriver {
  readonly ready: Promise<SqlDriver>;

  constructor() {
    this.ready = load();
    this.ready.catch(() => {});
  }

  async select<T = Row>(sql: string, params?: SqlParam[]): Promise<T[]> {
    return (await this.ready).select<T>(sql, params);
  }

  async execute(sql: string, params?: SqlParam[]): Promise<ExecResult> {
    return (await this.ready).execute(sql, params);
  }

  async batch(statements: Statement[]): Promise<ExecResult[]> {
    return (await this.ready).batch(statements);
  }
}

export const db = new LazyDriver();

export function userCtx(reason?: string): Ctx {
  return { db, actor: "user", reason };
}
