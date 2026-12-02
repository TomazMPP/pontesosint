/** Fields attributes, relations and accounts have in common. */
import { CREDIBILITY_LABEL, STATUS_HINT, STATUS_LABEL, STATUSES } from "@/domain/model";
import { EvidencePicker } from "@/components/domain/evidence-picker";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DATE_HINT, type DraftErrors, type StatementDraft } from "./statement";
import { useAllInvestigations } from "./useAllInvestigations";

const NONE = "none";

const statusOptions = STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }));
const credibilityOptions = [
  { value: NONE, label: "Não avaliada" },
  ...Object.entries(CREDIBILITY_LABEL).map(([value, label]) => ({ value, label })),
];

export function StatementFields({
  draft,
  onChange,
  errors,
  withEvidence,
  pending = false,
}: {
  draft: StatementDraft;
  onChange: (patch: Partial<StatementDraft>) => void;
  errors: DraftErrors;
  /** Off when editing: citations are handled where the statement is listed. */
  withEvidence: boolean;
  /** Nobody accepted the statement yet, so it cannot become a fact. */
  pending?: boolean;
}) {
  const investigations = useAllInvestigations();
  const scopes = [
    { value: NONE, label: "Base global" },
    ...investigations
      .filter((i) => !i.deleted_at || i.id === draft.investigationId)
      .map((i) => ({ value: i.id, label: i.title })),
  ];
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Status" hint={STATUS_HINT[draft.status]}>
          <Select
            value={draft.status}
            onValueChange={(status) => onChange({ status })}
            options={pending ? statusOptions.filter((o) => o.value !== "fact" || o.value === draft.status) : statusOptions}
          />
        </Field>
        <Field label="Confiança" hint="De 0 a 100. Vazio quando não avaliada." error={errors.confidence}>
          <Input
            inputMode="numeric"
            value={draft.confidence}
            onChange={(e) => onChange({ confidence: e.target.value })}
            className="tabular"
          />
        </Field>
        <Field label="Credibilidade da informação">
          <Select
            value={draft.credibility || NONE}
            onValueChange={(v) => onChange({ credibility: v === NONE ? "" : v })}
            options={credibilityOptions}
          />
        </Field>
        <Field label="Contexto">
          <Select
            value={draft.investigationId ?? NONE}
            onValueChange={(v) => onChange({ investigationId: v === NONE ? null : v })}
            options={scopes}
          />
        </Field>
        <Field label="Válido desde" hint={DATE_HINT} error={errors.validFrom}>
          <Input value={draft.validFrom} onChange={(e) => onChange({ validFrom: e.target.value })} className="tabular" />
        </Field>
        <Field label="Válido até" hint="Vazio quando ainda vale ou não se sabe." error={errors.validTo}>
          <Input value={draft.validTo} onChange={(e) => onChange({ validTo: e.target.value })} className="tabular" />
        </Field>
      </div>
      {withEvidence && (
        <Field label="Evidências que apoiam">
          <EvidencePicker value={draft.evidence} onChange={(evidence) => onChange({ evidence })} />
        </Field>
      )}
      <Field label="Justificativa" hint="Por que você registra isto assim.">
        <Textarea
          value={draft.rationale}
          onChange={(e) => onChange({ rationale: e.target.value })}
          className="min-h-16"
        />
      </Field>
    </>
  );
}
