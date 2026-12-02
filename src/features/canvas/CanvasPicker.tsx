/** Name of the open canvas; opens the others of the same investigation. */
import { useState } from "react";
import { useNavigate } from "react-router";
import { Check, ChevronsUpDown, Copy, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { canvasHref } from "@/app/links";
import { useAction, useDb } from "@/app/query";
import { CANVAS_TABLES, createCanvas, deleteCanvas, duplicateCanvas, listCanvases, renameCanvas, type Canvas } from "@/repo/canvas";
import { userCtx } from "@/lib/db";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { NameDialog } from "./NameDialog";
import type { CanvasSession } from "./session";

export function CanvasPicker({ canvas, session }: { canvas: Canvas; session: CanvasSession }) {
  const navigate = useNavigate();
  const [naming, setNaming] = useState<"create" | "rename" | null>(null);
  const { data: canvases = [] } = useDb(
    ["canvases", canvas.investigation_id],
    (db) => listCanvases(db, canvas.investigation_id),
    CANVAS_TABLES,
  );
  const open = (c: Canvas) => void navigate(canvasHref(c.id));
  const create = useAction((name: string) => createCanvas(userCtx(), canvas.investigation_id, name), {
    error: "O canvas não foi criado",
  });
  const rename = useAction((name: string) => renameCanvas(userCtx(), canvas.id, name), {
    error: "O canvas não foi renomeado",
  });
  // What is still waiting to be saved belongs in the copy and in the deleted canvas.
  const saved = async () => {
    await session.moves.flush();
    await session.viewport.flush();
  };
  const duplicate = useAction(
    async () => {
      await saved();
      return duplicateCanvas(userCtx(), canvas.id);
    },
    { success: "Canvas duplicado", error: "O canvas não foi duplicado" },
  );
  const remove = useAction(
    async () => {
      await saved();
      await deleteCanvas(userCtx(), canvas.id);
    },
    { error: "O canvas não foi excluído" },
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" className="max-w-56 min-w-0 font-medium" />}>
          <span className="truncate">{canvas.name}</span>
          <ChevronsUpDown className="text-faint-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64">
          <DropdownMenuLabel>Canvases da investigação</DropdownMenuLabel>
          {canvases.map((c) => (
            <DropdownMenuItem key={c.id} onClick={() => open(c)}>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {c.id === canvas.id && <Check className="text-foreground" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setNaming("create")}>
            <Plus />
            Novo canvas
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setNaming("rename")}>
            <Pencil />
            Renomear
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => duplicate.mutate(undefined, { onSuccess: open })}>
            <Copy />
            Duplicar
          </DropdownMenuItem>
          <DropdownMenuItem destructive onClick={() => remove.mutate(undefined)}>
            <Trash2 />
            Excluir
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void navigate("/canvas")}>
            <Layers />
            Todos os canvases
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {naming && (
        <NameDialog
          title={naming === "create" ? "Novo canvas" : "Renomear canvas"}
          initial={naming === "rename" ? canvas.name : ""}
          confirmLabel={naming === "create" ? "Criar" : "Renomear"}
          onSubmit={(name) => {
            if (naming === "create") create.mutate(name, { onSuccess: open });
            else rename.mutate(name);
          }}
          onClose={() => setNaming(null)}
        />
      )}
    </>
  );
}
