import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type SearchResults } from "@/lib/ipc";
import { listRuns, listSessions, listToolCalls, mustGetRun } from "@/repo/agent";
import {
  createInvestigation,
  deleteInvestigation,
  restoreInvestigation,
  updateInvestigation,
} from "@/repo/investigations";
import { CANNOT_GO_ON, CANNOT_START, NOTHING_DONE, RUN_STOPPED } from "./closed-case";
import { calls, Harness, says, type Turn } from "./testing";

let h: Harness;
let caseId: string;

beforeEach(async () => {
  h = new Harness();
  caseId = (await createInvestigation(h.user, { title: "Caso" })).id;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const PROPOSE: [string, unknown] = ["propose_entity", { type: "person", label: "Bia Lima" }];
const inCase = (...turns: Turn[]) => h.run({ investigationId: caseId }, ...turns);
const entities = () => h.db.select<{ label: string }>("SELECT label FROM entity");
const close = () => updateInvestigation(h.user, caseId, { status: "closed" });
const reopen = () => updateInvestigation(h.user, caseId, { status: "active" });

/** The case changes while the model writes its answer. */
const meanwhile =
  (change: () => Promise<void>, turn: Turn): Turn =>
  async (req, onEvent) => {
    await change();
    return turn(req, onEvent);
  };

const NO_RESULTS: SearchResults = {
  outcome: "ok",
  detail: null,
  provider: "tavily",
  query: "ana_souza",
  httpStatus: 200,
  results: [],
  collectedAt: "2026-12-02T10:00:00.000Z",
  egressId: "e1",
};

describe("a run whose case closes", () => {
  it("stops before the calls of the answer run, and asks the model nothing more", async () => {
    const runId = await inCase(meanwhile(close, calls([PROPOSE])));
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "failed", error: RUN_STOPPED.closed });
    expect(await listToolCalls(h.db, runId)).toEqual([]);
    expect(await entities()).toEqual([]);
    expect(h.provider.requests).toHaveLength(1);
  });

  it("says how the case closed", async () => {
    const archive = () => updateInvestigation(h.user, caseId, { status: "archived" });
    const archived = await inCase(meanwhile(archive, calls([PROPOSE])));
    expect((await mustGetRun(h.db, archived)).error).toBe(RUN_STOPPED.archived);
    await reopen();
    const deleted = await inCase(meanwhile(() => deleteInvestigation(h.user, caseId), calls([PROPOSE])));
    expect((await mustGetRun(h.db, deleted)).error).toBe(RUN_STOPPED.deleted);
  });

  it("refuses what is left of the batch and stops before the next answer", async () => {
    vi.spyOn(ipc, "webSearch").mockImplementation(async () => {
      await close();
      return NO_RESULTS;
    });
    const runId = await inCase(calls([["web_search", { query: "ana_souza" }], PROPOSE]), says("Não deve ser pedido."));
    expect((await listToolCalls(h.db, runId)).map((c) => [c.tool, c.status])).toEqual([
      ["web_search", "ok"],
      ["propose_entity", "error"],
    ]);
    expect((await h.results(runId))[1]).toMatchObject({ isError: true, content: NOTHING_DONE });
    expect(await entities()).toEqual([]);
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "failed", error: RUN_STOPPED.closed });
    expect(h.provider.requests).toHaveLength(1);
  });

  it("is not resumed until the case is reopened, then does what was asked", async () => {
    const runId = await inCase(meanwhile(close, calls([PROPOSE])));
    await expect(h.runner.resume(runId)).rejects.toThrow(CANNOT_GO_ON.closed);
    expect(h.runner.isActive(runId)).toBe(false);
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "failed", error: RUN_STOPPED.closed });

    await reopen();
    h.provider.add(says("Pronto."));
    await h.runner.resume(runId);
    await h.runner.wait(runId);
    expect(await mustGetRun(h.db, runId)).toMatchObject({ status: "completed", error: null });
    expect(await entities()).toEqual([{ label: "Bia Lima" }]);
    expect((await h.results(runId))[0]).toMatchObject({ isError: false });
    expect(h.provider.requests).toHaveLength(2);
  });
});

describe("a session whose case is not open", () => {
  it("does not start, and says why", async () => {
    const start = () => h.runner.start({ investigationId: caseId, task: "username_search", prompt: "Pesquise" });
    await close();
    await expect(start()).rejects.toThrow(CANNOT_START.closed);
    await updateInvestigation(h.user, caseId, { status: "archived" });
    await expect(start()).rejects.toThrow(CANNOT_START.archived);
    await reopen();
    await deleteInvestigation(h.user, caseId);
    await expect(start()).rejects.toThrow(CANNOT_START.deleted);
    expect(await listSessions(h.db, caseId)).toEqual([]);
    expect(h.provider.requests).toEqual([]);

    await restoreInvestigation(h.user, caseId);
    const runId = await inCase(says("Pronto."));
    expect((await mustGetRun(h.db, runId)).status).toBe("completed");
  });

  it("takes no new message until the case is restored", async () => {
    const runId = await inCase(says("Pronto."));
    const sessionId = (await mustGetRun(h.db, runId)).session_id;
    await deleteInvestigation(h.user, caseId);
    await expect(h.runner.continueSession(sessionId, "Mais")).rejects.toThrow(CANNOT_GO_ON.deleted);
    expect(await listRuns(h.db, sessionId)).toHaveLength(1);

    await restoreInvestigation(h.user, caseId);
    h.provider.add(says("Mais."));
    const next = await h.runner.continueSession(sessionId, "Mais");
    await h.runner.wait(next.runId);
    expect((await mustGetRun(h.db, next.runId)).status).toBe("completed");
  });

  it("does not hold back a session with no case", async () => {
    const runId = await h.run({}, calls([PROPOSE]), says("Pronto."));
    expect((await mustGetRun(h.db, runId)).status).toBe("completed");
    expect(await entities()).toEqual([{ label: "Bia Lima" }]);
  });
});
