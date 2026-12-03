/**
 * Control of the runs (docs/agente.md, section 12): start, go on, resume,
 * cancel, decide. One drive at a time per run; the state is in the database.
 */
import { isOpenInvestigation } from "@/domain/model";
import {
  cancelRun,
  closedCaseOfRun,
  closeOpenCalls,
  closeRun,
  createRun,
  createSession,
  DEFAULT_BUDGET,
  failInterruptedRuns,
  getSession,
  listRuns,
  listToolCalls,
  mustGetRun,
  reopenRun,
  setPlan,
  type ClosedCase,
  type SessionTarget,
} from "@/repo/agent";
import { getApproval, listRunApprovals, type ApprovalDecision } from "@/repo/approvals";
import { ConflictError, NotFoundError } from "@/repo/core";
import { getInvestigation } from "@/repo/investigations";
import { CANNOT_GO_ON, CANNOT_START } from "./closed-case";
import { decideRequest, type DecideDeps } from "./decide";
import { Drive, errorText, type DriveEnd, type DriveEvent } from "./drive";
import { DEFAULT_MODEL } from "./run-state";
import { getTask, needsInvestigation, NO_INVESTIGATION, type AgentTask, type TaskId } from "./tasks";
import type { Budget, PlanStep, ProviderId } from "./types";

export interface RunnerDeps extends DecideDeps {
  /** Stops what the run has on the network, for good. */
  llmCancel(runId: string): Promise<unknown>;
}

export interface StartInput {
  investigationId: string | null;
  task: TaskId;
  prompt: string;
  model?: { provider: ProviderId; model: string };
  budget?: Partial<Budget>;
  /** The canvas or the report the task works on, picked by the person. */
  target?: SessionTarget;
}

export interface StartedRun {
  sessionId: string;
  runId: string;
}

type Listener = (runId: string, event: DriveEvent) => void;

interface ActiveDrive {
  abort: AbortController;
  done: Promise<void>;
}

export class AgentRunner {
  private readonly deps: RunnerDeps;
  private readonly drives = new Map<string, ActiveDrive>();
  private readonly listeners = new Set<Listener>();
  /** Runs being cancelled: nothing starts them again meanwhile. */
  private readonly cancelling = new Set<string>();
  /** Decisions being made, by approval, so a double click or an Enter asks and decides once. */
  private readonly deciding = new Map<string, { decision: string; done: Promise<boolean> }>();

  constructor(deps: RunnerDeps) {
    this.deps = deps;
  }

  /** Text and reasoning as they arrive. The rest comes from the database. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  isActive(runId: string): boolean {
    return this.drives.has(runId);
  }

  /** Resolves when the run stops: ended, waiting for a person or cancelled. */
  async wait(runId: string): Promise<void> {
    for (let drive = this.drives.get(runId); drive; drive = this.drives.get(runId)) await drive.done;
  }

  async start(input: StartInput): Promise<StartedRun> {
    const { investigationId, prompt } = input;
    const task = getTask(input.task);
    if (needsInvestigation(task) && !investigationId) throw new Error(NO_INVESTIGATION);
    if (investigationId) await this.assertCanStart(investigationId);
    const { provider, model } = input.model ?? DEFAULT_MODEL;
    const target = targetFor(task, input.target);
    const session = await createSession(this.deps.userCtx(), { investigationId, title: prompt, provider, model, target });
    const run = await createRun(this.deps.userCtx(), {
      sessionId: session.id,
      task: task.id,
      budget: { ...DEFAULT_BUDGET, ...input.budget },
    });
    this.launch(run.id, prompt);
    return { sessionId: session.id, runId: run.id };
  }

  /** Another message in the session: a new run, with the same task and history. */
  async continueSession(sessionId: string, prompt: string, budget?: Partial<Budget>): Promise<StartedRun> {
    const session = await getSession(this.deps.db, sessionId);
    const last = (await listRuns(this.deps.db, sessionId)).at(-1);
    if (!session || !last) throw new NotFoundError("agent_session", sessionId);
    await this.assertOpenCase(last.id);
    const run = await createRun(this.deps.userCtx(), {
      sessionId,
      task: getTask(last.task).id,
      budget: { ...DEFAULT_BUDGET, ...budget },
    });
    await closeOpenCalls(this.deps.userCtx(), last.id);
    this.launch(run.id, prompt);
    return { sessionId, runId: run.id };
  }

  /** Goes on from the history, with a new budget when the old one ended. */
  async resume(runId: string, budget?: Budget): Promise<void> {
    if (this.drives.has(runId)) throw new ConflictError("Esta execução já está em andamento");
    if (this.cancelling.has(runId)) throw new ConflictError("Esta execução está sendo cancelada");
    // The place is taken before anything is awaited; a refusal leaves the run as it was.
    const opened = this.assertOpenCase(runId).then(() => reopenRun(this.deps.userCtx(), runId, budget));
    this.launch(runId, null, opened);
    await opened;
  }

  /**
   * A session starts only in an open case. One that closes later is stopped
   * by the drive, before the model is asked anything.
   */
  private async assertCanStart(investigationId: string): Promise<void> {
    const row = await getInvestigation(this.deps.db, investigationId);
    if (row && isOpenInvestigation(row)) return;
    const closed: ClosedCase = !row ? "missing" : row.deleted_at !== null ? "deleted" : (row.status as ClosedCase);
    throw new ConflictError(CANNOT_START[closed]);
  }

  /** A run goes on only while the case of its session is open, or when it has none. */
  private async assertOpenCase(runId: string): Promise<void> {
    const closed = await closedCaseOfRun(this.deps.db, runId);
    if (closed) throw new ConflictError(CANNOT_GO_ON[closed]);
  }

  async cancel(runId: string): Promise<void> {
    this.cancelling.add(runId);
    try {
      const drive = this.drives.get(runId);
      if (drive) {
        drive.abort.abort();
        // Without the native side there is nothing on the network to stop.
        await this.deps.llmCancel(runId).catch(() => {});
        await drive.done;
      }
      await cancelRun(this.deps.userCtx(), runId);
    } finally {
      this.cancelling.delete(runId);
    }
  }

  /**
   * False means the person gave up in the native dialog. The same decision
   * asked again while it is being made joins it; another one is refused.
   */
  decide(approvalId: string, decision: ApprovalDecision): Promise<boolean> {
    const key = JSON.stringify(decision);
    const current = this.deciding.get(approvalId);
    if (current) {
      if (current.decision === key) return current.done;
      return Promise.reject(new ConflictError("Este pedido já está sendo decidido."));
    }
    // Taken before anything is awaited, so a second call always sees it.
    const done = this.decideOnce(approvalId, decision).finally(() => this.deciding.delete(approvalId));
    this.deciding.set(approvalId, { decision: key, done });
    return done;
  }

  private async decideOnce(approvalId: string, decision: ApprovalDecision): Promise<boolean> {
    const approval = await getApproval(this.deps.db, approvalId);
    if (!approval) throw new NotFoundError("approval", approvalId);
    if (!(await decideRequest(this.deps, approval, decision))) return false;
    await this.resumeIfDecided(approval.run_id);
    return true;
  }

  async editPlan(runId: string, steps: PlanStep[]): Promise<void> {
    await setPlan(this.deps.userCtx(), runId, { steps, edited: true });
  }

  /** When the app opens: runs left by a process that is gone. Returns their ids. */
  recover(): Promise<string[]> {
    return failInterruptedRuns(this.deps.userCtx(), [...this.drives.keys()]);
  }

  /** Takes the place of the run at once, so nothing else drives it. */
  private launch(runId: string, prompt: string | null, opened: Promise<unknown> = Promise.resolve()): void {
    const abort = new AbortController();
    const ready = opened.then(
      () => true,
      () => false,
    );
    const done = ready.then(async (ok) => {
      try {
        if (ok) await this.drive(runId, abort.signal, prompt);
      } finally {
        this.drives.delete(runId);
      }
      // What was decided while the run was stopping.
      if (ok && !abort.signal.aborted) await this.resumeIfDecided(runId);
    });
    this.drives.set(runId, { abort, done });
  }

  private async drive(runId: string, signal: AbortSignal, prompt: string | null): Promise<void> {
    let end: DriveEnd | null;
    try {
      const drive = await Drive.load(this.deps, runId, signal, (event) => this.emit(runId, event));
      end = await drive.go(prompt);
    } catch (error) {
      end = signal.aborted ? null : { status: "failed", error: errorText(error) };
    }
    if (end) await closeRun({ db: this.deps.db, actor: `agent:${runId}` }, runId, end.status, end.error ?? null);
  }

  private emit(runId: string, event: DriveEvent): void {
    for (const listener of this.listeners) listener(runId, event);
  }

  /**
   * A stopped run goes on when a request of its was decided. In a case that is
   * not open it waits: a "no" there sends nothing to the model until the case
   * is reopened and the person resumes the run.
   */
  private async resumeIfDecided(runId: string): Promise<void> {
    const { db } = this.deps;
    const [run, calls, approvals, closed] = await Promise.all([
      mustGetRun(db, runId),
      listToolCalls(db, runId),
      listRunApprovals(db, runId),
      closedCaseOfRun(db, runId),
    ]);
    const open = new Set(approvals.filter((a) => a.status === "pending").map((a) => a.id));
    const decided = calls.some((c) => c.status === "awaiting_approval" && c.approval_id && !open.has(c.approval_id));
    const free = !this.drives.has(runId) && !this.cancelling.has(runId);
    if (decided && run.status !== "running" && free && !closed) await this.resume(runId);
  }
}

/** Keeps only what the task works on; a task with a target cannot start without it. */
function targetFor(task: AgentTask, picked: SessionTarget | undefined): SessionTarget | undefined {
  if (task.target === "canvas") {
    if (!picked?.canvasId) throw new Error("Escolha um canvas para esta tarefa.");
    return { canvasId: picked.canvasId };
  }
  if (task.target === "report") {
    if (!picked?.reportId) throw new Error("Escolha um relatório para esta tarefa.");
    return { reportId: picked.reportId };
  }
  return undefined;
}
