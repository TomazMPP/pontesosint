/** What agents and tools proposed, one table per run, waiting for a person. */
import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Check, ListChecks, Pencil, X } from "lucide-react";
import { entityHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { BatchBar, DataTable, type Column } from "@/components/domain/data-table";
import { OriginBadge } from "@/components/domain/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import type { NoteDraft } from "@/features/notes/draft";
import { confirmAction } from "@/lib/confirm";
import { db, userCtx } from "@/lib/db";
import { formatDateTime } from "@/lib/utils";
import { listPending, REVIEW_TABLES, reviewMany, type PendingGroup, type PendingItem } from "@/repo/review";
import { EditDialog } from "./EditDialog";
import { decisionText, itemKey, sentenceText, withoutDecided } from "./pending";
import { loadProposal, type Proposal } from "./proposal";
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
  // It stays in state while the dialog closes, so it does not go blank on the way out.
  const [editing, setEditing] = useState<{ item: PendingItem; proposal: Proposal; open: boolean } | null>(null);
  /** Texts of notes that were written and not saved, by note id. */
  const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({});
  /** The row the keyboard is on, shown in full while nothing is selected. */
  const [focused, setFocused] = useState<string | null>(null);
  const [result, setResult] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  /** The row being decided and its place in the list: focus goes there when the row leaves. */
  const leaving = useRef({ key: "", index: 0 });
  /** What opened a dialog: focus goes back there when nothing was decided. */
  const opener = useRef<Element | null>(null);
  const chordAt = useRef(-CHORD_MS);
  /** The row the pointer pressed first in a double click. */
  const pressed = useRef<Element | null>(null);

  const items = useMemo(() => (data ?? []).flatMap((g) => g.items), [data]);
  // A row that left the queue must not be touched by a batch action.
  const selection = useMemo(() => new Set(items.map(itemKey).filter((key) => chosen.has(key))), [items, chosen]);
  const selected = items.filter((i) => selection.has(itemKey(i)));
  const shown = selection.size === 0 ? focused : selection.size === 1 ? [...selection][0] : null;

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

  // Always a row or the very control that was used: left alone, the dialog would
  // focus the first button of the row, which accepts.
  const returnFocus = (): false => {
    if (!rejecting && !editing?.open) {
      const from = opener.current;
      const target = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : nextRow();
      queueMicrotask(() => target?.focus());
    }
    return false;
  };

  const decide = async (targets: PendingItem[], state: "accepted" | "rejected", reason?: string) => {
    setResult("");
    leave(targets[0]);
    const done = await reviewMany(userCtx(reason), targets, state);
    opener.current = null;
    setChosen((keys) => withoutDecided(keys, targets));
    setResult(decisionText(done.length, state));
  };
  const keepDraft = (id: string, draft: NoteDraft | null) =>
    setDrafts(({ [id]: _, ...others }) => (draft ? { ...others, [id]: draft } : others));
  const hasDraft = (item: PendingItem) => item.kind === "note" && !!drafts[item.id];

  const accept = useAction(
    async (targets: PendingItem[]) => {
      const unsaved = targets.filter(hasDraft);
      const ok =
        unsaved.length === 0 ||
        (await confirmAction(
          "Aceitar sem o rascunho",
          unsaved.length === 1
            ? "A nota será aceita como foi proposta. O que você escreveu e não salvou será perdido."
            : `${unsaved.length} notas serão aceitas como foram propostas. O que você escreveu nelas e não salvou será perdido.`,
          "Aceitar",
        ));
      if (!ok) return;
      await decide(targets, "accepted");
      for (const { id } of unsaved) keepDraft(id, null);
    },
    { error: "Não foi possível aceitar. Nada saiu da fila." },
  );
  const acceptEdited = useAction((item: PendingItem) => decide([item], "accepted"), {
    error: "A edição foi salva, mas não foi possível aceitar. A proposta continua na fila.",
  });
  const load = useAction(
    async (item: PendingItem) => setEditing({ item, proposal: await loadProposal(db, item), open: true }),
    { error: "Não foi possível abrir a edição" },
  );
  const busy = accept.isPending || acceptEdited.isPending || load.isPending;

  const askReject = (targets: PendingItem[]) => {
    leave(targets[0]);
    opener.current = document.activeElement;
    setRejecting(targets);
  };

  const edit = (item: PendingItem) => {
    if (item.kind === "entity") return void navigate(entityHref(item.id));
    if (busy) return;
    leave(item);
    opener.current = document.activeElement;
    load.mutate(item);
  };
  const closeEdit = () => setEditing((e) => e && { ...e, open: false });

  const onKey = (e: KeyboardEvent) => {
    const row = e.target as HTMLElement;
    if (row.parentElement?.tagName !== "TBODY" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const key = e.key.toLowerCase();
    // "g r" goes to another screen; its second key is not a decision.
    const inChord = e.timeStamp - chordAt.current < CHORD_MS;
    chordAt.current = key === "g" ? e.timeStamp : -CHORD_MS;
    if (inChord || e.repeat || busy || (key !== "a" && key !== "r")) return;
    const item = items[rowsInView().indexOf(row)];
    if (!item) return;
    e.preventDefault();
    if (key === "a") accept.mutate([item]);
    else askReject([item]);
  };

  // A held Enter does not act on the row that takes the place of the decided one.
  const onKeyCapture = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Not on a click: the list would move under the pointer before the click ends.
  const onFocus = (e: FocusEvent) => {
    const item = items[rowsInView().indexOf(e.target as HTMLElement)];
    if (item && e.target.matches(":focus-visible")) setFocused(itemKey(item));
  };

  // A decided row leaves between the two clicks: the second one is not meant for the row that took its place.
  const onSecondClick = (e: MouseEvent) => {
    const row = (e.target as Element).closest("tr");
    if (e.detail === 1) pressed.current = row;
    else if (e.detail > 1 && row !== pressed.current) e.stopPropagation();
  };

  const columns: Column<PendingItem>[] = [
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      cell: (item) => {
        const text = sentenceText(item);
        const editLabel = item.kind === "entity" ? "Editar" : "Editar e aceitar";
        return (
          <div className="flex justify-end gap-0.5">
            <Tip content="Aceitar" shortcut="A">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Aceitar: ${text}`}
                disabled={busy}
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
                disabled={busy}
                onClick={() => askReject([item])}
              >
                <X />
              </Button>
            </Tip>
            <Tip content={editLabel} shortcut="Enter">
              <Button variant="ghost" size="icon-sm" aria-label={`${editLabel}: ${text}`} onClick={() => edit(item)}>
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

  if (error && !data) {
    return <EmptyState title="Não foi possível ler a fila" description={`Nada foi alterado. ${error.message}`} />;
  }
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
        <div
          ref={listRef}
          onKeyDownCapture={onKeyCapture}
          onKeyDown={onKey}
          onFocus={onFocus}
          onClickCapture={onSecondClick}
          onDoubleClickCapture={onSecondClick}
          onClick={(e) => {
            if (e.detail > 0) setFocused(null);
          }}
          className="flex flex-col gap-4 pb-4"
        >
          {data.map((group) => (
            <DataTable
              key={group.key}
              aria-label={`Propostas: ${group.title ?? "sem execução registrada"}`}
              rows={group.items}
              columns={[
                {
                  id: "proposal",
                  header: <RunHeading group={group} />,
                  cell: (item) => (
                    <ProposalCell item={item} open={itemKey(item) === shown} unsaved={hasDraft(item)} />
                  ),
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
        <Button variant="ghost" disabled={busy} onClick={() => accept.mutate(selected)}>
          <Check /> Aceitar
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => askReject(selected)}>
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
        finalFocus={returnFocus}
      />
      {editing && (
        <EditDialog
          proposal={editing.proposal}
          kept={drafts[editing.item.id]}
          keep={(draft) => keepDraft(editing.item.id, draft)}
          open={editing.open}
          onClose={closeEdit}
          onSaved={() => {
            closeEdit();
            acceptEdited.mutate(editing.item);
          }}
          finalFocus={returnFocus}
        />
      )}
    </div>
  );
}
