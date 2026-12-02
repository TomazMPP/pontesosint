/** Exporting a report from a menu. */
import { useAction } from "@/app/query";
import { DropdownMenuItem } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { userCtx } from "@/lib/db";
import type { ReportFormat } from "@/repo/reports";
import { exportReport } from "./export";

export const FORMAT_LABEL: Record<ReportFormat, string> = { md: "Markdown", html: "HTML", pdf: "PDF" };
const FORMATS: ReportFormat[] = ["md", "html", "pdf"];

export function useExport(reportId: string) {
  return useAction(
    async ({ version, format }: { version: number; format: ReportFormat }) => {
      const done = await exportReport(userCtx(), reportId, version, format);
      if (done) toast.show("Relatório exportado");
    },
    { error: "Não foi possível exportar" },
  );
}

interface Props {
  disabled?: boolean;
  onExport: (format: ReportFormat) => void;
}

export function ExportItems({ disabled, onExport }: Props) {
  return FORMATS.map((format) => (
    <DropdownMenuItem key={format} disabled={disabled} onClick={() => onExport(format)}>
      {FORMAT_LABEL[format]}
    </DropdownMenuItem>
  ));
}
