/** What can be done to several evidence rows at once. */
import { useState, type FormEvent } from "react";
import { FolderPlus, Link2, RotateCcw, Tag, Trash2 } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { deleteEvidence, linkEvidenceEntity, restoreEvidence } from "@/repo/evidence";
import { addEvidenceToInvestigation } from "@/repo/investigations";
import { addTag, listTags, TAG_TABLES } from "@/repo/tags";
import { userCtx } from "@/lib/db";
import { confirmAction } from "@/lib/confirm";
import { normalizeText } from "@/domain/normalize";
import { EntitySearchList } from "@/components/domain/entity-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useInvestigations } from "@/features/investigations/scope";

function LinkToEntity({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  const link = useAction(
    async (entityId: string) => {
      for (const id of ids) await linkEvidenceEntity(userCtx(), id, entityId);
    },
    {
      success: "Evidências ligadas à entidade",
      error: "Não foi possível ligar todas. As que já foram ligadas continuam ligadas.",
    },
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" disabled={link.isPending} />}>
        <Link2 /> Ligar a entidade
      </PopoverTrigger>
      <PopoverContent side="top" className="w-[340px] max-w-[calc(100vw-2rem)] p-0">
        <EntitySearchList
          onPick={(e) => {
            setOpen(false);
            link.mutate(e.id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function AddToInvestigation({ ids }: { ids: string[] }) {
  const { data: investigations = [] } = useInvestigations();
  const add = useAction((invId: string) => addEvidenceToInvestigation(userCtx(), invId, ids), {
    success: "Evidências adicionadas à investigação",
    error: "Não foi possível adicionar à investigação. Nada mudou.",
  });
  if (investigations.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" disabled={add.isPending} />}>
        <FolderPlus /> Investigação
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="max-h-80 max-w-72 overflow-y-auto">
        {investigations.map((i) => (
          <DropdownMenuItem key={i.id} onClick={() => add.mutate(i.id)}>
            <span className="truncate">{i.title}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TagForm({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const [name, setName] = useState("");
  const { data: tags = [] } = useDb(["evidence-batch-tags"], listTags, TAG_TABLES);
  const tag = useAction((value: string) => addTag(userCtx(), "evidence", ids, value), {
    success: "Etiqueta aplicada",
    error: "Não foi possível etiquetar. O texto da etiqueta continua no campo.",
  });
  const apply = (value: string) => {
    if (value.trim() && !tag.isPending) tag.mutate(value, { onSuccess: onDone });
  };
  const q = normalizeText(name);
  const suggestions = tags.filter((t) => !q || normalizeText(t.name).includes(q)).slice(0, 8);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    apply(name);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          aria-label="Etiqueta"
          placeholder="Etiqueta"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" variant="default" size="md" disabled={!name.trim() || tag.isPending}>
          Aplicar
        </Button>
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((t) => (
            <Button key={t.id} size="xs" variant="ghost" onClick={() => apply(t.name)}>
              {t.name}
            </Button>
          ))}
        </div>
      )}
    </form>
  );
}

function TagAll({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" />}>
        <Tag /> Etiquetar
      </PopoverTrigger>
      <PopoverContent side="top" className="w-72 max-w-[calc(100vw-2rem)]">
        <TagForm ids={ids} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

export function BatchActions({ ids, deleted, onDone }: { ids: string[]; deleted: boolean; onDone: () => void }) {
  const remove = useAction(
    async () => {
      const ok = await confirmAction(
        "Excluir evidências",
        `${ids.length} evidências saem das listas e da busca. Os arquivos ficam no cofre, as citações continuam e a exclusão pode ser desfeita.`,
        "Excluir",
      );
      if (!ok) return;
      for (const id of ids) await deleteEvidence(userCtx(), id);
      onDone();
    },
    { error: "Não foi possível excluir todas. As outras continuam na lista." },
  );
  const restore = useAction(
    async () => {
      for (const id of ids) await restoreEvidence(userCtx(), id);
      onDone();
    },
    { success: "Evidências restauradas", error: "Não foi possível restaurar todas. As outras continuam excluídas." },
  );
  if (deleted) {
    return (
      <Button variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate(undefined)}>
        <RotateCcw /> Restaurar
      </Button>
    );
  }
  return (
    <>
      <LinkToEntity ids={ids} />
      <AddToInvestigation ids={ids} />
      <TagAll ids={ids} />
      <Button variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
        <Trash2 /> Excluir
      </Button>
    </>
  );
}
