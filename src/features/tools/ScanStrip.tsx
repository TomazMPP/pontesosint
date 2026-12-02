/** Progress of the scan in this window. */
import { useMemo } from "react";
import { Link } from "react-router";
import { toolRunHref } from "@/app/links";
import { useAction } from "@/app/query";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/misc";
import { foundText, quantity, tally } from "./results";
import { useScan } from "./scan";

/** `linked` offers the results, for places that do not show them. */
export function ScanStrip({ linked }: { linked?: boolean }) {
  const scan = useScan((s) => s.scan);
  const cancelScan = useScan((s) => s.cancel);
  const cancel = useAction(() => cancelScan(), { error: "Não foi possível cancelar a busca" });
  const stats = useMemo(() => tally(scan?.observations ?? []), [scan?.observations]);
  if (!scan) return null;

  const done = scan.observations.length;
  const state =
    scan.phase === "recording" ? "Gravando os resultados" : scan.cancelling ? "Cancelando" : "Buscando";
  const progress = scan.total == null ? "Preparando" : `${done} de ${quantity(scan.total, "site", "sites")}`;

  return (
    <div className="flex flex-col gap-2 border-b border-border px-6 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <Spinner />
        {/* Announces the phase, not each site. */}
        <span role="status" className="min-w-0 break-all">
          {state} <span className="font-mono text-xs">{scan.username}</span>
        </span>
        <span className="tabular min-w-0 flex-1 text-muted-foreground">
          {progress} · {foundText(stats)}
        </span>
        <span className="flex items-center gap-1.5">
          {linked && (
            <Link to={toolRunHref(scan.runId)} className={buttonVariants({ variant: "ghost", size: "xs" })}>
              Ver
            </Link>
          )}
          <Button
            size="xs"
            disabled={scan.phase !== "scanning" || scan.cancelling || cancel.isPending}
            onClick={() => cancel.mutate(undefined)}
          >
            Cancelar
          </Button>
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Sites que já responderam"
        aria-valuemin={0}
        aria-valuemax={scan.total ?? undefined}
        aria-valuenow={scan.total == null ? undefined : done}
        className="h-0.5 overflow-hidden rounded-full bg-accent"
      >
        <div
          className="h-full origin-left bg-foreground transition-transform duration-(--dur-2) ease-out"
          style={{ transform: `scaleX(${scan.total ? done / scan.total : 0})` }}
        />
      </div>
    </div>
  );
}
