/** Dialog to write or edit a note. Closing it keeps the draft; only "Descartar" drops it. */
import { useState, type KeyboardEvent } from "react";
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
  saving: boolean;
  onChange: (draft: NoteDraft) => void;
  onDiscard: () => void;
  onSave: () => void;
}

function NoteForm({ title, draft, kinds, dirty, saving, onChange, onDiscard, onSave }: FormProps) {
  const [tried, setTried] = useState(false);
  const errors = tried ? draftErrors(draft) : {};
  const set = (patch: Partial<NoteDraft>) => onChange({ ...draft, ...patch });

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
          <Input autoFocus value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder="Opcional" />
        </Field>
        <Field label="Texto" error={errors.body}>
          <Textarea className="min-h-48" value={draft.body} onChange={(e) => set({ body: e.target.value })} />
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
        <Button variant="ghost" onClick={onDiscard}>
          {dirty ? "Descartar" : "Cancelar"}
        </Button>
        <Button type="submit" variant="default" disabled={saving} title={`${modKey()}+Enter`}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NoteEditor({ open, onClose, ...form }: FormProps & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="lg">
        <NoteForm {...form} />
      </DialogContent>
    </Dialog>
  );
}
