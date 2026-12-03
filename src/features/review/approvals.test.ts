import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { createRun, createSession, DEFAULT_BUDGET, startToolCall } from "@/repo/agent";
import { createApproval, decideApproval, type Approval } from "@/repo/approvals";
import { newId, type Ctx } from "@/repo/core";
import { createInvestigation } from "@/repo/investigations";
import { approvalCount, groupBySession, leftText, listApprovalQueue } from "./approvals";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

async function newRun(sessionId: string) {
  return createRun(user, { sessionId, task: "username_search", budget: DEFAULT_BUDGET });
}

async function ask(runId: string, title = "Excluir") {
  const agent: Ctx = { db, actor: `agent:${runId}` };
  const toolCallId = newId();
  const input = { id: newId(), reason: "porque sim" };
  await startToolCall(agent, { id: toolCallId, runId, step: 1, tool: "request_delete", permission: "destructive", input });
  return createApproval(agent, {
    runId,
    toolCallId,
    tool: "request_delete",
    input,
    spec: { kind: "delete", title, why: "class", critical: true },
  });
}

describe("the approvals queue", () => {
  it("groups the waiting requests by session, oldest first, with where each session lives", async () => {
    const inv = await createInvestigation(user, { title: "Caso Ana" });
    const loose = await createSession(user, { investigationId: null, title: "Solta", provider: "anthropic", model: "m" });
    const inCase = await createSession(user, { investigationId: inv.id, title: "No caso", provider: "anthropic", model: "m" });
    const first = await newRun(loose.id);
    const second = await newRun(inCase.id);
    const a = await ask(first.id, "A");
    const b = await ask(second.id, "B");
    const c = await ask(first.id, "C");
    const decided = await ask(second.id, "D");
    await decideApproval(user, decided, { status: "rejected" });

    const groups = await listApprovalQueue(db);
    expect(groups.map((g) => [g.sessionTitle, g.investigationId, g.investigationTitle])).toEqual([
      ["Solta", null, null],
      ["No caso", inv.id, "Caso Ana"],
    ]);
    expect(groups.map((g) => g.approvals.map((x) => x.id))).toEqual([[a, c], [b]]);
    expect(groups.map((g) => g.sessionId)).toEqual([loose.id, inCase.id]);
    expect(approvalCount(groups)).toBe(3);
  });

  it("is empty with nothing waiting", async () => {
    expect(await listApprovalQueue(db)).toEqual([]);
    expect(approvalCount([])).toBe(0);
    expect(approvalCount(undefined)).toBeUndefined();
  });

  it("leaves out a request whose run it cannot place", () => {
    const approval = { id: "a1", run_id: "gone" } as Approval;
    expect(groupBySession([approval], [])).toEqual([]);
  });

  it("names a missing investigation instead of hiding the session", () => {
    const approval = { id: "a1", run_id: "r1" } as Approval;
    const place = { run_id: "r1", session_id: "s1", session_title: "S", investigation_id: "i1", investigation_title: null };
    expect(groupBySession([approval], [place])[0].investigationTitle).toBe("Investigação não encontrada");
  });
});

describe("what is said when a request leaves", () => {
  it("follows the decision", () => {
    expect(leftText("approved")).toBe("Pedido aprovado.");
    expect(leftText("rejected")).toBe("Pedido rejeitado.");
    expect(leftText("expired")).toBe("O pedido expirou: a execução foi parada.");
    expect(leftText(undefined)).toBe("O pedido saiu da fila.");
  });
});
