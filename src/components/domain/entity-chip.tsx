import { Link } from "react-router";
import type { EntityType } from "@/domain/model";
import { EntityIcon } from "./entity-icon";
import { cn } from "@/lib/utils";

/** Inline reference to an entity: icon + label, links to its profile. */
export function EntityChip({
  id,
  type,
  label,
  className,
  link = true,
}: {
  id: string;
  type: EntityType;
  label: string;
  className?: string;
  link?: boolean;
}) {
  const inner = (
    <>
      <EntityIcon type={type} className="size-3" />
      <span className="truncate">{label}</span>
    </>
  );
  const cls = cn(
    "inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm px-1 py-px text-sm text-foreground",
    link && "hover:bg-accent focus-visible:bg-accent outline-none",
    className,
  );
  return link ? (
    <Link to={`/entity/${id}`} className={cls}>
      {inner}
    </Link>
  ) : (
    <span className={cls}>{inner}</span>
  );
}
