import { TriangleAlert } from "lucide-react";
import { ConfidenceMeter, OriginBadge, StatusBadge } from "@/components/domain/status";
import { CitationList } from "@/features/evidence/CitationList";
import { formatDateTime, formatRelative } from "@/lib/utils";
import type { PendingItem } from "@/repo/review";
import { citationText, refWarnings, sentence } from "./pending";

/** What is proposed, on what grounds. Every text here may come from outside, so it is plain text. */
export function ProposalCell({ item, open, unsaved }: { item: PendingItem; open: boolean; unsaved: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 py-2">
      <p className="text-sm break-words text-muted-foreground">
        {sentence(item).map((part, i) =>
          part.data ? (
            <span key={i} className="selectable font-medium text-foreground">
              {part.text}
            </span>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        )}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        {item.status && <StatusBadge status={item.status} />}
        {(item.status || item.confidence != null) && <ConfidenceMeter value={item.confidence} />}
        <OriginBadge origin={item.origin} />
        <span className="tabular">{citationText(item)}</span>
        {unsaved && <span className="text-warning">Rascunho não salvo</span>}
        <time className="tabular" dateTime={item.createdAt} title={formatDateTime(item.createdAt)}>
          {formatRelative(item.createdAt)}
        </time>
      </div>
      {refWarnings(item).map((warning) => (
        <p key={warning} className="flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" />
          <span className="min-w-0 break-words">{warning}</span>
        </p>
      ))}
      {item.rationale && (
        <p className="selectable line-clamp-3 text-xs break-words whitespace-pre-wrap text-muted-foreground group-aria-selected:line-clamp-none">
          {item.rationale}
        </p>
      )}
      {open && item.citations > 0 && <CitationList targetType={item.kind} targetId={item.id} readOnly />}
    </div>
  );
}
