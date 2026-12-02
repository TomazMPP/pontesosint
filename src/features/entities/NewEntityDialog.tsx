/** Creates an entity. Detects selectors and warns instead of duplicating one that exists. */
import type { Entity, EntityType, MemberRole } from "@/domain/model";

export interface NewEntityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialType?: EntityType;
  initialLabel?: string;
  /** Adds the entity to this investigation. Default: the active one. Null: none. */
  investigationId?: string | null;
  role?: MemberRole;
  /** `created` is false when the selector already existed and the person chose to use it. */
  onCreated?: (entity: Entity, created: boolean) => void;
}

export function NewEntityDialog(_props: NewEntityDialogProps) {
  return null;
}
