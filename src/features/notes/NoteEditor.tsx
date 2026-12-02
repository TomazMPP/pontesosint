/** Dialog to write or edit a note. Closing it keeps the draft; only "Descartar" drops it. */
import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { NoteKind } from "@/domain/model";
import { modKey } from "@/lib/utils";
import { EntityMultiPicker } from "@/components/domain/entity-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { draftErrors, type NoteDraft } from "./draft";
import { HYPOTHESIS_OPTIONS, noteKindOptions } from "./labels";

interface FormProps {
  title: string;
  draft: NoteDraft;
  /** Kinds offered; the select is hidden when there is only one. */
  kinds: readonly NoteKind[];
  dirty: boolean;
  /** Nothing changes and the dialog stays open until the save ends. */
  saving: boolean;
  submitLabel?: string;
  onChange: (draft: NoteDraft) => void;
  onDiscard: () => void;
  onSave: () => void;
}

function NoteForm({
  title,
  draft,
  kinds,
  dirty,
  saving,
  submitLabel = "Salvar",
  titleRef,
  onChange,
  onDiscard,
  onSave,
}: FormProps & { titleRef: RefObject<HTMLInputElement | null> }) {
  const [tried, setTried] = useState(false);
  const errors = tried ? draftErrors(draft) : {};
  const set = (patch: Partial<NoteDraft>) => {
    if (!saving) onChange({ ...draft, ...patch });
  };

  const submit = () => {
    if (saving) return;
    setTried(true);
    if (Object.keys(draftErrors(draft)).length === 0) onSave();
  };
  const submitOnCtrlEnter = (e: KeyboardEvent) => {
    // A picker that already used the key prevents its default.
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
    e.preventDefault();
    submit();
  };

  return (
    <form
      className="contents"
      onKeyDown={submitOnCtrlEnter}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Título">
          <Input
            ref={titleRef}
            readOnly={saving}
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Opcional"
          />
        </Field>
        <Field label="Texto" error={errors.body}>
          <Textarea
            className="min-h-48"
            readOnly={saving}
            value={draft.body}
            onChange={(e) => set({ body: e.target.value })}
          />
        </Field>
        {kinds.length > 1 && (
          <Field label="Tipo">
            <Select value={draft.kind} onValueChange={(kind) => set({ kind })} options={noteKindOptions(kinds)} />
          </Field>
        )}
        {draft.kind === "hypothesis" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Estado" hint="Mudar o estado não cria nem altera fatos.">
              <Select
                value={draft.hypothesisState}
                onValueChange={(hypothesisState) => set({ hypothesisState })}
                options={HYPOTHESIS_OPTIONS}
              />
            </Field>
            <Field label="Confiança" hint="De 0 a 100, opcional." error={errors.confidence}>
              <Input
                inputMode="numeric"
                readOnly={saving}
                value={draft.confidence}
                onChange={(e) => set({ confidence: e.target.value })}
                className="tabular"
              />
            </Field>
          </div>
        )}
        <Field label="Entidades ligadas">
          <EntityMultiPicker value={draft.entities} onChange={(entities) => set({ entities })} />
        </Field>
      </DialogBody>
      <DialogFooter className="flex-wrap">
        {dirty && <span className="mr-auto text-xs text-faint-foreground">Fechar mantém o rascunho.</span>}
        <Button variant="ghost" disabled={saving} onClick={onDiscard}>
          {dirty ? "Descartar" : "Cancelar"}
        </Button>
        <Button type="submit" variant="default" disabled={saving} title={`${modKey()}+Enter`}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NoteEditor({
  open,
  onClose,
  popup,
  finalFocus,
  ...form
}: FormProps & {
  open: boolean;
  onClose: () => void;
  /** Focused when the dialog opens, in place of the title. */
  popup?: RefObject<HTMLDivElement | null>;
  finalFocus?: () => false;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !form.saving && onClose()}>
      <DialogContent size="lg" ref={popup} initialFocus={popup ?? titleRef} finalFocus={finalFocus}>
        <NoteForm {...form} titleRef={titleRef} />
      </DialogContent>
    </Dialog>
  );
}
