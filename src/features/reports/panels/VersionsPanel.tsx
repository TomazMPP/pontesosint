/** Frozen versions of a report and the files that left the app. */
import { useState } from "react";
import { useDb } from "@/app/query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/menu";
import { SectionHeader, Spinner } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/utils";
import { DRAFT, listExports, listVersions, REPORT_TABLES, type ReportVersion } from "@/repo/reports";
import { ExportItems, FORMAT_LABEL, useExport } from "../ExportItems";
import { VersionView } from "../VersionView";

function VersionRow({ version, onOpen }: { version: ReportVersion; onOpen: () => void }) {
  const { mutate, isPending } = useExport(version.report_id);
  return (
    <li className="flex flex-col gap-1 border-b border-border py-2 last:border-b-0">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">Versão {version.version}</span>
        <time dateTime={version.created_at} className="tabular text-xs text-muted-foreground">
          {formatDateTime(version.created_at)}
        </time>
      </div>
      {version.note && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{version.note}</p>}
      <p className="selectable font-mono text-2xs text-faint-foreground" title={version.sha256}>
        sha256 {version.sha256.slice(0, 16)}
      </p>
      <div className="flex gap-1">
        <Button size="xs" aria-label={`Abrir versão ${version.version}`} onClick={onOpen}>
          Abrir
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                disabled={isPending}
                aria-label={`Exportar versão ${version.version}`}
              />
            }
          >
            Exportar
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <ExportItems onExport={(format) => mutate({ version: version.version, format })} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

export function VersionsPanel({ reportId }: { reportId: string }) {
  const [opened, setOpened] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const { data: versions } = useDb(["report-versions", reportId], (db) => listVersions(db, reportId), REPORT_TABLES);
  const { data: exports = [] } = useDb(["report-exports", reportId], (db) => listExports(db, reportId), REPORT_TABLES);
  if (!versions) return <Spinner className="m-4" />;
  return (
    <div className="flex flex-col gap-4 p-4">
      <section>
        <SectionHeader title="Versões" count={versions.length} />
        {versions.length === 0 && (
          <p className="py-2 text-sm text-muted-foreground">
            Finalizar o relatório guarda aqui uma versão que não muda mais.
          </p>
        )}
        <ul>
          {versions.map((version) => (
            <VersionRow
              key={version.id}
              version={version}
              onOpen={() => {
                setOpened(version.version);
                setOpen(true);
              }}
            />
          ))}
        </ul>
      </section>
      {exports.length > 0 && (
        <section>
          <SectionHeader title="Exportações" count={exports.length} />
          <ul className="py-1">
            {exports.map((e) => (
              <li key={e.id} className="flex flex-col py-1 text-xs text-muted-foreground" title={`sha256 ${e.sha256}`}>
                <span>
                  {FORMAT_LABEL[e.format]}, {e.version === DRAFT ? "rascunho" : `versão ${e.version}`}
                </span>
                <time dateTime={e.created_at} className="tabular text-faint-foreground">
                  {formatDateTime(e.created_at)}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="xl">
          <DialogHeader>
            <DialogTitle>Versão {opened}</DialogTitle>
            <DialogDescription>Como foi finalizada. Não muda com a base.</DialogDescription>
          </DialogHeader>
          <DialogBody className="pb-5">
            {opened !== null && <VersionView reportId={reportId} version={opened} />}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
