/** The agent panel: the sessions of the active investigation, one open, or a new one. */
import { useEffect } from "react";
import { Bot, Plus } from "lucide-react";
import { useDb } from "@/app/query";
import { useUi } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Spinner } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import { formatRelative } from "@/lib/utils";
import { AGENT_TABLES, listSessions, type SessionItem } from "@/repo/agent";
import { ErrorLine, PanelHeader } from "./bits";
import { RUN_STATUS } from "./format";
import { NewSession } from "./NewSession";
import { NEW_SESSION, usePanel } from "./panel-store";
import { loadRunner } from "./runtime";
import { SessionView } from "./SessionView";

export function Workspace() {
  const investigationId = useUi((s) => s.investigationId);
  const scope = investigationId ?? "none";
  const view = usePanel((s) => s.open[scope]);
  const showIn = usePanel((s) => s.show);
  const show = (next: string | undefined) => showIn(scope, next);

  // Loads the runtime before the person acts. The runs a closed window left
  // open are recovered from the start of the app (src/app/shell/use-agent-recovery.ts);
  // whichever loads the runtime first recovers them, once. A failure shows
  // when the person acts.
  useEffect(() => {
    loadRunner().catch(() => {});
  }, []);

  if (view === undefined) return <Sessions investigationId={investigationId} onOpen={show} />;
  if (view === NEW_SESSION) {
    return <NewSession key={scope} investigationId={investigationId} onBack={() => show(undefined)} onStarted={show} />;
  }
  return <SessionView key={view} id={view} onBack={() => show(undefined)} />;
}

function Sessions({ investigationId, onOpen }: { investigationId: string | null; onOpen: (view: string) => void }) {
  const sessions = useDb(["agent-sessions", investigationId], (db) => listSessions(db, investigationId), AGENT_TABLES);
  return (
    <div className="flex h-full flex-col">
      <PanelHeader title={investigationId ? "Sessões da investigação" : "Sessões sem investigação"}>
        <Tip content="Nova sessão">
          <Button size="icon-sm" variant="ghost" aria-label="Nova sessão" onClick={() => onOpen(NEW_SESSION)}>
            <Plus />
          </Button>
        </Tip>
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sessions.isPending && <Spinner className="m-4" />}
        {sessions.isError && <ErrorLine error={sessions.error} />}
        {sessions.data?.length === 0 && (
          <EmptyState
            icon={<Bot />}
            title="Nenhuma sessão"
            description="Aqui ficam as conversas com o agente: o que ele leu, o que propôs e o que saiu da máquina. Tudo que ele propõe espera a sua revisão."
            action={<Button onClick={() => onOpen(NEW_SESSION)}>Nova sessão</Button>}
            className="h-full"
          />
        )}
        <ul>
          {sessions.data?.map((session) => (
            <li key={session.id}>
              <SessionRow session={session} onOpen={() => onOpen(session.id)} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function SessionRow({ session, onOpen }: { session: SessionItem; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{session.title}</span>
        <span className="truncate text-xs text-faint-foreground">
          {formatRelative(session.updated_at)} · {session.model}
        </span>
      </span>
      {session.run_status && session.run_status !== "completed" && (
        <Badge variant={session.run_status === "waiting_approval" ? "warning" : "outline"}>
          {RUN_STATUS[session.run_status]}
        </Badge>
      )}
    </button>
  );
}
