/** A note while it is being written, apart from the stored row until it is saved. */
import type { PickedEntity } from "@/components/domain/entity-picker";
import { platformLabel, type EntityType, type HypothesisState, type NoteKind } from "@/domain/model";
import type { NameData } from "@/repo/core";
import type { NoteWithEntities } from "@/repo/notes";

export interface NoteDraft {
  kind: NoteKind;
  title: string;
  body: string;
  entities: PickedEntity[];
  hypothesisState: HypothesisState;
  /** As typed; empty means not informed. */
  confidence: string;
}

/** `data` is what the on-screen name needs (entityName): the platform of an account. */
export type EntityLabels = Map<string, { label: string; type: EntityType; data?: NameData }>;

/** Linked entities as picker chips; an account keeps its platform, as when it was picked. */
export function pickedEntities(ids: string[], labels: EntityLabels): PickedEntity[] {
  return ids.flatMap((id) => {
    const found = labels.get(id);
    if (!found) return [];
    const data = found.data ?? {};
    return [{ id, ...found, data, hint: data.platform ? platformLabel(data.platform) : undefined }];
  });
}

export function emptyDraft(kind: NoteKind, entities: PickedEntity[]): NoteDraft {
  return { kind, title: "", body: "", entities, hypothesisState: "open", confidence: "" };
}

export function draftOf(note: NoteWithEntities, labels: EntityLabels): NoteDraft {
  return {
    kind: note.kind,
    title: note.title ?? "",
    body: note.body,
    entities: pickedEntities(note.entityIds, labels),
    hypothesisState: note.hypothesis_state ?? "open",
    confidence: note.confidence == null ? "" : String(note.confidence),
  };
}

const entityKey = (d: NoteDraft) =>
  d.entities
    .map((e) => e.id)
    .sort()
    .join(",");

export function sameDraft(a: NoteDraft, b: NoteDraft): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.body === b.body &&
    a.hypothesisState === b.hypothesisState &&
    a.confidence === b.confidence &&
    entityKey(a) === entityKey(b)
  );
}

export interface DraftErrors {
  body?: string;
  confidence?: string;
}

export function draftErrors(d: NoteDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!d.title.trim() && !d.body.trim()) errors.body = "Escreva um título ou um texto.";
  const typed = d.confidence.trim();
  if (d.kind === "hypothesis" && typed && !(/^\d{1,3}$/.test(typed) && Number(typed) <= 100))
    errors.confidence = "Use um número inteiro de 0 a 100.";
  return errors;
}

/** Values for `createNote` and `updateNote`. Only hypotheses carry state and confidence here. */
export function noteValues(d: NoteDraft, original?: NoteWithEntities) {
  const hypothesis = d.kind === "hypothesis";
  const typed = d.confidence.trim();
  return {
    kind: d.kind,
    title: d.title,
    body: d.body,
    entityIds: d.entities.map((e) => e.id),
    hypothesisState: hypothesis ? d.hypothesisState : null,
    // A confidence the form does not show is kept, except when the note stops being a hypothesis.
    confidence: hypothesis ? (typed ? Number(typed) : null) : original?.kind === "hypothesis" ? null : undefined,
  };
}
