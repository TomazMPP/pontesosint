/**
 * Contracts of the agent runtime (docs/agente.md, section 5). Providers, tools
 * and the loop only know each other through these types.
 */
import type { z } from "zod";
import type { SqlDriver } from "@/lib/db/driver";
import type { LlmProvider, SearchProvider } from "@/lib/ipc";
import type { SessionTarget } from "@/repo/agent";
import type { Actor, Ctx } from "@/repo/core";

export type ProviderId = LlmProvider;

// ------------------------------------------------------------------ messages

/** Neutral block. `raw` keeps the provider's own block, replayed unedited. */
export type Block =
  | { type: "text"; text: string; raw?: unknown }
  | { type: "reasoning"; summary: string; raw?: unknown }
  | { type: "tool_call"; id: string; name: string; input: unknown; raw?: unknown }
  | { type: "tool_result"; callId: string; content: string; isError: boolean; untrusted: boolean };

export type ToolCallBlock = Extract<Block, { type: "tool_call" }>;
export type ToolResultBlock = Extract<Block, { type: "tool_result" }>;

/** `system` is a notice of the app in the middle of the conversation. */
export interface Message {
  role: "user" | "assistant" | "tool" | "system";
  content: Block[];
}

export function textMessage(role: "user" | "system", text: string): Message {
  return { role, content: [{ type: "text", text }] };
}

export function textOf(message: Message): string {
  return message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

export function toolCallsOf(message: Message): ToolCallBlock[] {
  return message.content.filter((b) => b.type === "tool_call");
}

// ------------------------------------------------------------------ provider

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ChatRequest {
  runId: string;
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxOutputTokens: number;
  effort?: Effort;
  signal: AbortSignal;
}

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "tool_input"; callId: string; name: string; partialJson: string };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type StopReason = "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause_turn" | "stop_sequence" | "other";

export interface ChatResult {
  message: Message;
  stopReason: StopReason;
  usage: Usage;
  /** Why the model refused, in its words. */
  refusal?: string;
  /** Row of `agent_egress` the request left. */
  egressId: string | null;
}

export interface Provider {
  id: ProviderId;
  stream(req: ChatRequest, onEvent: (event: StreamEvent) => void): Promise<ChatResult>;
}

/**
 * - `cancelled`: we stopped it.
 * - `limit`: the Rust side says a run limit was reached.
 * - `unreadable`: the answer broke midway; asking again may work.
 * - `failed`: anything else, with a message for the person.
 */
export type ProviderErrorKind = "cancelled" | "limit" | "unreadable" | "failed";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly egressId: string | null;

  constructor(kind: ProviderErrorKind, message: string, egressId: string | null = null) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.egressId = egressId;
  }
}

// ------------------------------------------------------------------ tools

/**
 * R0 reads the local base, R1 reads the network, W1 writes pending rows and
 * W2 only asks: a person decides and the action runs as that person.
 */
export type PermissionClass = "R0" | "R1" | "W1" | "W2";
export type DbPermission = "read" | "write" | "destructive" | "network" | "sensitive";

export type ApprovalKind =
  | "promote_fact"
  | "promote_status"
  | "merge"
  | "delete"
  | "retract"
  | "restore"
  | "unlink"
  | "external_send"
  | "external_scan"
  | "tainted_network"
  | "canvas_ops";

export interface EgressPreview {
  recipient: string;
  payload: string;
}

/** One of the checks made before a network call, shown in the approval card. */
export interface NetworkCheck {
  label: string;
  ok: boolean;
}

/** One signal of a merge card. */
export interface MergeSignal {
  /** Kind of signal, as stored with the pair. */
  signal: string;
  strength: "strong" | "medium" | "weak";
  detail: string | null;
  evidenceId: string | null;
  /** Who wrote it down, from the audit; absent on computed signals and on cards made before it was kept. */
  reported_by?: Actor;
}

/**
 * What a merge request joins, read from the base by our code: the card shows
 * it apart from the before and after.
 */
export interface MergeCard {
  a: string;
  b: string;
  /** The record that answers for the group after the merge. */
  root: string;
  /** Records already grouped with either side, which come along. */
  alsoJoins: string[];
  /** The tier asked for. */
  tier: "possible" | "probable";
  /** Of the signals, as the written rule counts them, from 0 to 1. */
  probability: number;
  for: MergeSignal[];
  against: MergeSignal[];
  /** Evidence the signals cite. */
  evidence: { id: string; title: string }[];
  /** Who put the pair up for decision; null when nobody did. */
  proposedBy: string | null;
}

export interface ApprovalSpec {
  kind: ApprovalKind;
  /** Written by us, never by the model. */
  title: string;
  why: "class" | "taint" | "policy";
  /** Also asks in the native dialog. */
  critical: boolean;
  diff?: { before: unknown; after: unknown };
  egress?: EgressPreview;
  checks?: NetworkCheck[];
  /** Only for kind `merge`. */
  merge?: MergeCard;
}

/** What a tool and the network policy may know about the run. */
export interface RunState {
  runId: string;
  investigationId: string | null;
  tainted: boolean;
  /** Search and page reading run by themselves after taint when every check passes. */
  autoNetwork: boolean;
  /** What the person wrote in this session. */
  prompts: string[];
  /** Addresses seen in a prompt or in earlier tool output. */
  seenUrls: Set<string>;
  /** What local reads returned in this session. */
  localText: string[];
  searchProvider: SearchProvider;
}

export interface ToolCtx extends Ctx {
  actor: `agent:${string}`;
  runId: string;
  toolCallId: string;
  sessionId: string;
  investigationId: string | null;
  /** The canvas and the report the person picked for the session. */
  target: SessionTarget;
  searchProvider: SearchProvider;
  signal: AbortSignal;
}

/** Where a request may reach: the session's investigation, set by our code. */
export interface RequestScope {
  investigationId: string | null;
}

export interface ToolOutput {
  /** Short line for the log and the panel. */
  summary: string;
  /** What the model receives. */
  forModel: string;
  /** Came from outside, or from rows no person wrote. Taints the run. */
  untrusted: boolean;
  resultSha256?: string | null;
}

interface ToolBase<S extends z.ZodType> {
  name: string;
  description: string;
  dbPermission: DbPermission;
  input: S;
  /** Input fields a person may change when approving. */
  editable?: string[];
}

export interface AgentTool<S extends z.ZodType = z.ZodType> extends ToolBase<S> {
  permission: "R0" | "R1" | "W1";
  approval?(input: z.output<S>, run: RunState, db: SqlDriver): Promise<ApprovalSpec | null>;
  run(input: z.output<S>, ctx: ToolCtx): Promise<ToolOutput>;
}

/** `request` describes the action for the card; `execute` runs it as the person who approved. */
export interface RequestTool<S extends z.ZodType = z.ZodType> extends ToolBase<S> {
  permission: "W2";
  request(input: z.output<S>, db: SqlDriver, scope: RequestScope): Promise<ApprovalSpec>;
  /**
   * Words the native dialog of a critical request starts with, read from the
   * base when the person decides, before what changes. Our words come first.
   */
  reminder?(input: z.output<S>, db: SqlDriver): Promise<string>;
  execute(input: z.output<S>, ctx: Ctx): Promise<ToolOutput>;
}

export type ToolDef = AgentTool | RequestTool;

/** Types the input of one tool; the registry holds them all as `ToolDef`. */
export function agentTool<S extends z.ZodType>(def: AgentTool<S>): ToolDef {
  return def as unknown as ToolDef;
}

export function requestTool<S extends z.ZodType>(def: RequestTool<S>): ToolDef {
  return def as unknown as ToolDef;
}

// ------------------------------------------------------------------ budget and plan

/**
 * Stored in `agent_run.budget`. The loop (`drive.ts`) enforces `steps`,
 * `minutes`, `tokens` and `costMicroUsd` between answers. The Rust side
 * (`egress.rs`) reads only `steps` and `networkCalls`, before each request
 * leaves: `networkCalls` is enforced there alone, and `steps` again by
 * counting the run's model requests, a request sent again included.
 */
export interface Budget {
  steps: number;
  /** Each search and each page fetch, redirects included; a username scan counts once. */
  networkCalls: number;
  minutes: number;
  /** Input and output tokens of the run. Empty means no ceiling. */
  tokens?: number;
  costMicroUsd?: number;
  /** Not a limit: after outside content, a network call whose checks all pass needs no approval. */
  autoNetwork?: boolean;
}

export const PLAN_STATES = ["pending", "doing", "done"] as const;

export interface PlanStep {
  text: string;
  state: (typeof PLAN_STATES)[number];
}
