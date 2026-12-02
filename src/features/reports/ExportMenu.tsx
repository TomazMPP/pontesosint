import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import type { ReportFormat } from "@/repo/reports";
import { ExportItems } from "./ExportItems";

interface Props {
  pending: boolean;
  onExport: (format: ReportFormat) => void;
  /** What stops the export. */
  blocked?: { reason: string; onShow: () => void };
  /** Where the keyboard goes when the menu closes. */
  returnFocus?: () => HTMLElement;
}

export function ExportMenu({ pending, onExport, blocked, returnFocus }: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button disabled={pending} />}>
        <Download /> Exportar
      </DropdownMenuTrigger>
      <DropdownMenuContent finalFocus={returnFocus} className="max-w-64">
        {blocked && (
          <>
            <p className="px-2 py-1.5 text-xs text-muted-foreground">{blocked.reason}</p>
            <DropdownMenuItem onClick={blocked.onShow}>Ir ao primeiro problema</DropdownMenuItem>
          </>
        )}
        <ExportItems disabled={blocked !== undefined} onExport={onExport} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
