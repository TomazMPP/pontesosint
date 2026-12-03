/** Brings what is already in the base to the canvas. */
import { useState } from "react";
import { Plus } from "lucide-react";
import { useDb } from "@/app/query";
import type { NodeRef } from "@/domain/canvas";
import { NOTE_KIND_LABEL } from "@/domain/model";
import type { CanvasData } from "@/repo/canvas";
import { listNotes, NOTE_TABLES } from "@/repo/notes";
import { EntityMultiPicker, type PickedEntity } from "@/components/domain/entity-picker";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { CheckRow } from "./CheckRow";
import { canvasRoot } from "./commands";

export function AddDialog({
  data,
  onAdd,
  onCreate,
  onClose,
}: {
  data: CanvasData;
  onAdd: (refs: NodeRef[]) => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  const [entities, setEntities] = useState<PickedEntity[]>([]);
  const [evidence, setEvidence] = useState<PickedEvidence[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const shown = new Set(data.nodes.map((n) => n.ref_id));
  const refs: NodeRef[] = [
    ...entities.map((e) => ({ kind: "entity" as const, id: e.id })),
    ...evidence.filter((e) => !shown.has(e.id)).map((e) => ({ kind: "evidence" as const, id: e.id })),
    ...notes.map((id) => ({ kind: "note" as const, id })),
  ];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent finalFocus={canvasRoot}>
        <DialogHeader>
          <DialogTitle>Adicionar da base</DialogTitle>
          <DialogDescription>
            A entidade que ainda não é desta investigação entra nela como relacionada.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <Field label="Entidades">
            <EntityMultiPicker
              value={entities}
              onChange={setEntities}
              excludeIds={data.nodes.flatMap((n) => (n.kind === "entity" && n.ref_id ? [n.ref_id] : []))}
            />
          </Field>
          <Field label="Evidências">
            <EvidencePicker value={evidence} onChange={setEvidence} placeholder="Adicionar evidência" />
          </Field>
          <NoteChoice investigationId={data.canvas.investigation_id} shown={shown} value={notes} onChange={setNotes} />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" className="mr-auto" onClick={onCreate}>
            <Plus />
            Criar entidade
          </Button>
          <DialogClose render={<Button variant="ghost" />}>Cancelar</DialogClose>
          <Button
            variant="default"
            disabled={refs.length === 0}
            onClick={() => {
              onAdd(refs);
              onClose();
            }}
          >
            {refs.length > 1 ? `Adicionar ${refs.length}` : "Adicionar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NoteChoice({
  investigationId,
  shown,
  value,
  onChange,
}: {
  investigationId: string;
  shown: Set<string | null>;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { data = [] } = useDb(
    ["canvas-notes", investigationId],
    (db) => listNotes(db, { investigationId }),
    [...NOTE_TABLES, "note_entity"],
  );
  const notes = data.filter((n) => !shown.has(n.id));
  if (notes.length === 0) return null;
  return (
    // A fieldset grows to its widest row unless told not to.
    <fieldset className="min-w-0">
      <legend className="pb-1 text-xs font-medium text-muted-foreground">Notas desta investigação</legend>
      <div className="max-h-48 overflow-y-auto">
        {notes.map((n) => (
          <CheckRow
            key={n.id}
            checked={value.includes(n.id)}
            onChange={(on) => onChange(on ? [...value, n.id] : value.filter((id) => id !== n.id))}
          >
            <span className="min-w-0 flex-1 truncate">{n.title || n.body.slice(0, 80) || "Nota vazia"}</span>
            <span className="shrink-0 text-2xs text-faint-foreground">{NOTE_KIND_LABEL[n.kind]}</span>
          </CheckRow>
        ))}
      </div>
    </fieldset>
  );
}
