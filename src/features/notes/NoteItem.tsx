import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ChevronRight, PanelRight, Pencil, Trash2 } from "lucide-react";
import { investigationHref } from "@/app/links";
import { useUi } from "@/app/store";
import { actorLabel, NOTE_KIND_LABEL } from "@/domain/model";
import type { NoteWithEntities } from "@/repo/notes";
import { cn, formatDateTime, formatRelative } from "@/lib/utils";
import { OriginBadge, ReviewBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { TagEditor } from "@/features/entities/TagEditor";
import { CitationList } from "@/features/evidence/CitationList";
import { ReviewActions } from "@/features/inspector/parts";
import { useNoteActions } from "./actions";
import type { EntityLabels } from "./draft";
import { NoteContent } from "./NoteContent";

export interface NoteItemProps {
  note: NoteWithEntities;
  labels: EntityLabels;
  citationCount: number;
  /** Title of the investigation the note came from, when it is not the one open. */
  investigationTitle?: string;
  currentEntityId?: string;
  focused: boolean;
  /** An edit of this note was closed without saving. */
  hasDraft: boolean;
  onEdit: () => void;
}

function NoteMeta({ note, investigationTitle }: Pick<NoteItemProps, "note" | "investigationTitle">) {
  return (
    <p className="flex flex-wrap gap-x-2 text-xs text-faint-foreground">
      <span className="tabular">Criada em {formatDateTime(note.created_at)}</span>
      {note.updated_at !== note.created_at && (
        <span>
          alterada {formatRelative(note.updated_at)} por {actorLabel(note.updated_by)}
        </span>
      )}
      {note.investigation_id && investigationTitle && (
        <Link
          to={`${investigationHref(note.investigation_id)}?tab=notes&note=${note.id}`}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          {investigationTitle}
        </Link>
      )}
    </p>
  );
}

function Citations({ noteId, count }: { noteId: string; count: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-ml-1 inline-flex h-6 items-center gap-1 rounded-sm px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
      >
        <ChevronRight className={cn("size-3 transition-transform duration-(--dur-2)", open && "rotate-90")} />
        Evidências citadas <span className="tabular text-faint-foreground">{count}</span>
      </button>
      {open && (
        <div className="pt-1">
          <CitationList targetType="note" targetId={noteId} />
        </div>
      )}
    </div>
  );
}

export function NoteItem(props: NoteItemProps) {
  const { note, labels, citationCount, investigationTitle, currentEntityId, focused, hasDraft, onEdit } = props;
  const select = useUi((s) => s.select);
  const { review, restore, remove } = useNoteActions(note.id);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center" });
  }, [focused]);

  return (
    <li
      ref={ref}
      aria-current={focused || undefined}
      className={cn("flex flex-col gap-2 px-2 py-3", focused && "bg-accent/50")}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-6 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {NOTE_KIND_LABEL[note.kind]}
            <OriginBadge origin={note.origin} />
            <ReviewBadge state={note.review_state} />
            {note.deleted_at && <Badge variant="outline">Excluída</Badge>}
            {hasDraft && <span className="text-faint-foreground">Edição não salva</span>}
          </div>
          {note.title && <h4 className="text-sm font-medium break-words">{note.title}</h4>}
        </div>
        {note.deleted_at ? (
          <Button size="xs" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
            Restaurar
          </Button>
        ) : (
          <div className="flex shrink-0 items-center">
            <Tip content="Ver detalhes">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Ver detalhes"
                onClick={() => select({ kind: "note", id: note.id })}
              >
                <PanelRight />
              </Button>
            </Tip>
            <Tip content={hasDraft ? "Continuar edição" : "Editar"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={hasDraft ? "Continuar edição" : "Editar"}
                onClick={onEdit}
              >
                <Pencil />
              </Button>
            </Tip>
            <Tip content="Excluir">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Excluir"
                disabled={remove.isPending}
                onClick={() => remove.mutate(undefined)}
              >
                <Trash2 />
              </Button>
            </Tip>
          </div>
        )}
      </div>
      <NoteContent note={note} labels={labels} currentEntityId={currentEntityId} />
      <NoteMeta note={note} investigationTitle={investigationTitle} />
      {!note.deleted_at && (
        <>
          <ReviewActions state={note.review_state} busy={review.isPending} onReview={(state) => review.mutate(state)} />
          <TagEditor itemType="note" itemId={note.id} />
          <Citations noteId={note.id} count={citationCount} />
        </>
      )}
    </li>
  );
}
