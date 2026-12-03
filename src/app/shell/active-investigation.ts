import { useEffect } from "react";
import { useUi } from "@/app/store";
import { isOpenInvestigation } from "@/domain/model";
import { db } from "@/lib/db";
import type { SqlDriver } from "@/lib/db/driver";
import { getInvestigation } from "@/repo/investigations";

/**
 * Keeps the active investigation only while it exists and is open. The saved
 * choice can outlive it (a restored backup, a database reset, a change made
 * elsewhere), and new records sent to it would fail or land in a closed case.
 * It checks every new choice, also one made from another screen that does not
 * know the case's state (Relatórios from a canvas, a session from the
 * approvals queue). It reads the database, not the query cache: a case just
 * created is not in the cached lists yet.
 */
export function useActiveInvestigationGuard() {
  const id = useUi((s) => s.investigationId);
  useEffect(() => {
    if (!id) return;
    let live = true;
    void dropIfNotOpen(db, id, () => live);
    return () => {
      live = false;
    };
  }, [id]);
}

/**
 * Clears the active investigation when `id` is still the active one and is
 * gone or not open (`isOpenInvestigation`). Unreadable now is not gone: the
 * choice stays.
 */
export async function dropIfNotOpen(driver: SqlDriver, id: string, live: () => boolean = () => true): Promise<void> {
  const investigation = await getInvestigation(driver, id).catch(() => undefined);
  if (investigation === undefined || !live() || useUi.getState().investigationId !== id) return;
  if (!investigation || !isOpenInvestigation(investigation)) useUi.getState().setInvestigation(null);
}
