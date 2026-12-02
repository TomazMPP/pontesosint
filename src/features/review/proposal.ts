/** A statement or note that waits for review, as its form needs it. */
import type { SqlDriver } from "@/lib/db/driver";
import type { Attribute } from "@/domain/model";
import type { EntityLabels } from "@/features/notes/draft";
import { entityLabels } from "@/repo/entities";
import { getNote, type NoteWithEntities } from "@/repo/notes";
import type { PendingItem, PendingRef } from "@/repo/review";
import { listAttributes, listRelations, type RelationView } from "@/repo/statements";

export type Proposal =
  | { kind: "attribute"; entity: PendingRef; row: Attribute }
  | { kind: "relation"; entity: PendingRef; row: RelationView }
  | { kind: "note"; row: NoteWithEntities; labels: EntityLabels };

export async function loadProposal(db: SqlDriver, item: PendingItem): Promise<Proposal> {
  const { subject } = item;
  if (item.kind === "attribute" && subject) {
    const row = (await listAttributes(db, subject.id)).find((a) => a.id === item.id);
    if (row) return { kind: "attribute", entity: subject, row };
  }
  if (item.kind === "relation" && subject) {
    const row = (await listRelations(db, subject.id)).find((r) => r.id === item.id && r.direction === "out");
    if (row) return { kind: "relation", entity: subject, row };
  }
  if (item.kind === "note") {
    const row = await getNote(db, item.id);
    if (row && !row.deleted_at) return { kind: "note", row, labels: await entityLabels(db, row.entityIds) };
  }
  throw new Error("Esta proposta não existe mais.");
}
