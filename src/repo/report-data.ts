/** What a report document points to, read in bulk from the database. */
import type { SqlDriver } from "@/lib/db/driver";
import type { Attribute, Entity, Evidence, Note, Relation, Source, Stance } from "@/domain/model";
import { walk, type ReportDoc, type ReportNode, type SectionNode, type StatementRef } from "@/domain/report/doc";
import { parseEntity } from "./entities";

/** Placeholders for an IN list. */
export function marks(values: readonly unknown[]): string {
  return values.map(() => "?").join(", ");
}

type Table = "attribute" | "relation" | "note" | "entity" | "evidence";

/** Rows by id. */
export async function byIds<T extends { id: string }>(db: SqlDriver, table: Table, ids: Iterable<string>) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, T>();
  const rows = await db.select<T>(`SELECT * FROM ${table} WHERE id IN (${marks(unique)})`, unique);
  return new Map(rows.map((r) => [r.id, r]));
}

/** Evidence with its source. `content_text` stays out. */
export type SourcedEvidence = Omit<Evidence, "content_text"> & {
  source_name: string | null;
  source_domain: string | null;
  source_reliability: Source["reliability"] | null;
};

async function evidenceByIds(db: SqlDriver, ids: Iterable<string>): Promise<Map<string, SourcedEvidence>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select<SourcedEvidence>(
    `SELECT ev.id, ev.kind, ev.title, ev.url, ev.final_url, ev.source_id, ev.collected_at, ev.published_at,
            ev.collector, ev.tool, ev.tool_version, ev.sha256, ev.mime, ev.size, ev.filename, ev.description,
            ev.origin, ev.origin_ref, ev.derived_from, ev.created_at, ev.updated_at, ev.updated_by, ev.deleted_at,
            s.name AS source_name, s.domain AS source_domain, s.reliability AS source_reliability
     FROM evidence ev LEFT JOIN source s ON s.id = ev.source_id WHERE ev.id IN (${marks(unique)})`,
    unique,
  );
  return new Map(rows.map((r) => [r.id, r]));
}

// ------------------------------------------------------------------ references

export type DocRefs = Record<Table, Set<string>>;

/** Every id the nodes mention. */
export function collectRefs(nodes: readonly ReportNode[]): DocRefs {
  const refs: DocRefs = {
    evidence: new Set(),
    attribute: new Set(),
    relation: new Set(),
    note: new Set(),
    entity: new Set(),
  };
  walk(nodes, (node) => {
    if (node.type === "citation") {
      refs.evidence.add(node.attrs.evidenceId);
      const statement = node.attrs.statement;
      if (statement) refs[statement.table].add(statement.id);
    } else if (node.type === "entityCard") refs.entity.add(node.attrs.entityId);
    else if (node.type === "timeline") node.attrs.items.forEach((i) => refs[i.table].add(i.id));
    else if (node.type === "evidenceTable") node.attrs.evidenceIds.forEach((id) => refs.evidence.add(id));
    else if (node.type === "keyJudgment") node.attrs.basis.forEach((id) => refs.evidence.add(id));
  });
  return refs;
}

/** The sections without what the agent proposed and nobody accepted. */
export function acceptedSections(doc: ReportDoc): SectionNode[] {
  return doc.content.content.map((s) => ({ ...s, content: s.content.filter((b) => b.type !== "suggestion") }));
}

// ------------------------------------------------------------------ loading

export interface Link {
  evidence_id: string;
  stance: Stance;
}

export interface ReportData {
  evidence: Map<string, SourcedEvidence>;
  attribute: Map<string, Attribute>;
  relation: Map<string, Relation>;
  note: Map<string, Note>;
  entity: Map<string, Entity>;
  /** Accepted attributes the cards show, by entity. */
  cards: Map<string, Attribute[]>;
  /** Citations of each statement, by `statementKey`. */
  links: Map<string, Link[]>;
}

export function statementKey(ref: StatementRef): string {
  return `${ref.table}:${ref.id}`;
}

async function cardAttributes(db: SqlDriver, sections: readonly SectionNode[], investigationId: string) {
  const fields = new Map<string, Set<string>>();
  walk(sections, (node) => {
    if (node.type !== "entityCard") return;
    const { entityId, fields: props } = node.attrs;
    fields.set(entityId, new Set([...(fields.get(entityId) ?? []), ...props]));
  });
  const cards = new Map<string, Attribute[]>();
  if (fields.size === 0) return cards;
  const ids = [...fields.keys()];
  const rows = await db.select<Attribute>(
    `SELECT * FROM attribute WHERE entity_id IN (${marks(ids)})
       AND retracted_at IS NULL AND review_state = 'accepted' AND (investigation_id IS NULL OR investigation_id = ?)
     ORDER BY CASE rank WHEN 'preferred' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at, id`,
    [...ids, investigationId],
  );
  for (const row of rows) {
    if (fields.get(row.entity_id)?.has(row.prop)) cards.set(row.entity_id, [...(cards.get(row.entity_id) ?? []), row]);
  }
  return cards;
}

async function linksOf(db: SqlDriver, table: StatementRef["table"], ids: string[]): Promise<[string, Link[]][]> {
  if (ids.length === 0) return [];
  const rows = await db.select<Link & { target_id: string }>(
    `SELECT target_id, evidence_id, stance FROM citation
     WHERE target_type = ? AND target_id IN (${marks(ids)}) ORDER BY created_at, id`,
    [table, ...ids],
  );
  const links = new Map<string, Link[]>();
  for (const { target_id, ...link } of rows) {
    const key = statementKey({ table, id: target_id });
    links.set(key, [...(links.get(key) ?? []), link]);
  }
  return [...links];
}

export async function loadReportData(
  db: SqlDriver,
  sections: readonly SectionNode[],
  investigationId: string,
): Promise<ReportData> {
  const refs = collectRefs(sections);
  const cards = await cardAttributes(db, sections, investigationId);
  const attribute = await byIds<Attribute>(db, "attribute", refs.attribute);
  for (const row of [...cards.values()].flat()) attribute.set(row.id, row);
  const relation = await byIds<Relation>(db, "relation", refs.relation);
  const note = await byIds<Note>(db, "note", refs.note);

  const entityIds = new Set(refs.entity);
  for (const row of attribute.values()) entityIds.add(row.entity_id);
  for (const row of relation.values()) entityIds.add(row.source_id).add(row.target_id);
  const rows = await byIds<{ id: string }>(db, "entity", entityIds);
  const entity = new Map([...rows.values()].map((row) => [row.id, parseEntity({ ...row })]));

  const links = new Map([
    ...(await linksOf(db, "attribute", [...attribute.keys()])),
    ...(await linksOf(db, "relation", [...relation.keys()])),
    ...(await linksOf(db, "note", [...note.keys()])),
  ]);
  const evidence = await evidenceByIds(db, [
    ...refs.evidence,
    ...[...links.values()].flat().map((link) => link.evidence_id),
  ]);
  return { evidence, attribute, relation, note, entity, cards, links };
}
