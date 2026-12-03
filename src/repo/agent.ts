/**
 * Sessions, messages, runs, steps and tool calls of the agent. These rows are
 * the record of what the agent did, so the ones the loop writes have no audit
 * row of their own; what a person does to a run has.
 */
import type { Budget, Message, PlanStep, ProviderId, StopReason, Usage } from "@/agent/types";
import { OPEN_INVESTIGATION_STATUSES } from "@/domain/model";
import type { SqlDriver, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { expireStmts } from "./approvals";
import {
  assertHuman,
  auditIfStmt,
  auditStmt,
  commit,
  ConflictError,
  insertStmt,
  mustGet,
  newId,
  NotFoundError,
  one,
  parseJson,
  updateStmt,
  type Ctx,
  type Values,
} from "./core";

export const AGENT_TABLES = ["agent_session", "agent_message", "agent_run", "agent_step", "agent_tool_call"];

export const DEFAULT_BUDGET: Budget = { steps: 25, networkCalls: 40, minutes: 15 };

// ------------------------------------------------------------------ sessions

export interface AgentSession {
  id: string;
  investigation_id: string | null;
  title: string;
  provider: ProviderId;
  model: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** Written once, with the session: the schema refuses a change. */
  canvas_id: string | null;
  report_id: string | null;
}

/**
 * What the person pointed the session at, beyond its investigation. The tools
 * act on this canvas or report; the model never names one.
 */
export interface SessionTarget {
  canvasId?: string;
  reportId?: string;
}

export interface NewSession {
  investigationId: string | null;
  title: string;
  provider: ProviderId;
  model: string;
  target?: SessionTarget;
}

/** A canvas of the investigation and a draft report of it; anything else is refused. */
async function checkTarget(db: SqlDriver, investigationId: string | null, target: SessionTarget): Promise<SessionTarget> {
  const { canvasId, reportId } = target;
  if (!canvasId && !reportId) return {};
  if (!investigationId) throw new Error("Escolher um canvas ou um relatório pede uma investigação");
  if (canvasId) {
    const sql = "SELECT id FROM canvas WHERE id = ? AND investigation_id = ? AND deleted_at IS NULL";
    if (!(await one(db, sql, [canvasId, investigationId]))) throw new Error("O canvas escolhido não é desta investigação");
  }
  if (reportId) {
    const sql = "SELECT id FROM report WHERE id = ? AND investigation_id = ? AND status = 'draft' AND deleted_at IS NULL";
    if (!(await one(db, sql, [reportId, investigationId]))) {
      throw new Error("O relatório escolhido não é um rascunho desta investigação");
    }
  }
  return { ...(canvasId && { canvasId }), ...(reportId && { reportId }) };
}

export async function createSession(ctx: Ctx, input: NewSession): Promise<AgentSession> {
  assertHuman(ctx, "Só uma pessoa começa uma sessão do agente");
  const target = await checkTarget(ctx.db, input.investigationId, input.target ?? {});
  const now = nowIso();
  const row: AgentSession = {
    id: newId(),
    investigation_id: input.investigationId,
    title: input.title.trim().slice(0, 120) || "Sessão do agente",
    provider: input.provider,
    model: input.model,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    canvas_id: target.canvasId ?? null,
    report_id: target.reportId ?? null,
  };
  await commit(
    ctx,
    [insertStmt("agent_session", { ...row }), auditStmt(ctx, "create", "agent_session", row.id, null, row)],
    ["agent_session"],
  );
  return row;
}

export function getSession(db: SqlDriver, id: string): Promise<AgentSession | null> {
  return one<AgentSession>(db, "SELECT * FROM agent_session WHERE id = ?", [id]);
}

/** The canvas and the report of a session; empty when the person picked none. */
export function targetOfSession(session: Pick<AgentSession, "canvas_id" | "report_id">): SessionTarget {
  const { canvas_id: canvasId, report_id: reportId } = session;
  return { ...(canvasId && { canvasId }), ...(reportId && { reportId }) };
}

/** Why the investigation of a session is not open. */
export type ClosedCase = "closed" | "archived" | "deleted" | "missing";

/** The open-case rule of the domain, as SQL over the investigation aliased `i`. */
const OPEN_CASE_SQL = `(i.deleted_at IS NULL AND i.status IN (${OPEN_INVESTIGATION_STATUSES.map((s) => `'${s}'`).join(", ")}))`;

/**
 * Why the investigation of the run's session is not open, or `null` when it is
 * or the session has none. Open is the rule of the domain (active or paused,
 * not deleted), the same as in the sidebar. Nothing the agent asked runs in a
 * case that is not open.
 */
export async function closedCaseOfRun(db: SqlDriver, runId: string): Promise<ClosedCase | null> {
  const row = await one<{
    investigation_id: string | null;
    found: string | null;
    open: number | null;
    status: string | null;
    deleted_at: string | null;
  }>(
    db,
    `SELECT s.investigation_id, i.id AS found, ${OPEN_CASE_SQL} AS open, i.status, i.deleted_at
     FROM agent_run r
     JOIN agent_session s ON s.id = r.session_id
     LEFT JOIN investigation i ON i.id = s.investigation_id
     WHERE r.id = ?`,
    [runId],
  );
  if (!row) throw new NotFoundError("agent_run", runId);
  if (row.investigation_id === null) return null;
  if (row.found === null) return "missing";
  if (row.open) return null;
  if (row.deleted_at !== null) return "deleted";
  return row.status as ClosedCase;
}

export interface SessionItem extends AgentSession {
  /** Status of the latest run. */
  run_status: AgentRunStatus | null;
  /** Why the latest run ended, when it says. */
  run_error: string | null;
}

export function listSessions(db: SqlDriver, investigationId: string | null): Promise<SessionItem[]> {
  const latest = (column: string) =>
    `(SELECT r.${column} FROM agent_run r WHERE r.session_id = s.id ORDER BY r.id DESC LIMIT 1)`;
  return db.select<SessionItem>(
    `SELECT s.*, ${latest("status")} AS run_status, ${latest("error")} AS run_error
     FROM agent_session s
     WHERE s.investigation_id IS ? AND s.deleted_at IS NULL
     ORDER BY s.updated_at DESC, s.id DESC`,
    [investigationId],
  );
}

// ------------------------------------------------------------------ messages

/** Stored as it is sent again: the history is only ever appended to. */
export interface StoredMessage {
  seq: number;
  runId: string | null;
  message: Message;
  /** Provider call id to `agent_tool_call` row, in assistant messages. */
  toolCallIds: Record<string, string>;
}

export async function listMessages(db: SqlDriver, sessionId: string): Promise<StoredMessage[]> {
  const rows = await db.select<{ seq: number; run_id: string | null; content: string }>(
    "SELECT seq, run_id, content FROM agent_message WHERE session_id = ? ORDER BY seq",
    [sessionId],
  );
  return rows.map(({ seq, run_id, content }) => {
    const stored = JSON.parse(content) as { message: Message; toolCallIds?: Record<string, string> };
    return { seq, runId: run_id, message: stored.message, toolCallIds: stored.toolCallIds ?? {} };
  });
}

/** Notices of the app are stored as `user`: the column has no `system`. The message keeps its own role. */
export async function appendMessage(
  ctx: Ctx,
  run: { id: string; session_id: string },
  message: Message,
  toolCallIds?: Record<string, string>,
): Promise<void> {
  const insert: Statement = {
    sql: `INSERT INTO agent_message (id, session_id, run_id, seq, role, content, created_at)
          SELECT ?, ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ? FROM agent_message WHERE session_id = ?`,
    params: [
      newId(),
      run.session_id,
      run.id,
      message.role === "system" ? "user" : message.role,
      JSON.stringify({ message, toolCallIds }),
      nowIso(),
      run.session_id,
    ],
  };
  await commit(
    ctx,
    [insert, updateStmt("agent_session", { id: run.session_id }, { updated_at: nowIso() })],
    ["agent_message", "agent_session"],
  );
}

// ------------------------------------------------------------------ runs

export type AgentRunStatus = "running" | "waiting_approval" | "completed" | "failed" | "cancelled" | "limit_reached";

export interface Plan {
  steps: PlanStep[];
  /** Changed by the person and not yet told to the model. */
  edited: boolean;
}

export interface AgentRun {
  id: string;
  session_id: string;
  status: AgentRunStatus;
  steps: number;
  input_tokens: number;
  output_tokens: number;
  tainted: boolean;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  task: string | null;
  plan: Plan | null;
  budget: Budget;
  network_calls: number;
  cost_micro_usd: number | null;
}

type RunRow = Omit<AgentRun, "tainted" | "plan" | "budget"> & {
  tainted: number;
  plan: string | null;
  budget: string | null;
};

function parseRun(row: RunRow): AgentRun {
  return {
    ...row,
    tainted: row.tainted !== 0,
    plan: row.plan === null ? null : parseJson<Plan | null>(row.plan, null),
    budget: { ...DEFAULT_BUDGET, ...(row.budget === null ? {} : parseJson<Partial<Budget>>(row.budget, {})) },
  };
}

export async function getRun(db: SqlDriver, id: string): Promise<AgentRun | null> {
  const row = await one<RunRow>(db, "SELECT * FROM agent_run WHERE id = ?", [id]);
  return row ? parseRun(row) : null;
}

export async function mustGetRun(db: SqlDriver, id: string): Promise<AgentRun> {
  return parseRun(await mustGet<RunRow>(db, "agent_run", id));
}

export async function listRuns(db: SqlDriver, sessionId: string): Promise<AgentRun[]> {
  const rows = await db.select<RunRow>("SELECT * FROM agent_run WHERE session_id = ? ORDER BY id", [sessionId]);
  return rows.map(parseRun);
}

const OPEN = "'running', 'waiting_approval'";
const isOpen = (run: AgentRun) => run.status === "running" || run.status === "waiting_approval";

/**
 * A run inherits the taint of its session: the same history goes back to the
 * model. The schema refuses an untainted run in a tainted session too.
 */
export async function createRun(
  ctx: Ctx,
  input: { sessionId: string; task: string; budget: Budget },
): Promise<AgentRun> {
  assertHuman(ctx, "Só uma pessoa começa uma execução do agente");
  const { sessionId, task } = input;
  const row = { id: newId(), session_id: sessionId, status: "running", task, budget: JSON.stringify(input.budget) };
  const insert: Statement = {
    sql: `INSERT INTO agent_run (id, session_id, status, task, budget, started_at, tainted)
          SELECT ?, ?, ?, ?, ?, ?, EXISTS (SELECT 1 FROM agent_run WHERE session_id = ? AND tainted IS NOT 0)
          WHERE NOT EXISTS (SELECT 1 FROM agent_run WHERE session_id = ? AND status IN (${OPEN}))`,
    params: [...Object.values(row), nowIso(), sessionId, sessionId],
  };
  const [{ changes }] = await commit(
    ctx,
    [insert, auditIfStmt(ctx, "create", "agent_run", { id: row.id }, null, row)],
    ["agent_run"],
  );
  if (changes === 0) throw new ConflictError("Já existe uma execução em andamento nesta sessão.");
  return mustGetRun(ctx.db, row.id);
}

/** Puts a paused run back to work. A cancelled or completed run stays as it is. */
export async function reopenRun(ctx: Ctx, id: string, budget?: Budget): Promise<AgentRun> {
  assertHuman(ctx, "Só uma pessoa continua uma execução do agente");
  const run = await mustGetRun(ctx.db, id);
  if (run.status !== "waiting_approval" && run.status !== "failed" && run.status !== "limit_reached") {
    throw new ConflictError("Esta execução não pode ser retomada");
  }
  const patch = {
    status: "running",
    error: null,
    finished_at: null,
    budget: budget ? JSON.stringify(budget) : undefined,
  };
  // Judged by the write itself: meanwhile the run may be cancelled, or the session go on.
  const update = updateStmt("agent_run", { id, status: run.status }, patch);
  const alone: Statement = {
    sql: `${update.sql} AND NOT EXISTS (SELECT 1 FROM agent_run AS other WHERE other.session_id = ?
          AND other.id <> ? AND (other.id > ? OR other.status IN (${OPEN})))`,
    params: [...(update.params ?? []), run.session_id, id, id],
  };
  const before = { status: run.status, budget: run.budget };
  const [{ changes }] = await commit(
    ctx,
    [alone, auditIfStmt(ctx, "update", "agent_run", { id, status: "running" }, before, patch)],
    ["agent_run"],
  );
  if (changes === 0) throw new ConflictError("A sessão já seguiu com outra execução");
  return mustGetRun(ctx.db, id);
}

/** Ends or pauses a run that is running. Does nothing to one already ended. */
export async function closeRun(
  ctx: Ctx,
  id: string,
  status: Exclude<AgentRunStatus, "running" | "cancelled">,
  error: string | null = null,
): Promise<void> {
  const finished = status === "waiting_approval" ? null : nowIso();
  await commit(
    ctx,
    [updateStmt("agent_run", { id, status: "running" }, { status, error, finished_at: finished })],
    ["agent_run"],
  );
}

/** Cancels for good: what waited for approval expires and open tool calls close. */
export async function cancelRun(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Só uma pessoa cancela uma execução do agente");
  const run = await mustGetRun(ctx.db, id);
  if (!isOpen(run)) return;
  const patch = { status: "cancelled", finished_at: nowIso() };
  await commit(
    ctx,
    [
      updateStmt("agent_run", { id }, patch),
      ...(await expireStmts(ctx, id)),
      closeCallsStmt(id, "denied", "Execução cancelada."),
      auditStmt(ctx, "update", "agent_run", id, { status: run.status }, patch),
    ],
    ["agent_run", "agent_tool_call", "approval"],
  );
}

/** Runs left `running` by a process that is gone. A person may resume them. */
export async function failInterruptedRuns(ctx: Ctx, alive: string[] = []): Promise<string[]> {
  const rows = await ctx.db.select<{ id: string }>("SELECT id FROM agent_run WHERE status = 'running'");
  const ids = rows.map((r) => r.id).filter((id) => !alive.includes(id));
  if (ids.length === 0) return [];
  const patch = { status: "failed", error: "interrompido", finished_at: nowIso() };
  await commit(
    ctx,
    ids.flatMap((id) => [
      updateStmt("agent_run", { id }, patch),
      {
        sql: "UPDATE agent_tool_call SET status = 'error', output = ?, finished_at = ? WHERE run_id = ? AND status = 'running'",
        params: [JSON.stringify(closedOutput("Chamada interrompida: o app fechou.")), nowIso(), id],
      },
      auditStmt(ctx, "update", "agent_run", id, { status: "running" }, patch),
    ]),
    ["agent_run", "agent_tool_call"],
  );
  return ids;
}

export async function setPlan(ctx: Ctx, runId: string, plan: Plan): Promise<void> {
  const before = await mustGetRun(ctx.db, runId);
  const stmts = [updateStmt("agent_run", { id: runId }, { plan: JSON.stringify(plan) })];
  if (ctx.actor === "user") stmts.push(auditStmt(ctx, "update", "agent_run", runId, { plan: before.plan }, { plan }));
  await commit(ctx, stmts, ["agent_run"]);
}

export async function taintRun(ctx: Ctx, runId: string): Promise<void> {
  await commit(ctx, [updateStmt("agent_run", { id: runId }, { tainted: 1 })], ["agent_run"]);
}

// ------------------------------------------------------------------ steps

export interface AgentStep {
  id: string;
  run_id: string;
  step: number;
  provider: string;
  model: string;
  egress_id: string | null;
  stop_reason: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  cost_micro_usd: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export function listSteps(db: SqlDriver, runId: string): Promise<AgentStep[]> {
  return db.select<AgentStep>("SELECT * FROM agent_step WHERE run_id = ? ORDER BY step", [runId]);
}

/** Model time already spent by the run. Waiting for a person does not count. */
export async function activeMs(db: SqlDriver, runId: string): Promise<number> {
  const steps = await listSteps(db, runId);
  return steps.reduce((sum, s) => sum + (s.finished_at ? Date.parse(s.finished_at) - Date.parse(s.started_at) : 0), 0);
}

export async function startStep(
  ctx: Ctx,
  input: { runId: string; step: number; provider: string; model: string },
): Promise<string> {
  const row = {
    id: newId(),
    run_id: input.runId,
    step: input.step,
    provider: input.provider,
    model: input.model,
    started_at: nowIso(),
  };
  await commit(
    ctx,
    [insertStmt("agent_step", row), updateStmt("agent_run", { id: input.runId }, { steps: input.step })],
    ["agent_step", "agent_run"],
  );
  return row.id;
}

export interface StepOutcome {
  stopReason?: StopReason;
  usage?: Usage;
  costMicroUsd?: number | null;
  egressId: string | null;
  error?: string;
}

export async function finishStep(ctx: Ctx, stepId: string, runId: string, outcome: StepOutcome): Promise<void> {
  const { usage } = outcome;
  const patch: Values = {
    egress_id: outcome.egressId,
    stop_reason: outcome.stopReason,
    input_tokens: usage?.inputTokens,
    output_tokens: usage?.outputTokens,
    cache_read_tokens: usage?.cacheReadTokens,
    cache_write_tokens: usage?.cacheWriteTokens,
    cost_micro_usd: outcome.costMicroUsd,
    error: outcome.error,
    finished_at: nowIso(),
  };
  const stmts: Statement[] = [updateStmt("agent_step", { id: stepId }, patch)];
  if (usage) {
    stmts.push({
      sql: `UPDATE agent_run SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,
            cost_micro_usd = CASE WHEN ? IS NULL THEN cost_micro_usd ELSE COALESCE(cost_micro_usd, 0) + ? END WHERE id = ?`,
      params: [
        usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
        usage.outputTokens,
        outcome.costMicroUsd ?? null,
        outcome.costMicroUsd ?? null,
        runId,
      ],
    });
  }
  await commit(ctx, stmts, ["agent_step", "agent_run"]);
}

// ------------------------------------------------------------------ tool calls

export type ToolCallStatus = "running" | "ok" | "error" | "denied" | "awaiting_approval";

export interface ToolCallOutput {
  /** Short line for people. */
  summary: string;
  /** What the model received, before the marks of external data. */
  text: string;
}

export interface AgentToolCall {
  id: string;
  run_id: string;
  step: number;
  tool: string;
  permission: string;
  input: unknown;
  output: ToolCallOutput | null;
  status: ToolCallStatus;
  /** The output came from outside, or from rows no person wrote. */
  tainted: boolean;
  approval_id: string | null;
  started_at: string;
  finished_at: string | null;
  result_sha256: string | null;
}

type ToolCallRow = Omit<AgentToolCall, "input" | "output" | "tainted"> & {
  input: string;
  output: string | null;
  tainted: number;
};

function parseCall(row: ToolCallRow): AgentToolCall {
  return {
    ...row,
    input: parseJson<unknown>(row.input, null),
    output: row.output === null ? null : parseJson<ToolCallOutput | null>(row.output, null),
    tainted: row.tainted !== 0,
  };
}

export async function getToolCall(db: SqlDriver, id: string): Promise<AgentToolCall | null> {
  const row = await one<ToolCallRow>(db, "SELECT * FROM agent_tool_call WHERE id = ?", [id]);
  return row ? parseCall(row) : null;
}

export async function listToolCalls(db: SqlDriver, runId: string): Promise<AgentToolCall[]> {
  const rows = await db.select<ToolCallRow>("SELECT * FROM agent_tool_call WHERE run_id = ? ORDER BY id", [runId]);
  return rows.map(parseCall);
}

/**
 * The latest call of these tools that ended well, in any run of the session.
 * `skip` leaves out the calls of one step, such as the answer being carried out.
 */
export async function lastOkCall(
  db: SqlDriver,
  sessionId: string,
  tools: string[],
  skip?: { runId: string; step: number },
): Promise<AgentToolCall | null> {
  if (tools.length === 0) return null;
  const row = await one<ToolCallRow>(
    db,
    `SELECT c.* FROM agent_tool_call c JOIN agent_run r ON r.id = c.run_id
     WHERE r.session_id = ? AND c.status = 'ok' AND c.tool IN (${tools.map(() => "?").join(", ")})
       AND NOT (c.run_id = ? AND c.step = ?)
     ORDER BY c.finished_at DESC, c.id DESC LIMIT 1`,
    [sessionId, ...tools, skip?.runId ?? "", skip?.step ?? -1],
  );
  return row && parseCall(row);
}

function closedOutput(text: string): ToolCallOutput {
  return { summary: text, text };
}

function closeCallsStmt(runId: string, status: "denied" | "error", text: string): Statement {
  return {
    sql: `UPDATE agent_tool_call SET status = ?, output = ?, finished_at = ?
          WHERE run_id = ? AND status IN ('running', 'awaiting_approval')`,
    params: [status, JSON.stringify(closedOutput(text)), nowIso(), runId],
  };
}

/** Closes what an abandoned run left open, so that its session can go on. */
export async function closeOpenCalls(ctx: Ctx, runId: string): Promise<void> {
  assertHuman(ctx, "Só uma pessoa encerra uma execução do agente");
  await commit(
    ctx,
    [...(await expireStmts(ctx, runId)), closeCallsStmt(runId, "denied", "A execução parou antes desta chamada.")],
    ["agent_tool_call", "approval"],
  );
}

export interface NewToolCall {
  id: string;
  runId: string;
  step: number;
  tool: string;
  permission: string;
  input: unknown;
}

export async function startToolCall(ctx: Ctx, call: NewToolCall): Promise<void> {
  await commit(
    ctx,
    [
      insertStmt("agent_tool_call", {
        id: call.id,
        run_id: call.runId,
        step: call.step,
        tool: call.tool,
        permission: call.permission,
        input: JSON.stringify(call.input ?? null),
        status: "running",
        started_at: nowIso(),
      }),
    ],
    ["agent_tool_call"],
  );
}

/** An approved call runs now: the Rust side only serves `running` ones. */
export async function restartToolCall(ctx: Ctx, id: string, input: unknown): Promise<void> {
  await commit(
    ctx,
    [updateStmt("agent_tool_call", { id }, { status: "running", input: JSON.stringify(input ?? null) })],
    ["agent_tool_call"],
  );
}

export interface ToolCallResult {
  status: "ok" | "error" | "denied";
  output: ToolCallOutput;
  untrusted?: boolean;
  resultSha256?: string | null;
}

export async function finishToolCall(ctx: Ctx, id: string, result: ToolCallResult): Promise<void> {
  await commit(
    ctx,
    [
      updateStmt(
        "agent_tool_call",
        { id },
        {
          status: result.status,
          output: JSON.stringify(result.output),
          // The Rust side may have set it already; it never goes back.
          tainted: result.untrusted ? 1 : undefined,
          result_sha256: result.resultSha256 ?? undefined,
          finished_at: nowIso(),
        },
      ),
    ],
    ["agent_tool_call"],
  );
}

// ------------------------------------------------------------------ what left the machine

/** One request, written by the Rust side before it is sent. The body is in the vault. */
export interface AgentEgress {
  id: string;
  run_id: string | null;
  tool_call_id: string | null;
  kind: "llm" | "search" | "fetch" | "username";
  host: string;
  method: string;
  path: string;
  body_sha256: string;
  bytes_out: number;
  /** Null when no response came. */
  http_status: number | null;
  bytes_in: number | null;
  sent_at: string;
}

/** Rust writes these rows without announcing them: read along with AGENT_TABLES. */
export function listEgress(db: SqlDriver, runId: string): Promise<AgentEgress[]> {
  return db.select<AgentEgress>("SELECT * FROM agent_egress WHERE run_id = ? ORDER BY sent_at, id", [runId]);
}

// ------------------------------------------------------------------ provenance

export type ProvenanceTable = "entity" | "attribute" | "relation" | "evidence" | "note";

/** Whether any of these rows was not written by a person. */
export async function anyNotByPerson(db: SqlDriver, table: ProvenanceTable, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return false;
  const marks = ids.map(() => "?").join(", ");
  const row = await one<{ id: string }>(
    db,
    `SELECT id FROM ${table} WHERE id IN (${marks}) AND origin <> 'user' LIMIT 1`,
    ids,
  );
  return row !== null;
}

/**
 * Whether a machine ever wrote one of these rows, by the audit log. For tables
 * without `origin`, such as the labels of groups and texts on a canvas, or a
 * report.
 */
export async function anyTouchedByMachine(db: SqlDriver, table: "canvas_node" | "report", ids: string[]): Promise<boolean> {
  if (ids.length === 0) return false;
  const marks = ids.map(() => "?").join(", ");
  const row = await one<{ id: number }>(
    db,
    `SELECT id FROM audit_log WHERE tbl = ? AND row_id IN (${marks}) AND actor <> 'user' LIMIT 1`,
    [table, ...ids],
  );
  return row !== null;
}

/** Whether an agent wrote the row and nobody reviewed it yet. */
export async function isAgentPending(
  db: SqlDriver,
  table: "attribute" | "relation" | "note",
  id: string,
): Promise<boolean> {
  const row = await one<{ id: string }>(
    db,
    `SELECT id FROM ${table} WHERE id = ? AND origin = 'agent' AND review_state = 'pending'`,
    [id],
  );
  return row !== null;
}
