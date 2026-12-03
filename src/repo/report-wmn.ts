/** Which rows come from the WhatsMyName dataset (docs/relatorios.md, section 10). */
import type { SqlDriver } from "@/lib/db/driver";
import type { Origin, ReviewState } from "./core";
import { marks } from "./report-data";

/** Evidence collected by a WhatsMyName run, or derived from one that was. */
export async function wmnEvidence(db: SqlDriver, ids: Iterable<string>): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Set();
  const rows = await db.select<{ id: string }>(
    `WITH RECURSIVE chain(root, id) AS (
       SELECT id, id FROM evidence WHERE id IN (${marks(unique)})
       UNION
       SELECT chain.root, ev.derived_from FROM chain JOIN evidence ev ON ev.id = chain.id
       WHERE ev.derived_from IS NOT NULL
     )
     SELECT DISTINCT chain.root AS id FROM chain JOIN evidence ev ON ev.id = chain.id
     WHERE ev.tool = 'wmn' OR EXISTS (
       SELECT 1 FROM tool_result r JOIN tool_run t ON t.id = r.run_id
       WHERE r.evidence_id = ev.id AND t.tool = 'wmn')`,
    unique,
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * The WhatsMyName runs behind evidence: the run that collected it, or one it
 * derives from, and the run whose result points to it.
 */
export async function wmnEvidenceRuns(db: SqlDriver, ids: Iterable<string>): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Set();
  const rows = await db.select<{ id: string }>(
    `WITH RECURSIVE chain(id) AS (
       SELECT id FROM evidence WHERE id IN (${marks(unique)})
       UNION
       SELECT ev.derived_from FROM chain JOIN evidence ev ON ev.id = chain.id
       WHERE ev.derived_from IS NOT NULL
     )
     SELECT t.id FROM chain
       JOIN evidence ev ON ev.id = chain.id AND ev.origin = 'tool'
       JOIN tool_run t ON t.id = ev.origin_ref AND t.tool = 'wmn'
     UNION
     SELECT t.id FROM chain
       JOIN tool_result r ON r.evidence_id = chain.id
       JOIN tool_run t ON t.id = r.run_id AND t.tool = 'wmn'`,
    unique,
  );
  return new Set(rows.map((r) => r.id));
}

export async function wmnRunIds(db: SqlDriver): Promise<Set<string>> {
  const rows = await db.select<{ id: string }>("SELECT id FROM tool_run WHERE tool = 'wmn'");
  return new Set(rows.map((r) => r.id));
}

export function fromRun(row: { origin: Origin; origin_ref: string | null }, runs: ReadonlySet<string>): boolean {
  return row.origin === "tool" && row.origin_ref !== null && runs.has(row.origin_ref);
}

/**
 * Accounts whose only base is WhatsMyName: a run wrote them or collected
 * evidence for them, and no accepted statement rests on other evidence.
 */
export async function wmnOnlyAccounts(db: SqlDriver, entityIds: Iterable<string>): Promise<Set<string>> {
  const unique = [...new Set(entityIds)];
  if (unique.length === 0) return new Set();
  const accounts = await db.select<{ id: string; origin: Origin; origin_ref: string | null }>(
    `SELECT id, origin, origin_ref FROM entity WHERE type = 'account' AND id IN (${marks(unique)})`,
    unique,
  );
  const ids = accounts.map((a) => a.id);
  if (ids.length === 0) return new Set();
  const backing = await db.select<{ entity_id: string; evidence_id: string; review_state: ReviewState }>(
    `SELECT s.entity_id, c.evidence_id, s.review_state FROM (
       SELECT 'attribute' AS kind, id, entity_id, review_state, retracted_at FROM attribute
       UNION ALL SELECT 'relation', id, source_id, review_state, retracted_at FROM relation
       UNION ALL SELECT 'relation', id, target_id, review_state, retracted_at FROM relation
       UNION ALL SELECT 'entity', id, id, review_state, deleted_at FROM entity
     ) s
     JOIN citation c ON c.target_type = s.kind AND c.target_id = s.id AND c.stance = 'supports'
     JOIN evidence ev ON ev.id = c.evidence_id AND ev.deleted_at IS NULL
     WHERE s.retracted_at IS NULL AND s.review_state <> 'rejected' AND s.entity_id IN (${marks(ids)})`,
    ids,
  );
  const wmn = await wmnEvidence(
    db,
    backing.map((b) => b.evidence_id),
  );
  const runs = await wmnRunIds(db);
  const seen = new Set(accounts.filter((a) => fromRun(a, runs)).map((a) => a.id));
  const backed = new Set<string>();
  for (const b of backing) {
    if (wmn.has(b.evidence_id)) seen.add(b.entity_id);
    else if (b.review_state === "accepted") backed.add(b.entity_id);
  }
  return new Set([...seen].filter((id) => !backed.has(id)));
}
