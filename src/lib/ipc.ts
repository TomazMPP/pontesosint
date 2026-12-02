/**
 * Typed wrappers over the Tauri commands that are not SQL. The webview never
 * touches the filesystem, the keychain or the network directly.
 */
import { invoke as tauriInvoke, isTauri, type InvokeArgs } from "@tauri-apps/api/core";

/** Native commands exist only inside the desktop app (not in the browser preview). */
function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error("Disponível apenas no app desktop."));
  return tauriInvoke<T>(cmd, args);
}

export interface ImportedFile {
  sha256: string;
  size: number;
  filename: string;
  mime: string;
}

export interface StoredBlob {
  sha256: string;
  size: number;
}

export type SecretName = "anthropic" | "openai" | "openrouter" | "brave" | "tavily" | "exa";

export interface SecretStatus {
  name: SecretName;
  configured: boolean;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  sqliteVersion: string;
}

export const ipc = {
  /** Opens the native picker and copies the chosen files into the vault. */
  importFiles: () => invoke<ImportedFile[]>("vault_import_files"),
  putText: (text: string) => invoke<StoredBlob>("vault_put_text", { text }),
  readBlob: (sha256: string) => invoke<ArrayBuffer>("vault_read", { sha256 }),
  exportBlob: (sha256: string, filename: string) => invoke<boolean>("vault_export", { sha256, filename }),
  setSecret: (name: SecretName, value: string) => invoke<void>("secret_set", { name, value }),
  deleteSecret: (name: SecretName) => invoke<void>("secret_delete", { name }),
  secretStatus: () => invoke<SecretStatus[]>("secret_status"),
  /** Native OS dialog: content in the webview cannot imitate it. */
  confirm: (title: string, message: string, confirmLabel = "Confirmar") =>
    invoke<boolean>("native_confirm", { title, message, confirmLabel }),
  appInfo: () => invoke<AppInfo>("app_info"),
};

/** Reads a vault blob as text (UTF-8). */
export async function readBlobText(sha256: string): Promise<string> {
  const buf = await ipc.readBlob(sha256);
  return new TextDecoder().decode(buf);
}

/** Reads a vault blob into an object URL for previews; caller revokes it. */
export async function blobUrl(sha256: string, mime: string | null): Promise<string> {
  const buf = await ipc.readBlob(sha256);
  return URL.createObjectURL(new Blob([buf], { type: mime ?? "application/octet-stream" }));
}
