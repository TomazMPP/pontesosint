/**
 * The approvals queue of the review page (docs/agente.md, section 7): the
 * requests of the agent that wait for a person, one block per session.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { pendingApprovals, type Approval, type ApprovalStatus } from "@/repo/approvals";

/** What the queue reads: requests, their runs and calls, and the session and investigation shown. */
export const APPROVAL_TABLES = ["approval", "agent_run", "agent_tool_call", "agent_session", "investigation"];

export interface ApprovalGroup {
  sessionId: string;
  sessionTitle: string;
  investigationId: string | null;
  /** `null` for a session that belongs to no investigation. */
  investigationTitle: string | null;
  /** Oldest first. */
  approvals: Approval[];
}

/** Where a run lives. */
export interface RunPlace {
  run_id: string;
  session_id: string;
  session_title: string;
  investigation_id: string | null;
  investigation_title: string | null;
}

/** Groups in the order of their oldest request; a request whose run is unknown is left out. */
export function groupBySession(approvals: readonly Approval[], places: readonly RunPlace[]): ApprovalGroup[] {
  const byRun = new Map(places.map((p) => [p.run_id, p]));
  const groups = new Map<string, ApprovalGroup>();
  for (const approval of approvals) {
    const place = byRun.get(approval.run_id);
    if (!place) continue;
    let group = groups.get(place.session_id);
    if (!group) {
      group = {
        sessionId: place.session_id,
        sessionTitle: place.session_title,
        investigationId: place.investigation_id,
        investigationTitle:
          place.investigation_id === null ? null : (place.investigation_title ?? "Investigação não encontrada"),
        approvals: [],
      };
      groups.set(place.session_id, group);
    }
    group.approvals.push(approval);
  }
  return [...groups.values()];
}

export async function listApprovalQueue(db: SqlDriver): Promise<ApprovalGroup[]> {
  const approvals = await pendingApprovals(db);
  if (approvals.length === 0) return [];
  const runs = [...new Set(approvals.map((a) => a.run_id))];
  const places = await db.select<RunPlace>(
    `SELECT r.id AS run_id, s.id AS session_id, s.title AS session_title,
            s.investigation_id, i.title AS investigation_title
     FROM agent_run r
     JOIN agent_session s ON s.id = r.session_id
     LEFT JOIN investigation i ON i.id = s.investigation_id
     WHERE r.id IN (${runs.map(() => "?").join(", ")})`,
    runs,
  );
  return groupBySession(approvals, places);
}

export function approvalCount(groups: readonly ApprovalGroup[] | undefined): number | undefined {
  return groups?.reduce((sum, g) => sum + g.approvals.length, 0);
}

/** Said once a request this page showed has left the queue. */
export function leftText(status: ApprovalStatus | undefined): string {
  switch (status) {
    case "approved":
      return "Pedido aprovado.";
    case "rejected":
      return "Pedido rejeitado.";
    case "expired":
      return "O pedido expirou: a execução foi parada.";
    default:
      return "O pedido saiu da fila.";
  }
}
