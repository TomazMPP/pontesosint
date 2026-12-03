/** Reports of the active investigation, or of all of them. */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { FileText, Plus } from "lucide-react";
import { investigationHref, reportHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { DataTable, type Column } from "@/components/domain/data-table";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ReadError, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { normalizeText } from "@/domain/normalize";
import { userCtx } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/utils";
import { INVESTIGATION_TABLES } from "@/repo/investigations";
import { deleteReport, listReports, REPORT_TABLES, restoreReport, type ReportSummary } from "@/repo/reports";
import { NewReportDialog } from "./NewReportDialog";

type Row = ReportSummary;
type View = "active" | "all" | "deleted";
const rowKey = (r: Row) => r.id;

const VIEW_LABEL: Record<View, string> = {
  active: "Investigação ativa",
  all: "Todas as investigações",
  deleted: "Excluídos",
};

function stateText(r: Row): string {
  if (r.status === "final") return `Final, versão ${r.last_version}`;
  return r.last_version > 0 ? `Rascunho, após a versão ${r.last_version}` : "Rascunho";
}

const TITLE: Column<Row> = {
  id: "title",
  header: "Título",
  className: "w-full max-w-0",
  sort: (r) => r.title,
  cell: (r) => (
    <Link
      to={reportHref(r.id)}
      tabIndex={-1}
      className="rounded-sm font-medium outline-none hover:underline focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
    >
      {r.title}
    </Link>
  ),
};

const INVESTIGATION: Column<Row> = {
  id: "investigation",
  header: <span className="max-md:hidden">Investigação</span>,
  className: "max-w-56 max-md:hidden",
  sort: (r) => r.investigation_title,
  cell: (r) => (
    <Link to={investigationHref(r.investigation_id)} tabIndex={-1} className="text-muted-foreground hover:underline">
      {r.investigation_title}
    </Link>
  ),
};

const STATE: Column<Row> = {
  id: "state",
  header: "Estado",
  sort: stateText,
  cell: (r) => <span className="text-muted-foreground">{stateText(r)}</span>,
};

const UPDATED: Column<Row> = {
  id: "updated",
  header: <span className="max-sm:hidden">Alterado</span>,
  align: "right",
  className: "max-sm:hidden",
  sort: (r) => r.updated_at,
  cell: (r) => (
    <time dateTime={r.updated_at} title={formatDateTime(r.updated_at)} className="tabular text-muted-foreground">
      {formatRelative(r.updated_at)}
    </time>
  ),
};

function inView(r: Row, view: View, investigationId: string | null): boolean {
  if (view === "deleted") return r.deleted_at !== null;
  return r.deleted_at === null && (view === "all" || r.investigation_id === investigationId);
}

export function ReportsPage() {
  const navigate = useNavigate();
  const investigationId = useUi((s) => s.investigationId);
  const [chosen, setView] = useState<View>("active");
  const view = chosen === "active" && !investigationId ? "all" : chosen;
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const [removed, setRemoved] = useState<Row | null>(null);

  const { data, error } = useDb(
    ["reports"],
    (db) => listReports(db, { includeDeleted: true }),
    [...REPORT_TABLES, ...INVESTIGATION_TABLES],
    { keepPrevious: true },
  );
  const rows = useMemo(() => {
    const q = normalizeText(text);
    return (data ?? []).filter(
      (r) => inView(r, view, investigationId) && (!q || normalizeText(`${r.title} ${r.investigation_title}`).includes(q)),
    );
  }, [data, view, investigationId, text]);

  const { mutate: restore, isPending: restoring } = useAction(async (row: Row) => {
    await restoreReport(userCtx(), row.id);
    setRemoved(null);
  });
  const { mutate: remove, isPending: removing } = useAction(async (row: Row) => {
    await deleteReport(userCtx(), row.id);
    setRemoved(row);
  });

  const columns = useMemo(() => {
    const action: Column<Row> = {
      id: "action",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (r) =>
        view === "deleted" ? (
          <Button size="xs" disabled={restoring} aria-label={`Restaurar ${r.title}`} onClick={() => restore(r)}>
            Restaurar
          </Button>
        ) : (
          <Button size="xs" variant="ghost" disabled={removing} aria-label={`Excluir ${r.title}`} onClick={() => remove(r)}>
            Excluir
          </Button>
        ),
    };
    return [TITLE, INVESTIGATION, STATE, UPDATED, action];
  }, [view, restore, restoring, remove, removing]);

  const newButton = (
    <Button variant="default" onClick={() => setCreating(true)}>
      <Plus /> Novo relatório
    </Button>
  );

  return (
    <Page>
      <PageHeader title="Relatórios" actions={newButton} />
      {data && data.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filtrar por título ou investigação"
            aria-label="Filtrar relatórios"
            className="h-7 max-w-72 min-w-40 flex-1"
          />
          <Select
            value={view}
            onValueChange={(v) => setView(v as View)}
            options={(Object.keys(VIEW_LABEL) as View[])
              .filter((v) => v !== "active" || investigationId)
              .map((v) => ({ value: v, label: VIEW_LABEL[v] }))}
            aria-label="Relatórios mostrados"
            className="h-7 w-48"
          />
        </div>
      )}
      {removed && (
        <div role="status" className="flex shrink-0 items-center gap-2 px-6 pb-3 text-sm text-muted-foreground">
          <span className="min-w-0 truncate">"{removed.title}" foi excluído.</span>
          <Button size="xs" disabled={restoring} onClick={() => restore(removed)}>
            Desfazer
          </Button>
        </div>
      )}
      <PageBody>
        {!data &&
          (error ? (
            <ReadError title="Não foi possível ler os relatórios" error={error} />
          ) : (
            <Spinner className="mx-6 my-4" />
          ))}
        {data?.length === 0 && (
          <EmptyState
            icon={<FileText />}
            title="Nenhum relatório"
            description="Relatórios reúnem o que uma investigação afirma, com a fonte de cada afirmação e versões que não mudam."
            action={newButton}
          />
        )}
        {data && data.length > 0 && (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={rowKey}
            onOpen={(r) => void navigate(reportHref(r.id))}
            aria-label="Relatórios"
            empty={
              <EmptyState
                title={view === "active" ? "Nenhum relatório desta investigação" : "Nenhum relatório aqui"}
                description={text ? "Nenhum título combina com o filtro." : "Os relatórios desta lista aparecem aqui."}
                action={text ? <Button onClick={() => setText("")}>Limpar filtro</Button> : newButton}
              />
            }
          />
        )}
      </PageBody>
      <NewReportDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(report) => void navigate(reportHref(report.id))}
      />
    </Page>
  );
}
