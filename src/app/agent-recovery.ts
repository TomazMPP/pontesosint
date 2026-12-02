/**
 * Agent runs that a closed or reloaded window left `running`. The runtime that
 * recovers them is heavy (it brings the provider SDK), so the start of the app
 * only asks the base whether there is anything to recover. Only then, once the
 * first screen is painted and the window is idle, it loads the runtime, which
 * fails those runs; then the scans they had opened are closed.
 */
import type { SqlDriver } from "@/lib/db/driver";

/**
 * What `recover()` and the closing of agent scans would touch. It runs on
 * every start and stops at the first row; both tables hold one row per run.
 */
export async function agentLeftOpen(db: SqlDriver): Promise<boolean> {
  const rows = await db.select(
    `SELECT 1 FROM agent_run WHERE status = 'running'
     UNION ALL
     SELECT 1 FROM tool_run WHERE status = 'running' AND initiated_by LIKE 'agent:%'
     LIMIT 1`,
  );
  return rows.length > 0;
}

export interface RecoveryDeps {
  /** Cheap: whether anything was left open. */
  leftOpen: () => Promise<boolean>;
  /** Resolves after the first paint, when the window is idle. */
  idle: () => Promise<void>;
  /** Loads the runtime; loading it fails the interrupted runs, once. */
  load: () => Promise<unknown>;
  /** Closes the scans of agent runs that no longer run; returns how many. */
  closeScans: () => Promise<number>;
  /** Frees the Rust scan slot that a closed scan may still hold. */
  stopScan: () => Promise<void>;
}

/** `true` when it had to load the runtime. */
export async function recoverAgent(deps: RecoveryDeps): Promise<boolean> {
  if (!(await deps.leftOpen())) return false;
  await deps.idle();
  await deps.load();
  if ((await deps.closeScans()) > 0) await deps.stopScan();
  return true;
}

/** After the next paint, at the first idle moment (or soon, where there is no idle callback). */
export function afterFirstPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 3000 });
      else setTimeout(resolve, 200);
    });
  });
}
