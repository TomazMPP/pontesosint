import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { WmnEvent, WmnObservation, WmnSummary } from "@/lib/ipc";
import { createRun, createSession, DEFAULT_BUDGET } from "@/repo/agent";
import type { Ctx } from "@/repo/core";
import { getRun, listResults, listRuns, startWmnRun, type NewWmnRun } from "@/repo/tools";
import { createScanStore, type ScanEnd } from "./scan-store";

const INPUT: NewWmnRun = { username: "ana", info: { version: "0.1.0", datasetSha: "d".repeat(64) } };

const observation = (site: string, over: Partial<WmnObservation> = {}): WmnObservation => ({
  site,
  category: "social",
  url: `https://${site}.example/ana`,
  requestUrl: `https://${site}.example/ana`,
  method: "GET",
  outcome: "not_found",
  httpStatus: 404,
  detail: null,
  location: null,
  bodySha256: null,
  bodySize: null,
  bodyMime: null,
  bodyStored: false,
  isApi: false,
  collectedAt: "2026-12-02T10:00:30.000Z",
  elapsedMs: 80,
  ...over,
});

const summary = (over: Partial<WmnSummary> = {}): WmnSummary => ({
  manifestSha256: "a".repeat(64),
  manifestSize: 900,
  stats: { found: 1, not_found: 1 },
  startedAt: "2026-12-02T10:00:00.000Z",
  finishedAt: "2026-12-02T10:01:00.000Z",
  stopped: null,
  ...over,
});

const FOUND = observation("um", { outcome: "found", httpStatus: 200 });
const MISSING = observation("dois");

/** A scan whose end each test decides. */
function fakeIpc() {
  let emit: (event: WmnEvent) => void = () => {};
  let resolve: (s: WmnSummary) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  return {
    wmnScan: vi.fn((_runId: string, onEvent: (event: WmnEvent) => void) => {
      emit = onEvent;
      return new Promise<WmnSummary>((res, rej) => {
        resolve = res;
        reject = rej;
      });
    }),
    wmnCancel: vi.fn(async () => false),
    send: (...seen: WmnObservation[]) => seen.forEach((o) => emit({ type: "result", observation: o })),
    started: (total: number) => emit({ type: "started", total }),
    finish: (s: WmnSummary = summary()) => resolve(s),
    fail: (e: unknown) => reject(e),
  };
}

let db: MemoryDriver;
let ctx: Ctx;
let ipc: ReturnType<typeof fakeIpc>;
let ends: ScanEnd[];

beforeEach(() => {
  db = new MemoryDriver();
  ctx = { db, actor: "user" };
  ipc = fakeIpc();
  ends = [];
});

const open = (deliveryMs = 200) => createScanStore({ ctx, ipc, deliveryMs, onEnd: (end) => ends.push(end) });
const ended = () => vi.waitFor(() => expect(ends).toHaveLength(1));

describe("a scan", () => {
  it("shows progress, records what it found and leaves", async () => {
    const store = open();
    const run = await store.getState().start(INPUT);
    expect(ipc.wmnScan.mock.calls[0][0]).toBe(run.id);
    expect(store.getState().scan).toMatchObject({ runId: run.id, username: "ana", total: null, phase: "scanning" });

    ipc.started(2);
    ipc.send(FOUND, MISSING);
    expect(store.getState().scan).toMatchObject({ total: 2, observations: [FOUND, MISSING] });

    ipc.finish();
    await ended();
    expect(ends[0]).toEqual({ runId: run.id, ok: true, message: 'Busca por "ana" concluída: 1 encontrado, 0 incertos.' });
    expect(store.getState().scan).toBeNull();
    expect((await getRun(db, run.id))?.status).toBe("completed");
    expect(await listResults(db, run.id)).toHaveLength(2);
  });

  it("records the overrides that wmnInfo gave, whatever the end", async () => {
    const overridesSha = "f".repeat(64);
    const store = open();
    const done = await store.getState().start({ ...INPUT, info: { ...INPUT.info, overridesSha } });
    ipc.finish(summary({ stats: {} }));
    await ended();
    expect((await getRun(db, done.id))?.input.overridesSha).toBe(overridesSha);

    ends = [];
    const failed = await store.getState().start({ ...INPUT, info: { ...INPUT.info, overridesSha } });
    ipc.fail(new Error("sem rede"));
    await ended();
    expect(await getRun(db, failed.id)).toMatchObject({ status: "failed", input: { overridesSha } });
  });

  it("waits for answers that come after the end of the command", async () => {
    const store = open();
    const run = await store.getState().start(INPUT);
    ipc.send(FOUND);
    ipc.finish();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(store.getState().scan?.phase).toBe("scanning");
    ipc.send(MISSING);
    await ended();
    expect(ends[0].ok).toBe(true);
    expect(await listResults(db, run.id)).toHaveLength(2);
  });

  it("does not record half of the answers", async () => {
    const store = open(50);
    const run = await store.getState().start(INPUT);
    ipc.send(FOUND);
    ipc.finish();
    await ended();
    expect(ends[0]).toMatchObject({ ok: false, message: expect.stringContaining("não recebeu a resposta") });
    expect((await getRun(db, run.id))?.status).toBe("failed");
    expect(await listResults(db, run.id)).toEqual([]);
  });

  it("closes the run with the reason when Rust refuses", async () => {
    const store = open();
    const run = await store.getState().start(INPUT);
    ipc.fail("Disponível apenas no app desktop.");
    await ended();
    expect(ends[0]).toEqual({ runId: run.id, ok: false, message: "Disponível apenas no app desktop." });
    expect(await getRun(db, run.id)).toMatchObject({ status: "failed", error: "Disponível apenas no app desktop." });
    expect(store.getState().scan).toBeNull();
  });

  it("still ends when the run cannot be closed", async () => {
    const store = open();
    await store.getState().start(INPUT);
    vi.spyOn(db, "batch").mockRejectedValue(new Error("disco cheio"));
    ipc.send(FOUND, MISSING);
    ipc.finish();
    await ended();
    expect(ends[0]).toMatchObject({ ok: false, message: "disco cheio" });
    expect(store.getState().scan).toBeNull();
  });

  it("is one at a time", async () => {
    const store = open();
    const [first, second] = await Promise.allSettled([store.getState().start(INPUT), store.getState().start(INPUT)]);
    expect([first.status, second.status]).toEqual(["fulfilled", "rejected"]);
    expect(await listRuns(db)).toHaveLength(1);

    ipc.send(FOUND, MISSING);
    ipc.finish();
    await ended();
    await expect(store.getState().start(INPUT)).resolves.toMatchObject({ status: "running" });
  });

  it("opens nothing with a bad name, and lets the person try again", async () => {
    const store = open();
    await expect(store.getState().start({ ...INPUT, username: "a/b" })).rejects.toThrow();
    expect(store.getState().scan).toBeNull();
    expect(ipc.wmnScan).not.toHaveBeenCalled();
    await expect(store.getState().start(INPUT)).resolves.toBeTruthy();
  });
});

describe("cancelling", () => {
  it("waits for Rust to stop and records what had come", async () => {
    const store = open();
    const run = await store.getState().start(INPUT);
    ipc.wmnCancel.mockResolvedValueOnce(true);
    await store.getState().cancel();
    expect(store.getState().scan).toMatchObject({ cancelling: true });

    const skipped = observation("dois", { outcome: "skipped", httpStatus: null, detail: "cancelled" });
    ipc.send(FOUND, skipped);
    ipc.finish(summary({ stats: { found: 1, skipped: 1 }, stopped: "cancelled" }));
    await ended();
    expect((await getRun(db, run.id))?.status).toBe("cancelled");
    expect(ends[0].message).toContain("cancelada");
  });

  it("goes back when there was nothing to stop or it failed", async () => {
    const store = open();
    await store.getState().start(INPUT);
    ipc.wmnCancel.mockResolvedValueOnce(false);
    await store.getState().cancel();
    expect(store.getState().scan?.cancelling).toBe(false);

    ipc.wmnCancel.mockRejectedValueOnce(new Error("sem resposta"));
    await expect(store.getState().cancel()).rejects.toThrow("sem resposta");
    expect(store.getState().scan?.cancelling).toBe(false);
  });

  it("does nothing without a scan", async () => {
    await open().getState().cancel();
    expect(ipc.wmnCancel).not.toHaveBeenCalled();
  });
});

describe("recovery", () => {
  it("stops the scan of a reloaded window and closes its run, once", async () => {
    const left = await startWmnRun(ctx, INPUT);
    const store = open();
    await Promise.all([store.getState().recover(), store.getState().recover()]);
    expect(ipc.wmnCancel).toHaveBeenCalledTimes(1);
    expect((await getRun(db, left.id))?.status).toBe("failed");
  });

  it("works outside the app, where there is nothing to stop", async () => {
    const left = await startWmnRun(ctx, INPUT);
    ipc.wmnCancel.mockRejectedValueOnce(new Error("Disponível apenas no app desktop."));
    await open().getState().recover();
    expect((await getRun(db, left.id))?.status).toBe("failed");
  });

  it("runs before the first scan and never touches it", async () => {
    const left = await startWmnRun(ctx, INPUT);
    const store = open();
    const run = await store.getState().start(INPUT);
    await store.getState().recover();
    expect((await getRun(db, left.id))?.status).toBe("failed");
    expect((await getRun(db, run.id))?.status).toBe("running");
  });

  it("leaves the scan of an agent run in progress alone", async () => {
    const session = await createSession(ctx, { investigationId: null, title: "Teste", provider: "anthropic", model: "m" });
    const agentRun = await createRun(ctx, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
    const driven = await startWmnRun({ db, actor: `agent:${agentRun.id}` }, INPUT);
    const left = await startWmnRun(ctx, INPUT);
    await open().getState().recover();
    expect(ipc.wmnCancel).not.toHaveBeenCalled();
    expect((await getRun(db, driven.id))?.status).toBe("running");
    expect((await getRun(db, left.id))?.status).toBe("failed");
  });

  it("can be tried again after a failure", async () => {
    const left = await startWmnRun(ctx, INPUT);
    const store = open();
    vi.spyOn(db, "select").mockRejectedValueOnce(new Error("banco ocupado"));
    await expect(store.getState().recover()).rejects.toThrow("banco ocupado");
    await store.getState().recover();
    expect((await getRun(db, left.id))?.status).toBe("failed");
  });
});
