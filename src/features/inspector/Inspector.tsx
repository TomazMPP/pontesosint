/** Details panel for the current selection, one component per kind of record. */
import type { ComponentType } from "react";
import { MousePointerClick } from "lucide-react";
import { useUi, type SelectionKind } from "@/app/store";
import { EmptyState } from "@/components/ui/misc";
import { AttributeDetails } from "./AttributeDetails";
import { EntityDetails } from "./EntityDetails";
import { EvidenceDetails } from "./EvidenceDetails";
import { InvestigationDetails } from "./InvestigationDetails";
import { NoteDetails } from "./NoteDetails";
import { RelationDetails } from "./RelationDetails";

const DETAILS: Record<SelectionKind, ComponentType<{ id: string }>> = {
  entity: EntityDetails,
  evidence: EvidenceDetails,
  note: NoteDetails,
  relation: RelationDetails,
  attribute: AttributeDetails,
  investigation: InvestigationDetails,
};

export function Inspector() {
  const selection = useUi((s) => s.selection);
  if (!selection)
    return (
      <EmptyState
        icon={<MousePointerClick />}
        title="Nada selecionado"
        description="Selecione uma pessoa, entidade ou evidência para ver os detalhes aqui."
        className="h-full"
      />
    );
  const Details = DETAILS[selection.kind];
  // Keyed so that open dialogs and scroll never carry over to another record.
  return <Details key={`${selection.kind}:${selection.id}`} id={selection.id} />;
}
