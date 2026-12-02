/** What a search will do and to whom, shown before any request. */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WmnInfo } from "@/lib/ipc";
import type { Investigation } from "@/domain/model";
import { quantity } from "./results";
import { categoriesText, leftOutText, sitesInScope, toRun, type SearchDraft } from "./scope";
import { WmnCredit } from "./WmnAttribution";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/** Focus comes here, not to the button: an Enter still held from the form must not start the search. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

export function SearchScope({
  info,
  draft,
  investigation,
  pending,
  onBack,
  onConfirm,
}: {
  info: WmnInfo;
  draft: SearchDraft;
  investigation: Investigation | null;
  pending: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const run = toRun(info, draft, investigation?.id ?? null);
  const sites = quantity(sitesInScope(info.categories, draft), "site", "sites");
  return (
    <div ref={focusOnMount} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
      <DialogHeader>
        <DialogTitle>Conferir o alcance</DialogTitle>
        <DialogDescription>
          Até {sites} recebem este nome de usuário e veem o seu endereço de rede. Nada mais da
          investigação sai daqui.
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <dl className="text-sm">
          <Row label="Nome">
            <span className="selectable font-mono text-xs break-all">{run.username}</span>
          </Row>
          <Row label="Categorias">{categoriesText(run.categories ?? null)}</Row>
          <Row label="Sites adultos">{draft.nsfw ? "Incluídos" : "Fora"}</Row>
          <Row label="Investigação">{investigation?.title ?? "Nenhuma"}</Row>
          <Row label="Fora da busca">{leftOutText(info)} Um site também fica fora se o nome não serve para ele.</Row>
          <Row label="Como">
            O app se identifica como <span className="font-mono text-xs break-all">{info.userAgent}</span>, limita os pedidos
            por site e não contorna bloqueios. Dura até 15 minutos e pode ser cancelada.
          </Row>
        </dl>
        <WmnCredit className="mt-3" />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onBack} disabled={pending}>
          Voltar
        </Button>
        <Button variant="default" onClick={onConfirm} disabled={pending}>
          Buscar em até {sites}
        </Button>
      </DialogFooter>
    </div>
  );
}
