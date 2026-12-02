/** What agents and tools proposed, one table per run, waiting for a person. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Check, ListChecks, Pencil, X } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { BatchBar, DataTable, type Column } from "@/components/domain/data-table";
import { OriginBadge } from "@/components/domain/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { userCtx } from "@/lib/db";
import { formatDateTime } from "@/lib/utils";
import { listPending, REVIEW_TABLES, reviewMany, type PendingGroup, type PendingItem } from "@/repo/review";
import { decisionText, itemKey, ownerHref, sentenceText } from "./pending";
import { ProposalCell } from "./ProposalCell";
import { RejectDialog } from "./RejectDialog";

const TABLES = [...REVIEW_TABLES, "citation"];
const NONE: ReadonlySet<string> = new Set();
/** Time the global "g <key>" shortcut waits for its second key. */
const CHORD_MS = 1200;

/** Header of a run's table: it stays in view while its proposals scroll. */
function RunHeading({ group }: { group: PendingGroup }) {
  const count = group.items.length;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5 text-xs tracking-normal normal-case">
      <OriginBadge origin={group.origin} />
      <span className="min-w-0 font-semibold break-words text-foreground">
        {group.title ?? "Sem execução registrada"}
      </span>
      <span className="tabular font-normal text-muted-foreground">
        {formatDateTime(group.date)} · {count === 1 ? "1 proposta" : `${count} propostas`}
      </span>
    </span>
  );
}

export function PendingTab() {
  const navigate = useNavigate();
  const { data, error } = useDb(["review", "pending"], listPending, TABLES);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const [rejecting, setRejecting] = useState<PendingItem[] | null>(null);
  const [result, setResult] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  /** The row being decided and its place in the list: focus goes there when the row leaves. */
  const leaving = useRef({ key: "", index: 0 });
  const chordAt = useRef(-CHORD_MS);

  const items = useMemo(() => (data ?? []).flatMap((g) => g.items), [data]);
  // A row that left the queue must not be touched by a batch action.
  const selection = useMemo(() => new Set(items.map(itemKey).filter((key) => chosen.has(key))), [items, chosen]);
  const selected = items.filter((i) => selection.has(itemKey(i)));

  // The tables show the items in this order, so a row and its item share the index.
  const rowsInView = () => [...(listRef.current?.querySelectorAll<HTMLElement>("tbody > tr") ?? [])];
  const nextRow = (): HTMLElement | null => {
    const rows = rowsInView();
    return rows[Math.min(leaving.current.index, rows.length - 1)] ?? null;
  };

  useEffect(() => {
    const { key, index } = leaving.current;
    if (!key || items.some((i) => itemKey(i) === key)) return;
    const active = document.activeElement;
    if (active === document.body || listRef.current?.contains(active)) nextRow()?.focus();
    leaving.current = { key: "", index };
  }, [items]);

  const leave = (item: PendingItem) => {
    const key = itemKey(item);
    leaving.current = { key, index: Math.max(0, items.findIndex((i) => itemKey(i) === key)) };
  };

  const askReject = (targets: PendingItem[]) => {
    leave(targets[0]);
    setRejecting(targets);
  };

  const decide = async (targets: PendingItem[], state: "accepted" | "rejected", reason?: string) => {
    setResult("");
    leave(targets[0]);
    const done = await reviewMany(userCtx(reason), targets, state);
    setChosen(NONE);
    setResult(decisionText(done.length, state));
  };
  const accept = useAction((targets: PendingItem[]) => decide(targets, "accepted"), {
    error: "Não foi possível aceitar",
  });

  const edit = (item: PendingItem) => {
    const href = ownerHref(item);
    if (href) navigate(href);
    else useUi.getState().select({ kind: item.kind, id: item.id });
  };

  const onKey = (e: KeyboardEvent) => {
    const row = e.target as HTMLElement;
    if (row.parentElement?.tagName !== "TBODY" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const key = e.key.toLowerCase();
    // "g r" goes to another screen; its second key is not a decision.
    const inChord = e.timeStamp - chordAt.current < CHORD_MS;
    chordAt.current = key === "g" ? e.timeStamp : -CHORD_MS;
    if (inChord || e.repeat || accept.isPending || (key !== "a" && key !== "r")) return;
    const item = items[rowsInView().indexOf(row)];
    if (!item) return;
    e.preventDefault();
    if (key === "a") accept.mutate([item]);
    else askReject([item]);
  };

  const columns: Column<PendingItem>[] = [
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      cell: (item) => {
        const text = sentenceText(item);
        return (
          <div className="flex justify-end gap-0.5">
            <Tip content="Aceitar" shortcut="A">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Aceitar: ${text}`}
                disabled={accept.isPending}
                onClick={() => accept.mutate([item])}
              >
                <Check />
              </Button>
            </Tip>
            <Tip content="Rejeitar" shortcut="R">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Rejeitar: ${text}`}
                disabled={accept.isPending}
                onClick={() => askReject([item])}
              >
                <X />
              </Button>
            </Tip>
            <Tip content="Editar" shortcut="Enter">
              <Button variant="ghost" size="icon-sm" aria-label={`Editar: ${text}`} onClick={() => edit(item)}>
                <Pencil />
              </Button>
            </Tip>
          </div>
        );
      },
      width: "7.5rem",
      className: "py-2 align-top",
    },
  ];

  if (error && !data) return <EmptyState title="Não foi possível ler a fila" description={error.message} />;
  if (!data) return <Spinner className="mx-6 my-4" />;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-2.5 text-xs text-muted-foreground">
        {items.length > 0 && <p>Aceitar não muda o status: uma alegação aceita continua alegação.</p>}
        <p role="status" className="tabular text-foreground">
          {result}
        </p>
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={<ListChecks />}
          title="Nada aguardando revisão"
          description="Aqui ficam as propostas do agente e das ferramentas até você aceitar ou rejeitar cada uma."
          action={
            <Link to="/tools" className={buttonVariants()}>
              Abrir ferramentas
            </Link>
          }
        />
      ) : (
        <div ref={listRef} onKeyDown={onKey} className="flex flex-col gap-4 pb-4">
          {data.map((group) => (
            <DataTable
              key={group.key}
              aria-label={`Propostas: ${group.title ?? "sem execução registrada"}`}
              rows={group.items}
              columns={[
                {
                  id: "proposal",
                  header: <RunHeading group={group} />,
                  cell: (item) => <ProposalCell item={item} />,
                  className: "w-full max-w-0 whitespace-normal",
                },
                ...columns,
              ]}
              rowKey={itemKey}
              onSelect={(item) => useUi.getState().select({ kind: item.kind, id: item.id })}
              onOpen={edit}
              selection={selection}
              onSelectionChange={setChosen}
            />
          ))}
        </div>
      )}
      <BatchBar count={selected.length} onClear={() => setChosen(NONE)}>
        <Button variant="ghost" disabled={accept.isPending} onClick={() => accept.mutate(selected)}>
          <Check /> Aceitar
        </Button>
        <Button variant="ghost" disabled={accept.isPending} onClick={() => askReject(selected)}>
          <X /> Rejeitar
        </Button>
      </BatchBar>
      <RejectDialog
        open={!!rejecting}
        description={
          rejecting?.length === 1 ? sentenceText(rejecting[0]) : `${rejecting?.length ?? 0} propostas selecionadas`
        }
        onClose={() => setRejecting(null)}
        onConfirm={(reason) => decide(rejecting ?? [], "rejected", reason)}
        finalFocus={nextRow}
      />
    </div>
  );
}
