/** Tags of one item: chips, removal and an input that suggests the existing tags. */
import { useMemo, useRef } from "react";
import { X } from "lucide-react";
import { useAction, useDb } from "@/app/query";
import { removeButton } from "@/components/domain/picker-styles";
import { Tip } from "@/components/ui/tooltip";
import { userCtx } from "@/lib/db";
import { addTag, removeTag, TAG_TABLES, tagsOf, type TaggableType } from "@/repo/tags";
import { TagInput } from "./list-tag-input";

export interface TagEditorProps {
  itemType: TaggableType;
  itemId: string;
}

export function TagEditor({ itemType, itemId }: TagEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { data: tags = [] } = useDb(["item-tags", itemType, itemId], (db) => tagsOf(db, itemType, itemId), TAG_TABLES);
  const taken = useMemo(() => tags.map((t) => t.name), [tags]);
  const add = useAction((name: string) => addTag(userCtx(), itemType, [itemId], name), {
    error: "Não foi possível adicionar a tag",
  });
  const remove = useAction((tagId: string) => removeTag(userCtx(), itemType, itemId, tagId), {
    error: "Não foi possível remover a tag",
  });

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {tags.length > 0 && (
        <ul aria-label="Tags" className="contents">
          {tags.map((t) => (
            <li
              key={t.id}
              className="inline-flex h-6 max-w-full min-w-0 items-center rounded-sm bg-accent pr-0.5 pl-2 text-xs text-foreground"
            >
              <span title={t.name} className="truncate">
                {t.name}
              </span>
              <Tip content="Remover tag">
                <button
                  type="button"
                  aria-label={`Remover tag ${t.name}`}
                  className={removeButton}
                  onClick={() => {
                    remove.mutate(t.id);
                    // The button goes away with its tag.
                    inputRef.current?.focus();
                  }}
                >
                  <X className="size-3" />
                </button>
              </Tip>
            </li>
          ))}
        </ul>
      )}
      <TagInput
        inputRef={inputRef}
        taken={taken}
        onAdd={(name) => add.mutate(name)}
        onRemoveLast={() => {
          const last = tags[tags.length - 1];
          if (last && !remove.isPending) remove.mutate(last.id);
        }}
        className="h-6 min-w-24 flex-1 rounded-sm bg-transparent px-1.5 text-xs outline-none placeholder:text-faint-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
      />
    </div>
  );
}
