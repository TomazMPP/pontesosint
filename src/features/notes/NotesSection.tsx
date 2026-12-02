/** Notes of an entity or of an investigation: list, create, edit, hypothesis state. */
import { useState } from "react";
import { Plus, StickyNote } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { NOTE_KIND_LABEL, NOTE_KINDS, type NoteKind } from "@/domain/model";
import { createNote, updateNote } from "@/repo/notes";
import { userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";
import { Button } from "@/components/ui/button";
import { EmptyState, SectionHeader, Spinner } from "@/components/ui/misc";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { draftOf, emptyDraft, noteValues, pickedEntities, sameDraft, type NoteDraft } from "./draft";
import { NOTE_KIND_HINT, NOTE_KIND_PLURAL } from "./labels";
import { loadNotes, NOTES_SECTION_TABLES, visibleNotes, type NoteFilterKind } from "./load";
import { NoteEditor } from "./NoteEditor";
import { NoteItem } from "./NoteItem";

export interface NotesSectionProps {
  entityId?: string;
  investigationId?: string;
  /** Kinds listed and offered when creating. Default: all. */
  kinds?: readonly NoteKind[];
  /** Note to scroll to and highlight, from a `?note=` link. */
  focusNoteId?: string | null;
  /** The record is deleted: no new notes. Notes themselves can still change. */
  readOnly?: boolean;
}

/** Key of the draft of a note that does not exist yet. */
const NEW = "new";

export function NotesSection(props: NotesSectionProps) {
  const { entityId, investigationId, kinds = NOTE_KINDS } = props;
  // A draft belongs to one record: another record starts from a clean section.
  return <Notes key={`${entityId}:${investigationId}:${kinds.join()}`} {...props} />;
}

function Notes({ entityId, investigationId, kinds = NOTE_KINDS, focusNoteId, readOnly }: NotesSectionProps) {
  const { data, error } = useDb(
    ["notes-section", entityId ?? null, investigationId ?? null],
    (db) => loadNotes(db, { entityId, investigationId }),
    NOTES_SECTION_TABLES,
  );
  // What is written on a profile belongs to the investigation in progress, like its statements.
  const active = useUi((s) => s.investigationId);
  const [filter, setFilter] = useState<NoteFilterKind>("all");
  const [showDeleted, setShowDeleted] = useState(false);
  /** Unsaved texts by note id. They outlive the dialog, not the section. */
  const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({});
  const [editor, setEditor] = useState({ key: NEW, open: false });

  const labels: NonNullable<typeof data>["labels"] = data?.labels ?? new Map();
  const editing = data?.notes.find((n) => n.id === editor.key);
  const newKind = filter === "all" ? kinds[0] : filter;
  const base = editing
    ? draftOf(editing, labels)
    : emptyDraft(newKind, entityId ? pickedEntities([entityId], labels) : []);
  const draft = drafts[editor.key] ?? base;

  const keepDraft = (next: NoteDraft | null) =>
    setDrafts(({ [editor.key]: _, ...others }) => (next ? { ...others, [editor.key]: next } : others));
  const close = () => setEditor((e) => ({ ...e, open: false }));

  const save = useAction(
    async () => {
      const values = noteValues(draft, editing);
      if (editing) await updateNote(userCtx(), editing.id, values);
      else await createNote(userCtx(), { ...values, investigationId: investigationId ?? active });
      keepDraft(null);
      close();
      if (filter !== "all" && filter !== draft.kind) setFilter("all");
    },
    { error: "Não foi possível salvar a nota" },
  );
  const discard = async () => {
    const ok =
      !(editor.key in drafts) ||
      (await confirmAction("Descartar rascunho", "O que você escreveu e não salvou será perdido.", "Descartar"));
    if (!ok) return;
    keepDraft(null);
    close();
  };

  if (!data) {
    if (!error) return <Spinner className="m-4" />;
    return <EmptyState title="Não foi possível ler as notas" description={error.message} />;
  }

  const inKinds = data.notes.filter((n) => kinds.includes(n.kind));
  const liveCount = inKinds.filter((n) => !n.deleted_at).length;
  const deletedCount = inKinds.length - liveCount;
  const visible = visibleNotes(data.notes, { kinds, kind: filter, showDeleted, focusNoteId });
  const onlyKind = kinds.length === 1 ? kinds[0] : null;
  const newNote = !readOnly && (
    <Button size="xs" onClick={() => setEditor({ key: NEW, open: true })}>
      <Plus /> {NEW in drafts ? "Continuar rascunho" : `Nova ${NOTE_KIND_LABEL[onlyKind ?? "note"].toLowerCase()}`}
    </Button>
  );

  return (
    <section className="flex min-w-0 flex-col">
      <SectionHeader
        title={onlyKind ? NOTE_KIND_PLURAL[onlyKind] : "Notas"}
        count={liveCount}
        actions={inKinds.length > 0 && newNote}
      />
      {inKinds.length > 0 && (kinds.length > 1 || deletedCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 py-2">
          {kinds.length > 1 && (
            <Tabs value={filter} onValueChange={(v) => setFilter(v as NoteFilterKind)}>
              <SegmentedList className="flex-wrap" aria-label="Filtrar por tipo">
                <SegmentedTab value="all">Todas</SegmentedTab>
                {kinds.map((k) => (
                  <SegmentedTab key={k} value={k}>
                    {NOTE_KIND_PLURAL[k]}
                  </SegmentedTab>
                ))}
              </SegmentedList>
            </Tabs>
          )}
          {deletedCount > 0 && (
            <Button
              variant="ghost"
              size="xs"
              aria-pressed={showDeleted}
              className={showDeleted ? "ml-auto bg-accent text-foreground" : "ml-auto"}
              onClick={() => setShowDeleted(!showDeleted)}
            >
              Excluídas <span className="tabular">{deletedCount}</span>
            </Button>
          )}
        </div>
      )}
      {visible.length > 0 ? (
        <ul className="divide-y divide-border">
          {visible.map((n) => (
            <NoteItem
              key={n.id}
              note={n}
              labels={labels}
              citationCount={data.citations.get(n.id) ?? 0}
              investigationTitle={n.investigation_id ? data.investigations.get(n.investigation_id) : undefined}
              currentEntityId={entityId}
              focused={n.id === focusNoteId}
              hasDraft={n.id in drafts}
              onEdit={() => setEditor({ key: n.id, open: true })}
            />
          ))}
        </ul>
      ) : filter !== "all" && liveCount > 0 ? (
        <EmptyState
          title={`Nada em ${NOTE_KIND_PLURAL[filter].toLowerCase()}`}
          action={
            <Button size="sm" onClick={() => setFilter("all")}>
              Ver todas
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<StickyNote />}
          title={`Nenhuma ${NOTE_KIND_LABEL[onlyKind ?? "note"].toLowerCase()}`}
          description={NOTE_KIND_HINT[onlyKind ?? "note"]}
          action={newNote}
        />
      )}
      <NoteEditor
        open={editor.open}
        title={`${editing ? "Editar" : "Nova"} ${NOTE_KIND_LABEL[draft.kind].toLowerCase()}`}
        draft={draft}
        kinds={kinds.includes(base.kind) ? kinds : [...kinds, base.kind]}
        dirty={editor.key in drafts}
        saving={save.isPending}
        onChange={(next) => keepDraft(sameDraft(next, base) ? null : next)}
        onClose={close}
        onDiscard={() => void discard()}
        onSave={() => save.mutate(undefined)}
      />
    </section>
  );
}
