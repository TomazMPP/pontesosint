/** Screen shared by the lists of people and of the other entities. The filters live in the URL. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { Plus, X } from "lucide-react";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { BatchBar } from "@/components/domain/data-table";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Kbd, Spinner } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { ENTITY_TYPE_PLURAL, type EntityType } from "@/domain/model";
import type { ReviewState } from "@/repo/core";
import { ENTITY_TABLES, listEntities } from "@/repo/entities";
import { TAG_TABLES } from "@/repo/tags";
import { EntityTable } from "./EntityTable";
import { SelectionActions, useInvestigationOptions } from "./list-actions";
import {
  CLEARED,
  GLOBAL,
  isFiltered,
  readFilters,
  REVIEW_STATES,
  scopeOf,
  withFilters,
  type ListFilters,
} from "./list-filters";
import { quantity } from "./list-format";
import { useAllTags } from "./list-tag-input";
import { NewEntityDialog } from "./NewEntityDialog";

const LIMIT = 500;
const NONE: ReadonlySet<string> = new Set();

const REVIEW_LABEL: Record<ReviewState, string> = {
  pending: "Aguardando revisão",
  accepted: "Aceitas",
  rejected: "Rejeitadas",
};

export interface EntityListProps {
  title: string;
  description: string;
  /** Of the empty states. */
  icon: ReactNode;
  /** Types the list holds. With more than one it has a type column and filter. */
  types: readonly EntityType[];
  /** Singular and plural, for the counts. */
  noun: readonly [string, string];
  newLabel: string;
  emptyTitle: string;
  emptyDescription: string;
}

export function EntityList({
  title,
  description,
  icon,
  types,
  noun,
  newLabel,
  emptyTitle,
  emptyDescription,
}: EntityListProps) {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params, types), [params, types]);
  const { q, type, review, tag, deleted } = filters;
  const single = types.length === 1 ? types[0] : undefined;

  const activeId = useUi((s) => s.investigationId);
  const { options: investigations, error: investigationsError } = useInvestigationOptions();
  const investigationId = scopeOf(filters.scope, activeId, investigations?.map((o) => o.value) ?? []);

  const { data, error: listError } = useDb(
    ["entity-lists", types, type, q, review, tag, deleted, investigationId],
    (db) =>
      listEntities(db, {
        type: type ?? [...types],
        q,
        reviewState: review ?? undefined,
        tagId: tag ?? undefined,
        deletedOnly: deleted,
        investigationId: investigationId ?? undefined,
        // One more than shown tells whether the list was cut.
        limit: LIMIT + 1,
      }),
    [...ENTITY_TABLES, ...TAG_TABLES, "investigation_entity"],
    { enabled: investigations !== undefined, keepPrevious: true },
  );
  const error = listError ?? investigationsError;
  const rows = useMemo(() => data?.slice(0, LIMIT) ?? [], [data]);
  const cut = (data?.length ?? 0) > LIMIT;

  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  // A row that left the list must not be touched by a batch action.
  const selection = useMemo(() => new Set(rows.map((e) => e.id).filter((id) => chosen.has(id))), [rows, chosen]);
  const ids = [...selection];

  const update = (patch: Partial<ListFilters>) => setParams((p) => withFilters(p, patch), { replace: true });
  const setNew = (open: boolean) =>
    setParams(
      (p) => {
        if (open) p.set("new", "1");
        else p.delete("new");
        return p;
      },
      { replace: !open },
    );

  const actions = <SelectionActions ids={ids} deleted={deleted} onDone={() => setChosen(NONE)} />;
  const newButton = (
    <Button variant="default" onClick={() => setNew(true)}>
      <Plus /> {newLabel}
    </Button>
  );

  return (
    <Page>
      <PageHeader title={title} description={description} actions={newButton}>
        <FilterBar
          filters={filters}
          types={types}
          investigations={investigations ?? []}
          investigationId={investigationId}
          // Back to the active investigation, the list follows it again.
          onScope={(scope) => update({ scope: scope === activeId ? null : scope })}
          onChange={update}
        />
      </PageHeader>
      <PageBody>
        {error && !data ? (
          <EmptyState icon={icon} title="Não foi possível ler a lista" description={error.message} />
        ) : !data ? (
          <Spinner className="mx-6 my-4" />
        ) : (
          <>
            <EntityTable
              aria-label={title}
              entities={rows}
              hideType={!!single}
              selection={selection}
              onSelectionChange={setChosen}
              empty={
                isFiltered(filters) ? (
                  <EmptyState
                    icon={icon}
                    title="Nada com esses filtros"
                    description="Nenhum registro combina com o texto e os filtros escolhidos."
                    action={<Button onClick={() => update(CLEARED)}>Limpar filtros</Button>}
                  />
                ) : (
                  <EmptyState
                    icon={icon}
                    title={investigationId ? `${emptyTitle} nesta investigação` : emptyTitle}
                    description={
                      <>
                        {emptyDescription} Também pela paleta, com <Kbd>Ctrl K</Kbd>.
                      </>
                    }
                    action={newButton}
                  />
                )
              }
            />
            <BatchBar count={ids.length} onClear={() => setChosen(NONE)}>
              {actions}
            </BatchBar>
          </>
        )}
      </PageBody>
      <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-6 py-1 text-xs text-muted-foreground">
        <span role="status" className="tabular">
          {data &&
            (cut
              ? `Só as ${LIMIT} ${noun[1]} mais recentes. Refine os filtros para ver as demais.`
              : quantity(rows.length, ...noun))}
        </span>
        {ids.length === 1 && <div className="ml-auto flex flex-wrap items-center gap-1">{actions}</div>}
      </footer>
      <NewEntityDialog
        open={params.get("new") === "1"}
        onOpenChange={setNew}
        initialType={single ?? type ?? undefined}
        investigationId={investigationId}
      />
    </Page>
  );
}

function FilterBar({
  filters,
  types,
  investigations,
  investigationId,
  onScope,
  onChange,
}: {
  filters: ListFilters;
  types: readonly EntityType[];
  investigations: { value: string; label: string }[];
  /** The one the list shows. Null: the whole base. */
  investigationId: string | null;
  onScope: (scope: string) => void;
  onChange: (patch: Partial<ListFilters>) => void;
}) {
  const { data: tags = [] } = useAllTags();
  return (
    <div className="flex flex-wrap items-center gap-2 pb-3">
      <TextFilter value={filters.q} onChange={(q) => onChange({ q })} />
      {types.length > 1 && (
        <Select
          value={filters.type ?? "all"}
          onValueChange={(v) => onChange({ type: v === "all" ? null : v })}
          options={[
            { value: "all" as const, label: "Todos os tipos" },
            ...types.map((value) => ({ value, label: ENTITY_TYPE_PLURAL[value] })),
          ]}
          aria-label="Tipo"
          className="h-7 w-36"
        />
      )}
      {investigations.length > 0 && (
        <Select
          value={investigationId ?? GLOBAL}
          onValueChange={onScope}
          options={[{ value: GLOBAL, label: "Base global" }, ...investigations]}
          aria-label="Investigação"
          className="h-7 w-44"
        />
      )}
      <Select
        value={filters.review ?? "all"}
        onValueChange={(v) => onChange({ review: v === "all" ? null : v })}
        options={[
          { value: "all" as const, label: "Qualquer revisão" },
          ...REVIEW_STATES.map((value) => ({ value, label: REVIEW_LABEL[value] })),
        ]}
        aria-label="Revisão"
        className="h-7 w-44"
      />
      {(tags.length > 0 || filters.tag) && (
        <Select
          // A tag that no longer exists has no label to show.
          value={!filters.tag ? "all" : tags.some((t) => t.id === filters.tag) ? filters.tag : null}
          onValueChange={(v) => onChange({ tag: v === "all" ? null : v })}
          options={[{ value: "all", label: "Todas as tags" }, ...tags.map((t) => ({ value: t.id, label: t.name }))]}
          placeholder="Tag"
          aria-label="Tag"
          className="h-7 w-36"
        />
      )}
      <Button
        variant={filters.deleted ? "secondary" : "ghost"}
        aria-pressed={filters.deleted}
        onClick={() => onChange({ deleted: !filters.deleted })}
      >
        Excluídas
      </Button>
      {isFiltered(filters) && (
        <Button variant="ghost" onClick={() => onChange(CLEARED)}>
          <X /> Limpar filtros
        </Button>
      )}
    </div>
  );
}

/** The router applies URL changes in a transition, so the text being typed is kept here. */
function TextFilter({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  useEffect(() => {
    if (document.activeElement !== ref.current) setText(value);
  }, [value]);
  return (
    <Input
      ref={ref}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value);
      }}
      placeholder="Filtrar por nome, handle, e-mail…"
      aria-label="Filtrar"
      className="h-7 max-w-72 min-w-40 flex-1"
    />
  );
}
