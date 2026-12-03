import { entityName } from "@/domain/model";
import { EntityChip } from "@/components/domain/entity-chip";
import type { EntityEnd } from "./queries";

/** The entity a statement is about; says so when it was deleted. */
export function EntityEndChip({ end }: { end: EntityEnd }) {
  return (
    <div className="-ml-1 flex min-w-0 items-center gap-1">
      <EntityChip id={end.id} type={end.type} label={entityName(end)} />
      {end.deleted_at && <span className="shrink-0 text-xs text-faint-foreground">excluída</span>}
    </div>
  );
}
