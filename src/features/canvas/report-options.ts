/** The drafts a picture of the canvas can go to, as choices of a select. */
import type { SelectOption } from "@/components/ui/select";
import { formatDateTime } from "@/lib/utils";
import type { ReportSummary } from "@/repo/reports";

/**
 * New reports of one investigation all start with the same title, and the
 * select shows only the label. Equal titles also say when each draft was last
 * changed, so the person sees which one gets the picture.
 */
export function draftOptions(drafts: readonly Pick<ReportSummary, "id" | "title" | "updated_at">[]): SelectOption[] {
  const count = new Map<string, number>();
  for (const d of drafts) count.set(d.title, (count.get(d.title) ?? 0) + 1);
  return drafts.map((d) => ({
    value: d.id,
    label: (count.get(d.title) ?? 0) > 1 ? `${d.title} · alterado em ${formatDateTime(d.updated_at)}` : d.title,
  }));
}
