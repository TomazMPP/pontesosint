/**
 * The approvals queue of the review page (docs/agente.md, section 7): the
 * requests of the agent that wait for a person, one block per session.
 */
import { INVESTIGATION_STATUS_LABEL, isOpenInvestigation, type InvestigationStatus } from "@/domain/model";
import type { SqlDriver } from "@/lib/db/driver";
import { pendingApprovals, type Approval, type ApprovalStatus } from "@/repo/approvals";
import { pendingCounts, REVIEW_TABLES } from "@/repo/review";

/** What the queue reads: requests, their runs and calls, and the session and investigation shown. */
export const APPROVAL_TABLES = ["approval", "agent_run", "agent_tool_call", "agent_session", "investigation"];

export interface ApprovalGroup {
  sessionId: string;
  sessionTitle: string;
  investigationId: string | null;
  /** `null` for a session that belongs to no investigation. */
  investigationTitle: string | null;
  /**
   * Why the agent panel cannot show the session, or `null` when it can: only
   * an open investigation can be the workspace (`isOpenInvestigation`), so
   * the panel never lists the sessions of a closed, archived or deleted one.
   * The runtime does not approve a request of such a case either, so the note
   * is also why Aprovar is off; rejecting still works.
   */
  closedNote: string | null;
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
  /** `null` when the session has no investigation or the investigation is gone. */
  investigation_status: InvestigationStatus | null;
  investigation_deleted_at: string | null;
}

/**
 * Why a session cannot open in the agent panel and its requests cannot be
 * approved (`decideRequest` refuses), or `null` when they can: open is the
 * rule of the domain (`isOpenInvestigation`). Each says what the person can do
 * instead.
 */
export function closedNote(
  place: Pick<RunPlace, "investigation_id" | "investigation_status" | "investigation_deleted_at">,
): string | null {
  if (place.investigation_id === null) return null;
  const { investigation_status: status, investigation_deleted_at: deleted_at } = place;
  if (status === null) return "Investigação não encontrada: rejeite o pedido aqui.";
  if (isOpenInvestigation({ status, deleted_at })) return null;
  if (deleted_at !== null) return "Investigação excluída: restaure-a para aprovar, ou rejeite o pedido aqui.";
  const label = INVESTIGATION_STATUS_LABEL[status].toLowerCase();
  return `Investigação ${label}: reabra-a para aprovar, ou rejeite o pedido aqui.`;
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
        closedNote: closedNote(place),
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
            s.investigation_id, i.title AS investigation_title,
            i.status AS investigation_status, i.deleted_at AS investigation_deleted_at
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

/**
 * How many requests the queue lists, without reading them: the same joins as
 * `pendingApprovals`, so a closed or deleted case still counts, as on the tab.
 */
export async function pendingApprovalCount(db: SqlDriver): Promise<number> {
  const [row] = await db.select<{ n: number }>(
    `SELECT count(*) AS n FROM approval a
     JOIN agent_run r ON r.id = a.run_id
     JOIN agent_session s ON s.id = r.session_id
     WHERE a.status = 'pending'`,
  );
  return row?.n ?? 0;
}

/** What the badge of the review reads. */
export const BADGE_TABLES = [...new Set([...REVIEW_TABLES, ...APPROVAL_TABLES])];

/** The badge of the review in the sidebar: the proposals that wait plus the requests of the agent. */
export async function reviewBadgeCount(db: SqlDriver): Promise<number> {
  const counts = await pendingCounts(db);
  return counts.total + (await pendingApprovalCount(db));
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

/**
 * Says in a live region what became of a request that left the queue. The line
 * is cleared first: a region whose text does not change says nothing, so two
 * approvals in a row would be heard once. When two answers cross, only the
 * request decided last is said.
 */
export function announcer(set: (text: string) => void) {
  let latest = 0;
  return (status: Promise<ApprovalStatus | undefined>) => {
    const asked = ++latest;
    set("");
    void status.then(
      (s) => asked === latest && set(leftText(s)),
      () => asked === latest && set(leftText(undefined)),
    );
  };
}

/**
 * Whether the focus left the list for something outside it, as a button of the
 * agent panel. Focus that falls to nothing, when a decided card leaves or a
 * native dialog opens, has not left.
 */
export function focusLeft(list: Pick<Node, "contains"> | null, to: EventTarget | null): boolean {
  return to !== null && !list?.contains(to as Node);
}
