/** What a new session works on, when its task asks for a canvas or a report. */
import { NO_INVESTIGATION, needsInvestigation, type AgentTask } from "@/agent/tasks";
import type { SqlDriver } from "@/lib/db/driver";
import type { SessionTarget } from "@/repo/agent";
import { listCanvases } from "@/repo/canvas";
import { listReports, REPORT_TABLES } from "@/repo/reports";
import { formatQuantity } from "./format";

export type TargetKind = NonNullable<AgentTask["target"]>;

export interface TargetOption {
  value: string;
  label: string;
  hint?: string;
}

export const TARGET_LABEL: Record<TargetKind, string> = { canvas: "Canvas", report: "Relatório" };

export const TARGET_HINT: Record<TargetKind, string> = {
  canvas: "O agente lê e muda só este canvas; cada lote fica para você manter ou desfazer.",
  report: "O agente lê este rascunho e só acrescenta sugestões, que você aceita ou rejeita.",
};

export const TARGET_EMPTY: Record<TargetKind, string> = {
  canvas: "Esta investigação não tem canvas.",
  report: "Esta investigação não tem rascunho de relatório. Crie um em Relatórios.",
};

export const TARGET_TABLES: Record<TargetKind, string[]> = { canvas: ["canvas", "canvas_node"], report: REPORT_TABLES };

/** The canvases of the investigation, or its reports still in draft: a final report takes no suggestion. */
export async function targetOptions(db: SqlDriver, kind: TargetKind, investigationId: string): Promise<TargetOption[]> {
  if (kind === "canvas") {
    const canvases = await listCanvases(db, investigationId);
    return canvases.map((c) => ({ value: c.id, label: c.name, hint: formatQuantity(c.node_count, "nó", "nós") }));
  }
  const reports = await listReports(db, { investigationId });
  return reports.filter((r) => r.status === "draft").map((r) => ({ value: r.id, label: r.title }));
}

/** The person's pick while it is still listed, or the only option there is. */
export function pickedTarget(options: TargetOption[], picked: string | undefined): string | null {
  if (picked && options.some((o) => o.value === picked)) return picked;
  return options.length === 1 ? options[0]!.value : null;
}

/** Why the session cannot start yet, or null. */
export function startBlock(task: AgentTask, hasInvestigation: boolean, picked: string | null): string | null {
  if (needsInvestigation(task) && !hasInvestigation) return NO_INVESTIGATION;
  if (task.target && !picked) return task.target === "canvas" ? "Escolha o canvas." : "Escolha o relatório.";
  return null;
}

export function sessionTarget(kind: TargetKind | undefined, picked: string | null): SessionTarget | undefined {
  if (!kind || !picked) return undefined;
  return kind === "canvas" ? { canvasId: picked } : { reportId: picked };
}
