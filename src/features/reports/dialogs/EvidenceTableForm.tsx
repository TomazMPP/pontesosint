import { useState } from "react";
import { EvidencePicker, type PickedEvidence } from "@/components/domain/evidence-picker";
import { Field } from "@/components/ui/input";
import {
  EVIDENCE_COLUMN_LABEL,
  EVIDENCE_COLUMNS,
  type EvidenceColumn,
  type EvidenceTableNode,
} from "@/domain/report/doc";
import { useReportView } from "../editor/context";
import { CheckRow, NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = EvidenceTableNode["attrs"];
const START: EvidenceColumn[] = ["ref", "title", "source", "collected_at", "sha256"];
const MAX_ROWS = 1000;

/** The evidence of a node, with the titles the report already read. */
export function usePicked(ids: string[] | undefined) {
  const { preview } = useReportView();
  return useState<PickedEvidence[]>(() =>
    (ids ?? []).map((id) => ({ id, title: preview?.data.evidence.get(id)?.title ?? "Evidência" })),
  );
}

export function EvidenceTableForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const [rows, setRows] = usePicked(attrs?.evidenceIds);
  const [chosen, setChosen] = useState<readonly EvidenceColumn[]>(attrs?.columns ?? START);
  const columns = EVIDENCE_COLUMNS.filter((c) => chosen.includes(c));

  return (
    <NodeForm
      title="Tabela de evidências"
      description="Lista evidências com os dados de cada coleta."
      editing={attrs !== null}
      valid={rows.length > 0 && rows.length <= MAX_ROWS && columns.length > 0}
      onSubmit={() => onSubmit({ evidenceIds: rows.map((r) => r.id), columns })}
    >
      <Field label="Evidências">
        <EvidencePicker value={rows} onChange={setRows} investigationId={investigationId} />
      </Field>
      <fieldset className="grid grid-cols-2">
        <legend className="pb-1 text-xs font-medium text-muted-foreground">Colunas</legend>
        {EVIDENCE_COLUMNS.map((column) => (
          <CheckRow
            key={column}
            checked={chosen.includes(column)}
            onChange={(on) => setChosen(on ? [...chosen, column] : chosen.filter((c) => c !== column))}
          >
            {EVIDENCE_COLUMN_LABEL[column]}
          </CheckRow>
        ))}
      </fieldset>
    </NodeForm>
  );
}
