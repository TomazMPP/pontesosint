/**
 * The canvas of the session (docs/canvas.md, section 11). The canvas comes from
 * the session and the actor from the run; the model writes only the commands.
 */
import { z } from "zod";
import type { SqlDriver } from "@/lib/db/driver";
import { anyNotByPerson, anyTouchedByMachine, lastOkCall, listToolCalls, type AgentToolCall } from "@/repo/agent";
import { agentCanvasRequest, applyAgentCanvas, readCanvasForAgent, type AgentCanvasView } from "@/repo/canvas-agent";
import { formatQuantity } from "../numbers";
import { agentTool, type ToolCtx, type ToolDef, type ToolOutput } from "../types";
import { sessionCanvas } from "./scope";

/** What one read gives the model; past this the rest is counted, not listed. */
export const CANVAS_READ_LIMITS = { nodes: 300, relations: 400 };

const CANVAS_TOOL_NAMES = ["canvas_read", "canvas_apply"];

/**
 * Entities, notes and relations no person wrote, evidence titles and labels a
 * machine wrote may all carry text from outside.
 */
async function viewUntrusted(db: SqlDriver, view: AgentCanvasView): Promise<boolean> {
  const refs = (kind: string) => view.nodes.filter((n) => n.kind === kind && n.refId).map((n) => n.refId!);
  if (refs("evidence").length > 0) return true;
  if (await anyNotByPerson(db, "entity", refs("entity"))) return true;
  if (await anyNotByPerson(db, "note", refs("note"))) return true;
  if (await anyNotByPerson(db, "relation", view.relations.map((r) => r.id))) return true;
  const labelled = view.nodes.filter((n) => (n.kind === "group" || n.kind === "text") && n.label).map((n) => n.id);
  return anyTouchedByMachine(db, "canvas_node", labelled);
}

/** The view as the model gets it, cut to the limits, with the version first. */
function forModel(view: AgentCanvasView, extra: Record<string, unknown> = {}): string {
  const { version, id, name, nodes, relations } = view;
  const omitted = {
    nodes: Math.max(0, nodes.length - CANVAS_READ_LIMITS.nodes),
    relations: Math.max(0, relations.length - CANVAS_READ_LIMITS.relations),
  };
  return JSON.stringify({
    ...extra,
    version,
    canvas: {
      id,
      name,
      nodes: nodes.slice(0, CANVAS_READ_LIMITS.nodes),
      relations: relations.slice(0, CANVAS_READ_LIMITS.relations),
    },
    ...(omitted.nodes || omitted.relations ? { omitted } : {}),
  });
}

/** What a canvas call gave the model, as far as the version goes. */
function outputOf(call: AgentToolCall): { ok?: unknown; version?: unknown } {
  try {
    return call.output ? (JSON.parse(call.output.text) as { ok?: unknown; version?: unknown }) : {};
  } catch {
    return {};
  }
}

/**
 * The version the agent saw last in this session, by its own reads and writes.
 * The other results of the answer being carried out reach the model only after
 * it, so they do not count; its own batches that went through do, since the
 * next one was written to follow them.
 */
async function seenVersion(ctx: ToolCtx): Promise<number | undefined> {
  const own = await listToolCalls(ctx.db, ctx.runId);
  const step = own.find((c) => c.id === ctx.toolCallId)?.step;
  if (step === undefined) throw new Error("Chamada sem registro no run.");
  const applied = own
    .filter((c) => c.step === step && c.tool === "canvas_apply" && c.status === "ok" && outputOf(c).ok === true)
    .at(-1);
  const call = applied ?? (await lastOkCall(ctx.db, ctx.sessionId, CANVAS_TOOL_NAMES, { runId: ctx.runId, step }));
  const version = call ? outputOf(call).version : undefined;
  return typeof version === "number" ? version : undefined;
}

const canvasRead = agentTool({
  name: "canvas_read",
  description:
    "Lê o canvas desta sessão: ids dos nós (id) e do que cada um mostra (refId), tipos, rótulos, quais estão fixados e as relações entre eles, com status e confiança. Nunca traz conteúdo de evidência nem corpo de nota. Leia antes de usar canvas_apply.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({}),
  async run(_input, ctx): Promise<ToolOutput> {
    const canvas = await sessionCanvas(ctx);
    const view = await readCanvasForAgent(ctx.db, canvas.id);
    if (!view) throw new Error("O canvas desta sessão foi excluído.");
    return {
      summary: `Canvas ${view.name}: ${formatQuantity(view.nodes.length, "nó", "nós")}, ${formatQuantity(view.relations.length, "relação", "relações")}`,
      forModel: forModel(view),
      untrusted: await viewUntrusted(ctx.db, view),
    };
  },
});

const canvasApply = agentTool({
  name: "canvas_apply",
  description: [
    "Muda o canvas desta sessão num lote só, que a pessoa vê e pode desfazer inteiro. Diga o motivo em rationale.",
    "Comandos: add_nodes (entidades, evidências e notas que já são da investigação ou vizinhas do canvas, pelo id delas em ref), connect (propõe uma relação pendente entre dois nós do canvas, com status claim, inference ou hypothesis e as evidências), group (agrupa nós com um rótulo), layout, expand (traz vizinhos de um nó), highlight e focus (só aparecem se a pessoa estiver com o canvas aberto).",
    "Nós são citados pelo id que canvas_read devolve. Não dá para remover nós, mover nós fixados nem escrever texto no canvas.",
    "Se o canvas mudou desde a sua leitura, nada é feito e a resposta traz o canvas atual: confira e tente de novo.",
  ].join(" "),
  permission: "W1",
  dbPermission: "write",
  input: agentCanvasRequest,
  async run(input, ctx): Promise<ToolOutput> {
    const canvas = await sessionCanvas(ctx);
    const base = await seenVersion(ctx);
    const result = await applyAgentCanvas(ctx, { canvasId: canvas.id, baseVersion: base }, input);
    if (!result.ok) {
      if (result.error !== "version_conflict" || !result.canvas) throw new Error(result.message);
      const current = result.canvas;
      return {
        summary: "O canvas mudou desde a leitura; nada foi feito",
        forModel: forModel(current, { ok: false, error: "version_conflict", message: result.message }),
        untrusted: await viewUntrusted(ctx.db, current),
      };
    }
    // Only a structural change moves what the agent has seen; a view command does not.
    const structural = input.commands.some((c) => c.op !== "highlight" && c.op !== "focus");
    const version = structural ? result.version : (base ?? result.version);
    const { nodeIds, relationIds, dropped = 0 } = result;
    const parts = [
      nodeIds.length && formatQuantity(nodeIds.length, "nó", "nós"),
      relationIds.length && formatQuantity(relationIds.length, "relação proposta", "relações propostas"),
      dropped && formatQuantity(dropped, "comando de visão descartado", "comandos de visão descartados"),
    ].filter(Boolean);
    return {
      summary: `Canvas: ${parts.join(", ") || "lote aplicado"}`,
      forModel: JSON.stringify({
        ok: true,
        version,
        nodeIds,
        relationIds,
        ...(relationIds.length && { review_state: "pending" }),
        ...(dropped && { dropped, note: "O canvas não está aberto: highlight e focus não foram mostrados." }),
      }),
      untrusted: false,
    };
  },
});

export const CANVAS_TOOLS: ToolDef[] = [canvasRead, canvasApply];
