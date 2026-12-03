/**
 * A request of the agent and the decision of a person (docs/agente.md, section
 * 7). The title and the labels are ours; what the model wrote is a marked quote.
 */
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { MergeCard, MergeSignal } from "@/agent/types";
import { visible } from "@/agent/visible";
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { cn, formatDateTime } from "@/lib/utils";
import type { Approval, ApprovalDecision, ApprovalPayload } from "@/repo/approvals";
import { Caption, Disclosure, Verbatim } from "./bits";
import { diffRows } from "./diff";
import { APPROVAL_STATUS, editableFields, egressPayload, fieldLabel, pretty, WHY } from "./format";
import { machineNote, MERGE_WARNING, mergeRows, shownTier, signalLine, tierOptions } from "./merge";
import { loadRunner } from "./runtime";
import { registry } from "./tools";

export function ApprovalCard({
  approval,
  className,
  noApprove = null,
  ...article
}: {
  approval: Approval;
  className?: string;
  /** Why the request cannot be approved now, shown beside an Aprovar that is off. Rejecting still works. */
  noApprove?: string | null;
} & Omit<ComponentProps<"article">, "aria-label" | "children">) {
  const { payload } = approval;
  const pending = approval.status === "pending";
  const noApproveId = useId();
  const [editing, setEdits] = useState<Record<string, string> | null>(null);
  // An edit only changes what would be approved.
  const edits = noApprove ? null : editing;
  const [note, setNote] = useState("");
  const decide = useAction(
    async (decision: ApprovalDecision) => (await loadRunner()).decide(approval.id, decision),
    { error: "Não foi possível decidir o pedido" },
  );

  const fields = editableFields(payload, registry.get(payload.tool)?.editable ?? []);
  const changed = Object.entries(edits ?? {}).some(([name, text]) => text !== fields[name]);
  const approve = () =>
    decide.mutate({
      status: "approved",
      note,
      editedInput: changed ? { ...(payload.input as object), ...edits } : undefined,
    });

  return (
    <article
      {...article}
      aria-label={`Pedido do agente: ${approval.title}`}
      className={cn("flex min-w-0 flex-col gap-3 rounded-md border border-border-strong px-3 py-3 text-sm", className)}
    >
      <header className="flex min-w-0 flex-col gap-1">
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 font-medium">{approval.title}</h3>
          <Badge variant={pending ? "warning" : "outline"}>{APPROVAL_STATUS[approval.status]}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          <code className="font-mono break-all">{payload.tool}</code> · {formatDateTime(approval.created_at)}
        </p>
        <p className="text-xs text-muted-foreground">{WHY[payload.why]}</p>
      </header>

      <Request payload={payload} edits={edits ?? {}} changed={changed} approved={approval.edited_payload} />

      {approval.edited_payload !== null && (
        <Section title="Aprovado com outra entrada">
          <Verbatim label="Entrada aprovada" text={visible(pretty(approval.edited_payload))} />
        </Section>
      )}

      {pending ? (
        // Not a form: Enter in a field must not approve.
        <div className="flex flex-col gap-3">
          {edits &&
            Object.entries(edits).map(([name, text]) => (
              <Field key={name} label={fieldLabel(name)}>
                {name === "tier" && payload.merge ? (
                  // A tier is one of a few words: the person may only lower it.
                  <Select
                    value={text}
                    onValueChange={(tier) => setEdits({ ...edits, tier })}
                    options={tierOptions(payload.merge.tier)}
                  />
                ) : (
                  <Textarea
                    value={text}
                    onChange={(e) => setEdits({ ...edits, [name]: e.target.value })}
                    className="min-h-14"
                  />
                )}
              </Field>
            ))}
          <Field
            label="Nota da decisão (opcional)"
            hint={payload.critical && !noApprove ? "Aprovar abre também a confirmação do sistema." : undefined}
          >
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
          {noApprove && (
            <p id={noApproveId} className="text-xs text-muted-foreground">
              {noApprove}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="default"
              // Off, it stays reachable by Tab so the reason beside it is read.
              focusableWhenDisabled
              disabled={decide.isPending || Boolean(noApprove)}
              aria-describedby={noApprove ? noApproveId : undefined}
              onClick={approve}
            >
              Aprovar
            </Button>
            <Button disabled={decide.isPending} onClick={() => decide.mutate({ status: "rejected", note })}>
              Rejeitar
            </Button>
            {Object.keys(fields).length > 0 && !noApprove && (
              <Button variant="ghost" onClick={() => setEdits(edits ? null : fields)}>
                {edits ? "Desfazer edição" : "Editar"}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {APPROVAL_STATUS[approval.status]} em {formatDateTime(approval.decided_at)}
          {approval.decision_note && `. Nota: ${approval.decision_note}`}
        </p>
      )}
    </article>
  );
}

function Request({
  payload,
  edits,
  changed,
  approved,
}: {
  payload: ApprovalPayload;
  edits: Record<string, string>;
  changed: boolean;
  /** The input approved with an edit, once decided. */
  approved: unknown;
}) {
  const { egress, checks, diff, input, modelRationale, merge } = payload;
  const tier = merge ? shownTier(merge, edits, approved) : null;
  return (
    <>
      {egress && (
        <Section title={`Sai da máquina para: ${egress.recipient}`}>
          <Verbatim label="O que sai da máquina" text={visible(egressPayload(payload, edits))} />
        </Section>
      )}
      {checks && (
        <Section title={changed ? "Checagens da entrada original" : "Checagens"}>
          <ul className="flex flex-col gap-1">
            {checks.map((check) => (
              <li key={check.label} className={cn("flex items-start gap-1.5 text-xs", !check.ok && "text-warning")}>
                {check.ok ? (
                  <Check className="mt-0.5 size-3.5 shrink-0" aria-label="Passou" />
                ) : (
                  <X className="mt-0.5 size-3.5 shrink-0" aria-label="Não passou" />
                )}
                {check.label}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {merge && tier && <Merge card={merge} tier={tier} />}
      {diff &&
        (merge ? (
          // With another tier, the system confirmation shows the edited request, not this one.
          <Disclosure
            summary={
              tier === merge.tier
                ? "Antes e depois, como a confirmação do sistema mostra"
                : "Antes e depois do pedido original"
            }
          >
            <DiffList before={diff.before} after={diff.after} />
          </Disclosure>
        ) : (
          <Section title="Antes e depois">
            <DiffList before={diff.before} after={diff.after} />
          </Section>
        ))}
      {modelRationale && (
        <Section title="Texto do agente">
          <blockquote className="selectable border-l-2 border-border-strong pl-2.5 text-sm break-words whitespace-pre-wrap text-muted-foreground">
            {modelRationale}
          </blockquote>
        </Section>
      )}
      <Disclosure summary="Entrada da ferramenta">
        <Verbatim label="Entrada da ferramenta" text={visible(pretty(input))} />
      </Disclosure>
    </>
  );
}

/** What a merge joins, the signals on both sides and a warning, apart from the before and after. */
function Merge({ card, tier }: { card: MergeCard; tier: string }) {
  const note = machineNote(card);
  return (
    <>
      <Section title="O que se une">
        <dl className="selectable">
          {mergeRows(card, tier).map((row) => (
            <div key={row.label} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 py-1">
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className="min-w-0 break-words">{row.value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title={`Sinais a favor (${card.for.length})`}>
        <Signals card={card} list={card.for} empty="Nenhum." />
      </Section>
      <Section title={`Sinais contra (${card.against.length})`}>
        <Signals
          card={card}
          list={card.against}
          empty="Nenhum sinal contra registrado. Vale conferir se alguém procurou."
        />
      </Section>
      {card.evidence.length > 0 && (
        <Section title={`Evidências citadas (${card.evidence.length})`}>
          <ul className="selectable flex flex-col gap-0.5 text-xs">
            {card.evidence.map((e) => (
              <li key={e.id} className="break-words">
                {visible(e.title)}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <p role="note" className="rounded-md bg-warning/14 px-2.5 py-2 text-xs text-warning">
        {MERGE_WARNING}
      </p>
    </>
  );
}

function Signals({ card, list, empty }: { card: MergeCard; list: MergeSignal[]; empty: string }) {
  if (list.length === 0) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="selectable flex flex-col gap-1.5">
      {list.map((s, i) => {
        const line = signalLine(s, card);
        return (
          <li key={i} className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-1.5">
              <Badge variant="outline">{line.strength}</Badge>
              <span className="min-w-0 break-words">{line.kind}</span>
            </span>
            {line.detail && <span className="text-xs break-words text-muted-foreground">{line.detail}</span>}
            {line.evidence && (
              <span className="text-xs break-words text-muted-foreground">Evidência: {line.evidence}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DiffList({ before, after }: { before: unknown; after: unknown }) {
  return (
    <dl className="selectable">
      {diffRows(before, after).map((row) => (
        <div key={row.label} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 py-1">
          <dt className="text-xs text-muted-foreground">{row.label}</dt>
          <dd className="flex min-w-0 flex-col break-words whitespace-pre-wrap">
            {row.changed && row.before !== null && (
              <del className="text-muted-foreground decoration-faint-foreground">{row.before}</del>
            )}
            {row.after !== null &&
              (row.changed ? <ins className="font-medium no-underline">{row.after}</ins> : <span>{row.after}</span>)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Caption>{title}</Caption>
      {children}
    </div>
  );
}
