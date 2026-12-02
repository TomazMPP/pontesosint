/** Brings entities of the global base into an investigation. Nothing is copied. */
import { useState, type FormEvent } from "react";
import { useAction } from "@/app/query";
import { EntityMultiPicker, type PickedEntity } from "@/components/domain/entity-picker";
import { Button } from "@/components/ui/button";
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { MemberRole } from "@/domain/model";
import { FormDialog, useDialogBusy } from "@/features/entities/profile/FormBody";
import { userCtx } from "@/lib/db";
import { addToInvestigation } from "@/repo/investigations";
import { submitOnModEnter } from "./InvestigationDialog";
import { ROLE_OPTIONS } from "./useMembers";

interface Props {
  investigationId: string;
  memberIds: string[];
  onOpenChange: (open: boolean) => void;
}

export function AddMembersDialog({ open, ...form }: Props & { open: boolean }) {
  return (
    <FormDialog open={open} onOpenChange={form.onOpenChange}>
      <DialogContent>
        <AddMembersForm {...form} />
      </DialogContent>
    </FormDialog>
  );
}

function AddMembersForm({ investigationId, memberIds, onOpenChange }: Props) {
  const [picked, setPicked] = useState<PickedEntity[]>([]);
  const [role, setRole] = useState<MemberRole>("related");
  const [missing, setMissing] = useState(false);
  const add = useAction(
    async () => {
      await addToInvestigation(
        userCtx(),
        investigationId,
        picked.map((e) => e.id),
        role,
      );
      onOpenChange(false);
    },
    { error: "Não foi possível adicionar à investigação" },
  );
  useDialogBusy(add.isPending);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (add.isPending) return;
    if (picked.length === 0) setMissing(true);
    else add.mutate(undefined);
  };

  return (
    <form className="contents" onSubmit={submit} onKeyDown={submitOnModEnter}>
      <DialogHeader>
        <DialogTitle>Adicionar à investigação</DialogTitle>
        <DialogDescription>
          As entidades continuam na base global. A investigação guarda só o papel de cada uma.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Entidades" error={missing && "Escolha ao menos uma entidade."}>
          <EntityMultiPicker
            value={picked}
            onChange={(v) => {
              setPicked(v);
              setMissing(false);
            }}
            excludeIds={memberIds}
            placeholder="Buscar na base global"
          />
        </Field>
        <Field label="Papel">
          <Select value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose disabled={add.isPending} render={<Button variant="ghost" type="button" />}>
          Cancelar
        </DialogClose>
        <Button type="submit" variant="default" disabled={add.isPending}>
          Adicionar
        </Button>
      </DialogFooter>
    </form>
  );
}
