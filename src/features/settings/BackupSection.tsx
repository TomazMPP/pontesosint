/**
 * Backup and restore. The native side picks folders, confirms and checks
 * everything; this only starts it and shows what came out.
 */
import { useState } from "react";
import { ArchiveRestore, HardDriveDownload } from "lucide-react";
import { ipc, type BackupSummary } from "@/lib/ipc";
import { formatBytes, formatDateTime } from "@/lib/utils";
import { useUi } from "@/app/store";
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";
import { quantity } from "@/features/entities/list-format";

export function BackupSection() {
  const [made, setMade] = useState<BackupSummary | null>(null);
  const create = useAction(
    async () => {
      const summary = await ipc.createBackup();
      if (summary) setMade(summary);
    },
    { error: "Não foi possível fazer o backup" },
  );
  const restore = useAction(
    async () => {
      const restored = await ipc.restoreBackup();
      if (!restored) return;
      // Nothing on screen belongs to the new base: start over.
      useUi.getState().setInvestigation(null);
      toast.show("Backup restaurado", `O banco anterior está em ${restored.previous}`);
      setTimeout(() => {
        window.location.hash = "#/";
        window.location.reload();
      }, 2500);
    },
    { error: "Não foi possível restaurar o backup" },
  );
  const busy = create.isPending || restore.isPending;

  return (
    <section>
      <SectionHeader title="Backup" />
      <p className="mt-2 mb-3 text-sm text-muted-foreground">
        Uma pasta com o banco e os arquivos de evidência, conferidos por hash. Os dados vão sem criptografia e as chaves de API
        não são incluídas.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => create.mutate(undefined)}>
          <HardDriveDownload /> {create.isPending ? "Copiando…" : "Fazer backup"}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => restore.mutate(undefined)}>
          <ArchiveRestore /> {restore.isPending ? "Restaurando…" : "Restaurar…"}
        </Button>
      </div>
      {made && (
        <dl aria-live="polite" className="mt-3 grid grid-cols-[140px_1fr] gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Feito em</dt>
          <dd>{formatDateTime(made.createdAt)}</dd>
          <dt className="text-muted-foreground">Pasta</dt>
          <dd className="font-mono text-xs break-all">{made.path}</dd>
          <dt className="text-muted-foreground">Conteúdo</dt>
          <dd>
            {[
              quantity(made.investigations, "investigação", "investigações"),
              quantity(made.entities, "entidade", "entidades"),
              quantity(made.evidence, "evidência", "evidências"),
              quantity(made.blobs, "arquivo", "arquivos"),
            ].join(", ")}{" "}
            ({formatBytes(made.bytes)})
          </dd>
          {made.missing > 0 && (
            <>
              <dt className="text-muted-foreground">Faltando</dt>
              <dd className="text-destructive">
                {made.missing === 1
                  ? "1 arquivo não está no cofre ou mudou desde a coleta"
                  : `${made.missing} arquivos não estão no cofre ou mudaram desde a coleta`}
              </dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}
