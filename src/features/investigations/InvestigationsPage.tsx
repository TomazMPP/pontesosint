/** List of investigations. `?new=1` opens the creation dialog. */
import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { FolderSearch, Plus } from "lucide-react";
import { investigationHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { DataTable, type Column } from "@/components/domain/data-table";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Kbd, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { INVESTIGATION_STATUS_LABEL } from "@/domain/model";
import { userCtx } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/utils";
import {
  createInvestigation,
  INVESTIGATION_SUMMARY_TABLES,
  listInvestigations,
  restoreInvestigation,
  type InvestigationSummary,
  type NewInvestigation,
} from "@/repo/investigations";
import { filterInvestigations, viewOptions, type InvestigationView } from "./filter";
import { InvestigationDialog } from "./InvestigationDialog";
import { useNarrow } from "./useNarrow";

type Row = InvestigationSummary;
const rowKey = (i: Row) => i.id;

const TITLE: Column<Row> = {
  id: "title",
  header: "Título",
  className: "w-full max-w-0",
  sort: (i) => i.title,
  cell: (i) => (
    <Link
      to={investigationHref(i.id)}
      tabIndex={-1}
      title={i.title}
      className="rounded-sm font-medium outline-none hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
    >
      {i.title}
    </Link>
  ),
};

const STATUS: Column<Row> = {
  id: "status",
  header: "Status",
  sort: (i) => INVESTIGATION_STATUS_LABEL[i.status],
  cell: (i) => <span className="text-muted-foreground">{INVESTIGATION_STATUS_LABEL[i.status]}</span>,
};

const count = (id: string, header: string, value: (i: Row) => number): Column<Row> => ({
  id,
  header,
  align: "right",
  sort: value,
  cell: (i) => <span className="tabular text-muted-foreground">{value(i)}</span>,
});

const COUNTS = [
  count("members", "Membros", (i) => i.entity_count),
  count("evidence", "Evidências", (i) => i.evidence_count),
  count("notes", "Notas", (i) => i.note_count),
];

const UPDATED: Column<Row> = {
  id: "updated",
  header: "Atualizada",
  align: "right",
  sort: (i) => i.updated_at,
  cell: (i) => (
    <time dateTime={i.updated_at} title={formatDateTime(i.updated_at)} className="tabular text-muted-foreground">
      {formatRelative(i.updated_at)}
    </time>
  ),
};

export function InvestigationsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const setInvestigation = useUi((s) => s.setInvestigation);
  const [view, setView] = useState<InvestigationView>("open");
  const [text, setText] = useState("");
  const [tableRef, narrow] = useNarrow(600);

  const { data, error } = useDb(
    ["investigations", "all"],
    (db) => listInvestigations(db, { includeDeleted: true }),
    INVESTIGATION_SUMMARY_TABLES,
    { keepPrevious: true },
  );
  const rows = useMemo(() => filterInvestigations(data ?? [], view, text), [data, view, text]);

  const setCreating = (open: boolean) =>
    setParams(
      (p) => {
        if (open) p.set("new", "1");
        else p.delete("new");
        return p;
      },
      { replace: true },
    );

  const create = async (input: NewInvestigation) => {
    const row = await createInvestigation(userCtx(), input);
    setInvestigation(row.id);
    void navigate(investigationHref(row.id), { replace: true });
  };

  const { mutate: restore, isPending: restoring } = useAction(
    (id: string) => restoreInvestigation(userCtx(), id),
    { success: "Investigação restaurada" },
  );

  const columns = useMemo(() => {
    const base = narrow ? [TITLE, STATUS, UPDATED] : [TITLE, STATUS, ...COUNTS, UPDATED];
    if (view !== "deleted") return base;
    const action: Column<Row> = {
      id: "restore",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (i) => (
        <Button size="xs" disabled={restoring} aria-label={`Restaurar ${i.title}`} onClick={() => restore(i.id)}>
          Restaurar
        </Button>
      ),
    };
    return narrow ? [TITLE, action] : [...base, action];
  }, [narrow, view, restore, restoring]);

  const newButton = (
    <Button variant="default" onClick={() => setCreating(true)}>
      <Plus /> Nova investigação
    </Button>
  );

  return (
    <Page>
      <PageHeader title="Investigações" actions={newButton} />
      {data && data.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filtrar por título, propósito ou resumo"
            aria-label="Filtrar investigações"
            className="h-7 max-w-72 min-w-40 flex-1"
          />
          <Select
            value={view}
            onValueChange={setView}
            options={viewOptions(data)}
            aria-label="Filtrar por status"
            className="h-7 w-44"
          />
        </div>
      )}
      <PageBody>
        <div ref={tableRef}>
          {error && !data ? (
            <EmptyState
              icon={<FolderSearch />}
              title="Não foi possível ler as investigações"
              description={error.message}
            />
          ) : !data ? (
            <Spinner className="mx-6 my-4" />
          ) : data.length === 0 ? (
            <EmptyState
              icon={<FolderSearch />}
              title="Nenhuma investigação ainda"
              description={
                <>
                  Uma investigação reúne membros da base global, notas, evidências e canvas sobre um mesmo propósito.
                  Também pela paleta, com <Kbd>Ctrl K</Kbd>.
                </>
              }
              action={newButton}
            />
          ) : (
            <DataTable
              aria-label="Investigações"
              rows={rows}
              columns={columns}
              rowKey={rowKey}
              onOpen={(i) => void navigate(investigationHref(i.id))}
              empty={
                view === "open" && !text ? (
                  <EmptyState
                    title="Nenhuma investigação aberta"
                    description="As encerradas, arquivadas e excluídas aparecem ao mudar o filtro de status."
                    action={newButton}
                  />
                ) : (
                  <EmptyState
                    title="Nada neste filtro"
                    description="Nenhuma investigação corresponde ao texto e ao status escolhidos."
                    action={
                      <Button
                        onClick={() => {
                          setText("");
                          setView("open");
                        }}
                      >
                        Limpar filtros
                      </Button>
                    }
                  />
                )
              }
            />
          )}
        </div>
      </PageBody>
      <InvestigationDialog open={params.get("new") === "1"} onOpenChange={setCreating} onSubmit={create} />
    </Page>
  );
}
