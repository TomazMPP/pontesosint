import { useState } from "react";
import { EvidencePicker } from "@/components/domain/evidence-picker";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  CONFIDENCE_LABEL,
  CONFIDENCES,
  LIKELIHOOD,
  LIKELIHOODS,
  type Confidence,
  type KeyJudgmentNode,
  type Likelihood,
} from "@/domain/report/doc";
import { usePicked } from "./EvidenceTableForm";
import { NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = KeyJudgmentNode["attrs"];
const MAX_BASIS = 200;

export function JudgmentForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const [likelihood, setLikelihood] = useState<Likelihood | null>(attrs?.likelihood ?? null);
  const [confidence, setConfidence] = useState<Confidence | null>(attrs?.confidence ?? null);
  const [basis, setBasis] = usePicked(attrs?.basis);

  return (
    <NodeForm
      title="Julgamento-chave"
      description="Uma conclusão com a probabilidade, a confiança e as evidências que a sustentam. O texto é escrito no relatório."
      editing={attrs !== null}
      valid={likelihood !== null && confidence !== null && basis.length > 0 && basis.length <= MAX_BASIS}
      onSubmit={() =>
        likelihood && confidence && onSubmit({ likelihood, confidence, basis: basis.map((e) => e.id) })
      }
    >
      <Field label="Probabilidade" htmlFor="judgment-likelihood">
        <Select
          id="judgment-likelihood"
          value={likelihood}
          onValueChange={setLikelihood}
          options={LIKELIHOODS.map((value) => ({
            value,
            label: LIKELIHOOD[value].term,
            hint: LIKELIHOOD[value].range,
          }))}
        />
      </Field>
      <Field label="Confiança" htmlFor="judgment-confidence" hint="Na base do julgamento, não na conclusão.">
        <Select
          id="judgment-confidence"
          value={confidence}
          onValueChange={setConfidence}
          options={CONFIDENCES.map((value) => ({ value, label: CONFIDENCE_LABEL[value] }))}
        />
      </Field>
      <Field label="Base" hint="Pelo menos uma evidência.">
        <EvidencePicker value={basis} onChange={setBasis} investigationId={investigationId} />
      </Field>
    </NodeForm>
  );
}
