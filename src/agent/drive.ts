/**
 * The loop of one run, from where its history stops until it ends, waits for a
 * person or is cancelled (docs/agente.md, section 4.1). Everything it needs is
 * in the database, so a run goes on after an approval or a restart by driving
 * it again.
 */
import { z } from "zod";
import type { SqlDriver } from "@/lib/db/driver";
import { isRunLimit, type SearchProvider } from "@/lib/ipc";
import {
  activeMs,
  appendMessage,
  closedCaseOfRun,
  finishStep,
  finishToolCall,
  getSession,
  getToolCall,
  listMessages,
  mustGetRun,
  restartToolCall,
  setPlan,
  startStep,
  startToolCall,
  taintRun,
  targetOfSession,
  type AgentRun,
  type AgentRunStatus,
  type AgentSession,
  type AgentToolCall,
  type SessionTarget,
  type StoredMessage,
} from "@/repo/agent";
import { createApproval, getApproval, wasRejected, type Approval } from "@/repo/approvals";
import { getSetting } from "@/repo/audit";
import { newId, NotFoundError, type Ctx } from "@/repo/core";
import { getInvestigation } from "@/repo/investigations";
import { NOTHING_DONE, RUN_STOPPED } from "./closed-case";
import { formatCost, formatCount, formatQuantity } from "./numbers";
import { costMicroUsd } from "./pricing";
import { systemPrompt } from "./prompt";
import type { ToolRegistry } from "./registry";
import { DEFAULT_SEARCH_PROVIDER, runState, SEARCH_PROVIDER_KEY } from "./run-state";
import { newSpotlight, spotlightNotice, TAINT_NOTICE } from "./spotlight";
import { getTask, type AgentTask } from "./tasks";
import {
  ProviderError,
  textMessage,
  textOf,
  toolCallsOf,
  type AgentTool,
  type ApprovalSpec,
  type ChatResult,
  type Message,
  type PlanStep,
  type Provider,
  type ProviderId,
  type RequestScope,
  type RequestTool,
  type RunState,
  type StreamEvent,
  type ToolCallBlock,
  type ToolCtx,
  type ToolDef,
  type ToolOutput,
  type ToolResultBlock,
} from "./types";

export interface DriveDeps {
  db: SqlDriver;
  registry: ToolRegistry;
  provider(id: ProviderId): Provider;
  userCtx(reason?: string): Ctx;
}

/** Progress of the answer being written. What is done is in the database. */
export type DriveEvent = StreamEvent | { type: "step"; step: number };

export interface DriveEnd {
  status: Exclude<AgentRunStatus, "running" | "cancelled">;
  error?: string;
}

const MAX_OUTPUT_TOKENS = 64_000;
const PARALLEL_TOOLS = 4;
const MAX_UNREADABLE = 2;
const MAX_RATIONALE = 500;
/** With this many steps left, the model is told to wrap up. */
const LAST_STEPS = 3;

export const REJECTED = "rejeitado pelo usuário";

export class Drive {
  private readonly deps: DriveDeps;
  private readonly session: AgentSession;
  private readonly target: SessionTarget;
  private readonly task: AgentTask;
  private readonly system: string;
  private readonly messages: StoredMessage[];
  private readonly searchProvider: SearchProvider;
  private readonly spentMs: number;
  private readonly signal: AbortSignal;
  private readonly onEvent: (event: DriveEvent) => void;
  private readonly startedAt = Date.now();
  private readonly spotlight = newSpotlight();
  private run: AgentRun;
  /** The notice with the marks of this drive was already given. */
  private announced = false;
  /** Message of the Rust side when a tool hit a limit of the run. */
  private limit: string | null = null;

  static async load(
    deps: DriveDeps,
    runId: string,
    signal: AbortSignal,
    onEvent: (event: DriveEvent) => void,
  ): Promise<Drive> {
    const run = await mustGetRun(deps.db, runId);
    const session = await getSession(deps.db, run.session_id);
    if (!session) throw new NotFoundError("agent_session", run.session_id);
    const investigation = session.investigation_id ? await getInvestigation(deps.db, session.investigation_id) : null;
    const target = targetOfSession(session);
    const searchProvider = await getSetting(deps.db, SEARCH_PROVIDER_KEY, DEFAULT_SEARCH_PROVIDER);
    const messages = await listMessages(deps.db, session.id);
    const spentMs = await activeMs(deps.db, runId);
    const task = getTask(run.task);
    const system = systemPrompt(task, investigation);
    return new Drive({ deps, run, session, target, task, system, messages, searchProvider, spentMs, signal, onEvent });
  }

  private constructor(at: {
    deps: DriveDeps;
    run: AgentRun;
    session: AgentSession;
    target: SessionTarget;
    task: AgentTask;
    system: string;
    messages: StoredMessage[];
    searchProvider: SearchProvider;
    spentMs: number;
    signal: AbortSignal;
    onEvent: (event: DriveEvent) => void;
  }) {
    this.deps = at.deps;
    this.run = at.run;
    this.session = at.session;
    this.target = at.target;
    this.task = at.task;
    this.system = at.system;
    this.messages = at.messages;
    this.searchProvider = at.searchProvider;
    this.spentMs = at.spentMs;
    this.signal = at.signal;
    this.onEvent = at.onEvent;
  }

  /** Null means it was cancelled. */
  async go(prompt: string | null): Promise<DriveEnd | null> {
    let end = await this.settle();
    if (this.signal.aborted) return null;
    if (prompt !== null) await this.append(textMessage("user", prompt));
    // The API refuses a conversation that ends with the assistant.
    else if (!end && this.messages.at(-1)?.message.role === "assistant") {
      await this.append(textMessage("user", "Continue."));
    }
    let unreadable = 0;
    while (!end && !this.signal.aborted) {
      end = (await this.caseClosed()) ?? (await this.overBudget());
      if (end) break;
      await this.giveNotices();
      try {
        end = await this.takeTurn(await this.ask());
        unreadable = 0;
      } catch (error) {
        if (this.signal.aborted) return null;
        if (!(error instanceof ProviderError)) throw error;
        unreadable++;
        if (error.kind === "unreadable" && unreadable <= MAX_UNREADABLE) continue;
        end = { status: error.kind === "limit" ? "limit_reached" : "failed", error: error.message };
      }
    }
    return this.signal.aborted ? null : end;
  }

  // ---------------------------------------------------------------- asking the model

  /**
   * Ends the run when its case is no longer open. Checked before each answer
   * and each batch of calls; what was asked and not run stays in the history,
   * so a resume after the case reopens carries it out.
   */
  private async caseClosed(): Promise<DriveEnd | null> {
    const closed = await closedCaseOfRun(this.deps.db, this.run.id);
    return closed ? { status: "failed", error: RUN_STOPPED[closed] } : null;
  }

  private async overBudget(): Promise<DriveEnd | null> {
    this.run = await mustGetRun(this.deps.db, this.run.id);
    const { budget, steps, input_tokens, output_tokens, cost_micro_usd } = this.run;
    const reached = (what: string): DriveEnd => ({ status: "limit_reached", error: `Limite da execução atingido: ${what}.` });
    if (steps >= budget.steps) return reached(formatQuantity(budget.steps, "passo", "passos"));
    if (this.spentMs + Date.now() - this.startedAt >= budget.minutes * 60_000) {
      return reached(formatQuantity(budget.minutes, "minuto", "minutos"));
    }
    if (budget.tokens !== undefined && input_tokens + output_tokens >= budget.tokens) {
      return reached(`${formatCount(budget.tokens)} tokens`);
    }
    if (budget.costMicroUsd !== undefined && (cost_micro_usd ?? 0) >= budget.costMicroUsd) {
      return reached(formatCost(budget.costMicroUsd));
    }
    return null;
  }

  /** What the app has to say before the next answer, in one message. */
  private async giveNotices(): Promise<void> {
    const texts: string[] = [];
    if (!this.announced) texts.push(spotlightNotice(this.spotlight));
    if (this.run.tainted && !this.wasToldOfTaint()) texts.push(TAINT_NOTICE);
    const { plan, budget, steps } = this.run;
    if (budget.steps - steps === LAST_STEPS) {
      texts.push(`Aviso do aplicativo: restam ${LAST_STEPS} passos nesta execução. Conclua com o que já tem.`);
    }
    if (plan?.edited) {
      texts.push(planNotice(plan.steps));
      await setPlan(this.ctx(), this.run.id, { ...plan, edited: false });
    }
    this.announced = true;
    if (texts.length > 0) await this.append(textMessage("system", texts.join("\n\n")));
  }

  private wasToldOfTaint(): boolean {
    return this.messages.some(({ message }) => message.role === "system" && textOf(message).includes(TAINT_NOTICE));
  }

  private async ask(): Promise<ChatResult> {
    const { id: runId, steps } = this.run;
    const { provider, model } = this.session;
    const step = steps + 1;
    const stepId = await startStep(this.ctx(), { runId, step, provider, model });
    this.run = { ...this.run, steps: step };
    this.onEvent({ type: "step", step });
    try {
      const result = await this.deps.provider(provider).stream(
        {
          runId,
          model,
          system: this.system,
          messages: this.messages.map((m) => m.message),
          tools: this.deps.registry.specs(this.task.tools),
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          signal: this.signal,
        },
        this.onEvent,
      );
      const { stopReason, usage, egressId } = result;
      const cost = costMicroUsd(model, usage);
      await finishStep(this.ctx(), stepId, runId, { stopReason, usage, costMicroUsd: cost, egressId });
      return result;
    } catch (error) {
      const egressId = error instanceof ProviderError ? error.egressId : null;
      await finishStep(this.ctx(), stepId, runId, { egressId, error: errorText(error) });
      throw error;
    }
  }

  /** Acts on why the model stopped. Null means the conversation goes on. */
  private async takeTurn({ message, stopReason, refusal }: ChatResult): Promise<DriveEnd | null> {
    const calls = toolCallsOf(message);
    switch (stopReason) {
      case "refusal":
        return { status: "failed", error: refusal ? `O modelo recusou o pedido (${refusal}).` : "O modelo recusou o pedido." };
      case "max_tokens":
        await this.append(message, await this.denyCutCalls(calls));
        if (calls.length > 0) return this.settle();
        return { status: "limit_reached", error: "A resposta passou do tamanho máximo." };
      case "tool_use":
      case "end_turn":
      case "stop_sequence":
        await this.append(message, Object.fromEntries(calls.map((call) => [call.id, newId()])));
        return calls.length > 0 ? this.settle() : { status: "completed" };
      case "pause_turn":
      case "other":
        return { status: "failed", error: "O provedor parou por um motivo inesperado." };
    }
  }

  /** The last call of a cut answer may be truncated, so none runs. Refused before the message is stored. */
  private async denyCutCalls(calls: ToolCallBlock[]): Promise<Record<string, string>> {
    const ids: Record<string, string> = {};
    for (const call of calls) {
      const id = newId();
      ids[call.id] = id;
      await this.openCall(id, call);
      await this.refuse(id, "A resposta foi cortada antes do fim; nenhuma chamada dela foi executada.");
    }
    return ids;
  }

  // ---------------------------------------------------------------- running tools

  /**
   * Does what the last answer asked for and gives every result back in one
   * message. Stops when a call waits for a person.
   */
  private async settle(): Promise<DriveEnd | null> {
    const last = this.messages.at(-1);
    if (last?.message.role !== "assistant") return null;
    const calls = toolCallsOf(last.message);
    if (calls.length === 0) return null;

    // Calls of an earlier run, which stopped for good, only get their results.
    if (last.runId === this.run.id) {
      const closed = await this.caseClosed();
      if (closed) return closed;
      await this.runCalls(last, calls);
      const waits = await this.awaitsPerson(last, calls);
      if (this.signal.aborted) return null;
      if (waits) return { status: "waiting_approval" };
    }

    const content: ToolResultBlock[] = [];
    for (const call of calls) content.push(this.result(call, await this.rowOf(last, call)));
    await this.append({ role: "tool", content });
    return this.limit === null ? null : { status: "limit_reached", error: this.limit };
  }

  private rowOf(message: StoredMessage, call: ToolCallBlock): Promise<AgentToolCall | null> {
    return getToolCall(this.deps.db, message.toolCallIds[call.id] ?? "");
  }

  /** Runs the calls nobody ran yet. All are judged before any runs, so none is judged by what another one read. */
  private async runCalls(last: StoredMessage, calls: ToolCallBlock[]): Promise<void> {
    this.run = await mustGetRun(this.deps.db, this.run.id);
    const state = this.state();
    const reads: (() => Promise<void>)[] = [];
    const writes: (() => Promise<void>)[] = [];
    for (const call of calls) {
      const row = await this.rowOf(last, call);
      if (row?.status === "running") await this.refuse(row.id, "Chamada interrompida.", "error");
      if (row) continue;
      const id = last.toolCallIds[call.id];
      const job = await this.admit(id, call, state, rationale(call, last.message));
      if (!job) continue;
      const queue = job.tool.permission === "W1" ? writes : reads;
      queue.push(() =>
        this.execute(id, async () => {
          await this.assertOpenCase();
          return job.tool.run(job.input, this.toolCtx(id));
        }),
      );
    }
    await inParallel(reads, PARALLEL_TOOLS);
    await inParallel(writes, 1);
  }

  /** Validates one call and asks for approval when it needs one. Null means it does not run now. */
  private async admit(
    id: string,
    call: ToolCallBlock,
    state: RunState,
    modelRationale: string,
  ): Promise<{ tool: AgentTool; input: unknown } | null> {
    const { db } = this.deps;
    const tool = this.toolOf(call.name);
    const parsed = tool?.input.safeParse(call.input);
    await this.openCall(id, call, parsed?.success ? parsed.data : call.input);
    if (!tool || !parsed) return this.refuse(id, "Esta ferramenta não faz parte da tarefa.");
    if (!parsed.success) return this.refuse(id, invalidInput(call.input, parsed.error), "error");
    if (await wasRejected(db, this.run.id, tool.name, parsed.data)) return this.refuse(id, REJECTED);

    let spec: ApprovalSpec;
    try {
      if (tool.permission === "W2") spec = await tool.request(parsed.data, db, this.scope());
      else {
        const needed = await tool.approval?.(parsed.data, state, db);
        if (!needed) return { tool, input: parsed.data };
        spec = needed;
      }
    } catch (error) {
      return this.refuse(id, errorText(error), "error");
    }
    const request = { runId: this.run.id, toolCallId: id, tool: tool.name, input: parsed.data, spec, modelRationale };
    await createApproval(this.ctx(), request);
    return null;
  }

  /** Carries out what was decided. True while a request is still open. */
  private async awaitsPerson(last: StoredMessage, calls: ToolCallBlock[]): Promise<boolean> {
    let open = false;
    for (const call of calls) {
      const row = await this.rowOf(last, call);
      if (row?.status !== "awaiting_approval" || !row.approval_id) continue;
      const approval = await getApproval(this.deps.db, row.approval_id);
      if (this.signal.aborted) break;
      if (approval?.status === "pending") open = true;
      else if (approval?.status === "approved") await this.runApproved(row, approval);
      else await this.refuse(row.id, approval?.status === "rejected" ? REJECTED : "O pedido expirou.");
    }
    return open;
  }

  private async runApproved(row: AgentToolCall, approval: Approval): Promise<void> {
    const tool = this.toolOf(approval.payload.tool);
    const edited = approval.edited_payload !== null;
    const parsed = tool?.input.safeParse(edited ? approval.edited_payload : approval.payload.input);
    if (!tool || !parsed?.success) return void (await this.refuse(row.id, "A entrada aprovada não é válida.", "error"));
    await restartToolCall(this.ctx(), row.id, parsed.data);
    const reason = `aprovação ${approval.id}`;
    await this.execute(row.id, async () => {
      // The case may have been closed after the "yes".
      await this.assertOpenCase();
      const output =
        tool.permission === "W2"
          ? await this.runAsPerson(tool, parsed.data, approval, reason)
          : await this.runAsApproved(tool, parsed.data, approval, this.toolCtx(row.id, reason));
      if (!edited) return output;
      const forModel = `O usuário aprovou com outra entrada: ${JSON.stringify(parsed.data)}\n${output.forModel}`;
      return { ...output, forModel };
    });
  }

  /** Refuses a call when the case is no longer open: it may close during a batch, or after a "yes". */
  private async assertOpenCase(): Promise<void> {
    if (await closedCaseOfRun(this.deps.db, this.run.id)) throw new Error(NOTHING_DONE);
  }

  /** Nothing leaves to somebody the card did not name, as when the search service changed meanwhile. */
  private async runAsApproved(tool: AgentTool, input: unknown, { payload }: Approval, ctx: ToolCtx): Promise<ToolOutput> {
    const now = await tool.approval?.(payload.input, this.state(), this.deps.db);
    if (now && now.egress?.recipient !== payload.egress?.recipient) {
      throw new Error("O destino mudou depois do pedido. Nada foi enviado.");
    }
    return tool.run(input, ctx);
  }

  /** The same description is made again: if the target changed, this is not what was approved. */
  private async runAsPerson(tool: RequestTool, input: unknown, approval: Approval, reason: string): Promise<ToolOutput> {
    const now = await tool.request(input, this.deps.db, this.scope());
    if (JSON.stringify(now.diff?.before) !== JSON.stringify(approval.payload.diff?.before)) {
      throw new Error("O registro mudou depois do pedido. Nada foi feito.");
    }
    this.signal.throwIfAborted();
    return tool.execute(input, this.deps.userCtx(reason));
  }

  private async execute(id: string, work: () => Promise<ToolOutput>): Promise<void> {
    if (this.signal.aborted) return;
    try {
      const { summary, forModel, untrusted, resultSha256 } = await work();
      // Before the result is stored: a run never holds outside text untainted.
      if (untrusted) await taintRun(this.ctx(), this.run.id);
      const output = { summary, text: forModel };
      await finishToolCall(this.ctx(), id, { status: "ok", output, untrusted, resultSha256 });
    } catch (error) {
      if (this.signal.aborted) return;
      if (isRunLimit(error)) this.limit = errorText(error);
      await this.refuse(id, errorText(error), "error");
    }
  }

  // ---------------------------------------------------------------- helpers

  private state(): RunState {
    return runState(this.run, this.session, this.messages, this.deps.registry, this.searchProvider);
  }

  private scope(): RequestScope {
    return { investigationId: this.session.investigation_id };
  }

  private ctx(reason?: string): Ctx & { actor: `agent:${string}` } {
    return { db: this.deps.db, actor: `agent:${this.run.id}`, reason };
  }

  private toolCtx(toolCallId: string, reason?: string): ToolCtx {
    return {
      ...this.ctx(reason),
      runId: this.run.id,
      toolCallId,
      sessionId: this.session.id,
      investigationId: this.session.investigation_id,
      target: this.target,
      searchProvider: this.searchProvider,
      signal: this.signal,
    };
  }

  private toolOf(name: string): ToolDef | null {
    return this.task.tools.includes(name) ? this.deps.registry.get(name) : null;
  }

  private async openCall(id: string, call: ToolCallBlock, input: unknown = call.input): Promise<void> {
    const permission = this.toolOf(call.name)?.dbPermission ?? "sensitive";
    const row = { id, runId: this.run.id, step: this.run.steps, tool: call.name, permission, input };
    await startToolCall(this.ctx(), row);
  }

  private async refuse(id: string, text: string, status: "denied" | "error" = "denied"): Promise<null> {
    await finishToolCall(this.ctx(), id, { status, output: { summary: text.slice(0, 200), text } });
    return null;
  }

  private result(call: ToolCallBlock, row: AgentToolCall | null): ToolResultBlock {
    const text = row?.output?.text ?? "A execução parou antes desta chamada.";
    const untrusted = row?.tainted ?? false;
    return {
      type: "tool_result",
      callId: call.id,
      content: untrusted ? this.spotlight.wrap(text) : text,
      isError: row?.status !== "ok",
      untrusted,
    };
  }

  private async append(message: Message, toolCallIds: Record<string, string> = {}): Promise<void> {
    await appendMessage(this.ctx(), this.run, message, toolCallIds);
    this.messages.push({ seq: (this.messages.at(-1)?.seq ?? 0) + 1, runId: this.run.id, message, toolCallIds });
  }
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function planNotice(steps: PlanStep[]): string {
  const lines = steps.map((s) => `- [${s.state}] ${s.text}`);
  return `Aviso do aplicativo: o usuário editou o plano. Siga este:\n${lines.join("\n")}`;
}

function invalidInput(input: unknown, error: z.ZodError): string {
  const sent = typeof input === "string" ? input : JSON.stringify(input);
  return `${JSON.stringify({ INVALID_JSON: sent })}\n${z.prettifyError(error)}`;
}

function rationale(call: ToolCallBlock, message: Message): string {
  const input = call.input as { reason?: unknown } | null;
  const text = typeof input?.reason === "string" ? input.reason : textOf(message);
  return text.slice(0, MAX_RATIONALE);
}

async function inParallel(jobs: (() => Promise<void>)[], size: number): Promise<void> {
  const queue = [...jobs];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await job();
  };
  await Promise.all(Array.from({ length: size }, worker));
}
