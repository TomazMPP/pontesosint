/** One attribute or relation: every mark of a statement in a row, citations and reasons when expanded. */
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { evidenceHref, investigationHref } from "@/app/links";
import { actorLabel, CREDIBILITY_LABEL, STATUS_HINT, STATUS_LABEL } from "@/domain/model";
import type { CitationView } from "@/repo/evidence";
import { EntityChip } from "@/components/domain/entity-chip";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { Badge, SectionHeader } from "@/components/ui/misc";
import { CitationList } from "@/features/evidence/CitationList";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { useProfile } from "./context";
import { formatPeriod } from "./dates";
import { DataRow, textLink } from "./parts";
import { StatementMenu } from "./StatementMenu";
import {
  attributeText,
  countStances,
  otherName,
  rationaleOf,
  statementLabel,
  statementText,
  withRationale,
  type Statement,
} from "./statement";

const CODE_PROPS = new Set(["username", "platform_id", "avatar_hash", "website"]);

function Source({ citations }: { citations: CitationView[] }) {
  const first = citations.find((c) => c.stance === "supports") ?? citations[0];
  if (!first) return <span className="text-faint-foreground">Sem evidência</span>;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Link to={evidenceHref(first.evidence_id)} title={first.evidence_title} className={cn(textLink, "truncate")}>
        {first.evidence_title}
      </Link>
      {first.source_reliability && <span className="shrink-0 text-faint-foreground">({first.source_reliability})</span>}
      {citations.length > 1 && <span className="tabular shrink-0 text-faint-foreground">+{citations.length - 1}</span>}
    </span>
  );
}

function Stances({ citations }: { citations: CitationView[] }) {
  const { supports, contradicts } = countStances(citations);
  return (
    <span className="tabular flex items-center gap-2">
      <span className={cn(supports === 0 && "text-faint-foreground")}>
        +{supports}
        <span className="sr-only">{supports === 1 ? " evidência a favor" : " evidências a favor"}</span>
      </span>
      <span className={cn(contradicts === 0 && "text-faint-foreground")}>
        −{contradicts}
        <span className="sr-only">{contradicts === 1 ? " evidência contra" : " evidências contra"}</span>
      </span>
    </span>
  );
}

function Value({ statement: s, name }: { statement: Statement; name?: string }) {
  if (s.kind === "relation") {
    return <EntityChip id={s.row.other_id} type={s.row.other_type} label={name ?? otherName(s.row)} className="-ml-1" />;
  }
  return (
    <span
      className={cn(
        "selectable min-w-0 break-words",
        CODE_PROPS.has(s.row.prop) && "font-mono text-xs",
        s.row.rank === "deprecated" && "text-muted-foreground",
      )}
    >
      {attributeText(s.row)}
    </span>
  );
}

function Scope({ id }: { id: string | null }) {
  const { investigations } = useProfile();
  if (!id) return <span className="truncate text-faint-foreground">Base global</span>;
  const title = investigations.find((i) => i.id === id)?.title ?? "Investigação";
  return (
    <Link to={investigationHref(id)} title={title} className={cn(textLink, "block truncate")}>
      {title}
    </Link>
  );
}

function Details({ statement: s }: { statement: Statement }) {
  const { readOnly } = useProfile();
  const { row } = s;
  const rationale = rationaleOf(row.qualifiers);
  const qualifiers = Object.entries(withRationale(row.qualifiers, ""));
  return (
    <div className="flex flex-col gap-3 pt-1 pb-3 pl-5">
      <dl className="grid gap-x-6 @xl:grid-cols-2">
        <DataRow label="Status">
          {STATUS_LABEL[row.status]} <span className="text-faint-foreground">{STATUS_HINT[row.status]}</span>
        </DataRow>
        <DataRow label="Credibilidade">{row.credibility ? CREDIBILITY_LABEL[row.credibility] : "Não avaliada"}</DataRow>
        <DataRow label="Validade">{formatPeriod(row.valid_from, row.valid_to) || "Sem data"}</DataRow>
        <DataRow label="Contexto">
          <Scope id={row.investigation_id} />
        </DataRow>
        <DataRow label="Origem">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {row.origin === "user" ? "Você" : <OriginBadge origin={row.origin} />}
            {row.origin_ref && <span className="font-mono text-xs break-all">{row.origin_ref}</span>}
          </span>
        </DataRow>
        <DataRow label="Criada">{formatDateTime(row.created_at)}</DataRow>
        {row.updated_at !== row.created_at && (
          <DataRow label="Alterada">
            {formatDateTime(row.updated_at)} por {actorLabel(row.updated_by)}
          </DataRow>
        )}
        {s.kind === "relation" && s.row.label && <DataRow label="Rótulo">{s.row.label}</DataRow>}
        {qualifiers.map(([key, value]) => (
          <DataRow key={key} label={key}>
            {typeof value === "string" ? value : JSON.stringify(value)}
          </DataRow>
        ))}
        {row.retracted_at && (
          <DataRow label="Retratada">
            {formatDateTime(row.retracted_at)}: {row.retraction_reason}
          </DataRow>
        )}
      </dl>
      <section>
        <h4 className="text-xs text-muted-foreground">Justificativa</h4>
        <p
          className={cn(
            "selectable mt-0.5 text-sm break-words whitespace-pre-wrap",
            !rationale && "text-faint-foreground",
          )}
        >
          {rationale || "Não informada"}
        </p>
      </section>
      <section>
        <SectionHeader title="Evidências" />
        <CitationList targetType={s.kind} targetId={row.id} readOnly={readOnly} />
      </section>
    </div>
  );
}

export function StatementRow({
  statement: s,
  citations,
  label,
  value,
  detail,
}: {
  statement: Statement;
  citations: CitationView[];
  /** Replaces the property or relation name, when the list already says it. */
  label?: string;
  /** Replaces the name of the other end, when `label` already says its platform. */
  value?: string;
  /** Second line under the value. */
  detail?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const panel = useId();
  const { row } = s;
  const period = formatPeriod(row.valid_from, row.valid_to);
  return (
    <div className="@container border-b border-border/60">
      <div
        className={cn(
          "grid min-h-9 grid-cols-[minmax(0,1fr)_1.5rem] items-center gap-x-3 gap-y-1 py-1",
          "@xl:grid-cols-[10rem_minmax(0,1fr)_1.5rem]",
          "@5xl:grid-cols-[10rem_minmax(0,1fr)_11rem_4.25rem_3.25rem_9rem_7rem_1.5rem]",
          row.retracted_at && "opacity-70",
        )}
      >
        <button
          type="button"
          data-statement-toggle
          aria-expanded={expanded}
          aria-controls={panel}
          aria-label={`${statementText(s)}. ${STATUS_LABEL[row.status]}`}
          onClick={() => setExpanded(!expanded)}
          className="flex h-7 min-w-0 items-center gap-1.5 rounded-sm text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-faint-foreground transition-[rotate] duration-(--dur-2)",
              expanded && "rotate-90",
            )}
          />
          <StatusBadge status={row.status} compact />
          <span className="truncate">{label ?? statementLabel(s)}</span>
        </button>
        <div className="col-span-2 min-w-0 pl-5 @xl:col-span-1 @xl:pl-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <Value statement={s} name={value} />
            {period && <span className="tabular text-xs text-faint-foreground">{period}</span>}
            <ReviewBadge state={row.review_state} />
            {row.retracted_at && <Badge variant="outline">Retratado</Badge>}
          </div>
          {detail}
        </div>
        <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 pl-5 text-xs text-muted-foreground @xl:col-start-2 @xl:col-end-4 @xl:pl-0 @5xl:contents">
          <span className="flex max-w-full min-w-0 @5xl:text-xs">
            <Source citations={citations} />
          </span>
          <ConfidenceMeter value={row.confidence} />
          <Stances citations={citations} />
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            {row.origin === "user" ? <span>Você</span> : <OriginBadge origin={row.origin} />}
            <span className="tabular text-faint-foreground">{formatDate(row.created_at)}</span>
          </span>
          <span className="flex max-w-full min-w-0">
            <Scope id={row.investigation_id} />
          </span>
        </div>
        <div className="col-start-2 row-start-1 @xl:col-start-3 @5xl:col-start-8">
          <StatementMenu statement={s} />
        </div>
      </div>
      <div id={panel}>{expanded && <Details statement={s} />}</div>
    </div>
  );
}
