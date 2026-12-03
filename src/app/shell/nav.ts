import {
  FileText,
  FolderSearch,
  ListChecks,
  Paperclip,
  Radar,
  Search,
  Settings,
  Shapes,
  Users,
  Waypoints,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Two-key "go to" chord, e.g. `g i`. */
  chord?: string;
}

export const NAV: NavItem[] = [
  { to: "/investigations", label: "Investigações", icon: FolderSearch, chord: "g i" },
  { to: "/people", label: "Pessoas", icon: Users, chord: "g p" },
  { to: "/entities", label: "Entidades", icon: Shapes, chord: "g e" },
  { to: "/evidence", label: "Evidências", icon: Paperclip, chord: "g v" },
  { to: "/canvas", label: "Canvas", icon: Waypoints, chord: "g c" },
  { to: "/tools", label: "Ferramentas", icon: Radar, chord: "g f" },
  { to: "/reports", label: "Relatórios", icon: FileText, chord: "g r" },
  { to: "/review", label: "Revisão", icon: ListChecks, chord: "g q" },
];

export const NAV_FOOTER: NavItem[] = [
  { to: "/search", label: "Busca", icon: Search, chord: "g b" },
  { to: "/settings", label: "Configurações", icon: Settings, chord: "g s" },
];

/** The name a row is read by: with a count, the full number, not the "99+" of the pill. */
export function navName(label: string, badge: number | undefined): string {
  if (!badge) return label;
  return `${label}, ${badge} ${badge === 1 ? "pendente" : "pendentes"}`;
}
