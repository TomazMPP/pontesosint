/** Every evidence of the base: table, filters, batch actions and a detail pane. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { FilePlus2, Paperclip } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { EVIDENCE_KIND_LABEL, RELIABILITY_LABEL, type EvidenceKind } from "@/domain/model";
import { EVIDENCE_TABLES, listEvidence, restoreEvidence, type EvidenceView } from "@/repo/evidence";
import { userCtx } from "@/lib/db";
import { onFilesDropped } from "@/lib/ipc";
import { formatBytes, formatDate, shortHash } from "@/lib/utils";
import { BatchBar, DataTable, type Column } from "@/components/domain/data-table";
import { Page, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { BatchActions } from "./BatchActions";
import { EvidenceDetail } from "./EvidenceDetail";
import { KIND_OPTIONS } from "./EvidenceFields";
import { useInvestigationsQuery, useWidth } from "./hooks";
import { ImportDialog } from "./ImportDialog";
import { matchesQuery } from "./view";

/** The whole base, even with an investigation open. */
const GLOBAL = "global";
const TABLES = [...EVIDENCE_TABLES, "citation", "source", "investigation_evidence"];
const LIMIT = 1000;
const ALL_KINDS = [{ value: "all" as const, label: "Todos os tipos" }, ...KIND_OPTIONS];
const NONE: ReadonlySet<string> = new Set();
const rowKey = (e: EvidenceView) => e.id;

function Source({ evidence: e }: { evidence: EvidenceView }) {
  if (!e.source_name) return <span className="text-faint-foreground">—</span>;
  return (
    <span className="text-muted-foreground" title={e.source_reliability ? RELIABILITY_LABEL[e.source_reliability] : undefined}>
      <span className="font-mono text-xs">{e.source_name}</span>
      {e.source_reliability && ` · ${e.source_reliability}`}
    </span>
  );
}

/** Columns in order, each with the table width from which it shows. */
const COLUMNS: (Column<EvidenceView> & { from: number })[] = [
  {
    id: "title",
    header: "Título",
    cell: (e) => <span title={e.title}>{e.title}</span>,
    sort: (e) => e.title,
    className: "w-full max-w-0",
    from: 0,
  },
  {
    id: "kind",
    header: "Tipo",
    cell: (e) => <span className="text-muted-foreground">{EVIDENCE_KIND_LABEL[e.kind]}</span>,
    sort: (e) => EVIDENCE_KIND_LABEL[e.kind],
    width: "9.5rem",
    from: 480,
  },
  {
    id: "source",
    header: "Fonte",
    cell: (e) => <Source evidence={e} />,
    sort: (e) => e.source_name,
    width: "11rem",
    from: 640,
  },
  {
    id: "size",
    header: "Tamanho",
    cell: (e) => <span className="tabular text-muted-foreground">{formatBytes(e.size)}</span>,
    sort: (e) => e.size,
    width: "5.5rem",
    align: "right",
    from: 900,
  },
  {
    id: "collected",
    header: "Coleta",
    cell: (e) => <span className="tabular text-muted-foreground">{formatDate(e.collected_at)}</span>,
    sort: (e) => e.collected_at,
    width: "6.5rem",
    from: 0,
  },
  {
    id: "published",
    header: "Publicação",
    cell: (e) => <span className="tabular text-muted-foreground">{formatDate(e.published_at)}</span>,
    sort: (e) => e.published_at,
    width: "6.5rem",
    from: 780,
  },
  {
    id: "hash",
    header: "SHA-256",
    cell: (e) => (
      <span className="font-mono text-xs text-muted-foreground" title={e.sha256 ?? undefined}>
        {shortHash(e.sha256)}
      </span>
    ),
    width: "7.5rem",
    from: 1000,
  },
  {
    id: "citations",
    header: "Citações",
    cell: (e) => <span className="tabular text-muted-foreground">{e.citation_count}</span>,
    sort: (e) => e.citation_count,
    width: "5.5rem",
    align: "right",
    from: 560,
  },
];

function RestoreButton({ id, title }: { id: string; title: string }) {
  const restore = useAction(() => restoreEvidence(userCtx(), id), {
    success: "Evidência restaurada",
    error: "Não foi possível restaurar. A evidência continua excluída.",
  });
  return (
    <Button
      size="xs"
      aria-label={`Restaurar ${title}`}
      disabled={restore.isPending}
      onClick={() => restore.mutate(undefined)}
    >
      Restaurar
    </Button>
  );
}

const RESTORE_COLUMN: Column<EvidenceView> = {
  id: "restore",
  header: <span className="sr-only">Ações</span>,
  cell: (e) => <RestoreButton id={e.id} title={e.title} />,
  width: "7rem",
  align: "right",
};

export function EvidencePage() {
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const active = useUi((s) => s.investigationId);
  const [kind, setKind] = useState<EvidenceKind | "all">("all");
  const [text, setText] = useState("");
  const [deleted, setDeleted] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  /** The import dialog: closed, or open with how many drops of files it got. */
  const [importing, setImporting] = useState<number | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  const focusDetail = useRef(false);
  const { ref: listRef, width } = useWidth();

  const { data: investigations, error: investigationsError } = useInvestigationsQuery();
  // One that was deleted or never existed is not a place to look in.
  const investigationId = investigations?.find((i) => i.id === (params.get("scope") ?? active))?.id;
  const { data, error: listError } = useDb(
    ["evidence-page", investigationId ?? null, kind, deleted],
    (db) =>
      listEvidence(db, {
        investigationId,
        kind: kind === "all" ? undefined : kind,
        onlyDeleted: deleted,
        limit: LIMIT,
      }),
    TABLES,
    { enabled: investigations !== undefined, keepPrevious: true },
  );
  const error = listError ?? investigationsError;

  useEffect(() => onFilesDropped(() => setImporting((drops) => (drops ?? 0) + 1)), []);

  const rows = useMemo(
    // The previous list stays on screen while the next one loads.
    () => (data ?? []).filter((e) => !!e.deleted_at === deleted && matchesQuery(e, text)),
    [data, deleted, text],
  );
  // A row hidden by the filters must not be touched by a batch action.
  const selection = useMemo(() => new Set(rows.map(rowKey).filter((key) => chosen.has(key))), [rows, chosen]);
  const columns = useMemo(() => {
    const fitting: Column<EvidenceView>[] = COLUMNS.filter((c) => c.from <= (width ?? 0));
    return deleted ? [...fitting, RESTORE_COLUMN] : fitting;
  }, [width, deleted]);

  const setParam = (key: "id" | "scope", value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );
  const open = (next: string | null) => setParam("id", next);
  // Back to the active investigation, the list follows it again.
  const setScope = (next: string) => setParam("scope", next === (active ?? GLOBAL) ? null : next);
  const choose = (e: EvidenceView) => {
    open(e.id);
    // The pane already shows it; the inspector follows only when it is in view.
    const { rightPanel, select } = useUi.getState();
    if (rightPanel === "inspector") select({ kind: "evidence", id: e.id });
  };
  const enterDetail = (e: EvidenceView) => {
    if (e.id === id) {
      detailRef.current?.focus();
      return;
    }
    focusDetail.current = true;
    choose(e);
  };
  useEffect(() => {
    if (focusDetail.current) detailRef.current?.focus();
    focusDetail.current = false;
  }, [id]);

  const clearFilters = () => {
    setScope(GLOBAL);
    setKind("all");
    setText("");
    setDeleted(false);
  };

  const filtered = kind !== "all" || !!text.trim() || deleted || !!investigationId;
  const importButton = (
    <Button variant="default" onClick={() => setImporting(0)}>
      <FilePlus2 /> Importar
    </Button>
  );
  const empty = filtered ? (
    <EmptyState
      icon={<Paperclip />}
      title={deleted ? "Nenhuma evidência excluída aqui" : "Nenhuma evidência neste filtro"}
      description="Nada corresponde à investigação, ao tipo e ao texto escolhidos."
      action={<Button onClick={clearFilters}>Limpar filtros</Button>}
    />
  ) : (
    <EmptyState
      icon={<Paperclip />}
      title="Nenhuma evidência ainda"
      description="Aqui ficam capturas, documentos e páginas com a fonte, a data de coleta e o hash de cada arquivo. Solte arquivos nesta tela ou use Importar."
      action={importButton}
    />
  );

  return (
    <Page>
      <PageHeader
        title="Evidências"
        description="Capturas, documentos e páginas com proveniência e hash."
        actions={importButton}
      />
      <div className="@container min-h-0 flex-1">
        <div className="flex h-full min-h-0 flex-col @min-[880px]:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3">
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Título, URL, fonte ou hash"
                aria-label="Filtrar evidências"
                className="h-7 max-w-64 min-w-32 flex-1"
              />
              <Select
                value={kind}
                onValueChange={setKind}
                options={ALL_KINDS}
                aria-label="Filtrar por tipo"
                className="h-7 w-40"
              />
              {investigations && investigations.length > 0 && (
                <Select
                  value={investigationId ?? GLOBAL}
                  onValueChange={setScope}
                  options={[
                    { value: GLOBAL, label: "Base global" },
                    ...investigations.map((i) => ({ value: i.id, label: i.title })),
                  ]}
                  aria-label="Filtrar por investigação"
                  className="h-7 w-44"
                />
              )}
              <Button
                variant={deleted ? "secondary" : "ghost"}
                aria-pressed={deleted}
                onClick={() => setDeleted(!deleted)}
              >
                Excluídas
              </Button>
              {data?.length === LIMIT && (
                <p className="text-xs text-muted-foreground">
                  Só as {LIMIT.toLocaleString("pt-BR")} coletas mais recentes. Filtre por tipo ou investigação para ver as outras.
                </p>
              )}
            </div>
            <div ref={listRef} className="min-h-0 flex-1 overflow-auto">
              {error && !data ? (
                <EmptyState
                  title="Não foi possível ler as evidências"
                  description={`Nada foi alterado. ${error.message}`}
                />
              ) : !data || width == null ? (
                <Spinner className="mx-6 my-4" />
              ) : (
                <DataTable
                  aria-label="Evidências"
                  rows={rows}
                  columns={columns}
                  rowKey={rowKey}
                  selectedKey={id}
                  onSelect={choose}
                  onOpen={enterDetail}
                  selection={selection}
                  onSelectionChange={setChosen}
                  initialSort={{ id: "collected", desc: true }}
                  empty={empty}
                />
              )}
              <BatchBar count={selection.size} onClear={() => setChosen(NONE)}>
                <BatchActions ids={[...selection]} deleted={deleted} onDone={() => setChosen(NONE)} />
              </BatchBar>
            </div>
          </div>
          {id && (
            <aside
              ref={detailRef}
              tabIndex={-1}
              aria-label="Detalhes da evidência"
              className="flex h-3/5 min-h-0 shrink-0 flex-col border-t border-border outline-none @min-[880px]:h-auto @min-[880px]:w-[400px] @min-[880px]:border-t-0 @min-[880px]:border-l"
            >
              <EvidenceDetail key={id} id={id} onClose={() => open(null)} />
            </aside>
          )}
        </div>
      </div>
      <ImportDialog
        open={importing !== null}
        onOpenChange={(next) => setImporting(next ? 0 : null)}
        investigationId={active}
        drops={importing ?? 0}
      />
    </Page>
  );
}
