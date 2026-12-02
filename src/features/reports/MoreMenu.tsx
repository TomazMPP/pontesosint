import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { userCtx } from "@/lib/db";
import { deleteReport } from "@/repo/reports";

interface Props {
  reportId: string;
  /** Absent when the data cannot be edited. */
  onEditMeta?: () => void;
  /** Runs before deleting; throws to stop it. */
  beforeDelete?: () => Promise<void>;
}

/** Deleting is undone on the page of the deleted report. */
export function MoreMenu({ reportId, onEditMeta, beforeDelete }: Props) {
  const { mutate, isPending } = useAction(
    async () => {
      await beforeDelete?.();
      await deleteReport(userCtx(), reportId);
    },
    { error: "Não foi possível excluir o relatório" },
  );
  return (
    <DropdownMenu>
      <Tip content="Mais ações">
        <DropdownMenuTrigger render={<Button size="icon" variant="ghost" aria-label="Mais ações" disabled={isPending} />}>
          <Ellipsis />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent>
        {onEditMeta && (
          <DropdownMenuItem onClick={onEditMeta}>
            <Pencil /> Dados do relatório
          </DropdownMenuItem>
        )}
        <DropdownMenuItem destructive onClick={() => mutate(undefined)}>
          <Trash2 /> Excluir relatório
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
