/** The proposal layer: what the agent changed, and the choice to keep or undo it. */
import { useEffect, useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { queryClient, useAction, useDb } from "@/app/query";
import { runTainted, type CanvasData } from "@/repo/canvas";
import { reviewRelation } from "@/repo/statements";
import { userCtx } from "@/lib/db";
import { ConfidenceMeter, StatusBadge } from "@/components/domain/status";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { Tip } from "@/components/ui/tooltip";
import type { CanvasCommands } from "./commands";
import { marksOf, proposalOf, type Proposal } from "./proposal";
import type { CanvasSession } from "./session";
import { entityNames, relationSentence } from "./view";

const HIGHLIGHT_MS = 4000;

interface Highlight {
  nodeIds: string[];
  relationIds: string[];
  ttlMs: number;
}

/** Listens to the agent: its open proposals and what it points at for a moment. */
export function useAgentLayer(session: CanvasSession, commands: CanvasCommands) {
  const { bus } = session;
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [highlight, setHighlight] = useState<Highlight | null>(null);

  useEffect(
    () =>
      bus.subscribe((e) => {
        if (e.type === "agent") {
          const proposal = proposalOf(e);
          if (proposal) setProposals((old) => [...old, proposal]);
        } else if (e.type === "history") {
          // Undone, from here or with Ctrl+Z.
          setProposals((old) => (old.at(-1)?.label === e.state.redo ? old.slice(0, -1) : old));
        } else if (e.command.op === "highlight") {
          const { nodeIds = [], relationIds = [], ttlMs = HIGHLIGHT_MS } = e.command;
          setHighlight({ nodeIds, relationIds, ttlMs });
        } else {
          const { nodeIds } = e.command;
          // The same batch may have added or moved them: frame them where the
          // canvas, read again, puts them, once React Flow shows them there.
          const queryKey = ["canvas", bus.canvasId];
          void queryClient.invalidateQueries({ queryKey }).then(() => {
            const data = queryClient.getQueryData<CanvasData>(queryKey);
            if (data) commands.focusWhenPlaced(nodeIds, data);
          });
        }
      }),
    [bus, commands],
  );

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), highlight.ttlMs);
    return () => clearTimeout(timer);
  }, [highlight]);

  const marks = useMemo(() => marksOf(highlight ? [...proposals, highlight] : proposals), [proposals, highlight]);
  return { proposal: proposals.at(-1), marks, keep: () => setProposals((old) => old.slice(0, -1)) };
}

export function AgentBar({
  proposal,
  data,
  session,
  onKeep,
}: {
  proposal: Proposal;
  data: CanvasData;
  session: CanvasSession;
  onKeep: () => void;
}) {
  const { data: tainted } = useDb(
    ["agent-run", proposal.runId, "tainted"],
    (db) => runTainted(db, proposal.runId),
    ["agent_run"],
  );
  const pending = data.relations.filter((r) => proposal.relationIds.includes(r.id) && r.review_state === "pending");
  return (
    <section aria-label="Proposta do agente" className="shrink-0 border-b border-border bg-sunken px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <Badge variant="solid">Agente</Badge>
        <p className="min-w-0 flex-1 basis-48 text-sm font-medium" role="status">
          {proposal.summary}
        </p>
        {tainted && (
          <Tip content="Nesta execução o agente leu conteúdo externo. Confira antes de aceitar.">
            <span>
              <Badge variant="warning">Leu conteúdo externo</Badge>
            </span>
          </Tip>
        )}
        {session.history.undo === proposal.label && (
          <Button variant="ghost" onClick={() => void session.undo()}>
            Desfazer tudo
          </Button>
        )}
        <Button onClick={onKeep}>Manter</Button>
      </div>
      {proposal.rationale && (
        <p className="mt-1 max-h-16 max-w-3xl overflow-y-auto text-xs break-words whitespace-pre-wrap text-muted-foreground">
          {proposal.rationale}
        </p>
      )}
      {pending.length > 0 && <PendingRelations relations={pending} data={data} />}
    </section>
  );
}

function PendingRelations({ relations, data }: { relations: CanvasData["relations"]; data: CanvasData }) {
  const nameOf = entityNames(data);
  const review = useAction(
    ({ id, state }: { id: string; state: "accepted" | "rejected" }) => reviewRelation(userCtx(), id, state),
    { error: "A revisão não foi salva" },
  );
  return (
    <ul className="mt-1.5 max-h-40 overflow-y-auto" aria-label="Relações propostas">
      {relations.map((r) => {
        const sentence = relationSentence(r, nameOf);
        return (
          <li key={r.id} className="flex min-h-9 items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 break-words">{sentence}</span>
            <StatusBadge status={r.status} />
            <ConfidenceMeter value={r.confidence} />
            <Tip content="Aceitar">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Aceitar: ${sentence}`}
                disabled={review.isPending}
                onClick={() => review.mutate({ id: r.id, state: "accepted" })}
              >
                <Check />
              </Button>
            </Tip>
            <Tip content="Rejeitar">
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Rejeitar: ${sentence}`}
                disabled={review.isPending}
                onClick={() => review.mutate({ id: r.id, state: "rejected" })}
              >
                <X />
              </Button>
            </Tip>
          </li>
        );
      })}
    </ul>
  );
}
