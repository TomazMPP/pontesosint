/** What the validator found. A click goes to the place in the text. */
import { CircleX, TriangleAlert } from "lucide-react";
import { SectionHeader, Spinner } from "@/components/ui/misc";
import { SECTION_LABEL } from "@/domain/report/doc";
import { cn } from "@/lib/utils";
import { blockers, type ReportIssue } from "@/repo/report-validate";
import type { LiveReport } from "../editor/useDraft";

export function issueSummary(issues: ReportIssue[]): string {
  const blocks = blockers(issues).length;
  const warnings = issues.length - blocks;
  if (issues.length === 0) return "Nenhum problema encontrado.";
  return [
    blocks > 0 && (blocks === 1 ? "1 problema bloqueia" : `${blocks} problemas bloqueiam`),
    warnings > 0 && (warnings === 1 ? "1 aviso" : `${warnings} avisos`),
  ]
    .filter(Boolean)
    .join(", ");
}

const LEVELS = [
  { level: "block", title: "Bloqueia", icon: CircleX, color: "text-destructive" },
  { level: "warning", title: "Aviso", icon: TriangleAlert, color: "text-warning" },
] as const;

interface Props {
  live: LiveReport;
  /** `index` is the place of the issue in the validator's list. */
  onGo: (issue: ReportIssue, index: number) => void;
}

export function IssuePanel({ live: { issues, error }, onGo }: Props) {
  if (error) {
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        Não foi possível verificar o relatório. {error instanceof Error ? error.message : String(error)}
      </p>
    );
  }
  if (!issues) return <Spinner className="m-4" />;
  return (
    <div className="flex flex-col gap-4 p-4">
      <p role="status" className="text-sm text-muted-foreground">
        {issueSummary(issues)}
      </p>
      {LEVELS.map(({ level, title, icon: Icon, color }) => {
        const found = issues.map((issue, index) => ({ issue, index })).filter((f) => f.issue.level === level);
        if (found.length === 0) return null;
        return (
          <section key={level}>
            <SectionHeader title={title} count={found.length} />
            <ul className="flex flex-col py-1">
              {found.map(({ issue, index }) => (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => onGo(issue, index)}
                    className="flex w-full items-start gap-2 rounded-sm px-1 py-1.5 text-left outline-none hover:bg-accent focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
                  >
                    <Icon className={cn("mt-0.5 size-3.5 shrink-0", color)} aria-hidden />
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm [overflow-wrap:anywhere]">{issue.message}</span>
                      {issue.section && (
                        <span className="text-xs text-muted-foreground">{SECTION_LABEL[issue.section]}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
