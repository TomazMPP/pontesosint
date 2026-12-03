/** What the agent just did on the canvas, for the person to keep or undo. Pure. */
import type { CommandBatch } from "@/domain/canvas";
import type { CanvasEvent } from "@/repo/canvas-bus";
import type { Marks } from "./view";

export interface Proposal {
  /** Label of its undo step. */
  label: string;
  runId: string;
  summary: string;
  rationale: string;
  nodeIds: string[];
  relationIds: string[];
}

type AgentEvent = Extract<CanvasEvent, { type: "agent" }>;

/** Null when the batch changed nothing that stays. */
export function proposalOf({ batch, result, addedNodeIds }: AgentEvent): Proposal | null {
  const { nodeIds, relationIds } = result;
  if (nodeIds.length === 0 && relationIds.length === 0) return null;
  return {
    label: batch.label,
    runId: batch.actor.slice("agent:".length),
    summary: summaryOf(batch, addedNodeIds.length, relationIds.length),
    rationale: batch.rationale ?? "",
    nodeIds,
    relationIds,
  };
}

/** "Agente adicionou 5 nós, agrupou 3 e propôs 2 relações" */
function summaryOf({ commands }: CommandBatch, added: number, relations: number): string {
  const groups = commands.filter((c) => c.op === "group");
  const grouped = new Set(groups.flatMap((c) => c.nodeIds)).size;
  const nodes = added - groups.length;
  const parts: string[] = [];
  if (nodes > 0) parts.push(`adicionou ${nodes} ${nodes === 1 ? "nó" : "nós"}`);
  if (grouped > 0) parts.push(`agrupou ${grouped}`);
  if (commands.some((c) => c.op === "layout")) parts.push("arrumou o canvas");
  if (relations > 0) parts.push(`propôs ${relations} ${relations === 1 ? "relação" : "relações"}`);
  if (parts.length === 0) return "Agente não mudou nada";
  const last = parts.pop()!;
  return `Agente ${parts.length > 0 ? `${parts.join(", ")} e ${last}` : last}`;
}

/** Everything the open proposals and the current highlight point at. */
export function marksOf(proposals: Pick<Proposal, "nodeIds" | "relationIds">[]): Marks {
  return {
    nodeIds: new Set(proposals.flatMap((p) => p.nodeIds)),
    relationIds: new Set(proposals.flatMap((p) => p.relationIds)),
  };
}
