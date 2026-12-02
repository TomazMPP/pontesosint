/** The form of each node. The attributes come from the editor's schema, checked when the report was read. */
import type { ComponentType } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useReportView, type DialogKind, type DialogRequest } from "../editor/context";
import { CitationForm } from "./CitationForm";
import { EntityCardForm } from "./EntityCardForm";
import { EvidenceTableForm } from "./EvidenceTableForm";
import { GraphImageForm } from "./GraphImageForm";
import { JudgmentForm } from "./JudgmentForm";
import type { NodeFormProps } from "./NodeForm";
import { TimelineForm } from "./TimelineForm";

const FORMS = {
  citation: CitationForm,
  entityCard: EntityCardForm,
  timeline: TimelineForm,
  evidenceTable: EvidenceTableForm,
  graphImage: GraphImageForm,
  keyJudgment: JudgmentForm,
} as unknown as Record<DialogKind, ComponentType<NodeFormProps<Record<string, unknown>>>>;

interface Props {
  /** Stays set while the dialog closes, so its content does not vanish first. */
  request: DialogRequest | null;
  open: boolean;
  onClose: () => void;
  /** Where the keyboard goes when the dialog closes. */
  returnFocus: () => HTMLElement;
}

export function NodeDialog({ request, open, onClose, returnFocus }: Props) {
  const { investigationId } = useReportView();
  const Form = request && FORMS[request.kind];
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent finalFocus={returnFocus}>
        {Form && (
          <Form
            attrs={request.attrs}
            investigationId={investigationId}
            onSubmit={(attrs) => {
              request.apply(attrs);
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
