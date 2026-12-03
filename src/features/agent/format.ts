/** Labels and short lines of the agent screens. */
import { stoppedByCase } from "@/agent/closed-case";
import { formatCost, formatCount, formatQuantity } from "@/agent/numbers";
import type { ApprovalSpec, Budget, DbPermission, PermissionClass, PlanStep } from "@/agent/types";
import type { AgentEgress, AgentRun, AgentRunStatus, AgentStep, SessionItem, ToolCallStatus } from "@/repo/agent";
import type { ApprovalPayload } from "@/repo/approvals";
import { AGENT_RUN_STATUS_LABEL, APPROVAL_STATUS_LABEL } from "@/domain/model";

/** Shared with the audit trail. */
export const RUN_STATUS = AGENT_RUN_STATUS_LABEL;

export const CALL_STATUS: Record<ToolCallStatus, string> = {
  running: "Em andamento",
  ok: "Concluída",
  error: "Erro",
  denied: "Recusada",
  awaiting_approval: "Esperando aprovação",
};

/** Shared with the audit trail. */
export const APPROVAL_STATUS = APPROVAL_STATUS_LABEL;

export const CLASS_LABEL: Record<PermissionClass, string> = {
  R0: "Lê a base",
  R1: "Lê a rede",
  W1: "Propõe, e fica pendente",
  W2: "Pede a sua aprovação",
};

export const PERMISSION_LABEL: Record<DbPermission, string> = {
  read: "leitura",
  write: "escrita",
  destructive: "destrutiva",
  network: "rede",
  sensitive: "sensível",
};

export const PLAN_STATE: Record<PlanStep["state"], string> = {
  pending: "A fazer",
  doing: "Fazendo",
  done: "Feito",
};

export const WHY: Record<ApprovalSpec["why"], string> = {
  class: "Esta ferramenta sempre pede aprovação.",
  taint: "A execução leu conteúdo de fora, então a rede passou a pedir aprovação.",
  policy: "O que sairia da máquina não passou nas checagens.",
};

export const EGRESS_KIND: Record<AgentEgress["kind"], string> = {
  llm: "Modelo",
  search: "Busca web",
  fetch: "Página",
  username: "Nome de usuário",
};

const FIELD_LABEL: Record<string, string> = { query: "Busca", url: "Endereço", reason: "Motivo", tier: "Nível" };

export function fieldLabel(name: string): string {
  return FIELD_LABEL[name] ?? name;
}

/** Shared with the run's limit message. */
export { formatCost, formatCount, formatQuantity };

/** The limits of a run before it starts. */
export function budgetLimits({ steps, networkCalls, minutes, tokens, costMicroUsd }: Budget): string {
  const parts = [
    formatQuantity(steps, "passo", "passos"),
    formatQuantity(networkCalls, "chamada de rede", "chamadas de rede"),
    `${formatCount(minutes)} min`,
  ];
  if (tokens !== undefined) parts.push(formatQuantity(tokens, "token", "tokens"));
  if (costMicroUsd !== undefined) parts.push(`${formatCost(costMicroUsd)} estimados`);
  return parts.join(", ");
}

/** What the run used of each limit. Cost only where the model has a known price. */
export function budgetParts(run: AgentRun, spentMs: number): string[] {
  const { budget, steps, network_calls, input_tokens, output_tokens, cost_micro_usd } = run;
  const minutes = (spentMs / 60_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const tokens = input_tokens + output_tokens;
  const parts = [
    `${formatCount(steps)} de ${formatQuantity(budget.steps, "passo", "passos")}`,
    `${formatCount(network_calls)} de ${formatQuantity(budget.networkCalls, "chamada de rede", "chamadas de rede")}`,
    `${minutes} de ${formatCount(budget.minutes)} min`,
    budget.tokens === undefined
      ? formatQuantity(tokens, "token", "tokens")
      : `${formatCount(tokens)} de ${formatQuantity(budget.tokens, "token", "tokens")}`,
  ];
  if (cost_micro_usd !== null) {
    const ceiling = budget.costMicroUsd === undefined ? "" : ` de ${formatCost(budget.costMicroUsd)}`;
    parts.push(`${formatCost(cost_micro_usd)}${ceiling} estimados`);
  }
  return parts;
}

/** Tokens of one request. The ones of the cache are counted apart by the provider. */
export function stepTokens(step: AgentStep): string {
  if (step.input_tokens === null) return "sem contagem de tokens";
  const cached = [
    step.cache_read_tokens && `${formatCount(step.cache_read_tokens)} lidos do cache`,
    step.cache_write_tokens && `${formatCount(step.cache_write_tokens)} gravados no cache`,
  ].filter(Boolean);
  const input = `${formatCount(step.input_tokens)} de entrada`;
  return [input, ...cached, `${formatCount(step.output_tokens ?? 0)} de saída`].join(", ");
}

/** How a run that stopped ended, in one sentence. */
export function runEnd(run: AgentRun): string {
  switch (run.status) {
    case "failed":
      if (stoppedByCase(run)) return run.error ?? "";
      return run.error === "interrompido" ? "Interrompida: o app fechou no meio." : `Falhou: ${run.error ?? "sem detalhes"}`;
    case "limit_reached":
      return run.error ?? "Limite da execução atingido.";
    default:
      return `${RUN_STATUS[run.status]}.`;
  }
}

/** How the end of a run is shown: a stop because the case closed is a notice, not a failure. */
export function runEndTone(run: AgentRun): "error" | "warning" | null {
  if (run.status === "limit_reached" || stoppedByCase(run)) return "warning";
  return run.status === "failed" ? "error" : null;
}

/** The mark of a session in the list, by its last run. A finished session has none. */
export function sessionBadge(
  session: Pick<SessionItem, "run_status" | "run_error">,
): { label: string; tone: "warning" | "outline" } | null {
  const { run_status: status, run_error: error } = session;
  if (!status || status === "completed") return null;
  if (stoppedByCase({ status, error })) return { label: "Parada", tone: "outline" };
  return { label: RUN_STATUS[status], tone: status === "waiting_approval" ? "warning" : "outline" };
}

/**
 * How a request ended. Rust records a request only while its run is running
 * and writes the answer however the request ends, so one without it
 * (`bytes_in` null) is still out only while the run is running. In any other
 * status, waiting for approval too (the run stops once every call of its step
 * ended), a crash or a kill left it so, and waiting would never end.
 */
export function egressStatus(row: Pick<AgentEgress, "http_status" | "bytes_in">, runStatus: AgentRunStatus): string {
  if (row.http_status !== null) return `HTTP ${row.http_status}`;
  if (row.bytes_in !== null) return "sem resposta";
  return runStatus === "running" ? "aguardando resposta" : "resposta não registrada";
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function pretty(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
}

/** Text of the fields a person may change. */
export function editableFields(payload: ApprovalPayload, names: string[]): Record<string, string> {
  const input = fieldsOf(payload.input);
  return Object.fromEntries(names.filter((n) => typeof input[n] === "string").map((n) => [n, input[n] as string]));
}

/** What leaves with the edited input: where the content was one of the fields, it follows the edit. */
export function egressPayload(payload: ApprovalPayload, edited: Record<string, string>): string {
  const input = fieldsOf(payload.input);
  const sent = payload.egress?.payload ?? "";
  const field = Object.keys(edited).find((name) => input[name] === sent);
  return field === undefined ? sent : edited[field];
}

function fieldsOf(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === "object" ? (input as Record<string, unknown>) : {};
}
