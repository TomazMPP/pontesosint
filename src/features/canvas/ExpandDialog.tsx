/** Chooses what comes in when an entity has more neighbours than the limit. */
import { useState } from "react";
import { EXPAND_LIMIT, type NodeRef } from "@/domain/canvas";
import type { CanvasNeighbor } from "@/repo/canvas";
import { entityName, relationLabel } from "@/domain/model";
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
import { CheckRow } from "./CheckRow";
import { canvasRoot, uniqueRefs } from "./commands";

export function ExpandDialog({
  title,
  neighbors,
  onAdd,
  onClose,
}: {
  title: string;
  neighbors: CanvasNeighbor[];
  onAdd: (refs: NodeRef[]) => void;
  onClose: () => void;
}) {
  const groups = groupByVia(neighbors);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const refs = uniqueRefs(neighbors.filter((n) => picked.has(n.id)));

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPicked(next);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent finalFocus={canvasRoot}>
        <DialogHeader>
          <DialogTitle>Expandir {title}</DialogTitle>
          <DialogDescription>
            São mais de {EXPAND_LIMIT} itens ligados fora do canvas. Escolha o que entra.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {[...groups].map(([via, items]) => {
            const ids = items.map((n) => n.id);
            return (
              <fieldset key={via}>
                <legend className="w-full">
                  <CheckRow
                    checked={ids.every((id) => picked.has(id))}
                    onChange={(on) => toggle(ids, on)}
                    className="font-medium"
                  >
                    {GROUP_LABEL[via] ?? relationLabel(via)}
                    <span className="tabular text-xs font-normal text-faint-foreground">{ids.length}</span>
                  </CheckRow>
                </legend>
                <div className="pl-5">
                  {items.map((n) => (
                    <CheckRow key={n.id} checked={picked.has(n.id)} onChange={(on) => toggle([n.id], on)}>
                      <span className="min-w-0 flex-1 truncate">
                        {n.kind === "entity" ? entityName(n) : n.label || "Nota sem título"}
                      </span>
                    </CheckRow>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </DialogBody>
        <DialogFooter>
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

const GROUP_LABEL: Record<string, string> = { evidence: "Evidências", note: "Notas" };

function groupByVia(neighbors: CanvasNeighbor[]): Map<string, CanvasNeighbor[]> {
  const groups = new Map<string, CanvasNeighbor[]>();
  for (const n of neighbors) {
    const via = n.via ?? n.kind;
    groups.set(via, [...(groups.get(via) ?? []), n]);
  }
  return groups;
}
