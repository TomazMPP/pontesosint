/**
 * What the agent says when the investigation of its session is not open
 * (docs/agente.md, section 7). Nothing the agent asked runs in such a case.
 * Only types are imported, so the screens can use it too.
 */
import type { AgentRun, ClosedCase } from "@/repo/agent";

/** Why a run stopped: its case closed while it ran. Kept as the error of the run. */
export const RUN_STOPPED: Record<ClosedCase, string> = {
  closed: "A investigação foi encerrada. A execução parou; reabra-a para continuar.",
  archived: "A investigação foi arquivada. A execução parou; reabra-a para continuar.",
  deleted: "A investigação foi excluída. A execução parou; restaure-a para continuar.",
  missing: "A investigação desta sessão não existe mais. A execução parou.",
};

/** Why a run of a case that is not open cannot be resumed or followed, and what the person can do. */
export const CANNOT_GO_ON: Record<ClosedCase, string> = {
  closed: "A investigação desta sessão está encerrada. Reabra-a para continuar.",
  archived: "A investigação desta sessão está arquivada. Reabra-a para continuar.",
  deleted: "A investigação desta sessão foi excluída. Restaure-a para continuar.",
  missing: "A investigação desta sessão não existe mais.",
};

/**
 * Why a request of a case that is not open cannot be approved, and what the
 * person can do: `decideRequest` refuses with it, and the panel shows it next
 * to the request.
 */
export const CANNOT_APPROVE: Record<ClosedCase, string> = {
  closed: "A investigação desta sessão está encerrada. Reabra-a para aprovar o pedido, ou rejeite-o.",
  archived: "A investigação desta sessão está arquivada. Reabra-a para aprovar o pedido, ou rejeite-o.",
  deleted: "A investigação desta sessão foi excluída. Restaure-a para aprovar o pedido, ou rejeite-o.",
  missing: "A investigação desta sessão não existe mais. Rejeite o pedido.",
};

/** Why a new session cannot start in a case that is not open, and what the person can do. */
export const CANNOT_START: Record<ClosedCase, string> = {
  closed: "A investigação está encerrada. Reabra-a para começar uma sessão.",
  archived: "A investigação está arquivada. Reabra-a para começar uma sessão.",
  deleted: "A investigação foi excluída. Restaure-a para começar uma sessão.",
  missing: "A investigação não existe mais.",
};

/** The result of a call refused because the case closed after it was asked or approved. */
export const NOTHING_DONE = "A investigação desta sessão não está aberta. Nada foi feito.";

const STOPPED: readonly string[] = Object.values(RUN_STOPPED);

/** A run that stopped because its case closed, not because something went wrong. */
export function stoppedByCase(run: Pick<AgentRun, "status" | "error">): boolean {
  return run.status === "failed" && STOPPED.includes(run.error ?? "");
}
