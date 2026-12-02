import { useState } from "react";
import { useDb } from "@/app/query";
import { Button } from "@/components/ui/button";
import { ReadError, Spinner } from "@/components/ui/misc";
import type { TimelineItem, TimelineNode } from "@/domain/report/doc";
import { formatDate } from "@/lib/utils";
import { timelineOptions, type TimelineOption } from "@/repo/report-editor";
import { timelineEvent } from "@/repo/report-resolve";
import { useReportView } from "../editor/context";
import { CheckRow, NodeForm, type NodeFormProps } from "./NodeForm";

type Attrs = TimelineNode["attrs"];
const MAX_ITEMS = 1000;

const keyOf = (item: TimelineItem) => `${item.table}:${item.id}`;

/** What the node already holds and is no longer offered stays listed, so it can be removed. */
function useOptions(attrs: Attrs | null, investigationId: string) {
  const { preview } = useReportView();
  const { data, error } = useDb(["report-timeline", investigationId], (db) => timelineOptions(db, investigationId), [
    "attribute",
    "relation",
    "entity",
    "evidence",
    "investigation_entity",
    "investigation_evidence",
  ]);
  if (!data) return { options: undefined, error };
  const offered = new Set(data.map((o) => keyOf(o.item)));
  const others = (attrs?.items ?? []).filter((item) => !offered.has(keyOf(item)));
  const options: TimelineOption[] = [
    ...data,
    ...others.map((item) => {
      const event = preview && timelineEvent(preview.data, item);
      return { item, date: event?.date ?? null, text: event?.text ?? "Item não encontrado" };
    }),
  ];
  return { options, error: null };
}

export function TimelineForm({ attrs, investigationId, onSubmit }: NodeFormProps<Attrs>) {
  const { options, error } = useOptions(attrs, investigationId);
  const [chosen, setChosen] = useState(() => new Set(attrs?.items.map(keyOf)));
  const items = (options ?? []).map((o) => o.item).filter((item) => chosen.has(keyOf(item)));

  const toggle = (key: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(key);
    else next.delete(key);
    setChosen(next);
  };

  return (
    <NodeForm
      title="Linha do tempo"
      description="Fatos com data, eventos e evidências da investigação. Aparecem em ordem de data."
      editing={attrs !== null}
      valid={items.length > 0 && items.length <= MAX_ITEMS}
      onSubmit={() => onSubmit({ items })}
    >
      {!options &&
        (error ? <ReadError title="Não foi possível ler os itens" error={error} className="py-6" /> : <Spinner />)}
      {options?.length === 0 && (
        <p className="text-sm text-muted-foreground">A investigação ainda não tem nada com data.</p>
      )}
      {options && options.length > 0 && (
        <fieldset className="flex flex-col">
          <legend className="sr-only">Itens</legend>
          <div className="flex items-center gap-1 pb-1 text-xs text-muted-foreground">
            <span className="flex-1" aria-live="polite">
              {items.length} de {options.length}
            </span>
            <Button
              size="xs"
              variant="ghost"
              type="button"
              onClick={() => setChosen(new Set(options.map((o) => keyOf(o.item))))}
            >
              Marcar todos
            </Button>
            <Button size="xs" variant="ghost" type="button" onClick={() => setChosen(new Set())}>
              Desmarcar
            </Button>
          </div>
          {options.map(({ item, date, text }) => (
            <CheckRow key={keyOf(item)} checked={chosen.has(keyOf(item))} onChange={(on) => toggle(keyOf(item), on)}>
              <span className="tabular w-20 shrink-0 text-muted-foreground">{date ? formatDate(date) : "sem data"}</span>
              <span className="min-w-0 flex-1 truncate" title={text}>
                {text}
              </span>
            </CheckRow>
          ))}
        </fieldset>
      )}
    </NodeForm>
  );
}
