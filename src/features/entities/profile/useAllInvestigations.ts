import { useDb } from "@/app/query";
import type { Investigation } from "@/domain/model";
import { listInvestigations } from "@/repo/investigations";

const NONE: Investigation[] = [];

/** All of them, deleted ones included: statements may still refer to those. */
export function useAllInvestigations(): Investigation[] {
  const { data } = useDb(
    ["profile-investigations"],
    (db) => listInvestigations(db, { includeDeleted: true }),
    ["investigation"],
  );
  return data ?? NONE;
}
