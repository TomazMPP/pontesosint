/**
 * The command bus of one canvas: runs batches one after the other, keeps the
 * undo history and tells the screen about what only it can show. The history
 * lives in memory and ends with the app.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { elkLayout } from "@/lib/elk";
import type { LayoutRunner } from "@/domain/canvas-layout";
import type { CanvasCommand, CommandBatch, CommandResult, EphemeralCommand } from "@/domain/canvas";
import { ConflictError } from "./core";
import { getCanvas } from "./canvas";
import { failure, runBatch } from "./canvas-commands";
import { runSteps, type Step } from "./canvas-steps";

const HISTORY_LIMIT = 100;

interface HistoryStep {
  label: string;
  steps: Step[];
}

/** Names of the next undo and redo; null when there is none. */
export interface HistoryState {
  undo: string | null;
  redo: string | null;
}

export type CanvasEvent =
  | { type: "history"; state: HistoryState }
  | { type: "effect"; command: EphemeralCommand }
  /** What the agent just did, for the proposal layer. */
  | { type: "agent"; batch: CommandBatch; result: CommandResult & { ok: true }; addedNodeIds: string[] };

export type HistoryResult = { ok: true; label: string } | { ok: false; label: string; message: string };

export class CanvasBus {
  private readonly past: HistoryStep[] = [];
  private readonly future: HistoryStep[] = [];
  private readonly listeners = new Set<(e: CanvasEvent) => void>();
  private tail: Promise<unknown> = Promise.resolve();
  /** The version the person is looking at. */
  private version: number | null = null;
  private state: HistoryState = { undo: null, redo: null };

  constructor(
    private readonly db: SqlDriver,
    readonly canvasId: string,
    private readonly layout: LayoutRunner = elkLayout,
  ) {}

  /** Same object until it changes, for `useSyncExternalStore`. */
  get history(): HistoryState {
    return this.state;
  }

  /** Somebody has the canvas open: view commands have where to go. */
  get watched(): boolean {
    return this.listeners.size > 0;
  }

  subscribe(listener: (e: CanvasEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A command of the person. On a conflict it is tried once more on the fresh canvas. */
  run(label: string, commands: CanvasCommand[]): Promise<CommandResult> {
    return this.enqueue(async () => {
      const batch = { canvasId: this.canvasId, actor: "user" as const, label, commands };
      const first = await this.execute({ ...batch, baseVersion: this.version ?? (await this.read()) });
      if (first.ok || first.error !== "version_conflict") return first;
      const second = await this.execute({ ...batch, baseVersion: await this.read() });
      if (second.ok || second.error !== "not_found") return second;
      return { ...second, message: `O canvas mudou em outro lugar. ${second.message}` };
    });
  }

  /** A batch that already says who sent it and what it read: the agent's. */
  apply(batch: CommandBatch): Promise<CommandResult> {
    return this.enqueue(() => this.execute(batch));
  }

  undo(): Promise<HistoryResult | null> {
    return this.enqueue(() => this.travel(this.past, this.future));
  }

  redo(): Promise<HistoryResult | null> {
    return this.enqueue(() => this.travel(this.future, this.past));
  }

  // ---------------------------------------------------------------- inside

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task);
    this.tail = next.catch(() => {});
    return next;
  }

  private async read(): Promise<number> {
    return (await getCanvas(this.db, this.canvasId))?.version ?? 0;
  }

  private async execute(batch: CommandBatch): Promise<CommandResult> {
    const { result, addedNodeIds, inverse, effects } = await runBatch(this.db, batch, this.layout);
    if (!result.ok) return result;
    this.version = result.version;
    if (inverse.length > 0) {
      this.past.push({ label: batch.label, steps: inverse });
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
      this.future.length = 0;
      this.announce();
    }
    for (const command of effects) this.emit({ type: "effect", command });
    if (batch.actor !== "user") this.emit({ type: "agent", batch, result, addedNodeIds });
    return result;
  }

  private async travel(from: HistoryStep[], to: HistoryStep[]): Promise<HistoryResult | null> {
    const step = from.at(-1);
    if (!step) return null;
    const { label } = step;
    try {
      const { version, inverse } = await runSteps({ db: this.db, actor: "user" }, this.canvasId, step.steps);
      this.version = version;
      from.pop();
      if (inverse.length > 0) to.push({ label, steps: inverse });
      this.announce();
      return { ok: true, label };
    } catch (e) {
      const { message } = failure(e);
      // Somebody wrote at the same moment: the same step works next time.
      if (e instanceof ConflictError) return { ok: false, label, message };
      // Anything else would refuse forever and block the steps under it.
      from.pop();
      this.announce();
      return { ok: false, label, message: `${message}. Este passo saiu do histórico.` };
    }
  }

  private announce() {
    this.state = { undo: this.past.at(-1)?.label ?? null, redo: this.future.at(-1)?.label ?? null };
    this.emit({ type: "history", state: this.state });
  }

  private emit(e: CanvasEvent) {
    for (const listener of this.listeners) listener(e);
  }
}

const buses = new Map<string, CanvasBus>();

/** The bus of a canvas, the same one for the screen and for the agent. */
export function canvasBus(db: SqlDriver, canvasId: string): CanvasBus {
  const bus = buses.get(canvasId) ?? new CanvasBus(db, canvasId);
  buses.set(canvasId, bus);
  return bus;
}
