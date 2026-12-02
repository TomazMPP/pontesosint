/**
 * Search results grouped by kind, as one list for the keyboard: arrows, Home,
 * End and PageUp/PageDown cross the groups, Enter opens, and ↑ on the first
 * result goes back to the field. The focused result shows in the inspector.
 */
import { useState, type KeyboardEvent, type RefObject } from "react";
import { useNavigate } from "react-router";
import { hitHref } from "@/app/links";
import { useUi } from "@/app/store";
import { HitIcon, HitText, hitKindLabel } from "@/components/domain/search-hit";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { Badge } from "@/components/ui/misc";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import type { SearchHit } from "@/repo/search";
import { KIND_PLURAL, type HitGroup } from "./results";

const PAGE = 10;

function HitMeta({ hit }: { hit: SearchHit }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
      {hit.status && <StatusBadge status={hit.status} />}
      {hit.status && <ConfidenceMeter value={hit.confidence} />}
      {hit.origin && <OriginBadge origin={hit.origin} />}
      {hit.reviewState && <ReviewBadge state={hit.reviewState} />}
      {hit.retracted && <Badge variant="destructive">Retratado</Badge>}
      {hit.kind === "entity" && <span>{hitKindLabel(hit)}</span>}
      {hit.updatedAt && (
        <time className="tabular text-faint-foreground" dateTime={hit.updatedAt} title={formatDateTime(hit.updatedAt)}>
          {formatDate(hit.updatedAt)}
        </time>
      )}
    </span>
  );
}

export function ResultList({
  groups,
  listRef,
  onExit,
}: {
  groups: HitGroup[];
  listRef: RefObject<HTMLDivElement | null>;
  onExit: () => void;
}) {
  const navigate = useNavigate();
  const selection = useUi((s) => s.selection);
  const [cursor, setCursor] = useState<string | null>(null);
  const hits = groups.flatMap((g) => g.hits);
  const tabStop = hits.some((h) => h.refId === cursor) ? cursor : hits[0]?.refId;

  const isSelected = (h: SearchHit) => selection?.kind === h.kind && selection.id === h.refId;
  const show = (h: SearchHit) => useUi.getState().select({ kind: h.kind, id: h.refId });

  const openHit = (h: SearchHit) => {
    const href = hitHref(h);
    if (href) navigate(href);
    else show(h);
  };

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = options.indexOf(e.target as HTMLElement);
    if (at === -1) return;
    const step: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: at + PAGE,
      PageUp: Math.max(0, at - PAGE),
      Home: 0,
      End: options.length - 1,
    };
    if (e.key in step) {
      e.preventDefault();
      if (step[e.key] < 0) onExit();
      else options[Math.min(step[e.key], options.length - 1)].focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      openHit(hits[at]);
    }
  };

  return (
    <div ref={listRef} role="listbox" aria-label="Resultados" onKeyDown={onKey} className="pb-6">
      {groups.map((group) => (
        <div key={group.kind} role="group" aria-labelledby={`results-${group.kind}`}>
          <div
            id={`results-${group.kind}`}
            className="sticky top-0 z-10 flex h-8 items-center gap-2 border-b border-border bg-background px-6 text-xs font-semibold"
          >
            {KIND_PLURAL[group.kind]}
            <span className="tabular font-normal text-faint-foreground">{group.hits.length}</span>
          </div>
          {group.hits.map((hit) => (
            <div
              key={hit.refId}
              role="option"
              tabIndex={hit.refId === tabStop ? 0 : -1}
              aria-selected={isSelected(hit)}
              onFocus={() => {
                setCursor(hit.refId);
                // Coming back to the window must not reopen a panel the person closed.
                if (!isSelected(hit)) show(hit);
              }}
              onClick={() => show(hit)}
              onDoubleClick={() => openHit(hit)}
              className={cn(
                // The margin keeps a focused row clear of the sticky heading.
                "flex min-h-9 scroll-mt-8 cursor-default flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/60 px-6 py-1 text-sm outline-none hover:bg-accent/50 focus-visible:bg-accent",
                isSelected(hit) && "bg-accent",
              )}
            >
              <span className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
                <HitIcon hit={hit} />
                <HitText hit={hit} />
              </span>
              <HitMeta hit={hit} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
