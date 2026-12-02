/** What is known about the entity in order of date, and apart from it what has no date. */
import { Link } from "react-router";
import { CalendarRange, FileText, Plus } from "lucide-react";
import { evidenceHref } from "@/app/links";
import { EVIDENCE_KIND_LABEL } from "@/domain/model";
import { Button } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { useProfile } from "./context";
import { formatPartial } from "./dates";
import { textLink } from "./parts";
import { StatementRow } from "./StatementRow";
import { moveBetweenStatements } from "./StatementSection";
import { groupByYear, type Timeline, type TimelineEntry } from "./timeline";
import { useCitations, type Citations } from "./useCitations";

const EVENT_LABEL = { published: "Publicação", collected: "Coleta" };

function Entry({ entry, citations }: { entry: TimelineEntry; citations: Citations }) {
  return (
    <li className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
      <span className="tabular pt-2.5 text-xs text-muted-foreground">{formatPartial(entry.date)}</span>
      {entry.kind === "statement" ? (
        <StatementRow statement={entry.statement} citations={citations.get(entry.statement.row.id) ?? []} />
      ) : (
        <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-border/60 py-1 text-sm">
          <FileText className="size-3.5 shrink-0 text-faint-foreground" aria-hidden />
          <span className="text-muted-foreground">{EVENT_LABEL[entry.event]}</span>
          <Link to={evidenceHref(entry.evidence.id)} className={cn(textLink, "min-w-0 break-words")}>
            {entry.evidence.title}
          </Link>
          <span className="text-xs text-faint-foreground">{EVIDENCE_KIND_LABEL[entry.evidence.kind]}</span>
        </div>
      )}
    </li>
  );
}

export function TimelineTab({ timeline: { dated, undated } }: { timeline: Timeline }) {
  const { readOnly, open } = useProfile();
  const citations = useCitations([
    ...dated.flatMap((e) => (e.kind === "statement" ? [e.statement] : [])),
    ...undated,
  ]);
  if (dated.length === 0 && undated.length === 0) {
    return (
      <EmptyState
        icon={<CalendarRange />}
        title="Linha do tempo vazia"
        description="Atributos e relações com validade, e as datas das evidências, aparecem aqui em ordem."
        action={
          !readOnly && (
            <Button onClick={() => open({ kind: "attribute" })}>
              <Plus /> Adicionar atributo
            </Button>
          )
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-6" onKeyDown={moveBetweenStatements}>
      {dated.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nada tem data ainda. Preencha a validade de um atributo ou de uma relação para vê-lo aqui.
        </p>
      )}
      {groupByYear(dated).map(({ year, entries }) => (
        <section key={year} className="min-w-0">
          <SectionHeader title={<span className="tabular">{year}</span>} count={entries.length} />
          <ol>
            {entries.map((e) => (
              <Entry key={e.key} entry={e} citations={citations} />
            ))}
          </ol>
        </section>
      ))}
      {undated.length > 0 && (
        <section className="min-w-0">
          <SectionHeader title="Sem data" count={undated.length} />
          <ul>
            {undated.map((s) => (
              <li key={s.row.id}>
                <StatementRow statement={s} citations={citations.get(s.row.id) ?? []} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
