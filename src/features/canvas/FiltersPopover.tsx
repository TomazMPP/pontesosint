/** View filters of the canvas. They fade or hide, and never delete. */
import { useState, type ReactNode } from "react";
import { ListFilter } from "lucide-react";
import { useAction } from "@/app/query";
import { DEFAULT_FILTERS, type CanvasFilters } from "@/domain/canvas";
import { ENTITY_TYPE_LABEL, ENTITY_TYPES, STATUS_LABEL, STATUSES } from "@/domain/model";
import type { ReviewState } from "@/repo/core";
import { saveFilters, type CanvasData } from "@/repo/canvas";
import { userCtx } from "@/lib/db";
import { EntityIcon } from "@/components/domain/entity-icon";
import { StatusMark } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { CheckRow } from "./CheckRow";
import type { CanvasCommands } from "./commands";

const REVIEW_LABEL: Record<ReviewState, string> = {
  accepted: "Aceitas",
  pending: "Aguardando revisão",
  rejected: "Rejeitadas",
};
const REVIEW_STATES: ReviewState[] = ["accepted", "pending", "rejected"];

const confidenceOptions = (current: number) =>
  [...new Set([0, 25, 50, 75, 90, current])]
    .sort((a, b) => a - b)
    .map((n) => ({ value: String(n), label: n === 0 ? "Qualquer" : `${n}% ou mais` }));

const active = (f: CanvasFilters) =>
  (Object.keys(DEFAULT_FILTERS) as (keyof CanvasFilters)[]).filter(
    (key) => key !== "mode" && key !== "showConfidence" && JSON.stringify(f[key]) !== JSON.stringify(DEFAULT_FILTERS[key]),
  ).length;

/** `list` without or with `value`, in the order of `all`. */
function toggled<T>(all: readonly T[], list: readonly T[], value: T, on: boolean): T[] {
  return all.filter((x) => (x === value ? on : list.includes(x)));
}

export function FiltersPopover({ data, commands }: { data: CanvasData; commands: CanvasCommands }) {
  const count = active(data.filters);
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" />}>
        <ListFilter />
        Filtros
        {count > 0 && <Badge className="tabular">{count}</Badge>}
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-80 overflow-y-auto">
        <FilterForm data={data} commands={commands} />
      </PopoverContent>
    </Popover>
  );
}

function FilterForm({ data, commands }: { data: CanvasData; commands: CanvasCommands }) {
  const [filters, setFilters] = useState(data.filters);
  const save = useAction((next: CanvasFilters) => saveFilters(userCtx(), data.canvas.id, next), {
    error: "O filtro não foi salvo",
  });
  const change = (part: Partial<CanvasFilters>) => {
    const next = { ...filters, ...part };
    setFilters(next);
    save.mutate(next);
  };
  const types = filters.entityTypes ?? ENTITY_TYPES;
  const statuses = filters.statuses ?? STATUSES;
  const hidden = data.hiddenRelationIds;

  return (
    <div className="flex flex-col gap-4">
      <Group title="Tipo de entidade" columns>
        {ENTITY_TYPES.map((t) => (
          <CheckRow
            key={t}
            checked={types.includes(t)}
            onChange={(on) => {
              const next = toggled(ENTITY_TYPES, types, t, on);
              change({ entityTypes: next.length === ENTITY_TYPES.length ? null : next });
            }}
          >
            <EntityIcon type={t} />
            <span className="truncate">{ENTITY_TYPE_LABEL[t]}</span>
          </CheckRow>
        ))}
      </Group>
      <Group title="Status da relação" columns>
        {STATUSES.map((s) => (
          <CheckRow
            key={s}
            checked={statuses.includes(s)}
            onChange={(on) => {
              const next = toggled(STATUSES, statuses, s, on);
              change({ statuses: next.length === STATUSES.length ? null : next });
            }}
          >
            <StatusMark status={s} />
            {STATUS_LABEL[s]}
          </CheckRow>
        ))}
      </Group>
      <Group title="Revisão">
        {REVIEW_STATES.map((s) => (
          <CheckRow
            key={s}
            checked={filters.reviewStates.includes(s)}
            onChange={(on) => change({ reviewStates: toggled(REVIEW_STATES, filters.reviewStates, s, on) })}
          >
            {REVIEW_LABEL[s]}
          </CheckRow>
        ))}
      </Group>
      <Field label="Confiança mínima da relação">
        <Select
          value={String(filters.minConfidence)}
          onValueChange={(v) => change({ minConfidence: Number(v) })}
          options={confidenceOptions(filters.minConfidence)}
        />
      </Field>
      <Group title="Escopo">
        <CheckRow checked={filters.otherInvestigations} onChange={(on) => change({ otherInvestigations: on })}>
          Incluir relações de outras investigações
        </CheckRow>
        <CheckRow checked={filters.membersOnly} onChange={(on) => change({ membersOnly: on })}>
          Só membros da investigação
        </CheckRow>
      </Group>
      <Group title="Aparência">
        <CheckRow checked={filters.showConfidence} onChange={(on) => change({ showConfidence: on })}>
          Mostrar confiança nas relações
        </CheckRow>
        <Tabs
          value={filters.mode}
          onValueChange={(v) => change({ mode: v as CanvasFilters["mode"] })}
          className="flex items-center gap-2 px-1.5 pt-1"
        >
          <span className="text-sm">O que sobra fica</span>
          <SegmentedList aria-label="O que o filtro faz">
            <SegmentedTab value="dim">Esmaecido</SegmentedTab>
            <SegmentedTab value="hide">Oculto</SegmentedTab>
          </SegmentedList>
        </Tabs>
      </Group>
      {hidden.length > 0 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">
            {hidden.length === 1 ? "1 relação escondida" : `${hidden.length} relações escondidas`}
          </span>
          <Button size="xs" onClick={() => commands.hideRelations(hidden, false)}>
            Mostrar todas
          </Button>
        </div>
      )}
      {active(filters) > 0 && (
        <Button variant="ghost" className="self-start" onClick={() => change(DEFAULT_FILTERS)}>
          Limpar filtros
        </Button>
      )}
    </div>
  );
}

function Group({ title, columns, children }: { title: string; columns?: boolean; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="pb-1 text-xs font-medium text-muted-foreground">{title}</legend>
      <div className={columns ? "grid grid-cols-2" : "flex flex-col"}>{children}</div>
    </fieldset>
  );
}
