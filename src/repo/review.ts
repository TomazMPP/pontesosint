/**
 * Review queue counts. Everything an agent or tool writes starts as
 * `pending` and waits here for a human decision.
 */
import type { SqlDriver } from "@/lib/db/driver";

export const REVIEW_TABLES = ["entity", "attribute", "relation", "note"];

export interface PendingCounts {
  entities: number;
  attributes: number;
  relations: number;
  notes: number;
  total: number;
}

export async function pendingCounts(db: SqlDriver): Promise<PendingCounts> {
  const [row] = await db.select<Omit<PendingCounts, "total">>(
    `SELECT
       (SELECT count(*) FROM entity WHERE review_state = 'pending' AND deleted_at IS NULL) AS entities,
       (SELECT count(*) FROM attribute WHERE review_state = 'pending' AND retracted_at IS NULL) AS attributes,
       (SELECT count(*) FROM relation WHERE review_state = 'pending' AND retracted_at IS NULL) AS relations,
       (SELECT count(*) FROM note WHERE review_state = 'pending' AND deleted_at IS NULL) AS notes`,
  );
  const r = row ?? { entities: 0, attributes: 0, relations: 0, notes: 0 };
  return { ...r, total: r.entities + r.attributes + r.relations + r.notes };
}
