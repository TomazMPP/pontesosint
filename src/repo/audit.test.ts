import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { elkLayout } from "@/lib/elk";
import type { CanvasCommand } from "@/domain/canvas";
import { cancelRun, createRun, createSession, DEFAULT_BUDGET, startToolCall } from "./agent";
import { createApproval, decideApproval } from "./approvals";
import { auditSubjects, recentAudit } from "./audit";
import { listCanvases, loadCanvas } from "./canvas";
import { runBatch } from "./canvas-commands";
import { runSteps } from "./canvas-steps";
import { newId, type Ctx } from "./core";
import { createEntity } from "./entities";
import { createInvestigation } from "./investigations";
import { createReport, recordExport } from "./reports";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

/** The subject of each entry of a table and action, oldest first. */
async function subjects(tbl: string, action: string) {
  const entries = (await recentAudit(db)).filter((e) => e.tbl === tbl && e.action === action).reverse();
  const names = await auditSubjects(db, entries);
  return entries.map((e) => names.get(e.id));
}

describe("what an entry of the agent is about", () => {
  it("names the session, the run by its session and the request by its title", async () => {
    const session = await createSession(user, { investigationId: null, title: "Buscar Ana", provider: "anthropic", model: "m" });
    const run = await createRun(user, { sessionId: session.id, task: "username_search", budget: DEFAULT_BUDGET });
    const agent: Ctx = { db, actor: `agent:${run.id}` };
    const toolCallId = newId();
    const input = { id: newId(), reason: "duplicada" };
    await startToolCall(agent, { id: toolCallId, runId: run.id, step: 1, tool: "request_delete", permission: "destructive", input });
    const approval = await createApproval(agent, {
      runId: run.id,
      toolCallId,
      tool: "request_delete",
      input,
      spec: { kind: "delete", title: "Excluir a nota antiga", why: "class", critical: true },
    });
    await decideApproval(user, approval, { status: "approved" });
    await cancelRun(user, run.id);

    expect(await subjects("agent_session", "create")).toEqual(["Buscar Ana"]);
    expect(await subjects("agent_run", "create")).toEqual(["Buscar Ana"]);
    expect(await subjects("agent_run", "update")).toEqual(["Buscar Ana"]);
    expect(await subjects("approval", "create")).toEqual(["Excluir a nota antiga"]);
    expect(await subjects("approval", "review")).toEqual(["Excluir a nota antiga"]);
  });
});

describe("what an entry of a canvas is about", () => {
  let inv: string;
  let canvasId: string;

  beforeEach(async () => {
    inv = (await createInvestigation(user, { title: "Caso" })).id;
    canvasId = (await listCanvases(db, inv))[0]!.id;
  });

  async function batch(commands: CanvasCommand[]) {
    const base = (await loadCanvas(db, canvasId))!.canvas.version;
    const { result, inverse } = await runBatch(db, { canvasId, baseVersion: base, actor: "user", label: "Teste", commands }, elkLayout);
    if (!result.ok) throw new Error(`${result.error}: ${result.message}`);
    return { ...result, inverse };
  }

  it("names the item a group took or let go, with the group", async () => {
    const ana = (await createEntity(user, { type: "person", label: "Ana" })).entity.id;
    const { nodeIds } = await batch([{ op: "add_nodes", nodes: [{ ref: { kind: "entity", id: ana } }] }]);
    const { nodeIds: groupIds } = await batch([{ op: "group", nodeIds, label: "Família" }]);
    await batch([{ op: "ungroup", groupId: groupIds[0]! }]);

    expect(await subjects("canvas_node", "link")).toEqual(["Ana · Família"]);
    expect(await subjects("canvas_node", "unlink")).toEqual(["Ana · Família"]);
  });

  it("names the canvas and the words of a note, also once it is gone", async () => {
    const ids = await Promise.all(["Ana", "Bruno"].map(async (label) => (await createEntity(user, { type: "person", label })).entity.id));
    const { nodeIds } = await batch([{ op: "add_nodes", nodes: ids.map((id) => ({ ref: { kind: "entity" as const, id } })) }]);
    const { inverse } = await batch([{ op: "annotate", from: nodeIds[0]!, to: nodeIds[1]!, label: "vizinhos" }]);
    await runSteps(user, canvasId, inverse);

    expect(await subjects("canvas_annotation", "create")).toEqual(["Canvas principal · vizinhos"]);
    expect(await subjects("canvas_annotation", "delete")).toEqual(["Canvas principal · vizinhos"]);
  });
});

describe("what an export is about", () => {
  it("names the report and the file", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const report = await createReport(user, { investigationId: inv.id, title: "Relatório da Ana" });
    await recordExport(user, { reportId: report.id, version: 0, format: "pdf", sha256: "a".repeat(64) });
    await recordExport(user, { reportId: report.id, version: 2, format: "md", sha256: "b".repeat(64) });

    expect(await subjects("report_export", "create")).toEqual([
      "Relatório da Ana · PDF do rascunho",
      "Relatório da Ana · Markdown da versão 2",
    ]);
  });
});
