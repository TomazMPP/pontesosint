import { beforeEach, describe, expect, it, vi } from "vitest";
import { textMessage, type Message } from "@/agent/types";
import { isOpenInvestigation } from "@/domain/model";
import { MemoryDriver } from "@/lib/db/testing";
import {
  appendMessage,
  cancelRun,
  closedCaseOfRun,
  closeRun,
  createRun,
  createSession,
  DEFAULT_BUDGET,
  failInterruptedRuns,
  finishToolCall,
  getSession,
  getToolCall,
  listEgress,
  listMessages,
  listRuns,
  listSessions,
  mustGetRun,
  reopenRun,
  setPlan,
  startToolCall,
  taintRun,
  targetOfSession,
  type AgentSession,
} from "./agent";
import { createCanvas } from "./canvas";
import {
  commit,
  ConflictError,
  humanizeDbError,
  insertStmt,
  newId,
  NotFoundError,
  PermissionError,
  updateStmt,
  type Ctx,
} from "./core";
import { createInvestigation, deleteInvestigation, getInvestigation, updateInvestigation } from "./investigations";
import { createReport, deleteReport } from "./reports";

let db: MemoryDriver;
let user: Ctx;
let session: AgentSession;
const machine = (): Ctx => ({ db, actor: "agent:run" });

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  session = await createSession(user, { investigationId: null, title: " Pesquisa ", provider: "anthropic", model: "m" });
});

const newRun = () => createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
const statusOf = async (id: string) => (await mustGetRun(db, id)).status;

async function newCall(runId: string) {
  const id = newId();
  await startToolCall(machine(), { id, runId, step: 1, tool: "kb_search", permission: "read", input: { query: "a" } });
  return id;
}

describe("sessions", () => {
  it("are started by a person and listed by scope", async () => {
    await expect(createSession(machine(), { ...session, investigationId: null })).rejects.toThrow(PermissionError);
    expect(session.title).toBe("Pesquisa");
    expect(await listSessions(db, null)).toEqual([{ ...session, run_status: null, run_error: null }]);
    const run = await newRun();
    expect(await listSessions(db, null)).toMatchObject([{ id: session.id, run_status: "running", run_error: null }]);
    await closeRun(machine(), run.id, "failed", "Sem rede.");
    expect(await listSessions(db, null)).toMatchObject([{ run_status: "failed", run_error: "Sem rede." }]);
    expect(await listSessions(db, "outra")).toEqual([]);
  });

  it("keep messages in order, as they were sent", async () => {
    const run = await newRun();
    const answer: Message = { role: "assistant", content: [{ type: "text", text: "Olá" }] };
    const messages = [textMessage("user", "Oi"), answer, textMessage("system", "Aviso.")];
    for (const message of messages) await appendMessage(user, run, message);
    const stored = await listMessages(db, session.id);
    expect(stored.map((s) => s.seq)).toEqual([1, 2, 3]);
    expect(stored.map((s) => s.message)).toEqual(messages);
    expect(stored.every((s) => s.runId === run.id)).toBe(true);
  });

  it("keep the canvas and the draft report the person picked, of their investigation only", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const other = await createInvestigation(user, { title: "Outro" });
    const canvas = await createCanvas(user, inv.id, "Mapa");
    const foreign = await createCanvas(user, other.id, "Mapa");
    const report = await createReport(user, { investigationId: inv.id, title: "Perfil" });
    const base = { investigationId: inv.id, title: "Organizar", provider: "anthropic" as const, model: "m" };

    const picked = await createSession(user, { ...base, target: { canvasId: canvas.id, reportId: report.id } });
    expect(picked).toMatchObject({ canvas_id: canvas.id, report_id: report.id });
    expect(targetOfSession(picked)).toEqual({ canvasId: canvas.id, reportId: report.id });
    expect(await getSession(db, picked.id)).toEqual(picked);
    expect(targetOfSession(session)).toEqual({});
    expect(session).toMatchObject({ canvas_id: null, report_id: null });
    expect(await db.select("SELECT key FROM setting", [])).toEqual([]);

    // Fixed once the session starts, whoever writes.
    const second = await createCanvas(user, inv.id, "Outro");
    const move = commit(user, [updateStmt("agent_session", { id: picked.id }, { canvas_id: second.id })], ["agent_session"]);
    await expect(move).rejects.toThrow("O canvas e o relatório de uma sessão não mudam depois que ela começa.");
    const drop = commit(user, [updateStmt("agent_session", { id: picked.id }, { report_id: null })], ["agent_session"]);
    await expect(drop).rejects.toBeInstanceOf(PermissionError);
    const later = commit(user, [updateStmt("agent_session", { id: session.id }, { canvas_id: second.id })], ["agent_session"]);
    await expect(later).rejects.toBeInstanceOf(PermissionError);
    await commit(user, [updateStmt("agent_session", { id: picked.id }, { title: "Outro nome" })], ["agent_session"]);

    await expect(createSession(user, { ...base, target: { canvasId: foreign.id } })).rejects.toThrow(
      "não é desta investigação",
    );
    await expect(createSession(user, { ...base, investigationId: null, target: { canvasId: canvas.id } })).rejects.toThrow(
      "pede uma investigação",
    );
    await deleteReport(user, report.id);
    await expect(createSession(user, { ...base, target: { reportId: report.id } })).rejects.toThrow("rascunho");
  });
});

describe("runs", () => {
  it("are started, continued and cancelled by a person only", async () => {
    const run = await newRun();
    await expect(createRun(machine(), { sessionId: session.id, task: "x", budget: DEFAULT_BUDGET })).rejects.toThrow(
      PermissionError,
    );
    await expect(cancelRun(machine(), run.id)).rejects.toThrow(PermissionError);
    await closeRun(machine(), run.id, "limit_reached", "Limite de passos.");
    await expect(reopenRun(machine(), run.id)).rejects.toThrow(PermissionError);
    expect(await statusOf(run.id)).toBe("limit_reached");
  });

  it("go one at a time in a session", async () => {
    const first = await newRun();
    await expect(newRun()).rejects.toThrow(ConflictError);
    await closeRun(machine(), first.id, "completed");
    const second = await newRun();
    expect(second.status).toBe("running");
    await expect(reopenRun(user, first.id)).rejects.toThrow("não pode ser retomada");
  });

  it("go on with a new budget, unless the session moved on", async () => {
    const run = await newRun();
    await closeRun(machine(), run.id, "limit_reached", "Limite de passos.");
    const reopened = await reopenRun(user, run.id, { ...DEFAULT_BUDGET, steps: 50 });
    expect(reopened).toMatchObject({ status: "running", error: null, finished_at: null, budget: { steps: 50 } });
    await closeRun(machine(), run.id, "failed", "x");
    await newRun();
    await expect(reopenRun(user, run.id)).rejects.toThrow("A sessão já seguiu com outra execução");
  });

  it("stay as they ended", async () => {
    const run = await newRun();
    await cancelRun(user, run.id);
    await closeRun(machine(), run.id, "completed");
    expect(await statusOf(run.id)).toBe("cancelled");
    await expect(reopenRun(user, run.id)).rejects.toThrow(ConflictError);
  });

  it("stay cancelled when somebody was reopening them", async () => {
    const run = await newRun();
    await closeRun(machine(), run.id, "waiting_approval");
    const batch = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
      await cancelRun(user, run.id);
      return batch(statements);
    });
    await expect(reopenRun(user, run.id)).rejects.toThrow(ConflictError);
    expect(await statusOf(run.id)).toBe("cancelled");
  });

  it("start one at a time, even when two are asked for together", async () => {
    const started = await Promise.allSettled([newRun(), newRun()]);
    expect(started.map((s) => s.status)).toEqual(["fulfilled", "rejected"]);
    expect(await listRuns(db, session.id)).toHaveLength(1);
  });

  it("inherit the taint of their session", async () => {
    const run = await newRun();
    expect(run.tainted).toBe(false);
    await taintRun(machine(), run.id);
    await closeRun(machine(), run.id, "completed");
    const next = await newRun();
    expect(next.tainted).toBe(true);
    await closeRun(machine(), next.id, "completed");

    // A writer that skips createRun meets the schema.
    const row = { session_id: session.id, status: "completed", started_at: "2026" };
    for (const tainted of [0, null, 2]) {
      const insert = commit(user, [insertStmt("agent_run", { ...row, id: newId(), tainted })], ["agent_run"]);
      await expect(insert, String(tainted)).rejects.toThrow(
        "Esta sessão já leu conteúdo de fora; uma execução nova nela começa marcada.",
      );
    }
    await commit(user, [insertStmt("agent_run", { ...row, id: newId(), tainted: 1 })], ["agent_run"]);
    const fresh = await createSession(user, { investigationId: null, title: "Nova", provider: "anthropic", model: "m" });
    await commit(user, [insertStmt("agent_run", { ...row, session_id: fresh.id, id: newId(), tainted: 0 })], ["agent_run"]);
  });

  it("are refused by the schema in words a person reads", async () => {
    const first = await newRun();
    await taintRun(machine(), first.id);
    const clear = commit(user, [updateStmt("agent_run", { id: first.id }, { tainted: 0 })], ["agent_run"]);
    await expect(clear).rejects.toBeInstanceOf(PermissionError);
    await expect(clear).rejects.toThrow("Uma execução que leu conteúdo de fora continua marcada.");

    await closeRun(machine(), first.id, "completed");
    await newRun();
    // A write that skips the check of createRun and reopenRun meets the index.
    const second = commit(user, [updateStmt("agent_run", { id: first.id }, { status: "running" })], ["agent_run"]);
    await expect(second).rejects.toBeInstanceOf(ConflictError);
    await expect(second).rejects.toThrow("Já existe uma execução em andamento nesta sessão.");

    // As the Rust bridge and the preview's WASM build word them.
    const rust = humanizeDbError("database: UNIQUE constraint failed: agent_run.session_id");
    expect(rust).toEqual(new ConflictError("Já existe uma execução em andamento nesta sessão."));
    expect(rust).toBeInstanceOf(ConflictError);
    const wasm = humanizeDbError(new Error("SQLITE_CONSTRAINT_TRIGGER: sqlite3 result code 1811: run taint is permanent"));
    expect(wasm).toBeInstanceOf(PermissionError);
    expect(humanizeDbError("database: canvas version conflict")).toBeInstanceOf(ConflictError);
  });

  it("say why the case of their session is not open", async () => {
    const global = await newRun();
    expect(await closedCaseOfRun(db, global.id)).toBeNull();
    const caseId = (await createInvestigation(user, { title: "Caso" })).id;
    const inCase = await createSession(user, { investigationId: caseId, title: "S", provider: "anthropic", model: "m" });
    const run = await createRun(user, { sessionId: inCase.id, task: "username_search", budget: DEFAULT_BUDGET });
    const states: [string, () => Promise<void>][] = [
      ["active", async () => {}],
      ["paused", () => updateInvestigation(user, caseId, { status: "paused" })],
      ["closed", () => updateInvestigation(user, caseId, { status: "closed" })],
      ["archived", () => updateInvestigation(user, caseId, { status: "archived" })],
      ["deleted", () => deleteInvestigation(user, caseId)],
    ];
    const seen: (string | null)[] = [];
    for (const [, change] of states) {
      await change();
      const closed = await closedCaseOfRun(db, run.id);
      seen.push(closed);
      // The same rule as the sidebar's.
      expect(closed === null).toBe(isOpenInvestigation((await getInvestigation(db, caseId))!));
    }
    expect(seen).toEqual([null, null, "closed", "archived", "deleted"]);
    // Only with the foreign keys off can a session outlive its case.
    db.raw.pragma("foreign_keys = OFF");
    db.raw.prepare("DELETE FROM investigation WHERE id = ?").run(caseId);
    expect(await closedCaseOfRun(db, run.id)).toBe("missing");
    await expect(closedCaseOfRun(db, "nada")).rejects.toThrow(NotFoundError);
  });

  it("left running by a closed app become interrupted, with their open calls", async () => {
    const run = await newRun();
    const callId = await newCall(run.id);
    expect(await failInterruptedRuns(user, [run.id])).toEqual([]);
    expect(await failInterruptedRuns(user)).toEqual([run.id]);
    expect(await mustGetRun(db, run.id)).toMatchObject({ status: "failed", error: "interrompido" });
    expect(await getToolCall(db, callId)).toMatchObject({ status: "error" });
  });

  it("log an edit of the plan by a person", async () => {
    const run = await newRun();
    await setPlan(user, run.id, { steps: [{ text: "Ler", state: "pending" }], edited: true });
    const audit = await db.select("SELECT actor, action FROM audit_log WHERE tbl = 'agent_run' ORDER BY id", []);
    expect(audit).toEqual([
      { actor: "user", action: "create" },
      { actor: "user", action: "update" },
    ]);
  });
});

describe("tool calls", () => {
  it("keep what went in and what came out", async () => {
    const run = await newRun();
    const id = await newCall(run.id);
    expect(await getToolCall(db, id)).toMatchObject({ status: "running", permission: "read", input: { query: "a" } });
    await finishToolCall(machine(), id, {
      status: "ok",
      output: { summary: "1 resultado", text: "a" },
      untrusted: true,
      resultSha256: "a".repeat(64),
    });
    expect(await getToolCall(db, id)).toMatchObject({
      status: "ok",
      output: { summary: "1 resultado", text: "a" },
      tainted: true,
      result_sha256: "a".repeat(64),
    });
  });

  it("are closed when their run is cancelled", async () => {
    const run = await newRun();
    const id = await newCall(run.id);
    await cancelRun(user, run.id);
    expect(await getToolCall(db, id)).toMatchObject({ status: "denied" });
  });
});

describe("what left the machine", () => {
  it("is listed by run, in the order it was sent", async () => {
    const sent = (id: string, run_id: string, sent_at: string) =>
      insertStmt("agent_egress", {
        id,
        run_id,
        kind: "llm",
        host: "api.anthropic.com",
        method: "POST",
        path: "/v1/messages",
        body_sha256: "a".repeat(64),
        bytes_out: 10,
        sent_at,
      });
    const rows = [
      sent("b", "r1", "2026-12-02T10:00:02.000Z"),
      sent("a", "r1", "2026-12-02T10:00:01.000Z"),
      sent("c", "r2", "2026-12-02T10:00:00.000Z"),
    ];
    await commit(user, rows, ["agent_egress"]);
    expect((await listEgress(db, "r1")).map((e) => e.id)).toEqual(["a", "b"]);
  });
});
