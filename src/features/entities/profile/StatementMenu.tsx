/** What can be done with one statement, depending on its state. */
import { BadgeCheck, Check, Ellipsis, Pencil, RotateCcw, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { useProfile } from "./context";
import { statementText, type Statement } from "./statement";

export function StatementMenu({ statement: s }: { statement: Statement }) {
  const { readOnly, open, promote, retract, restore, review, remove } = useProfile();
  if (readOnly) return null;
  const { retracted_at, review_state, status } = s.row;
  return (
    <DropdownMenu>
      <Tip content="Ações">
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label={`Ações de ${statementText(s)}`}>
              <Ellipsis />
            </Button>
          }
        />
      </Tip>
      <DropdownMenuContent align="end">
        {retracted_at ? (
          <DropdownMenuItem onClick={() => restore(s)}>
            <RotateCcw /> Restaurar
          </DropdownMenuItem>
        ) : (
          <>
            {review_state !== "accepted" && (
              <DropdownMenuItem onClick={() => review(s, "accepted")}>
                <Check /> Aceitar
              </DropdownMenuItem>
            )}
            {review_state === "pending" && (
              <DropdownMenuItem onClick={() => review(s, "rejected")}>
                <X /> Rejeitar
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => open({ kind: "edit", statement: s })}>
              <Pencil /> Editar
            </DropdownMenuItem>
            {status !== "fact" && review_state === "accepted" && (
              <DropdownMenuItem onClick={() => promote(s)}>
                <BadgeCheck /> Promover a fato
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => retract(s)}>
              <Undo2 /> Retratar…
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onClick={() => remove(s)}>
          <Trash2 /> Excluir…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
