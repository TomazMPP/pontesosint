import { describe, expect, it } from "vitest";
import { CANNOT_APPROVE, CANNOT_GO_ON } from "@/agent/closed-case";
import { calls, Harness, says } from "@/agent/testing";
import { closedCaseOfRun, mustGetRun } from "@/repo/agent";
import { createInvestigation, deleteInvestigation, updateInvestigation } from "@/repo/investigations";
import {
  approveBlock,
  conversation,
  goOnBlock,
  LOCAL_ONLY_REFUSED,
  loadSession,
  runControls,
  type Item,
} from "./session";

async function load(h: Harness, runId: string) {
  const run = await mustGetRun(h.db, runId);
  const data = await loadSession(h.db, run.session_id);
  if (!data) throw new Error("no session");
  return data;
}

const kinds = (items: Item[]) => items.map((i) => i.kind);

describe("conversation", () => {
  it("puts messages, calls and the end in order", async () => {
    const h = new Harness();
    const runId = await h.run({ prompt: "Veja a base" }, calls([["kb_search", { query: "ana", scope: "all" }]]), says("Pronto"));
    const items = conversation(await load(h, runId));
    expect(kinds(items)).toEqual(["user", "notice", "call", "text", "end"]);
    expect(items[0]).toMatchObject({ text: "Veja a base" });
    expect(items[2]).toMatchObject({ name: "kb_search", call: { status: "ok" }, approval: null });
    expect(items[3]).toMatchObject({ text: "Pronto" });
    expect(items[4]).toMatchObject({ run: { status: "completed" } });
  });

  it("shows the request next to the call that waits for it", async () => {
    const h = new Harness();
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza", reason: "conferir" }]]));
    const data = await load(h, runId);
    const items = conversation(data);
    expect(kinds(items)).toEqual(["user", "notice", "call"]);
    expect(items[2]).toMatchObject({ call: { status: "awaiting_approval" }, approval: { status: "pending" } });
    expect(data.last.status).toBe("waiting_approval");
  });

  it("keeps the runs of a session in order", async () => {
    const h = new Harness();
    const runId = await h.run({}, says("Um"));
    const { session } = await load(h, runId);
    h.provider.add(says("Dois"));
    const next = await h.runner.continueSession(session.id, "Continue");
    await h.runner.wait(next.runId);
    const data = await load(h, next.runId);
    expect(data.last.id).toBe(next.runId);
    expect(kinds(conversation(data))).toEqual(["user", "notice", "text", "end", "user", "notice", "text", "end"]);
  });

  it("is null for a session that does not exist", async () => {
    expect(await loadSession(new Harness().db, "nada")).toBeNull();
  });
});

describe("runControls", () => {
  it("follows the status of the run", async () => {
    const h = new Harness();
    const { last } = await load(h, await h.run({}, says("Pronto")));
    expect(runControls(last, [])).toEqual({ stop: false, resume: false, extend: false, send: true });
    expect(runControls({ ...last, status: "running" }, [])).toEqual({ stop: true, resume: false, extend: false, send: false });
    expect(runControls({ ...last, status: "failed" }, [])).toMatchObject({ resume: true, send: true });
    expect(runControls({ ...last, status: "limit_reached" }, [])).toMatchObject({ resume: false, extend: true });
    expect(runControls({ ...last, status: "cancelled" }, [])).toMatchObject({ resume: false, extend: false, send: true });
  });

  it("offers to go on only when nothing waits for a decision", async () => {
    const h = new Harness();
    const runId = await h.run({}, calls([["username_scan", { username: "ana_souza", reason: "conferir" }]]));
    const { last, approvals } = await load(h, runId);
    expect(runControls(last, approvals)).toEqual({ stop: true, resume: false, extend: false, send: false });
    const decided = approvals.map((a) => ({ ...a, status: "approved" as const }));
    expect(runControls(last, decided)).toMatchObject({ stop: true, resume: true });
  });
});

describe("goOnBlock", () => {
  it("holds the session back while its case is not open, with what the person can do", () => {
    expect(goOnBlock("closed", false)).toBe("A investigação desta sessão está encerrada. Reabra-a para continuar.");
    expect(goOnBlock("archived", false)).toBe(CANNOT_GO_ON.archived);
    expect(goOnBlock("deleted", false)).toBe("A investigação desta sessão foi excluída. Restaure-a para continuar.");
    expect(goOnBlock("missing", false)).toBe("A investigação desta sessão não existe mais.");
  });

  it("says the case before the provider, and lets an open case go on", () => {
    expect(goOnBlock("closed", true)).toBe(CANNOT_GO_ON.closed);
    expect(goOnBlock(null, true)).toBe(LOCAL_ONLY_REFUSED);
    expect(goOnBlock(null, false)).toBeNull();
    // Not read yet: the runner checks again.
    expect(goOnBlock(undefined, false)).toBeNull();
  });

  it("follows the case of the session as it changes", async () => {
    const h = new Harness();
    const inv = (await createInvestigation(h.user, { title: "Caso" })).id;
    const runId = await h.run({ investigationId: inv }, says("Pronto"));
    const block = async () => goOnBlock(await closedCaseOfRun(h.db, runId), false);
    expect(await block()).toBeNull();
    await updateInvestigation(h.user, inv, { status: "paused" });
    expect(await block()).toBeNull();
    await updateInvestigation(h.user, inv, { status: "closed" });
    expect(await block()).toBe(CANNOT_GO_ON.closed);
    await updateInvestigation(h.user, inv, { status: "active" });
    await deleteInvestigation(h.user, inv);
    expect(await block()).toBe(CANNOT_GO_ON.deleted);
    // A session of no investigation is never held back by one.
    expect(goOnBlock(await closedCaseOfRun(h.db, await h.run({}, says("Pronto"))), false)).toBeNull();
  });
});

describe("approveBlock", () => {
  it("says why a request of a case that is not open cannot be approved", () => {
    expect(approveBlock("closed")).toBe(
      "A investigação desta sessão está encerrada. Reabra-a para aprovar o pedido, ou rejeite-o.",
    );
    expect(approveBlock("archived")).toBe(CANNOT_APPROVE.archived);
    expect(approveBlock("deleted")).toBe(
      "A investigação desta sessão foi excluída. Restaure-a para aprovar o pedido, ou rejeite-o.",
    );
    expect(approveBlock("missing")).toBe("A investigação desta sessão não existe mais. Rejeite o pedido.");
    expect(approveBlock(null)).toBeNull();
    // Not read yet: the runner checks again.
    expect(approveBlock(undefined)).toBeNull();
  });

  it("holds Aprovar in the panel with the words the runner refuses with", async () => {
    const h = new Harness();
    const inv = (await createInvestigation(h.user, { title: "Caso" })).id;
    const runId = await h.run(
      { investigationId: inv },
      calls([["username_scan", { username: "ana_souza", reason: "conferir" }]]),
    );
    const block = async () => approveBlock(await closedCaseOfRun(h.db, runId));
    expect(await block()).toBeNull();
    await updateInvestigation(h.user, inv, { status: "closed" });
    const note = await block();
    expect(note).toBe(CANNOT_APPROVE.closed);
    const [approval] = (await load(h, runId)).approvals;
    await expect(h.runner.decide(approval.id, { status: "approved" })).rejects.toThrow(note ?? "");
  });
});
