import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { closedCaseOfRun, createRun, createSession, DEFAULT_BUDGET, startToolCall } from "@/repo/agent";
import { createApproval, decideApproval, type Approval, type ApprovalStatus } from "@/repo/approvals";
import { newId, type Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { createInvestigation, deleteInvestigation, updateInvestigation } from "@/repo/investigations";
import {
  announcer,
  approvalCount,
  closedNote,
  focusLeft,
  groupBySession,
  leftText,
  listApprovalQueue,
  pendingApprovalCount,
  reviewBadgeCount,
} from "./approvals";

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
    const place = {
      run_id: "r1",
      session_id: "s1",
      session_title: "S",
      investigation_id: "i1",
      investigation_title: null,
      investigation_status: null,
      investigation_deleted_at: null,
    };
    const [group] = groupBySession([approval], [place]);
    expect(group.investigationTitle).toBe("Investigação não encontrada");
    expect(group.closedNote).toBe("Investigação não encontrada: rejeite o pedido aqui.");
  });

  it("does not offer the panel for a session of a case that is not open", async () => {
    const open = await createInvestigation(user, { title: "Aberta" });
    const paused = await createInvestigation(user, { title: "Pausada" });
    const closed = await createInvestigation(user, { title: "Encerrada" });
    const archived = await createInvestigation(user, { title: "Arquivada" });
    const deleted = await createInvestigation(user, { title: "Excluída" });
    const cases = [open, paused, closed, archived, deleted, null];
    for (const inv of cases) {
      const session = await createSession(user, {
        investigationId: inv?.id ?? null,
        title: inv?.title ?? "Solta",
        provider: "anthropic",
        model: "m",
      });
      await ask((await newRun(session.id)).id);
    }
    await updateInvestigation(user, paused.id, { status: "paused" });
    await updateInvestigation(user, closed.id, { status: "closed" });
    await updateInvestigation(user, archived.id, { status: "archived" });
    await deleteInvestigation(user, deleted.id);

    const groups = await listApprovalQueue(db);
    expect(groups.map((g) => [g.sessionTitle, g.closedNote])).toEqual([
      ["Aberta", null],
      ["Pausada", null],
      ["Encerrada", "Investigação encerrada: reabra-a para aprovar, ou rejeite o pedido aqui."],
      ["Arquivada", "Investigação arquivada: reabra-a para aprovar, ou rejeite o pedido aqui."],
      ["Excluída", "Investigação excluída: restaure-a para aprovar, ou rejeite o pedido aqui."],
      ["Solta", null],
    ]);
  });

  it("has a note exactly where the runtime refuses to approve", async () => {
    const statuses = ["active", "paused", "closed", "archived"] as const;
    for (const status of statuses) {
      const inv = await createInvestigation(user, { title: status });
      const session = await createSession(user, { investigationId: inv.id, title: status, provider: "anthropic", model: "m" });
      await ask((await newRun(session.id)).id);
      await updateInvestigation(user, inv.id, { status });
    }
    const deleted = await createInvestigation(user, { title: "deleted" });
    const session = await createSession(user, { investigationId: deleted.id, title: "deleted", provider: "anthropic", model: "m" });
    await ask((await newRun(session.id)).id);
    await deleteInvestigation(user, deleted.id);

    const groups = await listApprovalQueue(db);
    expect(groups).toHaveLength(5);
    for (const group of groups) {
      const refused = await closedCaseOfRun(db, group.approvals[0].run_id);
      expect([group.sessionTitle, group.closedNote !== null]).toEqual([group.sessionTitle, refused !== null]);
    }
  });

  it("says a deleted case is deleted whatever its status", () => {
    const place = { investigation_id: "i1", investigation_status: "active" as const, investigation_deleted_at: "2026-01-01" };
    expect(closedNote(place)).toBe("Investigação excluída: restaure-a para aprovar, ou rejeite o pedido aqui.");
  });
});

describe("the sidebar badge of the review", () => {
  it("counts the requests the approvals tab lists, closed cases included", async () => {
    const open = await createInvestigation(user, { title: "Aberta" });
    const closed = await createInvestigation(user, { title: "Encerrada" });
    const loose = await createSession(user, { investigationId: null, title: "Solta", provider: "anthropic", model: "m" });
    const inOpen = await createSession(user, { investigationId: open.id, title: "Aberta", provider: "anthropic", model: "m" });
    const inClosed = await createSession(user, { investigationId: closed.id, title: "Encerrada", provider: "anthropic", model: "m" });
    await ask((await newRun(loose.id)).id);
    const run = await newRun(inOpen.id);
    await ask(run.id);
    await ask((await newRun(inClosed.id)).id);
    const decided = await ask(run.id);
    await decideApproval(user, decided, { status: "approved" });
    await updateInvestigation(user, closed.id, { status: "closed" });

    expect(await pendingApprovalCount(db)).toBe(3);
    expect(await pendingApprovalCount(db)).toBe(approvalCount(await listApprovalQueue(db)));
  });

  it("adds the requests of the agent to the proposals that wait", async () => {
    expect(await reviewBadgeCount(db)).toBe(0);
    const session = await createSession(user, { investigationId: null, title: "Solta", provider: "anthropic", model: "m" });
    const run = await newRun(session.id);
    await createEntity({ db, actor: `agent:${run.id}` }, { type: "person", label: "Ana" });
    expect(await reviewBadgeCount(db)).toBe(1);
    await ask(run.id);
    await ask(run.id);
    expect(await reviewBadgeCount(db)).toBe(3);
  });
});

describe("what is said when a request leaves", () => {
  it("follows the decision", () => {
    expect(leftText("approved")).toBe("Pedido aprovado.");
    expect(leftText("rejected")).toBe("Pedido rejeitado.");
    expect(leftText("expired")).toBe("O pedido expirou: a execução foi parada.");
    expect(leftText(undefined)).toBe("O pedido saiu da fila.");
  });

  it("clears the line first, so the same words twice are said twice", async () => {
    const said: string[] = [];
    const say = announcer((text) => said.push(text));
    say(Promise.resolve("approved"));
    await Promise.resolve();
    say(Promise.resolve("approved"));
    await Promise.resolve();
    expect(said).toEqual(["", "Pedido aprovado.", "", "Pedido aprovado."]);
  });

  it("says only the latest request when two answers cross", async () => {
    const said: string[] = [];
    const say = announcer((text) => said.push(text));
    let first: (status: ApprovalStatus) => void = () => {};
    say(new Promise((resolve) => (first = resolve)));
    say(Promise.resolve("rejected"));
    await Promise.resolve();
    first("approved");
    await Promise.resolve();
    expect(said).toEqual(["", "", "Pedido rejeitado."]);
  });

  it("says the request left when its status cannot be read", async () => {
    const said: string[] = [];
    announcer((text) => said.push(text))(Promise.reject(new Error("db")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(said).toEqual(["", "O pedido saiu da fila."]);
  });
});

describe("where the focus went", () => {
  const inside = {} as Node;
  const elsewhere = {} as Node;
  const list = { contains: (other: Node | null) => other === inside };

  it("left the list when something outside took it, as the agent panel", () => {
    expect(focusLeft(list, elsewhere)).toBe(true);
  });

  it("stayed when it moved within the list or fell to nothing", () => {
    // Nothing takes it when a decided card leaves or a native dialog opens.
    expect(focusLeft(list, inside)).toBe(false);
    expect(focusLeft(list, null)).toBe(false);
  });
});
