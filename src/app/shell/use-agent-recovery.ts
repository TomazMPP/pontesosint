/**
 * Wires the recovery of agent runs to the start of the app. Only the check
 * is in the first bundle: the rest loads when something was left open.
 */
import { useEffect } from "react";
import { afterFirstPaint, agentLeftOpen, recoverAgent, type RecoveryDeps } from "@/app/agent-recovery";
import { toast } from "@/components/ui/toast";
import { db, userCtx } from "@/lib/db";
import { ipc } from "@/lib/ipc";
import { loadRunner } from "@/features/agent/runtime";

const deps: RecoveryDeps = {
  leftOpen: () => agentLeftOpen(db),
  idle: afterFirstPaint,
  load: loadRunner,
  async closeScans() {
    const { failAgentOrphanRuns } = await import("@/repo/tools");
    return failAgentOrphanRuns(userCtx());
  },
  async stopScan() {
    const [{ agentScanning }, { useScan }] = await Promise.all([
      import("@/repo/tools"),
      import("@/features/tools/scan"),
    ]);
    // Rust stops whatever scan holds its one slot: never one of this window.
    if (useScan.getState().scan || (await agentScanning(db))) return;
    // Rejects outside the app, where there is no scan to stop.
    await ipc.wmnCancel().catch(() => false);
  },
};

let started: Promise<boolean> | null = null;

/** Runs once per window, from the shell. */
export function useAgentRecovery(): void {
  useEffect(() => {
    started ??= recoverAgent(deps).catch((e: unknown) => {
      toast.error("Não foi possível fechar as execuções interrompidas do agente", e);
      return false;
    });
  }, []);
}
