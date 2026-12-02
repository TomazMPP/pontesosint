/** Choices the report editor offers. Reads only. */
import type { SqlDriver } from "@/lib/db/driver";
import { ATTRIBUTE_PROP_MAP, type Status } from "@/domain/model";
import type { BlockNode, CitationNode, StatementRef, TimelineItem } from "@/domain/report/doc";
import { one, type ReviewState } from "./core";
import { citationsOfEvidence } from "./evidence";
import { loadReportData, marks, type ReportData } from "./report-data";
import { statementView, timelineEvent } from "./report-resolve";

/** As many as a timeline holds. */
const MAX_ITEMS = 1000;

/** What these blocks point to, as the report reads it. */
function dataOf(db: SqlDriver, investigationId: string, content: BlockNode[]): Promise<ReportData> {
  return loadReportData(db, [{ type: "section", attrs: { key: "summary" }, content }], investigationId);
}

export interface StatementOption {
  ref: StatementRef;
  citationId: string;
  text: string;
  status: Status | null;
  review: ReviewState;
}

/** Statements a piece of evidence is already cited for. Retracted, rejected and deleted ones stay out. */
export async function statementOptions(
  db: SqlDriver,
  investigationId: string,
  evidenceId: string,
): Promise<StatementOption[]> {
  const nodes = (await citationsOfEvidence(db, evidenceId)).flatMap(({ id, target_type: table, target_id }): CitationNode[] => {
    if (table === "entity" || table === "match") return [];
    const statement = { table, id: target_id };
    return [{ type: "citation", attrs: { evidenceId, statement, citationId: id, evidenceSha256: null } }];
  });
  const data = await dataOf(db, investigationId, [{ type: "paragraph", content: nodes }]);
  const options = new Map<string, StatementOption>();
  for (const { attrs } of nodes) {
    const ref = attrs.statement!;
    const row = ref.table === "note" ? data.note.get(ref.id) : data[ref.table].get(ref.id);
    const view = statementView(data, ref);
    if (!row || !view || row.review_state === "rejected") continue;
    if ("deleted_at" in row ? row.deleted_at : row.retracted_at) continue;
    options.set(ref.id, {
      ref,
      citationId: attrs.citationId!,
      text: view.text,
      status: view.status,
      review: row.review_state,
    });
  }
  return [...options.values()];
}

export interface TimelineOption {
  item: TimelineItem;
  /** ISO-8601, maybe partial. */
  date: string | null;
  text: string;
}

const TEMPORAL = [...ATTRIBUTE_PROP_MAP].filter(([, prop]) => prop.temporal).map(([key]) => key);

/** Dated and accepted facts, events and evidence of an investigation, in date order. */
export async function timelineOptions(db: SqlDriver, investigationId: string): Promise<TimelineOption[]> {
  const settled = "retracted_at IS NULL AND review_state = 'accepted' AND (investigation_id IS NULL OR investigation_id = ?)";
  const members = "SELECT entity_id FROM investigation_entity WHERE investigation_id = ?";
  const items = await db.select<TimelineItem>(
    `SELECT 'attribute' AS "table", id FROM attribute
     WHERE ${settled} AND entity_id IN (${members}) AND (valid_from IS NOT NULL OR prop IN (${marks(TEMPORAL)}))
     UNION ALL SELECT 'relation', id FROM relation
     WHERE ${settled} AND valid_from IS NOT NULL AND (source_id IN (${members}) OR target_id IN (${members}))
     UNION ALL SELECT 'entity', id FROM entity
     WHERE type = 'event' AND deleted_at IS NULL AND review_state = 'accepted' AND id IN (${members})
     UNION ALL SELECT 'evidence', ev.id FROM evidence ev
     JOIN investigation_evidence ie ON ie.evidence_id = ev.id AND ie.investigation_id = ?
     WHERE ev.deleted_at IS NULL
     LIMIT ?`,
    [
      ...[investigationId, investigationId, ...TEMPORAL],
      ...[investigationId, investigationId, investigationId],
      ...[investigationId, investigationId, MAX_ITEMS],
    ],
  );
  const data = await dataOf(db, investigationId, [{ type: "timeline", attrs: { items } }]);
  return items
    .flatMap((item) => {
      const event = timelineEvent(data, item);
      return event ? [{ item, date: event.date, text: event.text }] : [];
    })
    .sort((a, b) => (a.date ?? "~").localeCompare(b.date ?? "~"));
}

/** The canvas a graph image of this investigation belongs to. */
export async function mainCanvasId(db: SqlDriver, investigationId: string): Promise<string | null> {
  const row = await one<{ id: string }>(
    db,
    "SELECT id FROM canvas WHERE investigation_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1",
    [investigationId],
  );
  return row?.id ?? null;
}

export interface ImageOption {
  id: string;
  title: string;
  sha256: string;
}

/** Images of the investigation in the vault. PNG only: it is what the exporters embed. */
export async function imageOptions(db: SqlDriver, investigationId: string): Promise<ImageOption[]> {
  return db.select<ImageOption>(
    `SELECT ev.id, ev.title, ev.sha256 FROM evidence ev
     JOIN investigation_evidence ie ON ie.evidence_id = ev.id AND ie.investigation_id = ?
     WHERE ev.deleted_at IS NULL AND ev.mime = 'image/png' AND ev.sha256 IS NOT NULL
     ORDER BY ev.collected_at DESC, ev.id`,
    [investigationId],
  );
}
