/** What the nodes of an open report share. */
import { createContext, useContext } from "react";
import type { ReportPreview } from "@/repo/report-resolve";
import type { OwnNodeName } from "./nodes";

export type DialogKind = Exclude<OwnNodeName, "suggestion">;

/** `attrs` is what the dialog starts from; `apply` receives what the person chose. */
export interface DialogRequest {
  kind: DialogKind;
  attrs: Record<string, unknown> | null;
  apply: (attrs: Record<string, unknown>) => void;
}

export interface ReportView {
  investigationId: string;
  /** Values from the database. Undefined while they load. */
  preview: ReportPreview | undefined;
  openDialog: (request: DialogRequest) => void;
}

export const ReportViewContext = createContext<ReportView | null>(null);

export function useReportView(): ReportView {
  const view = useContext(ReportViewContext);
  if (!view) throw new Error("ReportViewContext is missing");
  return view;
}
