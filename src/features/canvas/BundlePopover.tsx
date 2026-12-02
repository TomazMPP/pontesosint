/** The relations of one line, when it stands for more than one. */
import type { XYPosition } from "@xyflow/react";
import { formatDate } from "@/lib/utils";
import type { CanvasData } from "@/repo/canvas";
import { useUi } from "@/app/store";
import { ConfidenceMeter, OriginBadge, ReviewBadge, StatusBadge } from "@/components/domain/status";
import { PointPopover } from "./PointPopover";
import { entityNames, relationSentence } from "./view";

export function BundlePopover({
  data,
  relationIds,
  at,
  onClose,
}: {
  data: CanvasData;
  relationIds: string[];
  at: XYPosition;
  onClose: () => void;
}) {
  const nameOf = entityNames(data);
  const relations = data.relations.filter((r) => relationIds.includes(r.id));
  return (
    <PointPopover at={at} label="Relações desta linha" onClose={onClose} className="w-80 p-1">
      <ul className="max-h-72 overflow-y-auto">
        {relations.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className="flex w-full flex-col gap-1 rounded-sm px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
              onClick={() => {
                useUi.getState().select({ kind: "relation", id: r.id });
                onClose();
              }}
            >
              <span className="text-sm break-words">{relationSentence(r, nameOf)}</span>
              <span className="flex flex-wrap items-center gap-2 text-2xs text-faint-foreground">
                <StatusBadge status={r.status} />
                <ConfidenceMeter value={r.confidence} />
                <OriginBadge origin={r.origin} />
                <ReviewBadge state={r.review_state} />
                {formatDate(r.created_at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </PointPopover>
  );
}
