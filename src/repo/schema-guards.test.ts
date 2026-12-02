/** Rules the schema itself holds, written straight to the tables. */
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { ConflictError, commit, deleteStmt, insertStmt, PermissionError, updateStmt, type Ctx, type Values } from "./core";
import { createEntity } from "./entities";
import { createEvidence } from "./evidence";
import { createInvestigation } from "./investigations";

const NOW = "2026-12-02T00:00:00.000Z";
const SHA = "a".repeat(64);

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const insert = (table: string, values: Values) => commit(user, [insertStmt(table, values)], [table]);
const update = (table: string, id: string, values: Values) => commit(user, [updateStmt(table, { id }, values)], [table]);

describe("identity decisions", () => {
  let pair: { a_id: string; b_id: string };
  const row = (over: Values) => ({ id: "m1", ...pair, judgement: "pending", proposed_by: "agent:run1", created_at: NOW, ...over });

  beforeEach(async () => {
    const ids = [];
    for (const label of ["Ana", "Ana S."]) ids.push((await createEntity(user, { type: "person", label })).entity.id);
    const [a_id, b_id] = ids.sort();
    pair = { a_id, b_id };
  });

  it.each(["agent:run1", "tool:run1", "engine", "system", null])("refuses a verdict decided by %s", async (decided_by) => {
    for (const judgement of ["positive", "negative"]) {
      await expect(insert("match_judgement", row({ judgement, decided_by }))).rejects.toThrow("Só uma pessoa decide se");
    }
    await insert("match_judgement", row({}));
    const verdict = update("match_judgement", "m1", { judgement: "positive", decided_by });
    await expect(verdict).rejects.toBeInstanceOf(PermissionError);
  });

  it("accepts a person's verdict", async () => {
    await insert("match_judgement", row({}));
    await update("match_judgement", "m1", { judgement: "positive", tier: "probable", decided_by: "user" });
    await expect(update("match_judgement", "m1", { decided_by: "agent:run1" })).rejects.toBeInstanceOf(PermissionError);
  });
});

describe("approvals", () => {
  const ask = (over: Values = {}) =>
    insert("approval", { id: "p1", kind: "merge", title: "Unir", payload: "{}", created_at: NOW, ...over });

  it("start pending and are decided once, by a person", async () => {
    await expect(ask({ status: "approved", decided_by: "user" })).rejects.toThrow("começa pendente");
    await ask();
    for (const decided_by of [null, "agent:run1", "system"]) {
      await expect(update("approval", "p1", { status: "approved", decided_by })).rejects.toThrow("Só uma pessoa decide um pedido");
    }
    await update("approval", "p1", { status: "rejected", decided_by: "user", decided_at: NOW });
    await expect(update("approval", "p1", { status: "approved", decided_by: "user" })).rejects.toThrow("já foi decidido");
  });

  it("keep what was asked", async () => {
    await ask();
    await expect(update("approval", "p1", { payload: '{"x":1}' })).rejects.toThrow("não pode ser alterado");
    await update("approval", "p1", { status: "approved", decided_by: "user", edited_payload: '{"x":1}' });
  });

  it("may expire without a decision", async () => {
    await ask();
    await update("approval", "p1", { status: "expired" });
    await expect(update("approval", "p1", { status: "approved", decided_by: "user" })).rejects.toThrow("já foi decidido");
  });
});

describe("canvas", () => {
  it("refuses a structural change based on an old version", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    await insert("canvas", { id: "c1", investigation_id: inv.id, name: "Mapa", created_at: NOW, updated_at: NOW });
    await update("canvas", "c1", { version: 1 });
    await expect(update("canvas", "c1", { version: 1 })).rejects.toBeInstanceOf(ConflictError);
    await update("canvas", "c1", { viewport_x: 40 });
    await update("canvas", "c1", { version: 2 });
  });
});

describe("reports", () => {
  const add = (over: Values = {}) =>
    insert("report", { id: "r1", investigation_id: null, title: "R", doc: "{}", created_at: NOW, updated_at: NOW, ...over });
  let investigation_id: string;

  beforeEach(async () => {
    investigation_id = (await createInvestigation(user, { title: "Caso" })).id;
  });

  it("only a person finalizes and reopens", async () => {
    await expect(add({ investigation_id, status: "final", updated_by: "agent:run1" })).rejects.toThrow("Só uma pessoa pode finalizar");
    await add({ investigation_id });
    const final = update("report", "r1", { status: "final", updated_by: "agent:run1" });
    await expect(final).rejects.toBeInstanceOf(PermissionError);
    await update("report", "r1", { status: "final", updated_by: "user" });
    await expect(update("report", "r1", { status: "draft", updated_by: "tool:run1" })).rejects.toBeInstanceOf(PermissionError);
  });

  it("freezes final content until it is reopened", async () => {
    await add({ investigation_id });
    await update("report", "r1", { status: "final" });
    await expect(update("report", "r1", { doc: '{"a":1}' })).rejects.toThrow("reabra como rascunho");
    await expect(update("report", "r1", { title: "Outro" })).rejects.toThrow("reabra como rascunho");
    await update("report", "r1", { status: "draft" });
    await update("report", "r1", { doc: '{"a":1}' });
  });

  it("keeps saved versions and the evidence they cite", async () => {
    await add({ investigation_id });
    const ev = await createEvidence(user, { kind: "text", title: "Print" });
    await insert("report_version", { id: "v1", report_id: "r1", version: 1, doc: "{}", sha256: SHA, created_at: NOW });
    await insert("report_citation", { report_id: "r1", version: 1, evidence_id: ev.id });
    await expect(update("report_version", "v1", { doc: '{"a":1}' })).rejects.toThrow("versão salva");
    await expect(commit(user, [deleteStmt("evidence", { id: ev.id })], ["evidence"])).rejects.toThrow();
  });
});

describe("egress log", () => {
  const send = () =>
    insert("agent_egress", {
      id: "e1",
      run_id: "run1",
      kind: "llm",
      host: "api.anthropic.com",
      method: "POST",
      path: "/v1/messages",
      body_sha256: SHA,
      bytes_out: 10,
      sent_at: NOW,
    });

  it("fills in the response once and never changes what was sent", async () => {
    await send();
    await expect(update("agent_egress", "e1", { host: "example.com" })).rejects.toThrow("registro de saída");
    await update("agent_egress", "e1", { http_status: 200, bytes_in: 99 });
    await expect(update("agent_egress", "e1", { http_status: 500 })).rejects.toThrow("registro de saída");
  });

  it("outlives the run it describes", async () => {
    await insert("agent_session", { id: "s1", title: "S", provider: "anthropic", model: "m", created_at: NOW, updated_at: NOW });
    await insert("agent_run", { id: "run1", session_id: "s1", started_at: NOW });
    await send();
    await commit(user, [deleteStmt("agent_session", { id: "s1" })], ["agent_session"]);
    expect(await db.select("SELECT id FROM agent_egress")).toHaveLength(1);
  });
});

describe("tool results", () => {
  it("accept a partial match and refuse unknown outcomes", async () => {
    await insert("tool_run", { id: "t1", tool: "wmn", input: "{}", created_at: NOW });
    const result = (id: string, outcome: string) =>
      insert("tool_result", { id, run_id: "t1", site: "GitHub", outcome, created_at: NOW });
    await result("x1", "partial");
    await expect(result("x2", "maybe")).rejects.toThrow();
  });
});
