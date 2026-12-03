/**
 * The username scan in progress. It lives outside the page, so leaving the page
 * loses nothing. Closing or reloading the window does: the run left open is
 * closed as failed the next time this is used.
 */
import { create } from "zustand";
import type { ipc, WmnEvent, WmnObservation, WmnSummary } from "@/lib/ipc";
import type { Ctx } from "@/repo/core";
import {
  agentScanning,
  failOrphanRuns,
  failRun,
  recordWmnRun,
  startWmnRun,
  type NewWmnRun,
  type ToolRun,
} from "@/repo/tools";
import { endText, everySite } from "./results";

export interface Scan {
  runId: string;
  username: string;
  /** Sites in the run, known once Rust has planned it. */
  total: number | null;
  observations: WmnObservation[];
  phase: "scanning" | "recording";
  cancelling: boolean;
}

export interface ScanEnd {
  runId: string;
  ok: boolean;
  message: string;
}

export interface ScanState {
  scan: Scan | null;
  /** Closes what a previous window left open. Runs once. */
  recover: () => Promise<void>;
  /** Opens the run and returns; the scan goes on by itself. */
  start: (input: NewWmnRun) => Promise<ToolRun>;
  cancel: () => Promise<void>;
}

export interface ScanDeps {
  ctx: Ctx;
  ipc: Pick<typeof ipc, "wmnScan" | "wmnCancel">;
  onEnd: (end: ScanEnd) => void;
  /** How long to wait for answers that are still on their way. */
  deliveryMs?: number;
}

const POLL_MS = 25;

export function createScanStore({ ctx, ipc, onEnd, deliveryMs = 10_000 }: ScanDeps) {
  let recovery: Promise<void> | null = null;
  let busy = false;

  return create<ScanState>()((set, get) => {
    const patch = (values: Partial<Scan>) => set((s) => (s.scan ? { scan: { ...s.scan, ...values } } : s));

    const seen = () => get().scan?.observations ?? [];

    function onEvent(runId: string, event: WmnEvent) {
      if (get().scan?.runId !== runId) return;
      if (event.type === "started") patch({ total: event.total });
      else patch({ observations: [...seen(), event.observation] });
    }

    /** Events and the answer of the command travel apart: the last sites can arrive after it. */
    async function allDelivered(summary: WmnSummary): Promise<void> {
      const expected = everySite(summary.stats);
      for (let waited = 0; seen().length < expected; waited += POLL_MS) {
        if (waited >= deliveryMs) throw new Error("A busca terminou, mas o app não recebeu a resposta de todos os sites.");
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    }

    async function follow(run: ToolRun, overridesSha: string | undefined): Promise<ScanEnd> {
      try {
        const summary = await ipc.wmnScan(run.id, (event) => onEvent(run.id, event));
        await allDelivered(summary);
        patch({ phase: "recording" });
        await recordWmnRun(ctx.db, run.id, seen(), summary, overridesSha);
        return { runId: run.id, ok: true, message: endText(run.input.username, summary.stats, summary.stopped) };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // If even this fails, the run stays open until the next recovery.
        await failRun(ctx, run.id, message, overridesSha).catch(() => {});
        return { runId: run.id, ok: false, message };
      }
    }

    async function closeOrphans(): Promise<void> {
      // Rust stops whatever scan holds its one slot: never the agent's own.
      // Rejects outside the app, where there is no scan to stop.
      if (!(await agentScanning(ctx.db))) await ipc.wmnCancel().catch(() => false);
      await failOrphanRuns(ctx, get().scan?.runId);
    }

    return {
      scan: null,

      recover() {
        recovery ??= closeOrphans().catch((e) => {
          recovery = null;
          throw e;
        });
        return recovery;
      },

      async start(input) {
        if (busy) throw new Error("Já há uma busca por nome de usuário em andamento.");
        busy = true;
        try {
          await get().recover();
          const run = await startWmnRun(ctx, input);
          set({
            scan: {
              runId: run.id,
              username: run.input.username,
              total: null,
              observations: [],
              phase: "scanning",
              cancelling: false,
            },
          });
          void follow(run, input.info.overridesSha).then((end) => {
            busy = false;
            set({ scan: null });
            onEnd(end);
          });
          return run;
        } catch (e) {
          busy = false;
          throw e;
        }
      },

      async cancel() {
        if (get().scan?.phase !== "scanning") return;
        patch({ cancelling: true });
        try {
          patch({ cancelling: await ipc.wmnCancel() });
        } catch (e) {
          patch({ cancelling: false });
          throw e;
        }
      },
    };
  });
}
