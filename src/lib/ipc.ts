/**
 * Typed wrappers over the Tauri commands that are not SQL. The webview never
 * touches the filesystem, the keychain or the network directly.
 */
import { Channel, invoke as tauriInvoke, isTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ReportIR } from "@/domain/report/ir";

/** Native commands exist only inside the desktop app (not in the browser preview). */
function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error("Disponível apenas no app desktop."));
  return tauriInvoke<T>(cmd, args, options);
}

export interface ImportedFile {
  sha256: string;
  size: number;
  filename: string;
  mime: string;
}

export interface Imported {
  files: ImportedFile[];
  failed: { name: string; error: string }[];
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

/** What a backup holds. */
export interface BackupSummary {
  path: string;
  appVersion: string;
  createdAt: string;
  investigations: number;
  entities: number;
  evidence: number;
  blobs: number;
  bytes: number;
  /** Files the database refers to that were absent or altered when it was made. */
  missing: number;
}

export interface BackupRestored {
  summary: BackupSummary;
  /** Copy of the database that was replaced. */
  previous: string;
}

export interface InvestigationExported {
  path: string;
  entities: number;
  evidence: number;
  files: number;
  /** Files that are absent from the vault or were altered. */
  missing: number;
}

/** What the app exports; Rust keeps the same list. */
export type ExportExtension = "png" | "svg" | "json" | "md" | "html" | "pdf";

// ------------------------------------------------------------------ username checker

export const OUTCOMES = [
  "found",
  "conflicting",
  "partial",
  "not_found",
  "blocked",
  "rate_limited",
  "error",
  "skipped",
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Scope, rules and attribution of the username checker. */
export interface WmnInfo {
  version: string;
  userAgent: string;
  datasetSha: string;
  datasetCommit: string;
  datasetUrl: string;
  overridesSha: string;
  license: string[];
  authors: string[];
  totalSites: number;
  categories: { name: string; sites: number; nsfw: boolean }[];
  /** Sites never queried, by reason. */
  disabled: Record<string, number>;
}

/** What one site answered. Every text field comes from outside. */
export interface WmnObservation {
  site: string;
  category: string;
  /** Page a person would open. */
  url: string;
  requestUrl: string | null;
  method: string | null;
  outcome: Outcome;
  httpStatus: number | null;
  detail: string | null;
  location: string | null;
  bodySha256: string | null;
  bodySize: number | null;
  bodyMime: string | null;
  /** The body is in the vault. */
  bodyStored: boolean;
  /** The request went to an API, not to the profile page. */
  isApi: boolean;
  collectedAt: string | null;
  elapsedMs: number | null;
}

export type WmnEvent = { type: "started"; total: number } | { type: "result"; observation: WmnObservation };

export interface WmnSummary {
  manifestSha256: string;
  manifestSize: number;
  stats: Partial<Record<Outcome, number>>;
  startedAt: string;
  finishedAt: string;
  stopped: "cancelled" | "run_timeout" | null;
}

export const ipc = {
  /** Opens the native picker and copies the chosen files into the vault. */
  importFiles: () => invoke<Imported>("vault_import_files"),
  /** Copies the last `count` files dropped on the window into the vault. Each one is imported once. */
  importDropped: (count: number) => invoke<Imported>("vault_import_dropped", { count }),
  putText: (text: string) => invoke<StoredBlob>("vault_put_text", { text }),
  readBlob: (sha256: string) => invoke<ArrayBuffer>("vault_read", { sha256 }),
  exportBlob: (sha256: string, filename: string) => invoke<boolean>("vault_export", { sha256, filename }),
  /** Saves exported bytes where the person chooses. `false` when they close the dialog. */
  exportSave: (name: string, extension: ExportExtension, bytes: Uint8Array) =>
    invoke<boolean>("export_save", bytes, {
      headers: { "x-export": new URLSearchParams({ name, extension }).toString() },
    }),
  setSecret: (name: SecretName, value: string) => invoke<void>("secret_set", { name, value }),
  deleteSecret: (name: SecretName) => invoke<void>("secret_delete", { name }),
  secretStatus: () => invoke<SecretStatus[]>("secret_status"),
  /** Native OS dialog: content in the webview cannot imitate it. */
  confirm: (title: string, message: string, confirmLabel = "Confirmar") =>
    invoke<boolean>("native_confirm", { title, message, confirmLabel }),
  /** Asks for a folder and writes a backup there. `null` when the user gives up. */
  createBackup: () => invoke<BackupSummary | null>("backup_create"),
  /** Asks for a backup, confirms natively and replaces the base. `null` when the user gives up. */
  restoreBackup: () => invoke<BackupRestored | null>("backup_restore"),
  /** Asks for a folder and writes the investigation there. `null` when the user gives up. */
  exportInvestigation: (id: string) => invoke<InvestigationExported | null>("investigation_export", { id }),
  appInfo: () => invoke<AppInfo>("app_info"),
  wmnInfo: () => invoke<WmnInfo>("wmn_info"),
  /** Runs the scan a `running` tool_run row describes, reporting each site as it answers. */
  wmnScan: (runId: string, onEvent: (event: WmnEvent) => void) =>
    invoke<WmnSummary>("wmn_scan", { runId, onEvent: new Channel<WmnEvent>(onEvent) }),
  /** Stops the scan in progress. `false` when there is none. */
  wmnCancel: () => invoke<boolean>("wmn_cancel"),
  /** Builds the PDF, asks where to save it and keeps a copy in the vault. `null` when cancelled. */
  reportExportPdf: (report: ReportIR, filename: string) =>
    invoke<StoredBlob | null>("report_export_pdf", { report, filename }),
  /** The same for a file that is already text. */
  reportSaveFile: (text: string, format: "md" | "html", filename: string) =>
    invoke<StoredBlob | null>("report_save_file", { text, format, filename }),
};

/**
 * Runs after a drop on the window, with how many files came in it: none when
 * only folders did. `importDropped` takes them. Returns how to stop listening.
 */
export function onFilesDropped(callback: (count: number) => void): () => void {
  if (!isTauri()) return () => {};
  const listening = listen<number>("files-dropped", (e) => callback(e.payload));
  return () => void listening.then((stop) => stop());
}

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
