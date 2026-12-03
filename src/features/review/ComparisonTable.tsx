/** Two records side by side. Equal values share a row and carry an equals mark. */
import { Link } from "react-router";
import { Equal } from "lucide-react";
import { evidenceHref } from "@/app/links";
import { EntityChip } from "@/components/domain/entity-chip";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { entityName } from "@/domain/model";
import { textLink } from "@/features/entities/profile/parts";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import type { PairView } from "@/repo/matches";
import { compareSections, type Provenance, type Side } from "./align";

const cell = "border-b border-border/60 px-2 py-1.5 text-left align-top font-normal last:pr-6";

function ProvenanceLine({ from }: { from: Provenance }) {
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
      <StatusBadge status={from.status} />
      <ConfidenceMeter value={from.confidence} />
      <OriginBadge origin={from.origin} />
      <ReviewBadge state={from.reviewState} />
      <time className="tabular" dateTime={from.date} title={formatDateTime(from.date)}>
        {formatDate(from.date)}
      </time>
      {from.evidenceId ? (
        <Link to={evidenceHref(from.evidenceId)} className={textLink}>
          Fonte
        </Link>
      ) : (
        <span className="text-faint-foreground">Sem fonte</span>
      )}
    </div>
  );
}

function SideCell({ side }: { side: Side | null }) {
  if (!side) return <span className="text-faint-foreground">—</span>;
  return (
    <>
      {side.entity ? (
        <EntityChip {...side.entity} label={side.text} className={cn("-ml-1", side.code && "font-mono text-xs")} />
      ) : side.evidenceId ? (
        <Link to={evidenceHref(side.evidenceId)} className={cn(textLink, "break-words")}>
          {side.text}
        </Link>
      ) : (
        <span className={cn("selectable break-words", side.code && "font-mono text-xs")}>{side.text}</span>
      )}
      {side.from && <ProvenanceLine from={side.from} />}
    </>
  );
}

export function ComparisonTable({ pair }: { pair: PairView }) {
  return (
    <table aria-label="Comparação" className="w-full table-fixed border-separate border-spacing-0 text-sm">
      <colgroup>
        <col className="w-[26%]" />
        <col />
        <col />
      </colgroup>
      <thead>
        <tr>
          <td className="sticky top-0 z-10 border-b border-border bg-background pl-6" />
          {[pair.a.entity, pair.b.entity].map((e) => (
            <th
              key={e.id}
              scope="col"
              className="sticky top-0 z-10 border-b border-border bg-background px-2 py-1.5 text-left font-medium last:pr-6"
            >
              <EntityChip id={e.id} type={e.type} label={entityName(e)} className="-ml-1" />
            </th>
          ))}
        </tr>
      </thead>
      {compareSections(pair.a, pair.b).map((section) => (
        <tbody key={section.title}>
          <tr>
            <th scope="rowgroup" colSpan={3} className="px-6 pt-4 pb-1 text-left text-xs font-semibold">
              {section.title}
            </th>
          </tr>
          {section.rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className={cn(cell, "pl-6 text-xs break-words text-muted-foreground")}>
                <span className="flex items-start gap-1.5">
                  <span className="min-w-0 break-words">{row.label}</span>
                  {row.equal && (
                    <>
                      <Equal className="mt-0.5 size-3 shrink-0 text-foreground" aria-hidden />
                      <span className="sr-only">valores iguais</span>
                    </>
                  )}
                </span>
              </th>
              <td className={cell}>
                <SideCell side={row.a} />
              </td>
              <td className={cell}>
                <SideCell side={row.b} />
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
