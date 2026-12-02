/** Which investigation a list shows: the one in the URL, else the active one, else the whole base. */
import { useDb } from "@/app/query";
import { Select } from "@/components/ui/select";
import type { Investigation } from "@/domain/model";
import { INVESTIGATION_TABLES, listInvestigations } from "@/repo/investigations";

/** The scope of the whole base, even with an investigation open. */
export const GLOBAL = "global";

/** Investigations that were not deleted. */
export function useInvestigations() {
  return useDb(["investigations", "live"], (db) => listInvestigations(db), INVESTIGATION_TABLES);
}

/**
 * The investigation to show, or null for the whole base. One that is not in
 * `existing`, because it was deleted or never existed, is not a place to look in.
 */
export function scopeOf(scope: string | null, activeId: string | null, existing: { id: string }[]): string | null {
  return existing.find((i) => i.id === (scope ?? activeId))?.id ?? null;
}

export function ScopeSelect({
  value,
  investigations,
  onChange,
}: {
  /** Null: the whole base. */
  value: string | null;
  investigations: Pick<Investigation, "id" | "title">[];
  onChange: (scope: string) => void;
}) {
  return (
    <Select
      value={value ?? GLOBAL}
      onValueChange={onChange}
      options={[{ value: GLOBAL, label: "Base global" }, ...investigations.map((i) => ({ value: i.id, label: i.title }))]}
      aria-label="Filtrar por investigação"
      className="h-7 w-44"
    />
  );
}
