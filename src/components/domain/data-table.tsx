/**
 * Small, dense data table: sortable columns, row selection by click,
 * keyboard navigation (↑/↓, Enter), sticky header. No virtualization yet;
 * lists are paged by the repository layer.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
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
  initialSort?: { id: string; desc?: boolean };
  empty?: ReactNode;
  rowClassName?: (row: T) => string | undefined;
  className?: string;
  "aria-label"?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onOpen,
  onSelect,
  selectedKey,
  initialSort,
  empty,
  rowClassName,
  className,
  "aria-label": ariaLabel,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(
    initialSort ? { id: initialSort.id, desc: !!initialSort.desc } : null,
  );
  const [cursor, setCursor] = useState<number>(-1);
  const bodyRef = useRef<HTMLTableSectionElement>(null);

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
      if (typeof va === "number" && typeof vb === "number") return va - vb;
      return String(va).localeCompare(String(vb), "pt-BR", { sensitivity: "base", numeric: true });
    });
    return sort.desc ? out.reverse() : out;
  }, [rows, columns, sort]);

  const toggleSort = (id: string) => {
    setSort((s) => (s?.id !== id ? { id, desc: false } : s.desc ? null : { id, desc: true }));
  };

  const focusRow = (i: number) => {
    const n = Math.max(0, Math.min(sorted.length - 1, i));
    setCursor(n);
    const tr = bodyRef.current?.children[n] as HTMLElement | undefined;
    tr?.focus();
    const row = sorted[n];
    if (row) onSelect?.(row);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusRow(cursor + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusRow(cursor - 1);
    } else if (e.key === "Enter" && cursor >= 0) {
      const row = sorted[cursor];
      if (row) onOpen?.(row);
    }
  };

  if (rows.length === 0 && empty) return <>{empty}</>;

  return (
    <div className={cn("min-w-0", className)}>
      <table className="w-full border-separate border-spacing-0 text-sm" aria-label={ariaLabel}>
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
            const key = rowKey(row);
            const selected = selectedKey === key;
            return (
              <tr
                key={key}
                tabIndex={i === Math.max(cursor, 0) ? 0 : -1}
                aria-selected={selected}
                onClick={() => {
                  setCursor(i);
                  onSelect?.(row);
                }}
                onDoubleClick={() => onOpen?.(row)}
                className={cn(
                  "group cursor-default outline-none",
                  "[&>td]:border-b [&>td]:border-border/60 hover:[&>td]:bg-accent/50",
                  "focus-visible:[&>td]:bg-accent",
                  selected && "[&>td]:bg-accent",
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
