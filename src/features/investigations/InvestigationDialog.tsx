/** Title, purpose and summary of an investigation, to create or to edit one. */
import { useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import type { Investigation } from "@/domain/model";
import { FormDialog, useDialogBusy } from "@/features/entities/profile/FormBody";
import type { NewInvestigation } from "@/repo/investigations";

/** Ctrl+Enter submits from any field, including the multi-line ones. */
export function submitOnModEnter(e: KeyboardEvent<HTMLFormElement>) {
  if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
  e.preventDefault();
  e.currentTarget.requestSubmit();
}

interface FormProps {
  investigation?: Investigation;
  /** Runs on submit; the caller closes the dialog. It stays open if this fails. */
  onSubmit: (input: NewInvestigation) => Promise<unknown>;
}

export function InvestigationDialog({
  open,
  onOpenChange,
  ...form
}: FormProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const titleRef = useRef<HTMLInputElement>(null);
  return (
    <FormDialog open={open} onOpenChange={onOpenChange}>
      <DialogContent initialFocus={titleRef}>
        <InvestigationForm {...form} titleRef={titleRef} />
      </DialogContent>
    </FormDialog>
  );
}

function InvestigationForm({
  investigation,
  onSubmit,
  titleRef,
}: FormProps & { titleRef: RefObject<HTMLInputElement | null> }) {
  const [title, setTitle] = useState(investigation?.title ?? "");
  const [purpose, setPurpose] = useState(investigation?.purpose ?? "");
  const [summary, setSummary] = useState(investigation?.summary ?? "");
  const [missing, setMissing] = useState(false);
  const save = useAction(onSubmit, { error: "Não foi possível salvar a investigação" });
  useDialogBusy(save.isPending);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    if (!title.trim()) setMissing(true);
    else save.mutate({ title, purpose, summary });
  };

  return (
    <form className="contents" onSubmit={submit} onKeyDown={submitOnModEnter}>
      <DialogHeader>
        <DialogTitle>{investigation ? "Editar investigação" : "Nova investigação"}</DialogTitle>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Título" error={missing && "Informe um título."}>
          <Input
            ref={titleRef}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setMissing(false);
            }}
          />
        </Field>
        <Field label="Propósito" hint="Por que esta investigação existe e qual é a sua base legal ou ética.">
          <Textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </Field>
        <Field label="Resumo" hint="O que já se sabe, em poucas linhas.">
          <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose disabled={save.isPending} render={<Button variant="ghost" type="button" />}>
          Cancelar
        </DialogClose>
        <Button type="submit" variant="default" disabled={save.isPending}>
          {investigation ? "Salvar" : "Criar investigação"}
        </Button>
      </DialogFooter>
    </form>
  );
}
