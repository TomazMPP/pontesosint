/**
 * Pick entities from the global base by name or selector. Reads only; what
 * happens with the choice belongs to the caller.
 */
import { useDeferredValue, useId, useState, type ReactNode } from "react";
import { Command } from "cmdk";
import { ChevronsUpDown, X } from "lucide-react";
import { useDb } from "@/app/query";
import { ENTITY_TABLES, listEntities } from "@/repo/entities";
import { nameData, type NameData } from "@/repo/core";
import { ENTITY_TYPE_LABEL, platformLabel, type Entity, type EntityType } from "@/domain/model";
import { useFieldProps } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { EntityChip } from "./entity-chip";
import { EntityIcon } from "./entity-icon";
import { pickerInput, pickerItem, pickerList, pickerTrigger, removeButton } from "./picker-styles";

export interface PickedEntity {
  id: string;
  label: string;
  type: EntityType;
  /** What tells equal names apart (the network of an account), when known. */
  hint?: string;
  /** What its on-screen name needs (`entityName`): the platform of an account. */
  data?: NameData;
}

export interface EntityPickScope {
  types?: EntityType[];
  excludeIds?: string[];
  /** Limits the search to members of this investigation. */
  investigationId?: string;
}

/** Second column that tells homonyms and equal handles apart. */
function hint(e: Entity): string {
  if (e.type === "account" && e.data.platform) return platformLabel(String(e.data.platform));
  return e.summary ?? ENTITY_TYPE_LABEL[e.type];
}

/** Kept on a chosen chip: equal handles on two networks, two people of one name. */
const chipHint = (e: Entity) =>
  e.type === "account" && e.data.platform ? platformLabel(String(e.data.platform)) : (e.summary ?? undefined);

/** An entity as a choice, with what tells it apart. */
export const pickedEntity = (e: Entity): PickedEntity => ({
  id: e.id,
  label: e.label,
  type: e.type,
  hint: chipHint(e),
  data: nameData(e.data.platform),
});

/** Search box plus results; `footer` receives the typed text (create actions). */
export function EntitySearchList({
  types,
  excludeIds,
  investigationId,
  onPick,
  footer,
}: EntityPickScope & { onPick: (e: PickedEntity) => void; footer?: (query: string) => ReactNode }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const { data = [], isFetching } = useDb(
    ["entity-picker", q, types ?? null, investigationId ?? null],
    (db) => listEntities(db, { q, type: types, investigationId, limit: 40 }),
    [...ENTITY_TABLES, "investigation_entity"],
    { keepPrevious: true },
  );
  const rows = excludeIds?.length ? data.filter((e) => !excludeIds.includes(e.id)) : data;
  return (
    <Command shouldFilter={false} loop label="Escolher entidade" className="flex flex-col">
      <div className="relative">
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder="Nome, handle, e-mail, domínio…"
          className={pickerInput}
        />
        {isFetching && <Spinner className="absolute top-2.5 right-2.5" />}
      </div>
      <Command.List label="Resultados" className={pickerList}>
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">Nada encontrado.</Command.Empty>
        {rows.map((e) => (
          <Command.Item
            key={e.id}
            value={e.id}
            onSelect={() => onPick(pickedEntity(e))}
            className={pickerItem}
          >
            <EntityIcon type={e.type} />
            <span className="min-w-0 truncate">{e.label}</span>
            <span className="ml-auto max-w-[45%] shrink-0 truncate text-2xs text-faint-foreground">{hint(e)}</span>
          </Command.Item>
        ))}
      </Command.List>
      {footer && <div className="border-t border-border p-1">{footer(query)}</div>}
    </Command>
  );
}

/** Single choice. */
export function EntityPicker({
  value,
  onChange,
  placeholder = "Escolher entidade",
  disabled,
  className,
  "aria-label": ariaLabel,
  ...scope
}: EntityPickScope & {
  value: PickedEntity | null;
  onChange: (e: PickedEntity) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const field = useFieldProps({});
  const auto = useId();
  const id = field.id ?? auto;
  const valueId = `${id}-value`;
  // A label names a button instead of what it shows: the label of a Field
  // (`for`) or an aria-label would hide the entity picked. The name joins
  // both, the button first, which names itself by that label. Without one,
  // what it shows names it already; pointing at itself would read it twice.
  const labelledBy = value && (field.id || ariaLabel) ? `${id} ${valueId}` : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        {...field}
        id={id}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        disabled={disabled}
        className={cn(pickerTrigger, className)}
      >
        {value ? (
          <span id={valueId} className="flex min-w-0 items-center gap-2">
            <EntityIcon type={value.type} />
            <span className="truncate">{value.label}</span>
            {value.hint && (
              <span title={value.hint} className="max-w-28 shrink-0 truncate text-2xs text-muted-foreground">
                {value.hint}
              </span>
            )}
          </span>
        ) : (
          <span className="truncate text-faint-foreground">{placeholder}</span>
        )}
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-[340px] p-0">
        <EntitySearchList
          {...scope}
          onPick={(e) => {
            onChange(e);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Several choices, shown as removable chips. */
export function EntityMultiPicker({
  value,
  onChange,
  placeholder = "Adicionar entidade",
  excludeIds = [],
  className,
  ...scope
}: EntityPickScope & {
  value: PickedEntity[];
  onChange: (v: PickedEntity[]) => void;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const field = useFieldProps({});
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {value.map((e) => (
            <li key={e.id} className="flex max-w-full min-w-0 items-center rounded-sm bg-accent pr-0.5">
              <EntityChip id={e.id} type={e.type} label={e.label} link={false} />
              {e.hint && (
                <span title={e.hint} className="max-w-28 shrink-0 truncate pr-1 text-2xs text-muted-foreground">
                  {e.hint}
                </span>
              )}
              <button
                type="button"
                aria-label={e.hint ? `Remover ${e.label} (${e.hint})` : `Remover ${e.label}`}
                onClick={() => onChange(value.filter((x) => x.id !== e.id))}
                className={removeButton}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger {...field} className={pickerTrigger}>
          <span className="truncate text-faint-foreground">{placeholder}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
        </PopoverTrigger>
        <PopoverContent className="w-[340px] p-0">
          <EntitySearchList
            {...scope}
            excludeIds={[...excludeIds, ...value.map((e) => e.id)]}
            onPick={(e) => onChange([...value, e])}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
