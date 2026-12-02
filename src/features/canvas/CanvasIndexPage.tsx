/** The canvases of the active investigation. */
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Plus, Waypoints } from "lucide-react";
import { canvasHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { CANVAS_TABLES, createCanvas, listCanvases, restoreCanvas, type CanvasSummary } from "@/repo/canvas";
import { getInvestigation, INVESTIGATION_TABLES } from "@/repo/investigations";
import { userCtx } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/utils";
import { DataTable, type Column } from "@/components/domain/data-table";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, SectionHeader, Spinner } from "@/components/ui/misc";
import { NameDialog } from "./NameDialog";

export function CanvasIndexPage() {
  const investigationId = useUi((s) => s.investigationId);
  return investigationId ? (
    <Canvases key={investigationId} investigationId={investigationId} />
  ) : (
    <Page>
      <PageHeader title="Canvas" />
      <EmptyState
        icon={<Waypoints />}
        title="Nenhuma investigação ativa"
        description="Cada canvas pertence a uma investigação. Escolha uma para ver os canvases dela."
        action={<Link to="/investigations" className={buttonVariants()}>Ver investigações</Link>}
      />
    </Page>
  );
}

function Canvases({ investigationId }: { investigationId: string }) {
  const navigate = useNavigate();
  const [naming, setNaming] = useState(false);
  const { data: investigation } = useDb(
    ["investigation", investigationId],
    (db) => getInvestigation(db, investigationId),
    INVESTIGATION_TABLES,
  );
  const { data, error } = useDb(
    ["canvases", investigationId, "all"],
    (db) => listCanvases(db, investigationId, { includeDeleted: true }),
    CANVAS_TABLES,
  );
  const open = (c: { id: string }) => void navigate(canvasHref(c.id));
  const create = useAction((name: string) => createCanvas(userCtx(), investigationId, name), {
    error: "O canvas não foi criado",
  });

  const newButton = (
    <Button variant="default" onClick={() => setNaming(true)}>
      <Plus />
      Novo canvas
    </Button>
  );

  return (
    <Page>
      <PageHeader title="Canvas" description={investigation?.title} actions={newButton} />
      <PageBody>
        {error && !data ? (
          <EmptyState title="Não foi possível ler os canvases" description={`Nada foi alterado. ${error.message}`} />
        ) : !data ? (
          <Spinner className="mx-6 my-4" />
        ) : (
          <>
            <DataTable
              aria-label="Canvases da investigação"
              rows={data.filter((c) => !c.deleted_at)}
              columns={COLUMNS}
              rowKey={(c) => c.id}
              onOpen={open}
              empty={
                <EmptyState
                  icon={<Waypoints />}
                  title="Nenhum canvas nesta investigação"
                  description="Um canvas mostra entidades, evidências e notas da base e as relações entre elas."
                  action={newButton}
                />
              }
            />
            <DeletedCanvases canvases={data.filter((c) => c.deleted_at)} />
          </>
        )}
      </PageBody>
      {naming && (
        <NameDialog
          title="Novo canvas"
          confirmLabel="Criar"
          onSubmit={(name) => create.mutate(name, { onSuccess: open })}
          onClose={() => setNaming(false)}
        />
      )}
    </Page>
  );
}

const COLUMNS: Column<CanvasSummary>[] = [
  {
    id: "name",
    header: "Nome",
    className: "w-full max-w-0",
    sort: (c) => c.name,
    cell: (c) => (
      <Link to={canvasHref(c.id)} className="font-medium hover:underline">
        {c.name}
      </Link>
    ),
  },
  {
    id: "nodes",
    header: "Itens",
    align: "right",
    sort: (c) => c.node_count,
    cell: (c) => <span className="tabular text-muted-foreground">{c.node_count}</span>,
  },
  {
    id: "updated",
    header: "Alterado",
    align: "right",
    sort: (c) => c.updated_at,
    cell: (c) => (
      <time dateTime={c.updated_at} title={formatDateTime(c.updated_at)} className="tabular text-muted-foreground">
        {formatRelative(c.updated_at)}
      </time>
    ),
  },
];

function DeletedCanvases({ canvases }: { canvases: CanvasSummary[] }) {
  const restore = useAction((id: string) => restoreCanvas(userCtx(), id), {
    success: "Canvas restaurado",
    error: "O canvas não foi restaurado",
  });
  if (canvases.length === 0) return null;
  return (
    <section aria-label="Canvases excluídos">
      <SectionHeader className="mt-6 px-6" title="Excluídos" count={canvases.length} />
      <ul>
        {canvases.map((c) => (
          <li key={c.id} className="flex min-h-9 items-center gap-2 border-b border-border/60 px-6 text-sm">
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.name}</span>
            <Button
              size="xs"
              disabled={restore.isPending}
              aria-label={`Restaurar ${c.name}`}
              onClick={() => restore.mutate(c.id)}
            >
              Restaurar
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
