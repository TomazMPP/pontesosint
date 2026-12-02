/** The descriptive fields of a new evidence, shared by the three ways to add one. */
import { EntityMultiPicker } from "@/components/domain/entity-picker";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { EVIDENCE_KIND_LABEL, EVIDENCE_KINDS } from "@/domain/model";
import { useInvestigations } from "@/features/investigations/scope";
import type { EvidenceDraft } from "./draft";
import { urlError } from "./view";

const NO_INVESTIGATION = "none";

export const KIND_OPTIONS = EVIDENCE_KINDS.map((value) => ({ value, label: EVIDENCE_KIND_LABEL[value] }));

export function EvidenceFields({
  draft,
  onChange,
  urlRequired,
}: {
  draft: EvidenceDraft;
  onChange: (patch: Partial<EvidenceDraft>) => void;
  urlRequired?: boolean;
}) {
  const { data: investigations = [] } = useInvestigations();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Título" className="sm:col-span-2">
        <Input
          value={draft.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="Como você quer achar isto depois"
        />
      </Field>
      <Field label="Tipo">
        <Select value={draft.kind} onValueChange={(kind) => onChange({ kind })} options={KIND_OPTIONS} />
      </Field>
      <Field label="Publicado em" hint="Quando a fonte publicou, se souber">
        <Input type="date" value={draft.publishedAt} onChange={(e) => onChange({ publishedAt: e.target.value })} />
      </Field>
      <Field label={urlRequired ? "URL" : "URL de origem"} error={urlError(draft.url)} className="sm:col-span-2">
        <Input
          inputMode="url"
          value={draft.url}
          onChange={(e) => onChange({ url: e.target.value })}
          placeholder="https://"
          className="font-mono"
        />
      </Field>
      <Field label="Ferramenta" hint="O que coletou ou gerou o conteúdo">
        <Input value={draft.tool} onChange={(e) => onChange({ tool: e.target.value })} />
      </Field>
      <Field label="Investigação">
        <Select
          value={draft.investigationId ?? NO_INVESTIGATION}
          onValueChange={(v) => onChange({ investigationId: v === NO_INVESTIGATION ? null : v })}
          options={[
            { value: NO_INVESTIGATION, label: "Nenhuma" },
            ...investigations.map((i) => ({ value: i.id, label: i.title })),
          ]}
        />
      </Field>
      <Field label="Entidades ligadas" className="sm:col-span-2">
        <EntityMultiPicker value={draft.entities} onChange={(entities) => onChange({ entities })} />
      </Field>
      <Field label="Notas" className="sm:col-span-2">
        <Textarea
          value={draft.description}
          onChange={(e) => onChange({ description: e.target.value })}
          className="min-h-14"
          placeholder="Contexto da coleta"
        />
      </Field>
    </div>
  );
}
