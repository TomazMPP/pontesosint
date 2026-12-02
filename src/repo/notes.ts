/**
 * Notes, observations, hypotheses and conclusions. Hypotheses carry a state
 * (open, supported, refuted, inconclusive) and never become facts by
 * themselves; supporting evidence is attached through citations.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import type { HypothesisState, Note, NoteKind } from "@/domain/model";
import {
  assertEditable,
  assertHuman,
  auditStmt,
  changed,
  commit,
  defaultReviewState,
  deleteStmt,
  insertStmt,
  mustGet,
  newId,
  one,
  originOf,
  originRef,
  updateStmt,
  type Ctx,
} from "./core";

export const NOTE_TABLES = ["note", "search_doc"];

export interface NewNote {
  investigationId?: string | null;
  kind?: NoteKind;
  title?: string | null;
  body: string;
  hypothesisState?: HypothesisState | null;
  confidence?: number | null;
  entityIds?: string[];
}

/** The link row and its audit row. */
function noteEntityStmts(ctx: Ctx, noteId: string, entityId: string): Statement[] {
  return [
    insertStmt("note_entity", { note_id: noteId, entity_id: entityId }),
    auditStmt(ctx, "link", "note_entity", `${noteId}:${entityId}`, null, { entity_id: entityId }),
  ];
}

export async function createNote(ctx: Ctx, input: NewNote): Promise<Note> {
  const kind = input.kind ?? "note";
  // An agent may draft a conclusion, but it stays pending until a human accepts it.
  if (!input.body.trim() && !input.title?.trim()) throw new Error("A nota está vazia");
  const now = nowIso();
  const row: Note = {
    id: newId(),
    investigation_id: input.investigationId ?? null,
    kind,
    title: input.title?.trim() || null,
    body: input.body,
    hypothesis_state: kind === "hypothesis" ? (input.hypothesisState ?? "open") : null,
    confidence: input.confidence == null ? null : Math.max(0, Math.min(100, Math.round(input.confidence))),
    origin: originOf(ctx.actor),
    origin_ref: originRef(ctx.actor),
    review_state: defaultReviewState(ctx.actor),
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    deleted_at: null,
  };
  const stmts: Statement[] = [
    insertStmt("note", row as unknown as Record<string, SqlParam>),
    auditStmt(ctx, "create", "note", row.id, null, row),
  ];
  for (const entityId of new Set(input.entityIds ?? [])) {
    stmts.push(...noteEntityStmts(ctx, row.id, entityId));
  }
  await commit(ctx, stmts, [...NOTE_TABLES, "note_entity"]);
  return row;
}

export interface NoteView extends Note {
  entity_ids: string | null;
}

export type NoteWithEntities = Note & { entityIds: string[] };

const NOTE_VIEW = `SELECT n.*, (SELECT group_concat(entity_id) FROM note_entity ne WHERE ne.note_id = n.id) AS entity_ids
     FROM note n`;

function withEntities({ entity_ids, ...n }: NoteView): NoteWithEntities {
  return { ...n, entityIds: entity_ids ? entity_ids.split(",") : [] };
}

/** One note, deleted or not. */
export async function getNote(db: SqlDriver, id: string): Promise<NoteWithEntities | null> {
  const row = await one<NoteView>(db, `${NOTE_VIEW} WHERE n.id = ?`, [id]);
  return row ? withEntities(row) : null;
}

export interface NoteFilter {
  investigationId?: string;
  entityId?: string;
  kind?: NoteKind | NoteKind[];
  includeDeleted?: boolean;
}

export async function listNotes(db: SqlDriver, f: NoteFilter = {}): Promise<NoteWithEntities[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (!f.includeDeleted) where.push("n.deleted_at IS NULL");
  if (f.investigationId) {
    where.push("n.investigation_id = ?");
    params.push(f.investigationId);
  }
  if (f.entityId) {
    where.push("EXISTS (SELECT 1 FROM note_entity x WHERE x.note_id = n.id AND x.entity_id = ?)");
    params.push(f.entityId);
  }
  if (f.kind) {
    const kinds = Array.isArray(f.kind) ? f.kind : [f.kind];
    where.push(`n.kind IN (${kinds.map(() => "?").join(", ")})`);
    params.push(...kinds);
  }
  const rows = await db.select<NoteView>(
    `${NOTE_VIEW} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY n.updated_at DESC`,
    params,
  );
  return rows.map(withEntities);
}

export interface NotePatch {
  title?: string | null;
  body?: string;
  kind?: NoteKind;
  hypothesisState?: HypothesisState | null;
  confidence?: number | null;
  /** Replaces the linked entities, in the same transaction. */
  entityIds?: string[];
}

export async function updateNote(ctx: Ctx, id: string, patch: NotePatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "note", id);
  assertEditable(ctx, current);
  const title = patch.title === undefined ? current.title : patch.title;
  const body = patch.body ?? current.body;
  if (!String(title ?? "").trim() && !String(body).trim()) throw new Error("A nota está vazia");
  const kind = patch.kind ?? (current.kind as NoteKind);
  const next = {
    title: patch.title === undefined ? undefined : patch.title?.trim() || null,
    body: patch.body,
    kind: patch.kind,
    hypothesis_state:
      kind === "hypothesis"
        ? patch.hypothesisState === undefined
          ? ((current.hypothesis_state as string | null) ?? "open")
          : patch.hypothesisState
        : null,
    confidence:
      patch.confidence === undefined
        ? undefined
        : patch.confidence == null
          ? null
          : Math.max(0, Math.min(100, Math.round(patch.confidence))),
  };
  const diff = changed(current, next);
  const links = patch.entityIds ? await relinkStmts(ctx, id, patch.entityIds) : [];
  if (!diff.any && links.length === 0) return;
  const stmts = diff.any
    ? [
        updateStmt("note", { id }, { ...next, updated_at: nowIso(), updated_by: ctx.actor }),
        auditStmt(ctx, "update", "note", id, diff.before, diff.after),
      ]
    : [];
  await commit(ctx, [...stmts, ...links], links.length ? [...NOTE_TABLES, "note_entity"] : NOTE_TABLES);
}

export async function deleteNote(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const current = await mustGet<Note>(ctx.db, "note", id);
  if (current.deleted_at) return;
  const now = nowIso();
  await commit(
    ctx,
    [
      updateStmt("note", { id }, { deleted_at: now, updated_at: now, updated_by: ctx.actor }),
      auditStmt(ctx, "delete", "note", id, { deleted_at: null }, { deleted_at: now }),
    ],
    NOTE_TABLES,
  );
}

export async function restoreNote(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Restauração exige aprovação humana");
  const current = await mustGet<Note>(ctx.db, "note", id);
  if (!current.deleted_at) return;
  await commit(
    ctx,
    [
      updateStmt("note", { id }, { deleted_at: null, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "restore", "note", id, { deleted_at: current.deleted_at }, { deleted_at: null }),
    ],
    NOTE_TABLES,
  );
}

export async function reviewNote(ctx: Ctx, id: string, state: "accepted" | "rejected"): Promise<void> {
  assertHuman(ctx, "Revisão é uma decisão humana");
  const current = await mustGet<Note>(ctx.db, "note", id);
  if (current.review_state === state) return;
  await commit(
    ctx,
    [
      updateStmt("note", { id }, { review_state: state, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "review", "note", id, { review_state: current.review_state }, { review_state: state }),
    ],
    NOTE_TABLES,
  );
}

/** Statements that make the linked entities exactly `entityIds`. */
async function relinkStmts(ctx: Ctx, noteId: string, entityIds: string[]): Promise<Statement[]> {
  const rows = await ctx.db.select<{ entity_id: string }>("SELECT entity_id FROM note_entity WHERE note_id = ?", [
    noteId,
  ]);
  const before = new Set(rows.map((r) => r.entity_id));
  const after = new Set(entityIds);
  const stmts: Statement[] = [];
  for (const entityId of before) {
    if (after.has(entityId)) continue;
    stmts.push(
      deleteStmt("note_entity", { note_id: noteId, entity_id: entityId }),
      auditStmt(ctx, "unlink", "note_entity", `${noteId}:${entityId}`, { entity_id: entityId }, null),
    );
  }
  for (const entityId of after) {
    if (!before.has(entityId)) stmts.push(...noteEntityStmts(ctx, noteId, entityId));
  }
  return stmts;
}

export async function setNoteEntities(ctx: Ctx, noteId: string, entityIds: string[]): Promise<void> {
  assertEditable(ctx, await mustGet<Note>(ctx.db, "note", noteId));
  const stmts = await relinkStmts(ctx, noteId, entityIds);
  if (stmts.length === 0) return;
  await commit(ctx, stmts, ["note_entity"]);
}
