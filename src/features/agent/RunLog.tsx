/** What each run of a session did and the exact body of what left the machine. */
import { useQuery } from "@tanstack/react-query";
import { useDb } from "@/app/query";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SectionHeader, Spinner } from "@/components/ui/misc";
import { readBlobText } from "@/lib/ipc";
import { formatBytes, formatDateTime } from "@/lib/utils";
import { AGENT_TABLES, listEgress, listSteps, type AgentEgress, type AgentRun, type AgentRunStatus, type AgentStep, type AgentToolCall } from "@/repo/agent";
import type { Approval } from "@/repo/approvals";
import { Caption, Disclosure, ErrorLine, Verbatim } from "./bits";
import { egressEntries, scanSummary } from "./egress-log";
import {
  APPROVAL_STATUS,
  CALL_STATUS,
  EGRESS_KIND,
  egressStatus,
  errorText,
  formatCost,
  formatQuantity,
  runEnd,
  RUN_STATUS,
  stepTokens,
} from "./format";
import type { SessionData } from "./session";

export function RunLog({ data, onClose }: { data: SessionData; onClose: () => void }) {
  const { runs, calls, approvals } = data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Registro da sessão</DialogTitle>
          <DialogDescription>
            O corpo de cada pedido foi gravado antes de sair. Os pedidos de uma procura de nome de usuário ficam
            juntos, num grupo que se abre.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-6 pb-5">
          {runs
            .map((run, i) => (
              <RunEntry
                key={run.id}
                number={i + 1}
                run={run}
                calls={calls.filter((c) => c.run_id === run.id)}
                approvals={approvals.filter((a) => a.run_id === run.id)}
              />
            ))
            .reverse()}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function RunEntry({
  number,
  run,
  calls,
  approvals,
}: {
  number: number;
  run: AgentRun;
  calls: AgentToolCall[];
  approvals: Approval[];
}) {
  // The egress rows come from the Rust side, which announces nothing; the step that follows does.
  const log = useDb(
    ["agent-run-log", run.id],
    async (db) => {
      const [steps, egress] = await Promise.all([listSteps(db, run.id), listEgress(db, run.id)]);
      return { steps, egress };
    },
    AGENT_TABLES,
  );
  return (
    <section className="flex min-w-0 flex-col gap-3 text-sm">
      <SectionHeader title={`Execução ${number} · ${formatDateTime(run.started_at)}`} />
      <p className="break-words text-muted-foreground">
        {run.finished_at === null ? RUN_STATUS[run.status] : runEnd(run)}
        {run.tainted && " Leu conteúdo de fora."}
      </p>
      {log.isPending && <Spinner />}
      {log.isError && <ErrorLine error={log.error} />}
      {log.data && <Steps steps={log.data.steps} />}
      {log.data && <Egress rows={log.data.egress} runStatus={run.status} />}
      {calls.length > 0 && (
        <Group title={`Ferramentas (${calls.length})`}>
          {calls.map((call) => (
            <li key={call.id} className="min-w-0 break-words">
              Passo {call.step} · <code className="font-mono">{call.tool}</code> · {CALL_STATUS[call.status]}
              {call.output && ` · ${call.output.summary}`}
            </li>
          ))}
        </Group>
      )}
      {approvals.length > 0 && (
        <Group title={`Pedidos de aprovação (${approvals.length})`}>
          {approvals.map((approval) => (
            <li key={approval.id} className="min-w-0 break-words">
              {approval.title} · {APPROVAL_STATUS[approval.status]}
              {approval.decided_at && ` em ${formatDateTime(approval.decided_at)}`}
              {approval.decision_note && ` · nota: ${approval.decision_note}`}
            </li>
          ))}
        </Group>
      )}
    </section>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Caption>{title}</Caption>
      <ul className="selectable flex flex-col gap-1 text-xs">{children}</ul>
    </div>
  );
}

function Steps({ steps }: { steps: AgentStep[] }) {
  if (steps.length === 0) return null;
  return (
    <Group title={`Passos (${steps.length})`}>
      {steps.map((step) => (
        <li key={step.id} className="tabular min-w-0 break-words">
          {[
            `Passo ${step.step}`,
            stepTokens(step),
            step.cost_micro_usd === null ? null : `${formatCost(step.cost_micro_usd)} estimados`,
            step.stop_reason,
          ]
            .filter(Boolean)
            .join(" · ")}
          {step.error && <span className="text-destructive"> · {step.error}</span>}
        </li>
      ))}
    </Group>
  );
}

/**
 * One scan can ask hundreds of sites: its requests show as one entry that
 * opens to them. `runStatus` tells a request still out from one a crash left
 * without its answer (`egressStatus`).
 */
function Egress({ rows, runStatus }: { rows: AgentEgress[]; runStatus: AgentRunStatus }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Caption>Saiu da máquina ({rows.length})</Caption>
      {rows.length === 0 && <p className="text-xs text-faint-foreground">Nenhum pedido registrado.</p>}
      {egressEntries(rows, runStatus).map((entry) =>
        entry.type === "row" ? (
          <EgressRow key={entry.key} row={entry.row} runStatus={runStatus} />
        ) : (
          <Disclosure
            key={entry.key}
            summary={
              <span className="tabular min-w-0 break-words">
                {EGRESS_KIND.username} · {scanSummary(entry)} · {formatDateTime(entry.rows[0].sent_at)}
              </span>
            }
          >
            {entry.rows.map((row) => (
              <EgressRow key={row.id} row={row} runStatus={runStatus} />
            ))}
          </Disclosure>
        ),
      )}
    </div>
  );
}

function EgressRow({ row, runStatus }: { row: AgentEgress; runStatus: AgentRunStatus }) {
  return (
    <Disclosure
      summary={
        <span className="min-w-0 break-all">
          {EGRESS_KIND[row.kind]} · {row.host} · {formatBytes(row.bytes_out)} · {egressStatus(row, runStatus)} ·{" "}
          {formatDateTime(row.sent_at)}
        </span>
      }
    >
      <p className="selectable font-mono text-xs break-all">
        {row.method} {row.host}
        {row.path}
      </p>
      <p className="text-xs text-muted-foreground">
        {row.bytes_in === null ? "Sem resposta registrada" : `Resposta de ${formatQuantity(row.bytes_in, "byte", "bytes")}`} ·
        SHA-256 do corpo <span className="selectable font-mono break-all">{row.body_sha256}</span>
      </p>
      {row.bytes_out === 0 ? <p className="text-xs">Pedido sem corpo.</p> : <Body sha256={row.body_sha256} />}
    </Disclosure>
  );
}

function Body({ sha256 }: { sha256: string }) {
  const body = useQuery({ queryKey: ["blob-text", sha256], queryFn: () => readBlobText(sha256), meta: { tables: [] } });
  if (body.isPending) return <Spinner />;
  if (body.isError) return <p className="text-xs text-muted-foreground">Corpo indisponível. {errorText(body.error)}</p>;
  return <Verbatim label="Corpo do pedido" text={body.data} className="max-h-96" />;
}
