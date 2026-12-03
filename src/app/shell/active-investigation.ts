import { useEffect } from "react";
import { useUi } from "@/app/store";
import { db } from "@/lib/db";
import { getInvestigation } from "@/repo/investigations";
import { isOpen } from "@/features/investigations/filter";

/**
 * Keeps the active investigation only while it exists and is open. The saved
 * choice can outlive it (a restored backup, a database reset, a change made
 * elsewhere), and new records sent to it would fail or land in a closed case.
 * It reads the database, not the query cache: a case just created is not in
 * the cached lists yet.
 */
export function useActiveInvestigationGuard() {
  const id = useUi((s) => s.investigationId);
  useEffect(() => {
    if (!id) return;
    let live = true;
    getInvestigation(db, id).then(
      (investigation) => {
        if (!live || useUi.getState().investigationId !== id) return;
        if (!investigation || investigation.deleted_at || !isOpen(investigation.status)) {
          useUi.getState().setInvestigation(null);
        }
      },
      // Unreadable now is not gone: the choice stays.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id]);
}
