import { useState } from "react";
import { useDb } from "@/app/query";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Field, Input } from "@/components/ui/input";
import { ReadError } from "@/components/ui/misc";
import { Select } from "@/components/ui/select";
import { STATUS_LABEL } from "@/domain/model";
import type { CitationNode } from "@/domain/report/doc";
import { db } from "@/lib/db";
import { toast } from "@/components/ui/toast";
import { ATTRIBUTE_TABLES, RELATION_TABLES } from "@/repo/statements";
import { getEvidence } from "@/repo/evidence";
import { statementOptions, type StatementOption } from "@/repo/report-editor";
import { useReportView } from "../editor/context";
import { NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = CitationNode["attrs"];
const NONE = "none";

function hintOf({ status, review }: StatementOption): string {
  return [status && STATUS_LABEL[status], review === "pending" && "aguardando revisão"].filter(Boolean).join(", ");
}

function useStatementOptions(investigationId: string, evidenceId: string | undefined) {
  const { data = [], error } = useDb(
    ["report-statements", investigationId, evidenceId ?? ""],
    (d) => statementOptions(d, investigationId, evidenceId ?? ""),
    [...ATTRIBUTE_TABLES, ...RELATION_TABLES, "note", "entity", "citation"],
    { enabled: evidenceId !== undefined },
  );
  return { options: data, error };
}

export function CitationForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const { preview } = useReportView();
  const [evidence, setEvidence] = useState<PickedEvidence | undefined>(
    attrs ? { id: attrs.evidenceId, title: preview?.data.evidence.get(attrs.evidenceId)?.title ?? "Evidência" } : undefined,
  );
  const [statementId, setStatementId] = useState(attrs?.statement?.id ?? NONE);
  const [locator, setLocator] = useState(attrs?.locator ?? "");
  const { options, error } = useStatementOptions(investigationId, evidence?.id);
  const chosen = options.find((o) => o.ref.id === statementId);
  const kept = !chosen && evidence?.id === attrs?.evidenceId && statementId === attrs?.statement?.id ? attrs.statement : null;

  const pick = (next: PickedEvidence | undefined) => {
    setEvidence(next);
    setStatementId(NONE);
  };
  const submit = async () => {
    if (!evidence) return;
    try {
      const same = attrs?.evidenceId === evidence.id;
      const row = same ? null : await getEvidence(db, evidence.id);
      onSubmit({
        evidenceId: evidence.id,
        statement: chosen?.ref ?? kept,
        citationId: chosen?.citationId ?? (kept ? (attrs?.citationId ?? null) : null),
        locator: locator.trim() || null,
        evidenceSha256: same ? attrs.evidenceSha256 : (row?.sha256 ?? null),
      });
    } catch (e) {
      toast.error("Não foi possível ler a evidência", e);
    }
  };

  return (
    <NodeForm
      title="Citação"
      description="Liga o trecho a uma evidência da investigação."
      editing={attrs !== null}
      valid={evidence !== undefined}
      onSubmit={() => void submit()}
    >
      <Field label="Evidência">
        <EvidencePicker
          value={evidence ? [evidence] : []}
          onChange={([next]) => pick(next)}
          max={1}
          investigationId={investigationId}
        />
      </Field>
      {evidence && error && <ReadError title="Não foi possível ler as afirmações" error={error} className="py-4" />}
      {evidence && !error && (
        <Field
          label="Afirmação"
          htmlFor="citation-statement"
          hint={
            options.length === 0
              ? "Esta evidência ainda não sustenta nenhuma afirmação do banco."
              : "A afirmação do banco que o trecho reproduz."
          }
        >
          <Select
            id="citation-statement"
            value={statementId}
            onValueChange={setStatementId}
            options={[
              { value: NONE, label: "Nenhuma" },
              ...(kept ? [{ value: kept.id, label: "Afirmação atual" }] : []),
              ...options.map((o) => ({ value: o.ref.id, label: o.text, hint: hintOf(o) })),
            ]}
          />
        </Field>
      )}
      <Field label="Localização" hint="Página, trecho ou tempo. Opcional.">
        <Input value={locator} maxLength={200} onChange={(e) => setLocator(e.target.value)} />
      </Field>
    </NodeForm>
  );
}
