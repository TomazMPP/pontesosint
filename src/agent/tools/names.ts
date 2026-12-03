/**
 * Names of entities as the screens show them (`entityName`): an account says
 * its platform, so two accounts with the same handle never read alike, for a
 * person or for the model.
 */
import { entityName } from "@/domain/model";
import type { SqlDriver } from "@/lib/db/driver";

/** By id. An id that is not in the base is left out. */
export async function entityNames(db: SqlDriver, ids: Iterable<string>): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select<{ id: string; type: string; label: string; platform: unknown }>(
    `SELECT id, type, label, json_extract(data, '$.platform') AS platform
     FROM entity WHERE id IN (${unique.map(() => "?").join(", ")})`,
    unique,
  );
  return new Map(rows.map((r) => [r.id, entityName({ type: r.type, label: r.label, data: { platform: r.platform } })]));
}
