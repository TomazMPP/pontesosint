/** Reads of single records the inspector shows, with the names around them. */
import type { SqlDriver } from "@/lib/db/driver";
import type { Selection } from "@/app/store";
import {
  type Attribute,
  type CitationTarget,
  type Entity,
  type Relation,
  type Stance,
  type Status,
} from "@/domain/model";
import { nameData, one, parseJson, platformSql, type NameData } from "@/repo/core";
import { citationsFor, citationsOfEvidence } from "@/repo/evidence";
import { citedTarget } from "@/features/evidence/view";

/** An end of a statement; `data` is what its on-screen name needs (entityName). */
export type EntityEnd = Pick<Entity, "id" | "label" | "type" | "deleted_at"> & { data: NameData };

interface Scope {
  /** Title of the investigation the statement is limited to. */
  investigation_title: string | null;
}

export type AttributeView = Attribute & Scope & { owner: EntityEnd };
export type RelationView = Relation & Scope & { source: EntityEnd; target: EntityEnd };

const ENTITY_END = `SELECT id, label, type, deleted_at, ${platformSql("entity")} AS platform FROM entity WHERE id = ?`;

async function entityEnd(db: SqlDriver, id: string): Promise<EntityEnd> {
  const row = await one<Omit<EntityEnd, "data"> & { platform: unknown }>(db, ENTITY_END, [id]);
  if (!row) throw new Error("A entidade desta afirmação não existe mais");
  const { platform, ...end } = row;
  return { ...end, data: nameData(platform) };
}

async function statement<T>(db: SqlDriver, table: "attribute" | "relation", id: string) {
  const row = await one<T & Scope & { qualifiers: unknown }>(
    db,
    `SELECT s.*, i.title AS investigation_title
     FROM ${table} s LEFT JOIN investigation i ON i.id = s.investigation_id WHERE s.id = ?`,
    [id],
  );
  return row && { ...row, qualifiers: parseJson<Record<string, unknown>>(row.qualifiers, {}) };
}

/** An attribute, retracted or not, with its owner. */
export async function getAttribute(db: SqlDriver, id: string): Promise<AttributeView | null> {
  const row = await statement<Attribute>(db, "attribute", id);
  return row && { ...row, owner: await entityEnd(db, row.entity_id) };
}

/** A relation, retracted or not, with both ends. */
export async function getRelation(db: SqlDriver, id: string): Promise<RelationView | null> {
  const row = await statement<Relation>(db, "relation", id);
  if (!row) return null;
  const [source, target] = await Promise.all([entityEnd(db, row.source_id), entityEnd(db, row.target_id)]);
  return { ...row, source, target };
}

/** How many citations each target has. Targets without any are absent. */
export async function citationCounts(db: SqlDriver, type: CitationTarget, ids: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const c of await citationsFor(db, type, ids)) counts.set(c.target_id, (counts.get(c.target_id) ?? 0) + 1);
  return counts;
}

/** One citation of an evidence, read from the evidence side. */
export interface EvidenceUse {
  id: string;
  /** What the citation is about; `null` when there is nothing to open. */
  selection: Selection | null;
  label: string;
  status: Status | null;
  retracted: boolean;
  stance: Stance;
  locator: string | null;
  quote: string | null;
}

/** Excerpts cited from an evidence and the statements, notes and entities they back. */
export async function evidenceUses(db: SqlDriver, evidenceId: string): Promise<EvidenceUse[]> {
  const uses = await citationsOfEvidence(db, evidenceId);
  return uses.map((u) => ({
    id: u.id,
    selection: u.target_type === "match" || u.target_label == null ? null : { kind: u.target_type, id: u.target_id },
    label: citedTarget(u).label,
    status: u.status,
    retracted: u.retracted_at != null,
    stance: u.stance,
    locator: u.locator,
    quote: u.quote,
  }));
}
