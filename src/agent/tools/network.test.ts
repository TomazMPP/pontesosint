import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ipc, type WmnInfo, type WmnSummary } from "@/lib/ipc";
import { listToolCalls } from "@/repo/agent";
import { listRunApprovals } from "@/repo/approvals";
import { getRun } from "@/repo/tools";
import { calls, Harness, says } from "../testing";

let h: Harness;

beforeEach(() => {
  h = new Harness();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const INFO = { version: "1", datasetSha: "a", overridesSha: "b" } as WmnInfo;
const SUMMARY: WmnSummary = {
  manifestSha256: "a".repeat(64),
  manifestSize: 10,
  stats: {},
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  stopped: null,
};

test("a scan the agent asked for names the tool call that asked", async () => {
  vi.spyOn(ipc, "wmnInfo").mockResolvedValue(INFO);
  const wmnScan = vi.spyOn(ipc, "wmnScan").mockResolvedValue(SUMMARY);
  const runId = await h.run({}, calls([["username_scan", { username: "ana_souza" }]]));
  const [approval] = await listRunApprovals(h.db, runId);
  h.provider.add(says("Pronto."));
  await h.runner.decide(approval.id, { status: "approved" });
  await h.runner.wait(runId);

  expect(wmnScan).toHaveBeenCalledOnce();
  const [scanRunId, , toolCallId] = wmnScan.mock.calls[0];
  const [call] = await listToolCalls(h.db, runId);
  expect(call.tool).toBe("username_scan");
  expect(toolCallId).toBe(call.id);
  // Rust finds the agent run in the scan's own record, written by our code.
  expect((await getRun(h.db, scanRunId))?.initiated_by).toBe(`agent:${runId}`);
});
