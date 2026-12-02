import type { ReactNode } from "react";
import { Link } from "react-router";
import { investigationHref } from "@/app/links";
import { useDb } from "@/app/query";
import { PageHeader } from "@/components/domain/page";
import { getInvestigation, INVESTIGATION_TABLES } from "@/repo/investigations";
import type { Report } from "@/repo/reports";

interface Props {
  report: Report;
  title: string;
  /** "Rascunho" or the version shown. */
  state: ReactNode;
  children: ReactNode;
}

export function ReportHeader({ report, title, state, children }: Props) {
  const { investigation_id: id } = report;
  const { data: investigation } = useDb(
    ["report-investigation", id],
    (db) => getInvestigation(db, id),
    INVESTIGATION_TABLES,
  );
  return (
    <PageHeader
      title={title}
      description={
        <span className="flex flex-wrap gap-x-2">
          {investigation && (
            <Link to={investigationHref(id)} className="rounded-sm hover:underline">
              {investigation.title}
            </Link>
          )}
          <span>{state}</span>
        </span>
      }
    >
      <div className="flex flex-wrap items-center gap-2 pb-3">{children}</div>
    </PageHeader>
  );
}
