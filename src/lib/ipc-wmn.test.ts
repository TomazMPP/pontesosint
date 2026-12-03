import { beforeEach, expect, test, vi } from "vitest";
import type { WmnSummary } from "./ipc";

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: tauri.invoke,
  Channel: class {},
}));

import { ipc } from "./ipc";

const SUMMARY: WmnSummary = {
  manifestSha256: "a".repeat(64),
  manifestSize: 10,
  stats: {},
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  stopped: null,
};

beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.invoke.mockResolvedValue(SUMMARY);
});

test("a scan of the agent names its tool call, one from Ferramentas names none", async () => {
  await ipc.wmnScan("agent-scan", () => {}, "call");
  await ipc.wmnScan("person-scan", () => {});
  expect(tauri.invoke.mock.calls.map(([command, args]) => [command, args.runId, args.toolCallId])).toEqual([
    ["wmn_scan", "agent-scan", "call"],
    ["wmn_scan", "person-scan", null],
  ]);
});
