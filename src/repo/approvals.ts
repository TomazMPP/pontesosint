/**
 * Approval queue. The agent asks, only a person decides, and the decision is
 * final: the schema refuses a second one and any change to the request.
 */
import type { ApprovalKind, ApprovalSpec } from "@/agent/types";
import type { SqlDriver, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import {
  assertHuman,
  auditIfStmt,
  auditStmt,
  commit,
  ConflictError,
  insertStmt,
  mustGet,
  newId,
  one,
  parseJson,
  updateStmt,
  type Ctx,
} from "./core";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

/** What was asked. Everything but `modelRationale` was written by our code or validated by it. */
export interface ApprovalPayload extends Omit<ApprovalSpec, "kind" | "title"> {
  tool: string;
  input: unknown;
  /** Text of the model: shown only as a marked quote. */
  modelRationale?: string;
}

export interface Approval {
  id: string;
  run_id: string;
  tool_call_id: string;
  kind: ApprovalKind;
  title: string;
  payload: ApprovalPayload;
  status: ApprovalStatus;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
  /** The whole input as the person left it, when they changed it. */
  edited_payload: unknown;
  created_at: string;
}

type ApprovalRow = Omit<Approval, "payload" | "edited_payload"> & { payload: string; edited_payload: string | null };

const EMPTY_PAYLOAD: ApprovalPayload = { tool: "", input: null, why: "class", critical: true };

function parse(row: ApprovalRow): Approval {
  return {
    ...row,
    payload: parseJson(row.payload, EMPTY_PAYLOAD),
    edited_payload: row.edited_payload === null ? null : parseJson<unknown>(row.edited_payload, null),
  };
}

// ------------------------------------------------------------------ reads

export async function getApproval(db: SqlDriver, id: string): Promise<Approval | null> {
  const row = await one<ApprovalRow>(db, "SELECT * FROM approval WHERE id = ?", [id]);
  return row ? parse(row) : null;
}

export async function listRunApprovals(db: SqlDriver, runId: string): Promise<Approval[]> {
  const rows = await db.select<ApprovalRow>("SELECT * FROM approval WHERE run_id = ? ORDER BY id", [runId]);
  return rows.map(parse);
}

/** Requests waiting for a person, oldest first. */
export async function pendingApprovals(db: SqlDriver, investigationId?: string): Promise<Approval[]> {
  const scope = investigationId ? "AND s.investigation_id = ?" : "";
  const rows = await db.select<ApprovalRow>(
    `SELECT a.* FROM approval a
     JOIN agent_run r ON r.id = a.run_id
     JOIN agent_session s ON s.id = r.session_id
     WHERE a.status = 'pending' ${scope} ORDER BY a.id`,
    investigationId ? [investigationId] : [],
  );
  return rows.map(parse);
}

/** The same tool with the same input, whatever the order of the fields and the reason given. */
export function requestKey(tool: string, input: unknown): string {
  const { reason: _, ...rest } = input as Record<string, unknown>;
  return `${tool} ${JSON.stringify(sortKeys(rest))}`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return typeof value === "string" ? value.trim() : value;
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(entries.map(([key, v]) => [key, sortKeys(v)]));
}

export async function wasRejected(db: SqlDriver, runId: string, tool: string, input: unknown): Promise<boolean> {
  const key = requestKey(tool, input);
  const approvals = await listRunApprovals(db, runId);
  return approvals.some((a) => a.status === "rejected" && requestKey(a.payload.tool, a.payload.input) === key);
}

// ------------------------------------------------------------------ writes

export interface NewApproval {
  runId: string;
  toolCallId: string;
  tool: string;
  input: unknown;
  spec: ApprovalSpec;
  modelRationale?: string;
}

/** The request and the tool call that waits for it, in one transaction. */
export async function createApproval(ctx: Ctx, input: NewApproval): Promise<string> {
  const { kind, title, ...rest } = input.spec;
  const payload: ApprovalPayload = {
    ...rest,
    tool: input.tool,
    input: input.input,
    modelRationale: input.modelRationale?.trim() || undefined,
  };
  const row = {
    id: newId(),
    run_id: input.runId,
    tool_call_id: input.toolCallId,
    kind,
    title,
    payload: JSON.stringify(payload),
    status: "pending",
    created_at: nowIso(),
  };
  await commit(
    ctx,
    [
      insertStmt("approval", row),
      updateStmt("agent_tool_call", { id: input.toolCallId }, { status: "awaiting_approval", approval_id: row.id }),
      auditStmt(ctx, "create", "approval", row.id, null, row),
    ],
    ["approval", "agent_tool_call"],
  );
  return row.id;
}

export type ApprovalDecision =
  | { status: "approved"; editedInput?: unknown; note?: string }
  | { status: "rejected"; note?: string };

/** What a person reads when a request is no longer open. */
export const ALREADY_DECIDED = "Este pedido já foi decidido ou expirou";

/** Records the decision. Running what was approved is the job of the agent loop. */
export async function decideApproval(ctx: Ctx, id: string, decision: ApprovalDecision): Promise<void> {
  assertHuman(ctx, "Só uma pessoa decide um pedido do agente");
  const before = await mustGet<ApprovalRow>(ctx.db, "approval", id);
  if (before.status !== "pending") throw new ConflictError(ALREADY_DECIDED);
  const edited = decision.status === "approved" ? decision.editedInput : undefined;
  const patch = {
    status: decision.status,
    decided_at: nowIso(),
    decided_by: ctx.actor,
    decision_note: decision.note?.trim() || null,
    edited_payload: edited === undefined ? undefined : JSON.stringify(edited),
  };
  await commit(
    ctx,
    [updateStmt("approval", { id }, patch), auditStmt(ctx, "review", "approval", id, { status: before.status }, patch)],
    ["approval"],
  );
}

/** Statements that close what a stopped run left waiting. What is decided before they run stays decided. */
export async function expireStmts(ctx: Ctx, runId: string): Promise<Statement[]> {
  const pending = (await listRunApprovals(ctx.db, runId)).filter((a) => a.status === "pending");
  const patch = { status: "expired", decided_at: nowIso() };
  return pending.flatMap(({ id }) => {
    const where = { id, status: "pending" };
    return [
      auditIfStmt(ctx, "update", "approval", where, { status: "pending" }, patch),
      updateStmt("approval", where, patch),
    ];
  });
}
