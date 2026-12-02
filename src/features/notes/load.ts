/** What the notes section reads, and which of those notes it shows. */
import type { SqlDriver } from "@/lib/db/driver";
import type { NoteKind } from "@/domain/model";
import { entityLabels } from "@/repo/entities";
import { getInvestigation } from "@/repo/investigations";
import { listNotes, NOTE_TABLES, type NoteWithEntities } from "@/repo/notes";
import { citationCounts } from "@/features/inspector/queries";

export const NOTES_SECTION_TABLES = [...NOTE_TABLES, "note_entity", "entity", "citation", "investigation"];

export interface NoteScope {
  entityId?: string;
  investigationId?: string;
}

async function investigationTitles(db: SqlDriver, ids: Set<string>): Promise<Map<string, string>> {
  const found = await Promise.all([...ids].map((id) => getInvestigation(db, id)));
  return new Map(found.flatMap((i) => (i ? [[i.id, i.title] as const] : [])));
}

/** Notes of a scope, deleted ones included, with the names and counts around them. */
export async function loadNotes(db: SqlDriver, { entityId, investigationId }: NoteScope) {
  const notes = await listNotes(db, { entityId, investigationId, includeDeleted: true });
  const linked = notes.flatMap((n) => n.entityIds);
  const elsewhere = notes.flatMap((n) =>
    n.investigation_id && n.investigation_id !== investigationId ? [n.investigation_id] : [],
  );
  const ids = notes.map((n) => n.id);
  const [labels, citations, investigations] = await Promise.all([
    entityLabels(db, entityId ? [...linked, entityId] : linked),
    citationCounts(db, "note", ids),
    investigationTitles(db, new Set(elsewhere)),
  ]);
  return { notes, labels, citations, investigations };
}

export type NoteFilterKind = NoteKind | "all";

/** The note a link points at is always shown, whatever the filters say. */
export function visibleNotes(
  notes: NoteWithEntities[],
  f: { kinds: readonly NoteKind[]; kind: NoteFilterKind; showDeleted: boolean; focusNoteId?: string | null },
): NoteWithEntities[] {
  return notes.filter(
    (n) =>
      n.id === f.focusNoteId ||
      (f.kinds.includes(n.kind) && (f.kind === "all" || n.kind === f.kind) && (f.showDeleted || !n.deleted_at)),
  );
}
