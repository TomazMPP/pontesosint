/** Whether the draft is stored, and what to do when it is not. */
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import type { Draft, SaveState, SaveStatus } from "./editor/draft";

export const SAVE_LABEL: Record<SaveState, string> = {
  saved: "Salvo",
  dirty: "Alterações não salvas",
  saving: "Salvando",
  conflict: "Não salvo",
  error: "Não salvo",
};

interface Props {
  draft: Draft;
  status: SaveStatus;
  onReload: () => void;
}

export function SaveBar({ draft, status, onReload }: Props) {
  const { mutate: keep, isPending: keeping } = useAction(() => draft.keepMine());
  const { mutate: retry, isPending: retrying } = useAction(() => draft.flush());
  if (status.state !== "conflict" && status.state !== "error") return null;
  const conflict = status.state === "conflict";
  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-6 py-2 text-sm">
      <p className="min-w-0 flex-1 basis-64">
        {conflict
          ? "Este relatório mudou em outro lugar. Recarregar descarta o que não foi salvo aqui; manter o seu grava este texto por cima."
          : `Não foi possível salvar. ${status.error ?? ""}`}
      </p>
      {conflict ? (
        <>
          <Button onClick={onReload}>Recarregar</Button>
          <Button disabled={keeping} onClick={() => keep(undefined)}>
            Manter o meu
          </Button>
        </>
      ) : (
        <Button disabled={retrying} onClick={() => retry(undefined)}>
          Tentar de novo
        </Button>
      )}
    </div>
  );
}
