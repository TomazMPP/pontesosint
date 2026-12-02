/** Export of the canvas. Nothing leaves before the person chooses where to save. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/misc";
import { SegmentedList, SegmentedTab, Tabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { canvasRoot } from "./commands";
import type { ImageFormat } from "./export-image";

export type ExportFormat = ImageFormat | "json";

const FORMATS: { value: ExportFormat; label: string; hint: string }[] = [
  { value: "png", label: "PNG", hint: "Imagem do canvas inteiro. Formato recomendado para compartilhar ou imprimir." },
  { value: "svg", label: "SVG", hint: "Usa HTML dentro do SVG. Abre bem em navegadores; outros programas podem falhar." },
  { value: "json", label: "JSON", hint: "Nós, posições e relações, com os ids da base." },
];

export function ExportDialog({
  noImage,
  onExport,
  onClose,
}: {
  /** Why there can be no picture now. */
  noImage: string | null;
  /** False when the person closes the window that asks where to save. */
  onExport: (format: ExportFormat) => Promise<boolean>;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>(noImage ? "json" : "png");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const blocked = format === "json" ? null : noImage;

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (await onExport(format)) {
        toast.show("Canvas exportado");
        onClose();
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" finalFocus={canvasRoot}>
        <DialogHeader>
          <DialogTitle>Exportar canvas</DialogTitle>
          <DialogDescription>
            O arquivo contém dados pessoais da investigação. Ele é salvo só onde você escolher.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-start gap-3">
          <Tabs
            value={format}
            onValueChange={(v) => {
              setFormat(v as ExportFormat);
              setProblem(null);
            }}
          >
            <SegmentedList aria-label="Formato">
              {FORMATS.map((f) => (
                <SegmentedTab key={f.value} value={f.value}>
                  {f.label}
                </SegmentedTab>
              ))}
            </SegmentedList>
          </Tabs>
          <p className="text-sm text-muted-foreground">{FORMATS.find((f) => f.value === format)?.hint}</p>
          <p role="status" className="text-sm empty:hidden">
            {blocked ?? problem}
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />}>Cancelar</DialogClose>
          <Button variant="default" disabled={busy || blocked !== null} onClick={() => void submit()}>
            {busy && <Spinner />}
            Exportar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
