/** Edits a proposal without leaving the queue. Saving it also accepts it. */
import { useRef } from "react";
import { useAction } from "@/app/query";
import { DialogContent } from "@/components/ui/dialog";
import { NOTE_KIND_LABEL, NOTE_KINDS } from "@/domain/model";
import { AttributeForm } from "@/features/entities/profile/AttributeForm";
import { FormDialog } from "@/features/entities/profile/FormBody";
import { RelationForm } from "@/features/entities/profile/RelationForm";
import { draftOf, noteValues, sameDraft, type NoteDraft } from "@/features/notes/draft";
import { NoteEditor } from "@/features/notes/NoteEditor";
import { confirmAction } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { updateNote } from "@/repo/notes";
import type { Proposal } from "./proposal";

const SUBMIT_LABEL = "Salvar e aceitar";

interface EditProps<P extends Proposal> {
  proposal: P;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** Moves the focus once the dialog is gone. */
  finalFocus: () => false;
}

/** Of a note: the text that was written and not saved, which outlives the dialog. */
interface KeptDraft {
  kept: NoteDraft | undefined;
  keep: (draft: NoteDraft | null) => void;
}

export function EditDialog({ proposal, kept, keep, ...props }: EditProps<Proposal> & KeptDraft) {
  if (proposal.kind !== "note") return <StatementDialog {...props} proposal={proposal} />;
  return <NoteDialog {...props} proposal={proposal} kept={kept} keep={keep} />;
}

function StatementDialog({
  proposal,
  open,
  onClose,
  onSaved,
  finalFocus,
}: EditProps<Exclude<Proposal, { kind: "note" }>>) {
  // Focus starts on the dialog: in a field, the Enter that opened it could already save.
  const popup = useRef<HTMLDivElement>(null);
  return (
    <FormDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg" ref={popup} initialFocus={popup} finalFocus={finalFocus}>
        {proposal.kind === "attribute" ? (
          <AttributeForm
            key={proposal.row.id}
            entity={proposal.entity}
            attribute={proposal.row}
            submitLabel={SUBMIT_LABEL}
            onDone={onSaved}
          />
        ) : (
          <RelationForm
            key={proposal.row.id}
            entity={proposal.entity}
            relation={proposal.row}
            submitLabel={SUBMIT_LABEL}
            onDone={onSaved}
          />
        )}
      </DialogContent>
    </FormDialog>
  );
}

function NoteDialog({
  proposal: { row: note, labels },
  open,
  onClose,
  onSaved,
  finalFocus,
  kept,
  keep,
}: EditProps<Extract<Proposal, { kind: "note" }>> & KeptDraft) {
  const popup = useRef<HTMLDivElement>(null);
  const base = draftOf(note, labels);
  const draft = kept ?? base;
  const save = useAction(
    async () => {
      await updateNote(userCtx(), note.id, noteValues(draft, note));
      keep(null);
      onSaved();
    },
    { error: "Não foi possível salvar a nota" },
  );
  const discard = async () => {
    const ok =
      !kept ||
      (await confirmAction("Descartar rascunho", "O que você escreveu e não salvou será perdido.", "Descartar"));
    if (!ok) return;
    keep(null);
    onClose();
  };
  return (
    <NoteEditor
      open={open}
      title={`Editar ${NOTE_KIND_LABEL[draft.kind].toLowerCase()}`}
      submitLabel={SUBMIT_LABEL}
      draft={draft}
      kinds={NOTE_KINDS}
      dirty={!!kept}
      saving={save.isPending}
      popup={popup}
      finalFocus={finalFocus}
      onChange={(next) => keep(sameDraft(next, base) ? null : next)}
      onClose={onClose}
      onDiscard={() => void discard()}
      onSave={() => save.mutate(undefined)}
    />
  );
}
