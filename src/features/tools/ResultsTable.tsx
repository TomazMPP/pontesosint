/** Results of a run, by outcome, with the triage of what was kept as evidence. */
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Check, FileText, X } from "lucide-react";
import { entityHref, evidenceHref } from "@/app/links";
import { useAction } from "@/app/query";
import { useUi } from "@/app/store";
import { BatchBar, DataTable, type Column } from "@/components/domain/data-table";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { Tip } from "@/components/ui/tooltip";
import { TRIAGE_LABEL } from "@/domain/model";
import { userCtx } from "@/lib/db";
import { triageResults } from "@/repo/tools";
import { AccountMark, OutcomeMark, TriageMark } from "./marks";
import {
  answerText,
  applyFilter,
  canAccept,
  canDismiss,
  filterCount,
  filterHint,
  needsTriage,
  OUTCOME_LABEL,
  pickFilter,
  quantity,
  RESULT_FILTERS,
  tally,
  type ResultRow,
  type Stats,
} from "./results";
import { categoryLabel } from "./scope";
import { useWidthStep } from "./use-width-step";

type Decision = "accepted" | "dismissed";
type Decide = (rows: ResultRow[], decision: Decision) => void;

const rowKey = (r: ResultRow) => r.id;
const NONE: ReadonlySet<string> = new Set();

/** Below the first limit the marks go under the site; only past the second there is room for everything. */
const LIMITS = [760, 1180] as const;

/** Shows the account or, without one, the evidence in the details panel. */
function showDetails(row: ResultRow) {
  const { select } = useUi.getState();
  if (row.entity_id) select({ kind: "entity", id: row.entity_id });
  else if (row.evidence_id) select({ kind: "evidence", id: row.evidence_id });
}

// ------------------------------------------------------------------ cells

function SiteCell({ row }: { row: ResultRow }) {
  return (
    <>
      {row.site}
      {row.url && <span className="selectable ml-2 text-xs text-faint-foreground">{row.url}</span>}
    </>
  );
}

/** Site and marks in one cell, for narrow tables. */
function StackedCell({ row }: { row: ResultRow }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5 py-1.5">
      <span className="flex min-w-0 items-center gap-1.5">
        <OutcomeMark outcome={row.outcome} compact />
        <span className="truncate">{row.site}</span>
      </span>
      <span className="flex min-w-0 items-center gap-2 pl-5 text-xs text-muted-foreground">
        {needsTriage(row) ? (
          <>
            <TriageMark triage={row.triage} />
            <AccountMark row={row} />
          </>
        ) : (
          <span className="truncate">{[OUTCOME_LABEL[row.outcome], answerText(row)].filter(Boolean).join(" · ")}</span>
        )}
      </span>
    </span>
  );
}

function AccountCell({ row }: { row: ResultRow }) {
  const { entity_id: id, entity_label: label } = row;
  if (!id) return null;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <button
        type="button"
        onClick={() => showDetails(row)}
        className="min-w-0 truncate rounded-sm text-left outline-none hover:underline focus-visible:underline"
      >
        {label}
      </button>
      <AccountMark row={row} />
    </span>
  );
}

function RowActions({ row, pending, decide }: { row: ResultRow; pending: boolean; decide: Decide }) {
  const select = useUi((s) => s.select);
  const { evidence_id: evidenceId } = row;
  return (
    <span className="inline-flex items-center gap-0.5">
      {canAccept(row) && (
        <Tip content="Aceitar">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Aceitar ${row.site}`}
            disabled={pending}
            onClick={() => decide([row], "accepted")}
          >
            <Check />
          </Button>
        </Tip>
      )}
      {canDismiss(row) && (
        <Tip content="Descartar">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Descartar ${row.site}`}
            disabled={pending}
            onClick={() => decide([row], "dismissed")}
          >
            <X />
          </Button>
        </Tip>
      )}
      {evidenceId && (
        <Tip content="Ver evidência">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Ver evidência de ${row.site}`}
            onClick={() => select({ kind: "evidence", id: evidenceId })}
          >
            <FileText />
          </Button>
        </Tip>
      )}
    </span>
  );
}

// ------------------------------------------------------------------ table

function columnsFor(step: number, triable: boolean, pending: boolean, decide: Decide): Column<ResultRow>[] {
  const actions: Column<ResultRow> = {
    id: "actions",
    header: <span className="sr-only">Ações</span>,
    align: "right",
    cell: (r) => <RowActions row={r} pending={pending} decide={decide} />,
  };
  const fluid = { className: "max-w-0 w-full", sort: (r: ResultRow) => r.site };
  if (step === 0) {
    const stacked: Column<ResultRow> = { id: "site", header: "Site", cell: (r) => <StackedCell row={r} />, ...fluid };
    return triable ? [stacked, actions] : [stacked];
  }

  const roomy = step === 2;
  const columns: Column<ResultRow>[] = [
    { id: "site", header: "Site", cell: (r) => <SiteCell row={r} />, ...fluid },
    {
      id: "outcome",
      header: "Resultado",
      cell: (r) => <OutcomeMark outcome={r.outcome} />,
      sort: (r) => OUTCOME_LABEL[r.outcome],
    },
  ];
  if (roomy || !triable) {
    columns.push(
      {
        id: "category",
        header: "Categoria",
        cell: (r) => <span className="text-muted-foreground">{r.category && categoryLabel(r.category)}</span>,
        sort: (r) => r.category && categoryLabel(r.category),
      },
      {
        id: "answer",
        header: "Resposta",
        width: "220px",
        cell: (r) => <span className="text-muted-foreground">{answerText(r)}</span>,
        sort: answerText,
      },
    );
  }
  if (!triable) return columns;
  return [
    ...columns,
    { id: "account", header: "Conta", width: "220px", cell: (r) => <AccountCell row={r} />, sort: (r) => r.entity_label },
    {
      id: "triage",
      header: "Triagem",
      cell: (r) => needsTriage(r) && <TriageMark triage={r.triage} />,
      sort: (r) => (needsTriage(r) ? TRIAGE_LABEL[r.triage] : null),
    },
    actions,
  ];
}

function Rows({ rows, label }: { rows: ResultRow[]; label: string }) {
  const navigate = useNavigate();
  const { ref, step } = useWidthStep(LIMITS);
  const [selection, setSelection] = useState(NONE);
  const triage = useAction(
    ({ ids, decision }: { ids: string[]; decision: Decision }) => triageResults(userCtx(), ids, decision),
    { error: "Não foi possível concluir a triagem" },
  );

  const { mutate, isPending } = triage;
  const triable = rows.some(needsTriage);
  const columns = useMemo(() => {
    const decide: Decide = (chosen, decision) => mutate({ ids: chosen.map(rowKey), decision });
    return columnsFor(step, triable, isPending, decide);
  }, [step, triable, isPending, mutate]);

  const selected = rows.filter((r) => selection.has(r.id));
  const acceptable = selected.filter(canAccept);
  const dismissable = selected.filter(canDismiss);
  const decideAll = (chosen: ResultRow[], decision: Decision) =>
    mutate(
      { ids: chosen.map(rowKey), decision },
      {
        onSuccess: () => {
          setSelection(NONE);
          toast.show(
            decision === "accepted"
              ? quantity(chosen.length, "resultado aceito", "resultados aceitos")
              : quantity(chosen.length, "resultado descartado", "resultados descartados"),
          );
        },
      },
    );

  return (
    <div ref={ref}>
      <DataTable
        aria-label={label}
        rows={rows}
        columns={columns}
        rowKey={rowKey}
        selection={triable ? selection : undefined}
        onSelectionChange={triable ? setSelection : undefined}
        onSelect={showDetails}
        onOpen={(r) => {
          if (r.entity_id) void navigate(entityHref(r.entity_id));
          else if (r.evidence_id) void navigate(evidenceHref(r.evidence_id));
        }}
        empty={<EmptyState title="Nenhum site nesta lista" description="Escolha outro filtro para ver os demais." />}
      />
      {triable && (
        <BatchBar count={selected.length} onClear={() => setSelection(NONE)}>
          <Button
            size="xs"
            variant="default"
            disabled={acceptable.length === 0 || isPending}
            onClick={() => decideAll(acceptable, "accepted")}
          >
            Aceitar {acceptable.length}
          </Button>
          <Button
            size="xs"
            disabled={dismissable.length === 0 || isPending}
            onClick={() => decideAll(dismissable, "dismissed")}
          >
            Descartar {dismissable.length}
          </Button>
        </BatchBar>
      )}
    </div>
  );
}

function FilterTabs({ value, stats, onChange }: { value: string; stats: Stats; onChange: (id: string) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(String(v))}>
      <SegmentedList aria-label="Resultado" className="flex w-fit max-w-full flex-wrap">
        {RESULT_FILTERS.map((f) => (
          <SegmentedTab key={f.id} value={f.id}>
            {f.label}
            <span className="tabular text-faint-foreground">{filterCount(stats, f.id)}</span>
          </SegmentedTab>
        ))}
      </SegmentedList>
    </Tabs>
  );
}

/** `live` rows come from a scan still running: every site as it answers, nothing to triage yet. */
export function ResultsTable({ rows, live }: { rows: ResultRow[]; live: boolean }) {
  const [params, setParams] = useSearchParams();
  const stats = useMemo(() => tally(rows), [rows]);
  const filter = pickFilter(params.get("show"), live ? {} : stats);
  const shown = useMemo(() => applyFilter(rows, filter), [rows, filter]);
  const show = (id: string) =>
    setParams(
      (prev) => {
        prev.set("show", id);
        return prev;
      },
      { replace: true },
    );

  return (
    <>
      <div className="flex flex-col gap-2 px-6 py-3">
        <FilterTabs value={filter} stats={stats} onChange={show} />
        <p className="text-xs text-muted-foreground">{filterHint(filter)}</p>
        {shown.some(needsTriage) && (
          <p className="text-xs text-muted-foreground">
            Nada aqui liga uma conta a uma pessoa: nome igual não prova identidade. Aceitar só diz que a conta existe.
          </p>
        )}
      </div>
      <Rows key={filter} rows={shown} label="Resultados da busca" />
    </>
  );
}
