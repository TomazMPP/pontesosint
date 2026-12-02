import {
  AtSign,
  Building2,
  CalendarDays,
  Circle,
  FileText,
  Globe,
  Image,
  Link2,
  Mail,
  MapPin,
  Phone,
  User,
  type LucideIcon,
} from "lucide-react";
import type { EntityType } from "@/domain/model";
import { cn } from "@/lib/utils";

export const ENTITY_ICON: Record<EntityType, LucideIcon> = {
  person: User,
  account: AtSign,
  organization: Building2,
  email: Mail,
  phone: Phone,
  domain: Globe,
  url: Link2,
  location: MapPin,
  event: CalendarDays,
  document: FileText,
  image: Image,
  other: Circle,
};

/** Category colour as a CSS variable, for canvas nodes and charts. */
export const entityColorVar = (type: EntityType) => `var(--cat-${type})`;

const TEXT_CLASS: Record<EntityType, string> = {
  person: "text-cat-person",
  account: "text-cat-account",
  organization: "text-cat-organization",
  email: "text-cat-email",
  phone: "text-cat-phone",
  domain: "text-cat-domain",
  url: "text-cat-url",
  location: "text-cat-location",
  event: "text-cat-event",
  document: "text-cat-document",
  image: "text-cat-image",
  other: "text-cat-other",
};

export function EntityIcon({ type, className }: { type: EntityType; className?: string }) {
  const Icon = ENTITY_ICON[type] ?? Circle;
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", TEXT_CLASS[type], className)} />;
}

/** Square chip with the icon, used as an avatar in lists and headers. */
export function EntityAvatar({ type, size = "md", className }: { type: EntityType; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md bg-sunken shadow-[inset_0_0_0_1px_var(--border)]",
        size === "sm" && "size-5 [&_svg]:size-3",
        size === "md" && "size-7 [&_svg]:size-3.5",
        size === "lg" && "size-11 rounded-lg [&_svg]:size-5",
        className,
      )}
    >
      <EntityIcon type={type} />
    </span>
  );
}
