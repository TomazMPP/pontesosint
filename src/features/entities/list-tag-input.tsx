/** Text box that adds tags by name and suggests the existing ones. */
import { useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { useDb } from "@/app/query";
import { menuItem, popupSurface } from "@/components/ui/overlay";
import { normalizeText } from "@/domain/normalize";
import { cn } from "@/lib/utils";
import { listTags, TAG_TABLES } from "@/repo/tags";

const MAX_LENGTH = 60;

export function useAllTags() {
  return useDb(["entity-tags", "all"], (db) => listTags(db), TAG_TABLES);
}

export function TagInput({
  taken = [],
  onAdd,
  onRemoveLast,
  inputRef,
  autoFocus,
  className,
}: {
  /** Names already in use, left out of the suggestions. */
  taken?: readonly string[];
  onAdd: (name: string) => void;
  /** Backspace on the empty box. */
  onRemoveLast?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  autoFocus?: boolean;
  className?: string;
}) {
  const [text, setText] = useState("");
  const highlighted = useRef(false);
  const { data: tags } = useAllTags();
  const names = useMemo(() => {
    const used = new Set(taken.map(normalizeText));
    return (tags ?? []).map((t) => t.name).filter((name) => !used.has(normalizeText(name)));
  }, [tags, taken]);

  const add = (name: string) => {
    setText("");
    if (name.trim()) onAdd(name.trim());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    // A highlighted suggestion handles Enter itself.
    if (e.key === "Enter" && !highlighted.current && text.trim()) {
      e.preventDefault();
      add(text);
    } else if (e.key === "Backspace" && text === "" && onRemoveLast) {
      onRemoveLast();
    }
  };

  return (
    <Autocomplete.Root
      items={names}
      value={text}
      onValueChange={(value, details) => {
        if (details.reason === "item-press") add(value);
        else setText(value);
      }}
      onItemHighlighted={(item) => {
        highlighted.current = item !== undefined;
      }}
    >
      <Autocomplete.Input
        ref={inputRef}
        autoFocus={autoFocus}
        aria-label="Adicionar tag"
        placeholder="Adicionar tag"
        maxLength={MAX_LENGTH}
        spellCheck={false}
        onKeyDown={onKeyDown}
        className={className}
      />
      <Autocomplete.Portal>
        <Autocomplete.Positioner sideOffset={4} align="start" className="z-50 outline-none">
          <Autocomplete.Popup className={cn(popupSurface, "w-52 max-w-(--available-width) data-empty:hidden")}>
            <Autocomplete.List className="max-h-[min(220px,var(--available-height))] overflow-y-auto p-1 data-empty:p-0">
              {(name: string) => (
                <Autocomplete.Item key={name} value={name} className={menuItem}>
                  <span className="truncate">{name}</span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
