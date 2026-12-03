/** Searches already made, newest first. */
import { useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { toolRunHref } from "@/app/links";
import { useDb } from "@/app/query";
import { DataTable, type Column } from "@/components/domain/data-table";
import { TOOL_RUN_STATUS_LABEL } from "@/domain/model";
import { formatDateTime } from "@/lib/utils";
import { INVESTIGATION_TABLES, listInvestigations } from "@/repo/investigations";
import type { ToolRun } from "@/repo/tools";
import { RunStatusMark } from "./marks";
import { askedSites, uncertainSites } from "./results";
import { useWidthStep } from "./use-width-step";

const rowKey = (run: ToolRun) => run.id;
const LIMITS = [520, 860] as const;

function columnsFor(step: number, titles: ReadonlyMap<string, string>): Column<ToolRun>[] {
  const name: Column<ToolRun> = {
    id: "username",
    header: "Nome",
    className: "max-w-0 w-full",
    sort: (r) => r.input.username,
    cell: (r) => (
      <Link
        to={toolRunHref(r.id)}
        className="rounded-sm font-mono text-xs outline-none hover:underline focus-visible:underline"
      >
        {r.input.username}
      </Link>
    ),
  };
  const status: Column<ToolRun> = {
    id: "status",
    header: "Situação",
    sort: (r) => TOOL_RUN_STATUS_LABEL[r.status],
    cell: (r) => <RunStatusMark status={r.status} />,
  };
  const number = (id: string, header: string, value: (r: ToolRun) => number): Column<ToolRun> => ({
    id,
    header,
    align: "right",
    sort: value,
    cell: (r) => <span className="tabular">{value(r)}</span>,
  });
  const found = number("found", "Encontrados", (r) => r.stats.found ?? 0);
  const started: Column<ToolRun> = {
    id: "started",
    header: "Início",
    sort: (r) => r.started_at,
    cell: (r) => <span className="tabular text-muted-foreground">{formatDateTime(r.started_at)}</span>,
  };
  if (step === 0) return [name, status];
  if (step === 1) return [name, status, found, started];
  return [
    name,
    status,
    found,
    number("uncertain", "Incertos", (r) => uncertainSites(r.stats)),
    number("asked", "Consultados", (r) => askedSites(r.stats)),
    {
      id: "investigation",
      header: "Investigação",
      width: "220px",
      sort: (r) => titles.get(r.investigation_id ?? ""),
      cell: (r) => <span className="text-muted-foreground">{titles.get(r.investigation_id ?? "")}</span>,
    },
    started,
  ];
}

export function RunHistory({ runs }: { runs: ToolRun[] }) {
  const navigate = useNavigate();
  const { ref, step } = useWidthStep(LIMITS);
  const { data: investigations } = useDb(
    ["tool-investigations"],
    (db) => listInvestigations(db, { includeDeleted: true }),
    INVESTIGATION_TABLES,
  );
  const columns = useMemo(
    () => columnsFor(step, new Map(investigations?.map((i) => [i.id, i.title]))),
    [step, investigations],
  );
  return (
    <div ref={ref}>
      <DataTable
        aria-label="Buscas feitas"
        rows={runs}
        columns={columns}
        rowKey={rowKey}
        onOpen={(run) => void navigate(toolRunHref(run.id))}
      />
    </div>
  );
}
