/** What a note says: the hypothesis state, the text and the entities it is about. */
import { useAction } from "@/app/query";
import { entityName, type HypothesisState } from "@/domain/model";
import { updateNote, type NoteWithEntities } from "@/repo/notes";
import { userCtx } from "@/lib/db";
import { EntityChip } from "@/components/domain/entity-chip";
import { ConfidenceMeter } from "@/components/domain/status";
import { Select } from "@/components/ui/select";
import { pickedEntities, type EntityLabels } from "./draft";
import { HYPOTHESIS_OPTIONS } from "./labels";

/** Changes only the state of the hypothesis; no statement is created or changed. */
function HypothesisSelect({ note }: { note: NoteWithEntities }) {
  const change = useAction((hypothesisState: HypothesisState) => updateNote(userCtx(), note.id, { hypothesisState }), {
    error: "Não foi possível mudar o estado da hipótese",
  });
  return (
    <Select
      aria-label="Estado da hipótese"
      value={note.hypothesis_state ?? "open"}
      onValueChange={(state) => change.mutate(state)}
      options={HYPOTHESIS_OPTIONS}
      disabled={note.deleted_at != null || change.isPending}
      className="h-7 w-36"
    />
  );
}

export function NoteContent({
  note,
  labels,
  currentEntityId,
}: {
  note: NoteWithEntities;
  labels: EntityLabels;
  /** Entity whose page is open; its own chip would only repeat the page title. */
  currentEntityId?: string;
}) {
  const hypothesis = note.kind === "hypothesis";
  const entities = pickedEntities(
    note.entityIds.filter((id) => id !== currentEntityId),
    labels,
  );
  return (
    <>
      {(hypothesis || note.confidence != null) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {hypothesis && <HypothesisSelect note={note} />}
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            Confiança <ConfidenceMeter value={note.confidence} />
          </span>
        </div>
      )}
      {note.body && (
        <p className="selectable max-w-[72ch] text-sm leading-relaxed break-words whitespace-pre-wrap">{note.body}</p>
      )}
      {entities.length > 0 && (
        <ul className="-ml-1 flex flex-wrap gap-1" aria-label="Entidades ligadas">
          {entities.map((e) => (
            <li key={e.id} className="flex max-w-full min-w-0">
              <EntityChip id={e.id} type={e.type} label={entityName(e)} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
