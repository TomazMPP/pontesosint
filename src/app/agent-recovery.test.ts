import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { createRun, createSession, DEFAULT_BUDGET, failInterruptedRuns } from "@/repo/agent";
import type { Ctx } from "@/repo/core";
import { failAgentOrphanRuns, startWmnRun } from "@/repo/tools";
import { agentLeftOpen, recoverAgent, type RecoveryDeps } from "./agent-recovery";

const INFO = { version: "0.1.0", datasetSha: "d".repeat(64) };

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

async function agentRun() {
  const session = await createSession(user, { investigationId: null, title: "Teste", provider: "anthropic", model: "m" });
  return createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
}

describe("what is left open", () => {
  it("is nothing in a quiet base, nor a person's own scan", async () => {
    expect(await agentLeftOpen(db)).toBe(false);
    await startWmnRun(user, { username: "ana", info: INFO });
    expect(await agentLeftOpen(db)).toBe(false);
  });

  it("is an agent run still marked running", async () => {
    await agentRun();
    expect(await agentLeftOpen(db)).toBe(true);
  });

  it("is a scan of an agent run that no longer runs", async () => {
    const run = await agentRun();
    await startWmnRun({ db, actor: `agent:${run.id}` }, { username: "ana", info: INFO });
    await failInterruptedRuns(user);
    expect(await agentLeftOpen(db)).toBe(true);
    await failAgentOrphanRuns(user);
    expect(await agentLeftOpen(db)).toBe(false);
  });
});

describe("the recovery at start", () => {
  function fakes(leftOpen: boolean, closed = 0) {
    const order: string[] = [];
    const step =
      <T>(name: string, value: T) =>
      async () => {
        order.push(name);
        return value;
      };
    const deps = {
      leftOpen: vi.fn(step("leftOpen", leftOpen)),
      idle: vi.fn(step("idle", undefined)),
      load: vi.fn(step("load", undefined)),
      closeScans: vi.fn(step("closeScans", closed)),
      stopScan: vi.fn(step("stopScan", undefined)),
    } satisfies RecoveryDeps;
    return { deps, order };
  }

  it("never loads the runtime when nothing was left open", async () => {
    const { deps, order } = fakes(false);
    expect(await recoverAgent(deps)).toBe(false);
    expect(order).toEqual(["leftOpen"]);
  });

  it("loads it only after the first paint, then closes the scans", async () => {
    const { deps, order } = fakes(true);
    expect(await recoverAgent(deps)).toBe(true);
    expect(order).toEqual(["leftOpen", "idle", "load", "closeScans"]);
  });

  it("frees the scan slot only when it closed a scan", async () => {
    const { deps, order } = fakes(true, 1);
    await recoverAgent(deps);
    expect(order).toEqual(["leftOpen", "idle", "load", "closeScans", "stopScan"]);
  });

  it("closes no scan when the runtime failed to load", async () => {
    const { deps } = fakes(true, 1);
    deps.load.mockRejectedValueOnce(new Error("sem rede"));
    await expect(recoverAgent(deps)).rejects.toThrow("sem rede");
    expect(deps.closeScans).not.toHaveBeenCalled();
  });

  it("works on a real base: the interrupted run fails and its scan closes", async () => {
    const run = await agentRun();
    const scan = await startWmnRun({ db, actor: `agent:${run.id}` }, { username: "ana", info: INFO });
    const stopScan = vi.fn(async () => {});
    await recoverAgent({
      leftOpen: () => agentLeftOpen(db),
      idle: async () => {},
      load: () => failInterruptedRuns(user),
      closeScans: () => failAgentOrphanRuns(user),
      stopScan,
    });
    const [after] = await db.select<{ status: string }>("SELECT status FROM tool_run WHERE id = ?", [scan.id]);
    expect(after.status).toBe("failed");
    expect(stopScan).toHaveBeenCalledOnce();
    expect(await agentLeftOpen(db)).toBe(false);
  });
});
