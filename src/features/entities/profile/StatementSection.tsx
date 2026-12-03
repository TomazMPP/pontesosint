/** A titled list of statements. The retracted and the rejected ones stay behind a toggle. */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/misc";
import { StatementRow } from "./StatementRow";
import { isLive, type Statement } from "./statement";
import { useCitations } from "./useCitations";

/** Arrow keys go from one statement to the next. */
export function moveBetweenStatements(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const current = (e.target as HTMLElement).closest<HTMLElement>("[data-statement-toggle]");
  if (!current) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-statement-toggle]")];
  const next = all[all.indexOf(current) + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

export interface RowExtra {
  label?: string;
  /** Name of the other end of a relation, when the label already says what tells it apart. */
  value?: string;
  detail?: ReactNode;
}

export function StatementSection({
  title,
  statements,
  limit,
  actions,
  empty,
  extra,
}: {
  title: string;
  /** Retracted and rejected ones included. */
  statements: Statement[];
  /** Shows only the first ones. */
  limit?: number;
  actions?: ReactNode;
  /** What the section keeps, shown when it has nothing. */
  empty: string;
  extra?: (s: Statement) => RowExtra;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const citations = useCitations(statements);
  const live = statements.filter(isLive);
  const archived = statements.filter((s) => !isLive(s));
  const archivedLabel = [
    archived.some((s) => s.row.retracted_at) && "retratados",
    archived.some((s) => !s.row.retracted_at) && "rejeitados",
  ]
    .filter(Boolean)
    .join(" e ");
  const shown = [...live.slice(0, limit), ...(showArchived ? archived : [])];
  return (
    <section className="min-w-0">
      <SectionHeader
        title={title}
        count={live.length}
        actions={
          <>
            {archived.length > 0 && (
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={showArchived}
                className={showArchived ? "bg-accent text-foreground" : undefined}
                onClick={() => setShowArchived(!showArchived)}
              >
                <span className="first-letter:uppercase">{archivedLabel}</span>
                <span className="tabular">{archived.length}</span>
              </Button>
            )}
            {actions}
          </>
        }
      />
      {shown.length > 0 ? (
        <ul onKeyDown={moveBetweenStatements}>
          {shown.map((s) => (
            <li key={s.row.id}>
              <StatementRow statement={s} citations={citations.get(s.row.id) ?? []} {...extra?.(s)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
