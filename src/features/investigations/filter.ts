import { normalizeText } from "@/domain/normalize";
import { INVESTIGATION_STATUS_LABEL, type Investigation, type InvestigationStatus } from "@/domain/model";

/** Statuses offered as the workspace in the sidebar. */
export const isOpen = (status: InvestigationStatus) => status === "active" || status === "paused";

export type InvestigationView = "open" | InvestigationStatus | "deleted";

const VIEWS: InvestigationView[] = ["open", "active", "paused", "closed", "archived", "deleted"];

function viewLabel(view: InvestigationView): string {
  if (view === "open") return "Ativas e pausadas";
  return view === "deleted" ? "Excluídas" : `${INVESTIGATION_STATUS_LABEL[view]}s`;
}

function inView(i: Investigation, view: InvestigationView): boolean {
  if (view === "deleted") return i.deleted_at != null;
  if (i.deleted_at != null) return false;
  return view === "open" ? isOpen(i.status) : i.status === view;
}

/** The views, each with how many investigations it holds. */
export function viewOptions(rows: readonly Investigation[]) {
  return VIEWS.map((value) => ({
    value,
    label: viewLabel(value),
    hint: String(rows.filter((i) => inView(i, value)).length),
  }));
}

export function filterInvestigations<T extends Investigation>(rows: T[], view: InvestigationView, text: string): T[] {
  const q = normalizeText(text);
  return rows.filter(
    (i) => inView(i, view) && (!q || [i.title, i.purpose, i.summary].some((v) => normalizeText(v ?? "").includes(q))),
  );
}
