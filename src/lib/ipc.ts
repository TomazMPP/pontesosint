/**
 * Typed wrappers over the Tauri commands that are not SQL. The webview never
 * touches the filesystem, the keychain or the network directly.
 */
import { Channel, invoke as tauriInvoke, isTauri, type InvokeArgs } from "@tauri-apps/api/core";

const DESKTOP_ONLY = "Disponível apenas no app desktop.";

/** Native commands exist only inside the desktop app (not in the browser preview). */
function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error(DESKTOP_ONLY));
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

// ------------------------------------------------------------------ agent

export type LlmProvider = "anthropic" | "openai" | "openrouter" | "ollama";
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
  wmnInfo: () => invoke<WmnInfo>("wmn_info"),
  /** Runs the scan a `running` tool_run row describes, reporting each site as it answers. */
  wmnScan: (runId: string, onEvent: (event: WmnEvent) => void) =>
    invoke<WmnSummary>("wmn_scan", { runId, onEvent: new Channel<WmnEvent>(onEvent) }),
  /** Stops the scan in progress. `false` when there is none. */
  wmnCancel: () => invoke<boolean>("wmn_cancel"),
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
