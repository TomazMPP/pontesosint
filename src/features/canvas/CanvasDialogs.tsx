/** The one dialog or popover of the canvas that is open. */
import { retractRelation } from "@/repo/statements";
import type { CanvasData } from "@/repo/canvas";
import { userCtx } from "@/lib/db";
import { ReasonDialog } from "@/components/domain/reason-dialog";
import { NewEntityDialog } from "@/features/entities/NewEntityDialog";
import { AddDialog } from "./AddDialog";
import { BundlePopover } from "./BundlePopover";
import { canvasRoot, type CanvasCommands, type CanvasDialog } from "./commands";
import { ExpandDialog } from "./ExpandDialog";
import { ExportDialog, type ExportFormat } from "./ExportDialog";
import { LinkPopover } from "./LinkPopover";
import { NameDialog } from "./NameDialog";
import { ReportDialog } from "./ReportDialog";
import { entityNames, nodeTitle, relationSentence } from "./view";

export function CanvasDialogs({
  dialog,
  data,
  commands,
  noImage,
  onExport,
  onInsert,
  open,
}: {
  dialog: CanvasDialog;
  data: CanvasData;
  commands: CanvasCommands;
  noImage: string | null;
  onExport: (format: ExportFormat) => Promise<boolean>;
  onInsert: (reportId: string, caption: string) => Promise<void>;
  open: (dialog: CanvasDialog | null) => void;
}) {
  const onClose = () => open(null);
  switch (dialog.kind) {
    case "add":
      return (
        <AddDialog
          data={data}
          onAdd={(refs) => void commands.addRefs(refs, dialog.at)}
          onCreate={() => open({ kind: "new-entity", at: dialog.at })}
          onClose={onClose}
        />
      );
    case "new-entity":
      return (
        <NewEntityDialog
          open
          onOpenChange={(isOpen) => !isOpen && onClose()}
          investigationId={data.canvas.investigation_id}
          onCreated={(entity) => void commands.addRefs([{ kind: "entity", id: entity.id }], dialog.at)}
        />
      );
    case "text":
      return (
        <NameDialog
          title="Adicionar texto"
          label="Texto"
          confirmLabel="Adicionar"
          multiline
          finalFocus={canvasRoot}
          onSubmit={(text) => void commands.addText(text, dialog.at)}
          onClose={onClose}
        />
      );
    case "group":
      return (
        <NameDialog
          title="Agrupar"
          label="Nome do grupo"
          confirmLabel="Agrupar"
          finalFocus={canvasRoot}
          onSubmit={(name) => void commands.group(dialog.nodeIds, name)}
          onClose={onClose}
        />
      );
    case "expand": {
      const view = commands.viewOf(dialog.nodeId);
      return (
        <ExpandDialog
          title={view ? nodeTitle(view) : ""}
          neighbors={dialog.neighbors}
          onAdd={(refs) => void commands.addAround(dialog.nodeId, refs)}
          onClose={onClose}
        />
      );
    }
    case "link": {
      const from = commands.viewOf(dialog.from);
      const to = commands.viewOf(dialog.to);
      return from && to && <LinkPopover from={from} to={to} at={dialog.client} commands={commands} onClose={onClose} />;
    }
    case "bundle":
      return <BundlePopover data={data} relationIds={dialog.relationIds} at={dialog.client} onClose={onClose} />;
    case "retract": {
      const relation = data.relations.find((r) => r.id === dialog.relationId);
      return (
        <ReasonDialog
          open
          onOpenChange={(isOpen) => !isOpen && onClose()}
          title="Retratar relação"
          description={relation && relationSentence(relation, entityNames(data))}
          onConfirm={(reason) => retractRelation(userCtx(), dialog.relationId, reason)}
        />
      );
    }
    case "export":
      return <ExportDialog noImage={noImage} onExport={onExport} onClose={onClose} />;
    case "report":
      return (
        <ReportDialog
          investigationId={data.canvas.investigation_id}
          canvasName={data.canvas.name}
          noImage={noImage}
          onInsert={onInsert}
          onClose={onClose}
        />
      );
  }
}
