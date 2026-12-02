import { useDb } from "@/app/query";
import { entityHref, investigationHref } from "@/app/links";
import type { SqlDriver } from "@/lib/db/driver";
import { actorLabel, NOTE_KIND_LABEL } from "@/domain/model";
import { entityLabels } from "@/repo/entities";
import { getInvestigation } from "@/repo/investigations";
import { getNote, NOTE_TABLES, type NoteWithEntities } from "@/repo/notes";
import { formatDateTime } from "@/lib/utils";
import { OriginBadge, ReviewBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { TagEditor } from "@/features/entities/TagEditor";
import { CitationList } from "@/features/evidence/CitationList";
import { useNoteActions } from "@/features/notes/actions";
import { NoteContent } from "@/features/notes/NoteContent";
import { Notice, PanelBody, PanelLink, PanelMissing, PanelPending, ReviewActions, Row } from "./parts";

async function load(db: SqlDriver, id: string) {
  const note = await getNote(db, id);
  if (!note) return null;
  const [labels, investigation] = await Promise.all([
    entityLabels(db, note.entityIds),
    note.investigation_id ? getInvestigation(db, note.investigation_id) : null,
  ]);
  return { note, labels, investigation };
}

/** Where the note can be read among the others: its investigation, else a linked entity. */
function placeOf(note: NoteWithEntities): string | null {
  const query = `?tab=notes&note=${note.id}`;
  if (note.investigation_id) return investigationHref(note.investigation_id) + query;
  return note.entityIds.length > 0 ? entityHref(note.entityIds[0]) + query : null;
}

export function NoteDetails({ id }: { id: string }) {
  const { data, error } = useDb(["inspector", "note", id], (db) => load(db, id), [
    ...NOTE_TABLES,
    "note_entity",
    "entity",
    "investigation",
  ]);
  const { review, restore } = useNoteActions(id);
  if (data === undefined) return <PanelPending error={error} />;
  if (!data) return <PanelMissing title="Nota não encontrada" />;
  const { note, labels, investigation } = data;
  const place = placeOf(note);
  return (
    <PanelBody>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {NOTE_KIND_LABEL[note.kind]}
          <OriginBadge origin={note.origin} />
          <ReviewBadge state={note.review_state} />
        </div>
        {note.title && <p className="text-base font-semibold break-words">{note.title}</p>}
      </div>
      {note.deleted_at ? (
        <Notice
          title={`Excluída em ${formatDateTime(note.deleted_at)}`}
          action={
            <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
              Restaurar
            </Button>
          }
        />
      ) : (
        <ReviewActions state={note.review_state} busy={review.isPending} onReview={(state) => review.mutate(state)} />
      )}
      <NoteContent note={note} labels={labels} />
      <dl>
        {investigation && <Row label="Investigação">{investigation.title}</Row>}
        <Row label="Criada">
          <span className="tabular">{formatDateTime(note.created_at)}</span>
        </Row>
        {note.updated_at !== note.created_at && (
          <Row label="Alterada">
            <span className="tabular">{formatDateTime(note.updated_at)}</span> por {actorLabel(note.updated_by)}
          </Row>
        )}
      </dl>
      {!note.deleted_at && <TagEditor itemType="note" itemId={note.id} />}
      <section>
        <SectionHeader title="Evidências" />
        <CitationList targetType="note" targetId={note.id} readOnly={note.deleted_at != null} />
      </section>
      {place && <PanelLink to={place}>Abrir no lugar</PanelLink>}
    </PanelBody>
  );
}
