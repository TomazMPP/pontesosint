/**
 * A request of the agent and the decision of a person (docs/agente.md, section
 * 7). The title and the labels are ours; what the model wrote is a marked quote.
 */
import { useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import { visible } from "@/agent/visible";
import { useAction } from "@/app/query";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { cn, formatDateTime } from "@/lib/utils";
import type { Approval, ApprovalDecision, ApprovalPayload } from "@/repo/approvals";
import { Caption, Disclosure, Verbatim } from "./bits";
import { diffRows } from "./diff";
import { APPROVAL_STATUS, editableFields, egressPayload, fieldLabel, pretty, WHY } from "./format";
import { loadRunner } from "./runtime";
import { registry } from "./tools";

export function ApprovalCard({ approval, className }: { approval: Approval; className?: string }) {
  const { payload } = approval;
  const pending = approval.status === "pending";
  const [edits, setEdits] = useState<Record<string, string> | null>(null);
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

      <Request payload={payload} edits={edits ?? {}} changed={changed} />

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
                <Textarea
                  value={text}
                  onChange={(e) => setEdits({ ...edits, [name]: e.target.value })}
                  className="min-h-14"
                />
              </Field>
            ))}
          <Field
            label="Nota da decisão (opcional)"
            hint={payload.critical ? "Aprovar abre também a confirmação do sistema." : undefined}
          >
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="default" disabled={decide.isPending} onClick={approve}>
              Aprovar
            </Button>
            <Button disabled={decide.isPending} onClick={() => decide.mutate({ status: "rejected", note })}>
              Rejeitar
            </Button>
            {Object.keys(fields).length > 0 && (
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
}: {
  payload: ApprovalPayload;
  edits: Record<string, string>;
  changed: boolean;
}) {
  const { egress, checks, diff, input, modelRationale } = payload;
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
      {diff && <Diff before={diff.before} after={diff.after} />}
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

function Diff({ before, after }: { before: unknown; after: unknown }) {
  return (
    <Section title="Antes e depois">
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
    </Section>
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
