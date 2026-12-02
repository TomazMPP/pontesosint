/** Notes of an entity or of an investigation: list, create, edit, hypothesis state. */
import type { NoteKind } from "@/domain/model";

export interface NotesSectionProps {
  entityId?: string;
  investigationId?: string;
  /** Kinds listed and offered when creating. Default: all. */
  kinds?: readonly NoteKind[];
  /** Note to scroll to and highlight, from a `?note=` link. */
  focusNoteId?: string | null;
}

export function NotesSection(_props: NotesSectionProps) {
  return null;
}
