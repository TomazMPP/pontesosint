/**
 * Typed wrappers over the Tauri commands that are not SQL. The webview never
 * touches the filesystem, the keychain or the network directly.
 */
import { Channel, invoke as tauriInvoke, isTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import type { ReportIR } from "@/domain/report/ir";

const DESKTOP_ONLY = "Disponível apenas no app desktop.";

/** Native commands exist only inside the desktop app (not in the browser preview). */
function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_ONLY));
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

export type SecretName = "anthropic" | "openai" | "openrouter" | "abliteration" | "brave" | "tavily" | "exa";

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
  /** Id the site's answer gives the profile found, and its scheme: what the site said. */
  platformId: string | null;
  idScheme: string | null;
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

// ------------------------------------------------------------------ agent

export type LlmProvider = "anthropic" | "openai" | "openrouter" | "abliteration" | "ollama";
export type SearchProvider = Extract<SecretName, "brave" | "tavily" | "exa">;

export interface LlmRequest {
  /** `agent_run` row that is `running`. */
  runId: string;
  provider: LlmProvider;
  path: "/v1/messages" | "/v1/chat/completions" | "/api/v1/chat/completions";
  /** Only `accept` and the `anthropic-*` version headers get through; Rust adds the key. */
  headers: [string, string][];
  /** The exact JSON that leaves. */
  body: string;
}

export interface LlmResponse {
  egressId: string;
  status: number;
  retryAfter: string | null;
  bytes: number;
  /** Body of a response that is not a success, cut at 64 KB. */
  errorBody: string | null;
}

/** How a network tool ended. `refused`: our own rules stopped it. */
export type NetOutcome = "ok" | "blocked" | "rate_limited" | "refused" | "error";

/** A page as text. Every text field comes from outside. */
export interface FetchedPage {
  outcome: NetOutcome;
  /** Short code of our own, for example `private_address`. */
  detail: string | null;
  url: string;
  finalUrl: string;
  httpStatus: number | null;
  mime: string | null;
  title: string | null;
  /** `null` when there is no page or it is not text. */
  text: string | null;
  textTruncated: boolean;
  /** Raw body in the vault. */
  sha256: string | null;
  size: number | null;
  /** The vault has only the start of the page. */
  truncated: boolean;
  collectedAt: string | null;
  /** Rows of `agent_egress`, one per request, redirects included. */
  egressIds: string[];
}

/** Every text field comes from outside. */
export interface SearchResults {
  outcome: NetOutcome;
  detail: string | null;
  provider: SearchProvider;
  query: string;
  httpStatus: number | null;
  results: { title: string; url: string; snippet: string }[];
  collectedAt: string;
  egressId: string | null;
}

/** The error is the budget of the run, which ends as `limit_reached`. */
export function isRunLimit(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith("Limite da execução atingido");
}

/** Setting that, when `true`, keeps the runs of an investigation on the local provider. */
export function localOnlyKey(investigationId: string): string {
  return `agent.local_only.${investigationId}`;
}

/**
 * Streams a model response. Large chunks may arrive after the command answers,
 * so this waits for all of them.
 */
async function llmRequest(request: LlmRequest, onChunk: (bytes: Uint8Array) => void): Promise<LlmResponse> {
  if (!isTauri()) throw new Error(DESKTOP_ONLY);
  let received = 0;
  let check = () => {};
  const channel = new Channel<ArrayBuffer>((chunk) => {
    onChunk(new Uint8Array(chunk));
    received += chunk.byteLength;
    check();
  });
  const response = await invoke<LlmResponse>("llm_request", { ...request, onChunk: channel });
  const expected = response.errorBody === null ? response.bytes : 0;
  await new Promise<void>((resolve) => {
    check = () => {
      if (received >= expected) resolve();
    };
    check();
  });
  return response;
}

export const ipc = {
  /** Opens the native picker and copies the chosen files into the vault. */
  importFiles: () => invoke<Imported>("vault_import_files"),
  /** Copies the last `count` files dropped on the window into the vault. Each one is imported once. */
  importDropped: (count: number) => invoke<Imported>("vault_import_dropped", { count }),
  putText: (text: string) => invoke<StoredBlob>("vault_put_text", { text }),
  /** Stores bytes the app made, sent as the raw body. Up to 20 MB. */
  putBytes: (bytes: Uint8Array) => invoke<StoredBlob>("vault_put_bytes", bytes),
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
  /**
   * Runs the scan a `running` tool_run row describes, reporting each site as it
   * answers. The command can answer before its last results arrive, so this
   * waits for one result per site the summary counts, for up to 10 seconds.
   * An agent run names the tool call that asked for the scan: Rust then logs
   * each request for that run.
   */
  wmnScan: async (runId: string, onEvent: (event: WmnEvent) => void, toolCallId?: string) => {
    // A Channel cannot be built outside the app: say so before making one.
    if (!isTauri()) throw new Error(DESKTOP_ONLY);
    let results = 0;
    let check = () => {};
    const channel = new Channel<WmnEvent>((event) => {
      // Counted before the handler runs: a handler that throws must not stall the wait.
      if (event.type === "result") results += 1;
      check();
      onEvent(event);
    });
    const summary = await invoke<WmnSummary>("wmn_scan", { runId, toolCallId: toolCallId ?? null, onEvent: channel });
    const expected = Object.values(summary.stats).reduce((sum, n) => sum + (n ?? 0), 0);
    await new Promise<void>((resolve, reject) => {
      const late = setTimeout(
        () => reject(new Error("A busca terminou, mas o app não recebeu a resposta de todos os sites.")),
        10_000,
      );
      check = () => {
        if (results < expected) return;
        clearTimeout(late);
        resolve();
      };
      check();
    });
    return summary;
  },
  /** Stops the scan in progress. `false` when there is none. */
  wmnCancel: () => invoke<boolean>("wmn_cancel"),
  /** Builds the PDF, asks where to save it and keeps a copy in the vault. `null` when cancelled. */
  reportExportPdf: (report: ReportIR, filename: string) =>
    invoke<StoredBlob | null>("report_export_pdf", { report, filename }),
  /** The same for a file that is already text. */
  reportSaveFile: (text: string, format: "md" | "html", filename: string) =>
    invoke<StoredBlob | null>("report_save_file", { text, format, filename }),
  llmRequest,
  /** Cancels an agent run for good, model and network tools. `false` when nothing was in flight. */
  llmCancel: (runId: string) => invoke<boolean>("llm_cancel", { runId }),
  /** The tool call is an `agent_tool_call` row that is `running`. */
  webSearch: (runId: string, toolCallId: string, provider: SearchProvider, query: string) =>
    invoke<SearchResults>("web_search", { runId, toolCallId, provider, query }),
  /** The tool call is an `agent_tool_call` row that is `running`. */
  fetchUrl: (runId: string, toolCallId: string, url: string) =>
    invoke<FetchedPage>("fetch_url", { runId, toolCallId, url }),
};

/** Who hears the drops on the window. One channel to Rust serves them all. */
const dropListeners = new Set<(count: number) => void>();
let dropWatch: Promise<void> | null = null;

/**
 * Gives Rust the channel for the drop count, once. The count comes through it
 * and not through a Tauri event: Tauri sends the paths of a drop to any page
 * that listens to events, and the webview never sees paths.
 */
function watchDrops(): void {
  if (dropWatch) return;
  const channel = new Channel<number>((count) => {
    for (const listener of [...dropListeners]) {
      try {
        listener(count);
      } catch (error) {
        // One listener that fails does not keep the count from the others.
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  });
  dropWatch = invoke<void>("drop_watch", { onDrop: channel }).catch((error: unknown) => {
    // Without the watch no drop is ever counted, and nothing else would say
    // so. The error of drop_watch carries no path.
    console.warn("drop_watch was refused; dropped files are not counted until a listener asks again.", error);
    // The next listener asks again.
    dropWatch = null;
  });
}

/**
 * Runs after a drop on the window, with how many files came in it: none when
 * only folders did. `importDropped` takes them. Returns how to stop listening.
 */
export function onFilesDropped(callback: (count: number) => void): () => void {
  if (!isTauri()) return () => {};
  const listener = (count: number) => callback(count);
  dropListeners.add(listener);
  watchDrops();
  return () => void dropListeners.delete(listener);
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
