import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import {
  cancelRun,
  createRun,
  createSession,
  DEFAULT_BUDGET,
  getToolCall,
  mustGetRun,
  startToolCall,
} from "./agent";
import {
  createApproval,
  decideApproval,
  getApproval,
  listRunApprovals,
  pendingApprovals,
  requestKey,
  wasRejected,
} from "./approvals";
import { ConflictError, newId, PermissionError, type Ctx } from "./core";
import { createInvestigation } from "./investigations";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

async function newRun(investigationId: string | null = null) {
  const session = await createSession(user, { investigationId, title: "Teste", provider: "anthropic", model: "m" });
  return createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
}

const agent = (runId: string): Ctx => ({ db, actor: `agent:${runId}` });

async function ask(runId: string, input: unknown = { id: "x", reason: "porque sim" }) {
  const toolCallId = newId();
  await startToolCall(agent(runId), { id: toolCallId, runId, step: 1, tool: "request_delete", permission: "destructive", input });
  return createApproval(agent(runId), {
    runId,
    toolCallId,
    tool: "request_delete",
    input,
    spec: { kind: "delete", title: "Excluir", why: "class", critical: true, diff: { before: "A", after: "lixeira" } },
    modelRationale: "  porque sim ",
  });
}

describe("a request", () => {
  it("waits, with the tool call that made it", async () => {
    const run = await newRun();
    const id = await ask(run.id);
    const approval = await getApproval(db, id);
    expect(approval).toMatchObject({
      run_id: run.id,
      kind: "delete",
      status: "pending",
      decided_by: null,
      payload: { tool: "request_delete", input: { id: "x" }, why: "class", critical: true, modelRationale: "porque sim" },
    });
    expect(await getToolCall(db, approval!.tool_call_id)).toMatchObject({ status: "awaiting_approval" });
  });

  it("shows in the queue of its investigation, oldest first", async () => {
    const investigation = await createInvestigation(user, { title: "Caso" });
    const inside = await newRun(investigation.id);
    const outside = await newRun();
    const ids = [await ask(inside.id), await ask(outside.id), await ask(inside.id)];
    expect((await pendingApprovals(db)).map((a) => a.id)).toEqual(ids);
    expect((await pendingApprovals(db, investigation.id)).map((a) => a.id)).toEqual([ids[0], ids[2]]);
  });
});

describe("a decision", () => {
  it("is only of a person, and is kept in the log", async () => {
    const run = await newRun();
    const id = await ask(run.id);
    await expect(decideApproval(agent(run.id), id, { status: "approved" })).rejects.toThrow(PermissionError);
    expect((await getApproval(db, id))?.status).toBe("pending");

    await decideApproval(user, id, { status: "approved", editedInput: { id: "y" }, note: " ok " });
    expect(await getApproval(db, id)).toMatchObject({
      status: "approved",
      decided_by: "user",
      decision_note: "ok",
      edited_payload: { id: "y" },
      payload: { input: { id: "x" } },
    });
    const audit = await db.select("SELECT actor, action FROM audit_log WHERE tbl = 'approval' AND row_id = ? ORDER BY id", [id]);
    expect(audit).toEqual([
      { actor: `agent:${run.id}`, action: "create" },
      { actor: "user", action: "review" },
    ]);
  });

  it("is final", async () => {
    const id = await ask((await newRun()).id);
    await decideApproval(user, id, { status: "rejected" });
    await expect(decideApproval(user, id, { status: "approved" })).rejects.toThrow(ConflictError);
    await expect(db.execute("UPDATE approval SET status = 'approved' WHERE id = ?", [id])).rejects.toThrow();
  });

  it("does not exist for what expired with its run", async () => {
    const run = await newRun();
    const id = await ask(run.id);
    await cancelRun(user, run.id);
    expect(await getApproval(db, id)).toMatchObject({ status: "expired", decided_by: null });
    await expect(decideApproval(user, id, { status: "approved" })).rejects.toThrow("já foi decidido ou expirou");
    expect(await pendingApprovals(db)).toEqual([]);
  });
});

describe("a decision made while the run is cancelled", () => {
  it("does not keep the run from being cancelled", async () => {
    const run = await newRun();
    const id = await ask(run.id);
    const batch = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
      await decideApproval(user, id, { status: "approved" });
      return batch(statements);
    });
    await cancelRun(user, run.id);
    expect((await mustGetRun(db, run.id)).status).toBe("cancelled");
    expect((await getApproval(db, id))?.status).toBe("approved");
    const log = await db.select("SELECT after FROM audit_log WHERE tbl = 'approval' AND after LIKE '%expired%'");
    expect(log).toEqual([]);
  });
});

describe("a rejected request", () => {
  it("is known again whatever the order of its fields or the reason given", async () => {
    const run = await newRun();
    await decideApproval(user, await ask(run.id, { targetType: "entity", id: "x", reason: "a" }), { status: "rejected" });
    const again = (input: unknown, runId = run.id) => wasRejected(db, runId, "request_delete", input);
    expect(await again({ id: " x ", targetType: "entity", reason: "outra" })).toBe(true);
    expect(await again({ id: "z", targetType: "entity", reason: "a" })).toBe(false);
    expect(await again({ id: "x", targetType: "entity" }, (await newRun()).id)).toBe(false);
    expect(await listRunApprovals(db, run.id)).toHaveLength(1);
  });

  it("is not confused with another tool", () => {
    expect(requestKey("request_delete", { id: "x" })).not.toBe(requestKey("request_restore", { id: "x" }));
  });
});
