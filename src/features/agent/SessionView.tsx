/** One session: plan, conversation, budget, controls and composer. */
import { useState } from "react";
import { Play, ScrollText, ShieldAlert, Square } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { TASKS } from "@/agent/tasks";
import { Button } from "@/components/ui/button";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { closedCaseOfRun } from "@/repo/agent";
import { ErrorLine, PanelHeader } from "./bits";
import { Composer } from "./Composer";
import { isLocalOnly, loadDefaults, PROVIDERS, type AgentDefaults } from "./config";
import { Conversation } from "./Conversation";
import { ExtendDialog } from "./ExtendDialog";
import { budgetParts } from "./format";
import { usePanel } from "./panel-store";
import { PlanView } from "./PlanView";
import { RunLog } from "./RunLog";
import { loadRunner } from "./runtime";
import {
  approveBlock,
  CASE_TABLES,
  goOnBlock,
  loadSession,
  runControls,
  SESSION_TABLES,
  type SessionData,
} from "./session";

export function SessionView({ id, onBack }: { id: string; onBack: () => void }) {
  const session = useDb(["agent-session", id], (db) => loadSession(db, id), SESSION_TABLES);
  const defaults = useDb(["agent-defaults"], loadDefaults, ["setting"]);
  const error = session.error ?? defaults.error;
  if (session.data && defaults.data) return <Loaded data={session.data} defaults={defaults.data} onBack={onBack} />;
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Sessão" onBack={onBack} />
      {error ? (
        <ErrorLine error={error} />
      ) : session.data === null ? (
        <EmptyState title="Sessão não encontrada" description="Ela pode ter sido excluída." />
      ) : (
        <Spinner className="m-4" />
      )}
    </div>
  );
}

function Loaded({ data, defaults, onBack }: { data: SessionData; defaults: AgentDefaults; onBack: () => void }) {
  const { session, last, approvals } = data;
  const [log, setLog] = useState(false);
  const localOnly = useDb(
    ["agent-local-only", session.investigation_id],
    (db) => isLocalOnly(db, session.investigation_id),
    ["setting"],
  );
  // The panel lists only the sessions of an open case, but a case can close
  // while one is on screen, and the approvals queue opens sessions by id.
  const closedCase = useDb(["agent-closed-case", last.id], (db) => closedCaseOfRun(db, last.id), CASE_TABLES);
  const setDraft = usePanel((s) => s.setDraft);
  const controls = runControls(last, approvals);
  const held = goOnBlock(closedCase.data, localOnly.data === true && session.provider !== "ollama");

  const send = useAction(
    async (text: string) => {
      await (await loadRunner()).continueSession(session.id, text, defaults.budget);
      setDraft(session.id, "");
    },
    { error: "Não foi possível enviar a mensagem" },
  );

  const taskLabel = TASKS.find((t) => t.id === last.task)?.label ?? "Sessão";
  const blocked = held ?? (controls.send ? null : "Espere a execução terminar, ou pare, para mandar outra mensagem.");
  return (
    <div className="flex h-full min-w-0 flex-col">
      <PanelHeader title={session.title} onBack={onBack}>
        <Tip content="Registro da sessão">
          <Button size="icon-sm" variant="ghost" aria-label="Registro da sessão" onClick={() => setLog(true)}>
            <ScrollText />
          </Button>
        </Tip>
      </PanelHeader>
      <p className="shrink-0 truncate border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        {taskLabel} · {PROVIDERS[session.provider].label} · <span className="font-mono">{session.model}</span>
      </p>
      {last.plan && (
        <PlanView key={last.id} runId={last.id} plan={last.plan} editable={controls.stop || controls.resume || controls.extend} />
      )}
      <Conversation data={data} noApprove={approveBlock(closedCase.data)} />
      <RunBar data={data} defaults={defaults} held={held !== null} />
      <Composer
        draftKey={session.id}
        provider={session.provider}
        blocked={blocked}
        pending={send.isPending}
        onSend={(text) => send.mutate(text)}
      />
      {log && <RunLog data={data} onClose={() => setLog(false)} />}
    </div>
  );
}

/**
 * How the latest run stands and what can be done with it. When the session
 * cannot go on (`held`), the composer below says why.
 */
function RunBar({ data, defaults, held }: { data: SessionData; defaults: AgentDefaults; held: boolean }) {
  const { last, approvals, spentMs } = data;
  const [extending, setExtending] = useState(false);
  const controls = runControls(last, approvals);
  const pending = approvals.filter((a) => a.run_id === last.id && a.status === "pending").length;
  const stop = useAction(async () => (await loadRunner()).cancel(last.id), { error: "Não foi possível parar" });
  const resume = useAction(async () => (await loadRunner()).resume(last.id), { error: "Não foi possível retomar" });
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-2">
      {last.tainted && (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {last.budget.autoNetwork
            ? "Conteúdo de fora entrou nesta execução. A rede segue sem pedir só quando todas as checagens passam."
            : "Conteúdo de fora entrou nesta execução. Buscas e leituras de página pedem a sua aprovação."}
        </p>
      )}
      {pending > 0 && (
        <p className="text-xs text-warning">
          {pending === 1 ? "Um pedido espera a sua decisão." : `${pending} pedidos esperam a sua decisão.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p className="tabular min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
          {budgetParts(last, spentMs).join(" · ")}
        </p>
        {controls.stop && (
          <Button disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>
            <Square /> Parar
          </Button>
        )}
        {controls.resume && (
          <Button disabled={held || resume.isPending} onClick={() => resume.mutate(undefined)}>
            <Play /> Retomar
          </Button>
        )}
        {controls.extend && (
          <Button disabled={held} onClick={() => setExtending(true)}>
            <Play /> Estender e continuar
          </Button>
        )}
      </div>
      {extending && <ExtendDialog run={last} more={defaults.budget} onClose={() => setExtending(false)} />}
    </div>
  );
}
