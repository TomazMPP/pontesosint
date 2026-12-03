/** A session as the panel shows it, put together from its rows. */
import { CANNOT_APPROVE, CANNOT_GO_ON } from "@/agent/closed-case";
import { textOf } from "@/agent/types";
import type { SqlDriver } from "@/lib/db/driver";
import {
  activeMs,
  AGENT_TABLES,
  getSession,
  listMessages,
  listRuns,
  listSteps,
  listToolCalls,
  type AgentRun,
  type AgentSession,
  type AgentStep,
  type AgentToolCall,
  type ClosedCase,
  type StoredMessage,
} from "@/repo/agent";
import { listRunApprovals, type Approval } from "@/repo/approvals";

export const SESSION_TABLES = [...AGENT_TABLES, "approval"];

export interface SessionData {
  session: AgentSession;
  runs: AgentRun[];
  messages: StoredMessage[];
  calls: AgentToolCall[];
  approvals: Approval[];
  /** The latest run, the only one that can still move. */
  last: AgentRun;
  lastStep: AgentStep | null;
  /** Model time of the latest run. */
  spentMs: number;
}

export async function loadSession(db: SqlDriver, id: string): Promise<SessionData | null> {
  const [session, runs, messages] = await Promise.all([getSession(db, id), listRuns(db, id), listMessages(db, id)]);
  const last = runs.at(-1);
  if (!session || !last) return null;
  const [calls, approvals, steps, spentMs] = await Promise.all([
    Promise.all(runs.map((run) => listToolCalls(db, run.id))),
    Promise.all(runs.map((run) => listRunApprovals(db, run.id))),
    listSteps(db, last.id),
    activeMs(db, last.id),
  ]);
  return {
    session,
    runs,
    messages,
    calls: calls.flat(),
    approvals: approvals.flat(),
    last,
    lastStep: steps.at(-1) ?? null,
    spentMs,
  };
}

export type Item =
  | { kind: "user" | "notice" | "text" | "reasoning"; key: string; text: string }
  | { kind: "call"; key: string; name: string; call: AgentToolCall | null; approval: Approval | null }
  | { kind: "end"; key: string; run: AgentRun };

/** The conversation in order. The result of a tool shows in the row of its call. */
export function conversation(data: SessionData): Item[] {
  const calls = new Map(data.calls.map((c) => [c.id, c]));
  const approvals = new Map(data.approvals.map((a) => [a.id, a]));
  return data.runs.flatMap((run) => {
    const stored = data.messages.filter((m) => m.runId === run.id);
    const items = stored.flatMap((m) => messageItems(m, calls, approvals));
    if (run.finished_at !== null) items.push({ kind: "end", key: `${run.id}-end`, run });
    return items;
  });
}

function messageItems(
  { seq, message, toolCallIds }: StoredMessage,
  calls: Map<string, AgentToolCall>,
  approvals: Map<string, Approval>,
): Item[] {
  if (message.role === "tool") return [];
  if (message.role !== "assistant") {
    return [{ kind: message.role === "user" ? "user" : "notice", key: `${seq}`, text: textOf(message) }];
  }
  return message.content.flatMap((block, i): Item[] => {
    const key = `${seq}-${i}`;
    if (block.type === "text") return block.text.trim() ? [{ kind: "text", key, text: block.text }] : [];
    if (block.type === "reasoning") return block.summary.trim() ? [{ kind: "reasoning", key, text: block.summary }] : [];
    if (block.type !== "tool_call") return [];
    const call = calls.get(toolCallIds[block.id] ?? "") ?? null;
    const approval = call?.approval_id ? (approvals.get(call.approval_id) ?? null) : null;
    return [{ kind: "call", key, name: block.name, call, approval }];
  });
}

export interface RunControls {
  stop: boolean;
  /** Goes on with the same budget. */
  resume: boolean;
  /** Goes on with a bigger one. */
  extend: boolean;
  /** A new message can be sent. */
  send: boolean;
}

/** What the person can do with the latest run of a session. */
export function runControls(run: AgentRun, approvals: Approval[]): RunControls {
  const open = run.status === "running" || run.status === "waiting_approval";
  const pending = approvals.some((a) => a.run_id === run.id && a.status === "pending");
  return {
    stop: open,
    // Everything was decided, but the app closed before the run went on.
    resume: run.status === "failed" || (run.status === "waiting_approval" && !pending),
    extend: run.status === "limit_reached",
    send: !open,
  };
}

/** What `closedCaseOfRun` reads. */
export const CASE_TABLES = ["agent_run", "agent_session", "investigation"];

export const LOCAL_ONLY_REFUSED = "Esta investigação só aceita provedor local. Comece outra sessão com o Ollama.";

/**
 * Why the session cannot go on (Retomar, Estender, a new message), or `null`
 * when it can. A case that is not open comes first, in the words the runner
 * refuses with (`CANNOT_GO_ON`). While the case is still being read
 * (`undefined`) nothing is held back: the runner checks it again.
 */
export function goOnBlock(closed: ClosedCase | null | undefined, localOnlyRefused: boolean): string | null {
  if (closed) return CANNOT_GO_ON[closed];
  return localOnlyRefused ? LOCAL_ONLY_REFUSED : null;
}

/**
 * Why the requests of the session cannot be approved, or `null` when they can:
 * the words `decideRequest` refuses with, so Aprovar is held back as in the
 * Revisão tab. Rejecting stays allowed. Not read yet (`undefined`) holds
 * nothing back: the runner checks again.
 */
export function approveBlock(closed: ClosedCase | null | undefined): string | null {
  return closed ? CANNOT_APPROVE[closed] : null;
}
