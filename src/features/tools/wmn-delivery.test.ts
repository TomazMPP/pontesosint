import { afterEach, expect, test, vi } from "vitest";
import type { WmnEvent, WmnObservation, WmnSummary } from "@/lib/ipc";

// The desktop app, where the command can answer before its last channel
// messages arrive: the two travel by different paths.
const bridge = vi.hoisted(() => ({
  deliver: (_message: unknown) => {},
  answer: (_summary: unknown) => {},
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: () =>
    new Promise((resolve) => {
      bridge.answer = resolve;
    }),
  Channel: class {
    constructor(onmessage: (message: unknown) => void) {
      bridge.deliver = onmessage;
    }
  },
}));

import { ipc } from "@/lib/ipc";

const result = (site: string): WmnEvent => ({ type: "result", observation: { site, outcome: "not_found" } as WmnObservation });

const summary: WmnSummary = {
  manifestSha256: "a".repeat(64),
  manifestSize: 10,
  stats: { found: 1, not_found: 2 },
  startedAt: "2026-12-02T10:00:00Z",
  finishedAt: "2026-12-02T10:01:00Z",
  stopped: null,
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

test("a scan ends only once every site it counts has been heard", async () => {
  const seen: WmnEvent[] = [];
  let ended = false;
  const scan = ipc.wmnScan("run", (event) => seen.push(event)).then((s) => {
    ended = true;
    return s;
  });
  bridge.deliver({ type: "started", total: 3 });
  bridge.deliver(result("a"));
  bridge.answer(summary);
  await settle();
  expect(ended).toBe(false);

  bridge.deliver(result("b"));
  await settle();
  expect(ended).toBe(false);

  bridge.deliver(result("c"));
  await expect(scan).resolves.toBe(summary);
  expect(seen.map((e) => (e.type === "result" ? e.observation.site : e.type))).toEqual(["started", "a", "b", "c"]);
});

test("a scan whose results all came first ends with its answer", async () => {
  const scan = ipc.wmnScan("run", () => {});
  for (const site of ["a", "b", "c"]) bridge.deliver(result(site));
  bridge.answer(summary);
  await expect(scan).resolves.toBe(summary);
});

test("a scan that never hears from every site fails instead of ending short", async () => {
  vi.useFakeTimers();
  const scan = expect(ipc.wmnScan("run", () => {})).rejects.toThrow(
    "A busca terminou, mas o app não recebeu a resposta de todos os sites.",
  );
  bridge.deliver(result("a"));
  bridge.answer(summary);
  await vi.advanceTimersByTimeAsync(10_000);
  await scan;
});
