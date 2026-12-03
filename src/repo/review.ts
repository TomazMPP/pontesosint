/**
 * Review queue. Everything an agent or tool writes starts as `pending` and
 * waits here for a human decision. A decision never changes the status of a
 * statement: an accepted claim is still a claim.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { toolLabel, type EntityType, type NoteKind, type Status } from "@/domain/model";
import {
  assertHuman,
  auditStmt,
  commit,
  nameData,
  parseJson,
  platformSql,
  updateStmt,
  type Ctx,
  type NameData,
  type Origin,
  type ReviewState,
} from "./core";

export const REVIEW_TABLES = ["entity", "attribute", "relation", "note"];

export interface PendingCounts {
  entities: number;
  attributes: number;
  relations: number;
  notes: number;
  total: number;
}

/** Statements about a deleted entity are out of sight, so they do not wait. */
export const PENDING_ATTRIBUTE = `a.review_state = 'pending' AND a.retracted_at IS NULL AND e.deleted_at IS NULL`;
export const PENDING_RELATION = `r.review_state = 'pending' AND r.retracted_at IS NULL AND s.deleted_at IS NULL AND t.deleted_at IS NULL`;

export async function pendingCounts(db: SqlDriver): Promise<PendingCounts> {
  const [row] = await db.select<Omit<PendingCounts, "total">>(
    `SELECT
       (SELECT count(*) FROM entity WHERE review_state = 'pending' AND deleted_at IS NULL) AS entities,
       (SELECT count(*) FROM attribute a JOIN entity e ON e.id = a.entity_id WHERE ${PENDING_ATTRIBUTE}) AS attributes,
       (SELECT count(*) FROM relation r JOIN entity s ON s.id = r.source_id JOIN entity t ON t.id = r.target_id
         WHERE ${PENDING_RELATION}) AS relations,
       (SELECT count(*) FROM note WHERE review_state = 'pending' AND deleted_at IS NULL) AS notes`,
  );
  const r = row ?? { entities: 0, attributes: 0, relations: 0, notes: 0 };
  return { ...r, total: r.entities + r.attributes + r.relations + r.notes };
}

// ------------------------------------------------------------------ the queue

export type PendingKind = "entity" | "attribute" | "relation" | "note";

/** An entity a pending item is about. */
export interface PendingRef {
  id: string;
  label: string;
  type: EntityType;
  /** What `entityName` needs: an account says its platform. */
  data: NameData;
  reviewState: ReviewState;
}

export interface PendingItem {
  kind: PendingKind;
  id: string;
  origin: Origin;
  originRef: string | null;
  createdAt: string;
  status: Status | null;
  confidence: number | null;
  /** The entity itself, the owner of the attribute, or the source of the relation. */
  subject: PendingRef | null;
  /** The target of the relation. */
  object: PendingRef | null;
  /** Attribute property or relation type. */
  prop: string | null;
  /** Attribute value, relation label or note title. */
  value: string | null;
  noteKind: NoteKind | null;
  investigationId: string | null;
  /** Why it was proposed, as the proposer wrote it. Outside text: never HTML. */
  rationale: string | null;
  citations: number;
  contradictions: number;
}

type CitedRow = {
  id: string;
  origin: Origin;
  origin_ref: string | null;
  created_at: string;
  citations: number;
  contradictions: number;
};

function citationColumns(target: PendingKind, id: string): string {
  const count = (extra: string) =>
    `(SELECT count(*) FROM citation c WHERE c.target_type = '${target}' AND c.target_id = ${id}${extra})`;
  return `${count("")} AS citations, ${count(" AND c.stance = 'contradicts'")} AS contradictions`;
}

function base(kind: PendingKind, r: CitedRow) {
  return {
    kind,
    id: r.id,
    origin: r.origin,
    originRef: r.origin_ref,
    createdAt: r.created_at,
    citations: r.citations,
    contradictions: r.contradictions,
  };
}

/** The proposer may leave its reasoning among the qualifiers of a statement. */
function statementRationale(qualifiers: string): string | null {
  const text = parseJson<Record<string, unknown>>(qualifiers, {}).rationale;
  return typeof text === "string" && text.trim() ? text.trim() : null;
}

async function pendingEntities(db: SqlDriver): Promise<PendingItem[]> {
  const rows = await db.select<
    CitedRow & { label: string; type: EntityType; platform: string | null; summary: string | null }
  >(
    `SELECT e.id, e.origin, e.origin_ref, e.created_at, e.label, e.type, ${platformSql("e")} AS platform, e.summary,
            ${citationColumns("entity", "e.id")}
     FROM entity e WHERE e.review_state = 'pending' AND e.deleted_at IS NULL`,
  );
  return rows.map((r) => ({
    ...base("entity", r),
    status: null,
    confidence: null,
    subject: { id: r.id, label: r.label, type: r.type, data: nameData(r.platform), reviewState: "pending" },
    object: null,
    prop: null,
    value: null,
    noteKind: null,
    investigationId: null,
    rationale: r.summary,
  }));
}

type StatementRow = CitedRow & {
  status: Status;
  confidence: number | null;
  qualifiers: string;
  prop: string;
  value: string | null;
  investigation_id: string | null;
  subject_id: string;
  subject_label: string;
  subject_type: EntityType;
  subject_platform: string | null;
  subject_state: ReviewState;
};

function statementItem(kind: "attribute" | "relation", r: StatementRow): PendingItem {
  return {
    ...base(kind, r),
    status: r.status,
    confidence: r.confidence,
    subject: {
      id: r.subject_id,
      label: r.subject_label,
      type: r.subject_type,
      data: nameData(r.subject_platform),
      reviewState: r.subject_state,
    },
    object: null,
    prop: r.prop,
    value: r.value,
    noteKind: null,
    investigationId: r.investigation_id,
    rationale: statementRationale(r.qualifiers),
  };
}

async function pendingAttributes(db: SqlDriver): Promise<PendingItem[]> {
  const rows = await db.select<StatementRow>(
    `SELECT a.id, a.origin, a.origin_ref, a.created_at, a.status, a.confidence, a.qualifiers, a.prop, a.value,
            a.investigation_id, e.id AS subject_id, e.label AS subject_label, e.type AS subject_type,
            ${platformSql("e")} AS subject_platform, e.review_state AS subject_state, ${citationColumns("attribute", "a.id")}
     FROM attribute a JOIN entity e ON e.id = a.entity_id WHERE ${PENDING_ATTRIBUTE}`,
  );
  return rows.map((r) => statementItem("attribute", r));
}

async function pendingRelations(db: SqlDriver): Promise<PendingItem[]> {
  const rows = await db.select<
    StatementRow & {
      object_id: string;
      object_label: string;
      object_type: EntityType;
      object_platform: string | null;
      object_state: ReviewState;
    }
  >(
    `SELECT r.id, r.origin, r.origin_ref, r.created_at, r.status, r.confidence, r.qualifiers, r.type AS prop,
            r.label AS value, r.investigation_id, s.id AS subject_id, s.label AS subject_label,
            s.type AS subject_type, ${platformSql("s")} AS subject_platform, s.review_state AS subject_state,
            t.id AS object_id, t.label AS object_label, t.type AS object_type,
            ${platformSql("t")} AS object_platform, t.review_state AS object_state, ${citationColumns("relation", "r.id")}
     FROM relation r JOIN entity s ON s.id = r.source_id JOIN entity t ON t.id = r.target_id
     WHERE ${PENDING_RELATION}`,
  );
  return rows.map((r) => ({
    ...statementItem("relation", r),
    object: {
      id: r.object_id,
      label: r.object_label,
      type: r.object_type,
      data: nameData(r.object_platform),
      reviewState: r.object_state,
    },
  }));
}

async function pendingNotes(db: SqlDriver): Promise<PendingItem[]> {
  const rows = await db.select<
    CitedRow & {
      kind: NoteKind;
      title: string | null;
      body: string;
      confidence: number | null;
      investigation_id: string | null;
    }
  >(
    `SELECT n.id, n.origin, n.origin_ref, n.created_at, n.kind, n.title, substr(n.body, 1, 1000) AS body, n.confidence,
            n.investigation_id, ${citationColumns("note", "n.id")}
     FROM note n WHERE n.review_state = 'pending' AND n.deleted_at IS NULL`,
  );
  return rows.map((r) => ({
    ...base("note", r),
    status: null,
    confidence: r.confidence,
    subject: null,
    object: null,
    prop: null,
    value: r.title,
    noteKind: r.kind,
    investigationId: r.investigation_id,
    rationale: r.body.trim() || null,
  }));
}

/** What one run proposed, or what came in without a run. */
export interface PendingGroup {
  key: string;
  origin: Origin;
  /** Title of the agent session, or the tool and what it looked for, when the run is known. */
  title: string | null;
  /** When the run started, or its oldest proposal. */
  date: string;
  items: PendingItem[];
}

interface RunInfo {
  id: string;
  title: string;
  date: string;
}

async function runInfo(db: SqlDriver, ids: string[]): Promise<RunInfo[]> {
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(", ");
  const [agents, tools] = await Promise.all([
    db.select<RunInfo>(
      `SELECT r.id, s.title, r.started_at AS date FROM agent_run r JOIN agent_session s ON s.id = r.session_id
       WHERE r.id IN (${marks})`,
      ids,
    ),
    db.select<{ id: string; tool: string; input: string; date: string }>(
      `SELECT id, tool, input, coalesce(started_at, created_at) AS date FROM tool_run WHERE id IN (${marks})`,
      ids,
    ),
  ]);
  return [
    ...agents,
    ...tools.map((r) => {
      const { username } = parseJson<Record<string, unknown>>(r.input, {});
      const name = toolLabel(r.tool);
      return { id: r.id, title: typeof username === "string" ? `${name}: ${username}` : name, date: r.date };
    }),
  ];
}

/** Newest run first; inside a run, in the order things were proposed. */
export function groupPending(items: PendingItem[], runs: RunInfo[] = []): PendingGroup[] {
  const byRun = new Map(runs.map((r) => [r.id, r]));
  const groups = new Map<string, PendingGroup>();
  const ordered = [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const item of ordered) {
    const key = `${item.origin}:${item.originRef ?? ""}`;
    const run = item.originRef ? byRun.get(item.originRef) : undefined;
    const group = groups.get(key) ?? {
      key,
      origin: item.origin,
      title: run?.title ?? null,
      date: run?.date ?? item.createdAt,
      items: [],
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export async function listPending(db: SqlDriver): Promise<PendingGroup[]> {
  const lists = await Promise.all([pendingEntities(db), pendingAttributes(db), pendingRelations(db), pendingNotes(db)]);
  const items = lists.flat();
  const refs = new Set(items.map((i) => i.originRef).filter((r) => r !== null));
  return groupPending(items, await runInfo(db, [...refs]));
}

// ------------------------------------------------------------------ decisions

export interface ReviewTarget {
  kind: PendingKind;
  id: string;
}

const LIVE_COLUMN: Record<PendingKind, "deleted_at" | "retracted_at"> = {
  entity: "deleted_at",
  attribute: "retracted_at",
  relation: "retracted_at",
  note: "deleted_at",
};

/** Accepts or rejects several items in one transaction. Items already decided are left alone. */
export async function reviewMany(
  ctx: Ctx,
  targets: ReviewTarget[],
  state: "accepted" | "rejected",
): Promise<ReviewTarget[]> {
  assertHuman(ctx, "Revisão é uma decisão humana");
  const now = nowIso();
  const stmts: Statement[] = [];
  const done: ReviewTarget[] = [];
  for (const kind of REVIEW_TABLES as PendingKind[]) {
    const ids: SqlParam[] = [...new Set(targets.filter((t) => t.kind === kind).map((t) => t.id))];
    if (ids.length === 0) continue;
    const open = await ctx.db.select<{ id: string }>(
      `SELECT id FROM ${kind} WHERE review_state = 'pending' AND ${LIVE_COLUMN[kind]} IS NULL
         AND id IN (${ids.map(() => "?").join(", ")})`,
      ids,
    );
    for (const { id } of open) {
      stmts.push(
        updateStmt(kind, { id }, { review_state: state, updated_at: now, updated_by: ctx.actor }),
        auditStmt(ctx, "review", kind, id, { review_state: "pending" }, { review_state: state }),
      );
      done.push({ kind, id });
    }
  }
  if (done.length) await commit(ctx, stmts, [...new Set(done.map((t) => t.kind)), "search_doc"]);
  return done;
}
