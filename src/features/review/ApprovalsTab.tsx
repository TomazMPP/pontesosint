/**
 * What the agent asked to do and only a person may allow (docs/agente.md,
 * section 7), one block per session. Deciding here is the same as deciding in
 * the agent panel: the run goes on from where it waited.
 */
import { useEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent } from "react";
import { PanelRight, ShieldCheck } from "lucide-react";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { Button } from "@/components/ui/button";
import { EmptyState, ReadError, Spinner } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { isOpenInvestigation } from "@/domain/model";
import { ApprovalCard } from "@/features/agent/ApprovalCard";
import { usePanel } from "@/features/agent/panel-store";
import { db } from "@/lib/db";
import type { SqlDriver } from "@/lib/db/driver";
import { formatDateTime } from "@/lib/utils";
import { getApproval } from "@/repo/approvals";
import { getInvestigation } from "@/repo/investigations";
import {
  announcer,
  APPROVAL_TABLES,
  closedNote,
  focusLeft,
  listApprovalQueue,
  type ApprovalGroup,
} from "./approvals";

/** The queue, shared by the tab and its count. */
export function useApprovalQueue() {
  return useDb(["review", "approvals"], listApprovalQueue, APPROVAL_TABLES);
}

/**
 * The agent panel shows the sessions of the active investigation, so a session
 * of another one opens with that investigation made active. The case is read
 * again first: the queue can be older than a change made elsewhere, and only
 * an open case (`isOpenInvestigation`) is made active. For one that is not,
 * the current case and the panel stay as they are, and a toast says why.
 */
export async function openInPanel(
  driver: SqlDriver,
  group: Pick<ApprovalGroup, "investigationId" | "sessionId">,
): Promise<void> {
  const { investigationId, sessionId } = group;
  if (investigationId !== null) {
    const investigation = await getInvestigation(driver, investigationId);
    if (!investigation || !isOpenInvestigation(investigation)) {
      const note = closedNote({
        investigation_id: investigationId,
        investigation_status: investigation?.status ?? null,
        investigation_deleted_at: investigation?.deleted_at ?? null,
      });
      toast.show("A sessão não abriu no painel", note ?? undefined);
      return;
    }
  }
  const ui = useUi.getState();
  if (ui.investigationId !== investigationId) ui.setInvestigation(investigationId);
  // The panel's scope for "no investigation" (features/agent/Workspace.tsx).
  usePanel.getState().show(investigationId ?? "none", sessionId);
  ui.setRightPanel("agent");
}

function SessionHeading({ group }: { group: ApprovalGroup }) {
  const active = useUi((s) => s.investigationId);
  const count = group.approvals.length;
  const where = group.investigationId === null ? "Sem investigação" : group.investigationTitle;
  const tip =
    active === group.investigationId
      ? "Abrir a sessão no painel do agente"
      : group.investigationId === null
        ? "Abrir a sessão no painel do agente e voltar à base global"
        : `Abrir a sessão no painel do agente e tornar ativa a investigação ${group.investigationTitle}`;
  return (
    <div className="sticky top-0 z-10 flex min-w-0 items-center gap-2 border-b border-border bg-background px-6 py-1.5">
      <h2 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
        <span className="min-w-0 font-semibold break-words">{group.sessionTitle}</span>
        <span className="tabular font-normal text-muted-foreground">
          {where} · {formatDateTime(group.approvals[0].created_at)} ·{" "}
          {count === 1 ? "1 pedido" : `${count} pedidos`}
        </span>
      </h2>
      {group.closedNote ? (
        <p className="max-w-64 text-right text-xs text-muted-foreground">{group.closedNote}</p>
      ) : (
        <Tip content={tip}>
          <Button
            variant="ghost"
            size="xs"
            aria-label={`Abrir no painel: ${group.sessionTitle}`}
            onClick={() =>
              openInPanel(db, group).catch((e: unknown) => toast.error("Não foi possível abrir a sessão", e))
            }
          >
            <PanelRight /> Abrir no painel
          </Button>
        </Tip>
      )}
    </div>
  );
}

export function ApprovalsTab() {
  const { data, error } = useApprovalQueue();
  const [result, setResult] = useState("");
  const say = useMemo(() => announcer(setResult), []);
  const listRef = useRef<HTMLDivElement>(null);
  /** The request whose card holds the focus: focus goes to the next card when it leaves. */
  const current = useRef<string | null>(null);
  const previous = useRef<string[]>([]);
  /** The card the pointer pressed first in a double click. */
  const pressed = useRef<Element | null>(null);

  const ids = useMemo(() => (data ?? []).flatMap((g) => g.approvals.map((a) => a.id)), [data]);
  const cards = () => [...(listRef.current?.querySelectorAll<HTMLElement>("[data-approval]") ?? [])];

  useEffect(() => {
    const before = previous.current;
    previous.current = ids;
    const from = current.current;
    if (!from || ids.includes(from)) return;
    current.current = null;
    // Only when the person was here: a decision made in the panel moves nothing.
    const active = document.activeElement;
    if (active !== document.body && !listRef.current?.contains(active)) return;
    // The card that came after it, or the last one; the card itself, not its first button, which approves.
    const next = before.slice(before.indexOf(from) + 1).find((id) => ids.includes(id)) ?? ids.at(-1);
    (cards().find((card) => card.dataset.approval === next) ?? listRef.current)?.focus();
    say(getApproval(db, from).then((approval) => approval?.status));
  }, [ids, say]);

  const onFocus = (e: FocusEvent) => {
    const card = (e.target as Element).closest<HTMLElement>("[data-approval]");
    current.current = card?.dataset.approval ?? null;
  };

  // The person went elsewhere: a request then decided in the panel moves nothing here.
  const onBlur = (e: FocusEvent) => {
    if (focusLeft(listRef.current, e.relatedTarget)) current.current = null;
  };

  // A decided card leaves between the two clicks: the second one is not meant for the card that took its place.
  const onSecondClick = (e: MouseEvent) => {
    const card = (e.target as Element).closest("[data-approval]");
    if (e.detail === 1) pressed.current = card;
    else if (e.detail > 1 && card !== pressed.current) e.stopPropagation();
  };

  if (error && !data) return <ReadError title="Não foi possível ler os pedidos do agente" error={error} />;
  if (!data) return <Spinner className="mx-6 my-4" />;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-2.5 text-xs text-muted-foreground">
        {ids.length > 0 && (
          <p>Aprovar executa o pedido em seu nome. Pedidos críticos abrem também a confirmação do sistema.</p>
        )}
        <p role="status" className="tabular text-foreground">
          {result}
        </p>
      </div>
      {ids.length === 0 ? (
        <div ref={listRef} tabIndex={-1} className="outline-none">
          <EmptyState
            icon={<ShieldCheck />}
            title="Nenhum pedido do agente"
            description="Quando o agente precisa da sua decisão, como para buscar fora da máquina, excluir ou consolidar registros, o pedido espera aqui."
            action={<Button onClick={() => useUi.getState().setRightPanel("agent")}>Abrir o agente</Button>}
          />
        </div>
      ) : (
        <div
          ref={listRef}
          tabIndex={-1}
          onFocus={onFocus}
          onBlur={onBlur}
          onClickCapture={onSecondClick}
          onDoubleClickCapture={onSecondClick}
          className="flex flex-col gap-4 pb-4 outline-none"
        >
          {data.map((group) => (
            <section key={group.sessionId} aria-label={`Pedidos da sessão ${group.sessionTitle}`}>
              <SessionHeading group={group} />
              <ul className="flex max-w-3xl flex-col gap-3 px-6 pt-3">
                {/*
                 * The card takes the focus, not the item: the card is named, and
                 * a name on the item too would be read twice. Out of the tab order.
                 */}
                {group.approvals.map((approval) => (
                  <li key={approval.id}>
                    <ApprovalCard
                      approval={approval}
                      noApprove={group.closedNote}
                      data-approval={approval.id}
                      tabIndex={-1}
                      className="outline-none focus-visible:shadow-[0_0_0_1px_var(--ring)]"
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
