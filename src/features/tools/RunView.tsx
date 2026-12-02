/** One search: what was asked, how it went and what each site answered. */
import { useDeferredValue, useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowLeft, Radar } from "lucide-react";
import { investigationHref } from "@/app/links";
import { useDb } from "@/app/query";
import { Page, PageBody, PageHeader } from "@/components/domain/page";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { actorLabel } from "@/domain/model";
import { WMN_DATASET } from "@/domain/wmn-dataset";
import { cn, formatDateTime, shortHash } from "@/lib/utils";
import { getInvestigation, INVESTIGATION_TABLES } from "@/repo/investigations";
import { getRun, listResults, TOOL_TABLES, type ToolRun } from "@/repo/tools";
import { RunStatusMark } from "./marks";
import { askedSites, liveRow } from "./results";
import { ResultsTable } from "./ResultsTable";
import { useScan } from "./scan";
import { ScanStrip } from "./ScanStrip";
import { categoriesText } from "./scope";
import { WmnCredit } from "./WmnAttribution";

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-1.5">
      <dt className="shrink-0 text-faint-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function RunFacts({ run }: { run: ToolRun }) {
  const { investigation_id: investigationId } = run;
  const { data: investigation } = useDb(
    ["tool-investigation", investigationId],
    (db) => getInvestigation(db, investigationId ?? ""),
    INVESTIGATION_TABLES,
    { enabled: investigationId != null },
  );
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      <Item label="Situação">
        <RunStatusMark status={run.status} />
      </Item>
      <Item label="Início">
        <span className="tabular">{formatDateTime(run.started_at)}</span>
      </Item>
      {run.status !== "running" && (
        <Item label="Consultados">
          <span className="tabular">{askedSites(run.stats)}</span>
        </Item>
      )}
      <Item label="Categorias">{categoriesText(run.input.categories)}</Item>
      <Item label="Sites adultos">{run.input.nsfw ? "Incluídos" : "Fora"}</Item>
      {investigation && (
        <Item label="Investigação">
          {investigation.deleted_at ? (
            `${investigation.title} (excluída)`
          ) : (
            <Link to={investigationHref(investigation.id)} className="text-foreground hover:underline">
              {investigation.title}
            </Link>
          )}
        </Item>
      )}
      <Item label="Pedida por">{actorLabel(run.initiated_by)}</Item>
      {run.dataset_sha !== WMN_DATASET.sha256 && (
        <Item label="Dataset">
          <span className="font-mono">{shortHash(run.dataset_sha)}</span>
        </Item>
      )}
    </dl>
  );
}

function BackLink() {
  return (
    <Tip content="Voltar às buscas">
      <Link
        to="/tools"
        aria-label="Voltar às buscas"
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-ml-1.5")}
      >
        <ArrowLeft />
      </Link>
    </Tip>
  );
}

function RunResults({ run }: { run: ToolRun }) {
  const scan = useScan((s) => (s.scan?.runId === run.id ? s.scan : null));
  const answers = useDeferredValue(scan?.observations);
  const { data, isPending, error, isFetching } = useDb(["tool-results", run.id], (db) => listResults(db, run.id), [
    ...TOOL_TABLES,
    "entity",
  ]);
  const rows = useMemo(() => (scan ? (answers ?? []).map(liveRow) : (data ?? [])), [scan, answers, data]);

  if (rows.length > 0) return <ResultsTable rows={rows} live={scan != null} />;
  if (error) return <EmptyState title="Não foi possível ler os resultados" description={error.message} />;
  if (scan || isPending || isFetching || run.status === "running") return <Spinner className="m-6" />;
  return (
    <EmptyState
      icon={<Radar />}
      title="Nenhum resultado gravado"
      description="Esta busca não chegou ao fim. Os pedidos já feitos aos sites não se desfazem."
    />
  );
}

export function RunView({ id }: { id: string }) {
  const { data: run, isPending, error } = useDb(["tool-run", id], (db) => getRun(db, id), ["tool_run"]);

  if (!run) {
    return (
      <Page>
        <PageHeader title="Busca" icon={<BackLink />} />
        {isPending ? (
          <Spinner className="m-6" />
        ) : (
          <EmptyState
            icon={<Radar />}
            title="Busca não encontrada"
            description={error?.message ?? "Ela não está neste banco de dados."}
          />
        )}
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title={<span className="font-mono">{run.input.username}</span>}
        icon={<BackLink />}
        description={<RunFacts run={run} />}
      />
      <ScanStrip />
      <PageBody>
        {run.error && (
          <p
            className={cn(
              "selectable px-6 pt-3 text-sm break-words",
              run.status === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {run.error}
          </p>
        )}
        <RunResults run={run} />
        <WmnCredit className="px-6 py-4" />
      </PageBody>
    </Page>
  );
}
