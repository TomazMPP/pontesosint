/** Dense table of entities, shared by the lists and by the members of an investigation. */
import type { ReactNode } from "react";
import type { Entity, MemberRole } from "@/domain/model";

export interface EntityTableProps {
  entities: Entity[];
  /** Adds a role column, for the members of an investigation. */
  roles?: ReadonlyMap<string, MemberRole>;
  onRoleChange?: (entityId: string, role: MemberRole) => void;
  /** Hides the type column when every row has the same type. */
  hideType?: boolean;
  selection: ReadonlySet<string>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  empty?: ReactNode;
  "aria-label"?: string;
}

export function EntityTable(_props: EntityTableProps) {
  return null;
}
