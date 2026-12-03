import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { FileText } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, ReadError, Spinner } from "@/components/ui/misc";
import { userCtx } from "@/lib/db";
import { newId } from "@/repo/core";
import { getReport, REPORT_TABLES, restoreReport, type Report } from "@/repo/reports";
import { FinalReport } from "./FinalReport";
import { ReportEditor } from "./ReportEditor";

function Frame({ children }: { children: ReactNode }) {
  return (
    <Page>
      <PageHeader title="Relatório" />
      <PageBody>{children}</PageBody>
    </Page>
  );
}

/** `action` comes before the way back to the list. */
function Actions({ action }: { action?: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {action}
      <Link to="/reports" className={buttonVariants({ variant: action ? "ghost" : "secondary" })}>
        Ver relatórios
      </Link>
    </div>
  );
}

function Message({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <Frame>
      <EmptyState icon={<FileText />} title={title} description={description} action={<Actions action={action} />} />
    </Frame>
  );
}

function DeletedReport({ report }: { report: Report }) {
  const { mutate: restore, isPending } = useAction(() => restoreReport(userCtx(), report.id));
  return (
    <Message
      title={`"${report.title}" foi excluído`}
      description="O texto, as versões e o registro de exportações continuam guardados."
      action={
        <Button disabled={isPending} onClick={() => restore(undefined)}>
          Restaurar
        </Button>
      }
    />
  );
}

function OpenReport({ id }: { id: string }) {
  // A cached row may be older than the last save, so each opening reads its own.
  const [opening] = useState(newId);
  const { data: report, error } = useDb(["report", id, opening], (db) => getReport(db, id), REPORT_TABLES);
  const [reloads, setReloads] = useState(0);
  if (error) {
    return (
      <Frame>
        <ReadError title="Não foi possível abrir o relatório" error={error} action={<Actions />} />
      </Frame>
    );
  }
  if (report === undefined) return <Spinner className="m-6" />;
  if (report === null) {
    return <Message title="Relatório não encontrado" description="O endereço não corresponde a nenhum relatório." />;
  }
  if (report.deleted_at) return <DeletedReport report={report} />;
  if (report.status === "final") return <FinalReport report={report} />;
  return <ReportEditor key={reloads} report={report} onReload={() => setReloads((n) => n + 1)} />;
}

export function ReportPage() {
  const { id = "" } = useParams();
  return <OpenReport key={id} id={id} />;
}
