import type { Ctx } from "@/repo/core";
import { TauriDriver } from "./tauri-driver";

/** The Rust SQL bridge; the webview never opens the database itself. */
export const db = new TauriDriver();

export function userCtx(reason?: string): Ctx {
  return { db, actor: "user", reason };
}
