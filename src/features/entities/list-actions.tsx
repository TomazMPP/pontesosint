/** Actions for the selected rows of an entity list. */
import { useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { FolderPlus, RotateCcw, Tag, Trash2 } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import type { MemberRole } from "@/domain/model";
import { confirmAction } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { deleteEntities, restoreEntities } from "@/repo/entities";
import { addToInvestigation, INVESTIGATION_SUMMARY_TABLES, listInvestigations } from "@/repo/investigations";
import { addTag } from "@/repo/tags";
import { quantity, ROLE_OPTIONS } from "./list-format";
import { TagInput } from "./list-tag-input";

export function useInvestigationOptions() {
  const { data, error } = useDb(
    ["entity-lists", "investigations"],
    (db) => listInvestigations(db),
    INVESTIGATION_SUMMARY_TABLES,
  );
  return { options: data?.map((i) => ({ value: i.id, label: i.title })), error };
}

const items = (n: number) => quantity(n, "entidade", "entidades");

export function SelectionActions({
  ids,
  deleted,
  onDone,
}: {
  ids: string[];
  /** The list shows the deleted rows, which can only be restored. */
  deleted: boolean;
  /** The rows left the list. */
  onDone: () => void;
}) {
  const remove = useAction(
    async () => {
      const ok = await confirmAction(
        "Excluir entidades",
        `Excluir ${items(ids.length)}? A exclusão esconde o registro em todas as investigações e pode ser desfeita no filtro Excluídas.`,
        "Excluir",
      );
      if (!ok) return;
      await deleteEntities(userCtx(), ids);
      toast.show(ids.length === 1 ? "Entidade excluída" : `${items(ids.length)} excluídas`, "Para desfazer, use o filtro Excluídas.");
      onDone();
    },
    { error: "Não foi possível excluir" },
  );
  const restore = useAction(
    async () => {
      await restoreEntities(userCtx(), ids);
      toast.show(ids.length === 1 ? "Entidade restaurada" : `${items(ids.length)} restauradas`);
      onDone();
    },
    { error: "Não foi possível restaurar" },
  );

  if (deleted) {
    return (
      <Button disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
        <RotateCcw /> Restaurar
      </Button>
    );
  }
  return (
    <>
      <ActionPopover
        trigger={
          <Button variant="ghost">
            <FolderPlus /> Investigação
          </Button>
        }
      >
        {(close) => <AddToInvestigation ids={ids} onDone={close} />}
      </ActionPopover>
      <ActionPopover
        trigger={
          <Button variant="ghost">
            <Tag /> Tag
          </Button>
        }
      >
        {() => <AddTag ids={ids} />}
      </ActionPopover>
      <Button variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
        <Trash2 /> Excluir
      </Button>
    </>
  );
}

function ActionPopover({
  trigger,
  children,
}: {
  trigger: ReactElement<Record<string, unknown>>;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent side="top" className="w-72 max-w-[calc(100vw-2rem)]">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

function AddToInvestigation({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const active = useUi((s) => s.investigationId);
  const { options } = useInvestigationOptions();
  const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState<MemberRole>("related");
  const target = options?.find((o) => o.value === (picked ?? active));
  const add = useAction(
    async ({ value, label }: { value: string; label: string }) => {
      await addToInvestigation(userCtx(), value, ids, role);
      toast.show(`${items(ids.length)} em ${label}`);
      onDone();
    },
    { error: "Não foi possível adicionar à investigação" },
  );

  if (options?.length === 0) {
    return <p className="text-sm text-muted-foreground">Nenhuma investigação ainda. Crie uma em Investigações.</p>;
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (target && !add.isPending) add.mutate(target);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Field label="Investigação">
        <Select value={target?.value ?? null} onValueChange={setPicked} options={options ?? []} />
      </Field>
      <Field label="Papel" hint="Quem já é membro mantém o papel atual.">
        <Select value={role} onValueChange={setRole} options={ROLE_OPTIONS} />
      </Field>
      <Button type="submit" variant="default" disabled={!target || add.isPending} className="self-end">
        Adicionar
      </Button>
    </form>
  );
}

function AddTag({ ids }: { ids: string[] }) {
  const add = useAction(
    async (name: string) => {
      const tag = await addTag(userCtx(), "entity", ids, name);
      toast.show(`Tag ${tag.name} em ${items(ids.length)}`);
    },
    { error: "Não foi possível adicionar a tag" },
  );
  return (
    <div className="flex flex-col gap-1.5">
      <TagInput
        autoFocus
        onAdd={(name) => add.mutate(name)}
        className="h-8 w-full rounded-md bg-sunken/60 px-2.5 text-sm shadow-[inset_0_0_0_1px_var(--input)] outline-none placeholder:text-faint-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
      />
      <p className="text-xs text-faint-foreground">Enter adiciona a tag a {items(ids.length)}.</p>
    </div>
  );
}
