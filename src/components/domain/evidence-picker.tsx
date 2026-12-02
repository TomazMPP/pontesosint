/** Pick evidence to cite, by title, URL, tool or hash. Reads only. */
import { useMemo, useState } from "react";
import { Command } from "cmdk";
import { ChevronsUpDown, Paperclip, X } from "lucide-react";
import { useDb } from "@/app/query";
import { EVIDENCE_TABLES, listEvidence } from "@/repo/evidence";
import { EVIDENCE_KIND_LABEL } from "@/domain/model";
import { normalizeText } from "@/domain/normalize";
import { useFieldProps } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn, formatDate } from "@/lib/utils";
import { pickerInput, pickerItem, pickerList, pickerTrigger, removeButton } from "./picker-styles";

export interface PickedEvidence {
  id: string;
  title: string;
}

export function EvidencePicker({
  value,
  onChange,
  max,
  placeholder = "Escolher evidência",
  investigationId,
  className,
}: {
  value: PickedEvidence[];
  onChange: (v: PickedEvidence[]) => void;
  /** With `max={1}` a new choice replaces the current one. */
  max?: number;
  placeholder?: string;
  /** Offers only the evidence of this investigation. */
  investigationId?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const field = useFieldProps({});
  const key = ["evidence-picker", investigationId ?? ""];
  const { data = [] } = useDb(key, (db) => listEvidence(db, { investigationId }), EVIDENCE_TABLES, { enabled: open });
  const rows = useMemo(() => {
    const q = normalizeText(query);
    const taken = new Set(value.map((v) => v.id));
    return data
      .filter((e) => !taken.has(e.id))
      .filter((e) => !q || normalizeText([e.title, e.url, e.tool, e.sha256].filter(Boolean).join(" ")).includes(q))
      .slice(0, 60);
  }, [data, query, value]);

  const pick = (e: PickedEvidence) => {
    const next = max === 1 ? [e] : [...value, e];
    onChange(next);
    setQuery("");
    if (max != null && next.length >= max) setOpen(false);
  };

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {value.length > 0 && (
        <ul className="flex flex-col gap-1">
          {value.map((e) => (
            <li key={e.id} className="flex h-7 items-center gap-2 rounded-sm bg-accent pr-0.5 pl-2 text-sm">
              <Paperclip className="size-3 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate" title={e.title}>
                {e.title}
              </span>
              <button
                type="button"
                aria-label={`Remover ${e.title}`}
                onClick={() => onChange(value.filter((x) => x.id !== e.id))}
                className={removeButton}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger {...field} className={pickerTrigger}>
          <span className="truncate text-faint-foreground">{placeholder}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-faint-foreground" />
        </PopoverTrigger>
        <PopoverContent className="w-[380px] p-0">
          <Command shouldFilter={false} loop label="Escolher evidência">
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Título, URL, ferramenta ou hash"
              className={pickerInput}
            />
            <Command.List label="Resultados" className={pickerList}>
              <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                Nenhuma evidência encontrada.
              </Command.Empty>
              {rows.map((e) => (
                <Command.Item
                  key={e.id}
                  value={e.id}
                  onSelect={() => pick({ id: e.id, title: e.title })}
                  className={pickerItem}
                >
                  <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={e.title}>
                    {e.title}
                  </span>
                  <span className="shrink-0 text-2xs text-faint-foreground">
                    {EVIDENCE_KIND_LABEL[e.kind]} · {formatDate(e.collected_at)}
                  </span>
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
