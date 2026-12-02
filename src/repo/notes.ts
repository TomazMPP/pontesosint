/**
 * Notes, observations, hypotheses and conclusions. Hypotheses carry a state
 * (open, supported, refuted, inconclusive) and never become facts by
 * themselves; supporting evidence is attached through citations.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import type { HypothesisState, Note, NoteKind } from "@/domain/model";
import {
  auditStmt,
  changed,
  commit,
  defaultReviewState,
  deleteStmt,
  insertStmt,
  isMachine,
  mustGet,
  newId,
  originOf,
  originRef,
  PermissionError,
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
    stmts.push(insertStmt("note_entity", { note_id: row.id, entity_id: entityId }));
  }
  await commit(ctx, stmts, [...NOTE_TABLES, "note_entity"]);
  return row;
}

export interface NoteView extends Note {
  entity_ids: string | null;
}

export interface NoteFilter {
  investigationId?: string;
  entityId?: string;
  kind?: NoteKind | NoteKind[];
  includeDeleted?: boolean;
}

export async function listNotes(db: SqlDriver, f: NoteFilter = {}): Promise<(Note & { entityIds: string[] })[]> {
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
    `SELECT n.*, (SELECT group_concat(entity_id) FROM note_entity ne WHERE ne.note_id = n.id) AS entity_ids
     FROM note n ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY n.updated_at DESC`,
    params,
  );
  return rows.map(({ entity_ids, ...n }) => ({ ...n, entityIds: entity_ids ? entity_ids.split(",") : [] }));
}

export interface NotePatch {
  title?: string | null;
  body?: string;
  kind?: NoteKind;
  hypothesisState?: HypothesisState | null;
  confidence?: number | null;
}

export async function updateNote(ctx: Ctx, id: string, patch: NotePatch): Promise<void> {
  const current = await mustGet<Record<string, unknown>>(ctx.db, "note", id);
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
  if (!diff.any) return;
  await commit(
    ctx,
    [
      updateStmt("note", { id }, { ...next, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "update", "note", id, diff.before, diff.after),
    ],
    NOTE_TABLES,
  );
}

export async function deleteNote(ctx: Ctx, id: string): Promise<void> {
  if (isMachine(ctx.actor)) throw new PermissionError("Exclusão exige aprovação humana");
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

export async function reviewNote(ctx: Ctx, id: string, state: "accepted" | "rejected"): Promise<void> {
  if (isMachine(ctx.actor)) throw new PermissionError("Revisão é uma decisão humana");
  await commit(
    ctx,
    [
      updateStmt("note", { id }, { review_state: state, updated_at: nowIso(), updated_by: ctx.actor }),
      auditStmt(ctx, "review", "note", id, null, { review_state: state }),
    ],
    NOTE_TABLES,
  );
}

export async function setNoteEntities(ctx: Ctx, noteId: string, entityIds: string[]): Promise<void> {
  const stmts: Statement[] = [deleteStmt("note_entity", { note_id: noteId })];
  for (const entityId of new Set(entityIds)) stmts.push(insertStmt("note_entity", { note_id: noteId, entity_id: entityId }));
  stmts.push(auditStmt(ctx, "link", "note_entity", noteId, null, { entity_ids: entityIds }));
  await commit(ctx, stmts, ["note_entity"]);
}
