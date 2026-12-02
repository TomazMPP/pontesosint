/**
 * Small, dense data table: sortable columns, keyboard navigation, sticky
 * header, optional multiple selection. No virtualization; lists are paged by
 * the repository layer.
 *
 * Keys on a focused row: ↑/↓, Home/End, PageUp/PageDown move; Enter opens.
 * With `selection`: Shift extends, Ctrl moves without selecting, Space
 * toggles, Ctrl+A selects all and Esc clears.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Value used for sorting. Omit to make the column unsortable. */
  sort?: (row: T) => string | number | null | undefined;
  width?: string;
  align?: "left" | "right";
  className?: string;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  onSelect?: (row: T) => void;
  selectedKey?: string | null;
  /** Keys of the selected rows. Set it together with `onSelectionChange`. */
  selection?: ReadonlySet<string>;
  onSelectionChange?: (keys: ReadonlySet<string>) => void;
  initialSort?: { id: string; desc?: boolean };
  empty?: ReactNode;
  rowClassName?: (row: T) => string | undefined;
  className?: string;
  "aria-label"?: string;
}

const PAGE = 10;

/** A click on a control inside the row belongs to that control. */
function onControl(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement;
  // Portals bubble through React, not the DOM.
  if (!e.currentTarget.contains(target)) return true;
  const control = target.closest("button, a, input, select, textarea, [role='combobox']");
  return !!control && e.currentTarget.contains(control);
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onOpen,
  onSelect,
  selectedKey,
  selection,
  onSelectionChange,
  initialSort,
  empty,
  rowClassName,
  className,
  "aria-label": ariaLabel,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(
    initialSort ? { id: initialSort.id, desc: !!initialSort.desc } : null,
  );
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const anchorKey = useRef<string | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const multi = !!selection && !!onSelectionChange;

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.id === sort.id);
    if (!col?.sort) return rows;
    const get = col.sort;
    const out = [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const order =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), "pt-BR", { sensitivity: "base", numeric: true });
      return sort.desc ? -order : order;
    });
    return out;
  }, [rows, columns, sort]);

  const keys = useMemo(() => sorted.map(rowKey), [sorted, rowKey]);
  const cursor = cursorKey == null ? -1 : keys.indexOf(cursorKey);

  const toggleSort = (id: string) => {
    setSort((s) => (s?.id !== id ? { id, desc: false } : s.desc ? null : { id, desc: true }));
  };

  /** Rows between the anchor and `to`, both included. */
  const range = (to: number): string[] => {
    const from = anchorKey.current == null ? -1 : keys.indexOf(anchorKey.current);
    if (from === -1) return [keys[to]];
    return keys.slice(Math.min(from, to), Math.max(from, to) + 1);
  };

  const toggle = (key: string) => {
    const next = new Set(selection);
    if (!next.delete(key)) next.add(key);
    anchorKey.current = key;
    onSelectionChange?.(next);
  };

  /** Moves to a row and updates the selection the way file managers do. */
  const goTo = (i: number, mode: "replace" | "extend" | "move") => {
    const n = Math.max(0, Math.min(sorted.length - 1, i));
    const row = sorted[n];
    if (!row) return;
    setCursorKey(keys[n]);
    (bodyRef.current?.children[n] as HTMLElement | undefined)?.focus();
    if (mode === "move") return;
    onSelect?.(row);
    if (!multi) return;
    if (mode === "extend") {
      if (anchorKey.current == null) anchorKey.current = keys[Math.max(cursor, 0)];
      onSelectionChange(new Set(range(n)));
    } else {
      anchorKey.current = keys[n];
      onSelectionChange(new Set([keys[n]]));
    }
  };

  const onKey = (e: KeyboardEvent) => {
    // Keys pressed on a link or button inside the row keep their meaning.
    if ((e.target as HTMLElement).parentElement !== bodyRef.current) return;
    const mod = e.ctrlKey || e.metaKey;
    const step: Record<string, number> = {
      ArrowDown: cursor + 1,
      ArrowUp: cursor - 1,
      PageDown: cursor + PAGE,
      PageUp: cursor - PAGE,
      Home: 0,
      End: sorted.length - 1,
    };
    const row = cursor >= 0 ? sorted[cursor] : undefined;
    if (e.key in step) {
      e.preventDefault();
      goTo(step[e.key], multi && e.shiftKey ? "extend" : multi && mod ? "move" : "replace");
    } else if (e.key === "Enter" && row) {
      e.preventDefault();
      onOpen?.(row);
    } else if (multi && e.key === " " && row) {
      e.preventDefault();
      toggle(keys[cursor]);
    } else if (multi && mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      onSelectionChange(new Set(keys));
    } else if (multi && e.key === "Escape" && selection.size > 0) {
      e.preventDefault();
      e.stopPropagation();
      onSelectionChange(new Set());
    }
  };

  const onRowClick = (e: MouseEvent<HTMLElement>, i: number) => {
    if (onControl(e)) return;
    const key = keys[i];
    if (multi && e.shiftKey) {
      goTo(i, "extend");
    } else if (multi && (e.ctrlKey || e.metaKey)) {
      setCursorKey(key);
      toggle(key);
    } else {
      goTo(i, "replace");
    }
  };

  if (rows.length === 0 && empty) return <>{empty}</>;

  const tabStop = Math.max(cursor, 0);

  return (
    <div className={cn("min-w-0", className)}>
      <table
        role="grid"
        aria-label={ariaLabel}
        aria-multiselectable={multi || undefined}
        className="w-full border-separate border-spacing-0 text-sm"
      >
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.id === c.id;
              return (
                <th
                  key={c.id}
                  scope="col"
                  style={{ width: c.width }}
                  aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                  className={cn(
                    "sticky top-0 z-10 h-8 border-b border-border bg-background px-3 text-left text-2xs font-medium tracking-wide text-faint-foreground uppercase first:pl-6 last:pr-6",
                    c.align === "right" && "text-right",
                    c.className,
                  )}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-sm uppercase outline-none hover:text-foreground focus-visible:text-foreground",
                        active && "text-muted-foreground",
                      )}
                    >
                      {c.header}
                      {active && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={bodyRef} onKeyDown={onKey}>
          {sorted.map((row, i) => {
            const key = keys[i];
            const selected = multi ? selection.has(key) : selectedKey === key;
            return (
              <tr
                key={key}
                tabIndex={i === tabStop ? 0 : -1}
                aria-selected={selected}
                onFocus={(e) => {
                  if (e.target === e.currentTarget) setCursorKey(key);
                }}
                onMouseDown={(e) => {
                  // Shift+click selects rows, not the text between them.
                  if (multi && e.shiftKey && !onControl(e)) e.preventDefault();
                }}
                onClick={(e) => onRowClick(e, i)}
                onDoubleClick={(e) => {
                  if (!onControl(e)) onOpen?.(row);
                }}
                className={cn(
                  "group cursor-default outline-none",
                  "[&>td]:border-b [&>td]:border-border/60 hover:[&>td]:bg-accent/50",
                  "focus-visible:[&>td]:bg-accent",
                  (selected || (multi && selectedKey === key)) && "[&>td]:bg-accent",
                  rowClassName?.(row),
                )}
              >
                {columns.map((c) => (
                  <td
                    key={c.id}
                    className={cn(
                      "h-9 truncate px-3 align-middle first:pl-6 last:pr-6",
                      c.align === "right" && "text-right",
                      c.className,
                    )}
                    style={{ maxWidth: c.width }}
                  >
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Actions for the selected rows. Renders nothing below two. */
export function BatchBar({
  count,
  onClear,
  children,
}: {
  count: number;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <div aria-live="polite" className="sticky bottom-3 z-20 flex justify-center px-4">
      {count >= 2 && (
        <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded-lg bg-popover py-1.5 pr-1.5 pl-3 text-sm shadow-[var(--e3),var(--top)]">
          <span className="tabular mr-1 text-muted-foreground">{count} selecionados</span>
          {children}
          <button
            type="button"
            onClick={onClear}
            className="h-7 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
          >
            Limpar
          </button>
        </div>
      )}
    </div>
  );
}
