/** A finalized report: its last version, which does not change. */
import { useState } from "react";
import { useAction, useDb } from "@/app/query";
import { Page } from "@/components/domain/page";
import { Button } from "@/components/ui/button";
import { ReadError, Spinner } from "@/components/ui/misc";
import { confirmAction } from "@/lib/confirm";
import { userCtx } from "@/lib/db";
import { listVersions, reopenReport, REPORT_TABLES, type Report } from "@/repo/reports";
import { VersionDialog } from "./dialogs/VersionDialog";
import { useExport } from "./ExportItems";
import { ExportMenu } from "./ExportMenu";
import { MoreMenu } from "./MoreMenu";
import { VersionsPanel } from "./panels/VersionsPanel";
import { ReportHeader } from "./ReportHeader";
import { VersionView } from "./VersionView";

export function FinalReport({ report }: { report: Report }) {
  const { id } = report;
  const { data: versions, error } = useDb(["report-versions", id], (db) => listVersions(db, id), REPORT_TABLES);
  const last = versions?.[0]?.version;
  const [opened, setOpened] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const { mutate: exportFile, isPending: exporting } = useExport(id);
  const { mutate: reopen, isPending: reopening } = useAction(
    async () => {
      const confirmed = await confirmAction(
        "Abrir nova revisão",
        "O relatório volta a ser rascunho com o texto da última versão. As versões finalizadas não mudam.",
        "Abrir revisão",
      );
      if (confirmed) await reopenReport(userCtx(), id);
    },
    { error: "Não foi possível abrir a revisão" },
  );

  return (
    <Page>
      <ReportHeader report={report} title={report.title} state={last === undefined ? "Final" : `Final, versão ${last}`}>
        <ExportMenu
          pending={exporting || last === undefined}
          onExport={(format) => last !== undefined && exportFile({ version: last, format })}
        />
        <Button disabled={reopening} onClick={() => reopen(undefined)}>
          Nova revisão
        </Button>
        <MoreMenu reportId={id} />
      </ReportHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1160px] flex-wrap">
          <div className="min-w-0 flex-1 basis-[28rem] px-6 py-6">
            {last !== undefined ? (
              <VersionView reportId={id} version={last} />
            ) : error ? (
              <ReadError title="Não foi possível ler as versões" error={error} />
            ) : (
              <Spinner />
            )}
          </div>
          <aside aria-label="Versões do relatório" className="w-80 max-w-full max-md:w-full">
            <VersionsPanel
              reportId={id}
              onOpen={(version) => {
                setOpened(version);
                setOpen(true);
              }}
            />
          </aside>
        </div>
      </div>
      <VersionDialog reportId={id} version={opened} open={open} onClose={() => setOpen(false)} />
    </Page>
  );
}
