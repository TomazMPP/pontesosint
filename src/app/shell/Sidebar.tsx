import { NavLink, useNavigate } from "react-router";
import { Bot, Check, ChevronsUpDown, Globe2, Moon, PanelLeft, Plus, Search, Sun } from "lucide-react";
import { useUi } from "@/app/store";
import { useDb } from "@/app/query";
import { listInvestigations, INVESTIGATION_TABLES } from "@/repo/investigations";
import { BADGE_TABLES, reviewBadgeCount } from "@/features/review/approvals";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { Tip } from "@/components/ui/tooltip";
import { Kbd } from "@/components/ui/misc";
import { cn, modKey } from "@/lib/utils";

const MOD = modKey();
import { NAV, NAV_FOOTER, navName, type NavItem } from "./nav";

function InvestigationSwitcher({ collapsed }: { collapsed: boolean }) {
  const navigate = useNavigate();
  const investigationId = useUi((s) => s.investigationId);
  const setInvestigation = useUi((s) => s.setInvestigation);
  const { data: investigations = [] } = useDb(
    ["investigations", "open"],
    (db) => listInvestigations(db, { status: ["active", "paused"] }),
    INVESTIGATION_TABLES.concat("investigation_entity", "investigation_evidence", "note"),
  );
  const current = investigations.find((i) => i.id === investigationId) ?? null;
  const label = current?.title ?? "Base global";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none",
          "hover:bg-accent focus-visible:shadow-[inset_0_0_0_1px_var(--ring)] data-popup-open:bg-accent",
          collapsed && "justify-center px-0",
        )}
        aria-label={`Investigação ativa: ${label}`}
      >
        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm bg-foreground text-[10px] font-semibold text-background">
          {current ? current.title.slice(0, 1).toUpperCase() : <Globe2 className="size-3" />}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
            <ChevronsUpDown className="size-3.5 text-faint-foreground" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel>Contexto</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => setInvestigation(null)}>
          <Globe2 />
          <span className="flex-1">Base global</span>
          {!current && <Check className="text-foreground" />}
        </DropdownMenuItem>
        {investigations.length > 0 && <DropdownMenuSeparator />}
        {investigations.map((i) => (
          <DropdownMenuItem
            key={i.id}
            onClick={() => {
              setInvestigation(i.id);
              navigate(`/investigations/${i.id}`);
            }}
          >
            <span className="inline-flex size-4 items-center justify-center rounded-[3px] bg-accent text-[9px] font-semibold">
              {i.title.slice(0, 1).toUpperCase()}
            </span>
            <span className="flex-1 truncate">{i.title}</span>
            {i.id === investigationId && <Check className="text-foreground" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/investigations?new=1")}>
          <Plus />
          Nova investigação
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavRow({ item, collapsed, badge }: { item: NavItem; collapsed: boolean; badge?: number }) {
  const Icon = item.icon;
  const link = (
    <NavLink
      to={item.to}
      aria-label={collapsed || badge ? navName(item.label, badge) : undefined}
      className={({ isActive }) =>
        cn(
          "relative flex h-7 items-center gap-2.5 rounded-md px-2 text-sm text-muted-foreground outline-none",
          "hover:bg-accent/70 hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
          isActive && "bg-accent text-foreground",
          collapsed && "justify-center px-0",
        )
      }
    >
      <Icon className="size-4 shrink-0" />
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {!!badge && (
        <span
          aria-hidden
          className={cn(
            "tabular rounded-full bg-foreground px-1.5 text-[10px] leading-4 font-semibold text-background",
            collapsed && "absolute -top-0.5 -right-0.5 px-1",
          )}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </NavLink>
  );
  return collapsed ? (
    <Tip content={item.label} side="right" shortcut={item.chord}>
      {link}
    </Tip>
  ) : (
    link
  );
}

export function Sidebar() {
  const collapsed = useUi((s) => s.sidebarCollapsed);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const setPaletteOpen = useUi((s) => s.setPaletteOpen);
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const rightPanel = useUi((s) => s.rightPanel);
  const toggleRightPanel = useUi((s) => s.toggleRightPanel);
  const { data: waiting } = useDb(["review", "badge"], reviewBadgeCount, BADGE_TABLES);

  return (
    <aside
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-(--dur-3) ease-out",
        collapsed ? "w-12" : "w-56",
      )}
      aria-label="Navegação principal"
    >
      <div className={cn("flex h-11 shrink-0 items-center gap-1 px-2", collapsed && "justify-center")}>
        {!collapsed && (
          <span className="flex-1 truncate pl-1 text-sm font-semibold tracking-[-0.01em]">
            Pontes <span className="font-normal text-faint-foreground">OSINT</span>
          </span>
        )}
        <Tip content={collapsed ? "Expandir barra lateral" : "Recolher barra lateral"} side="right" shortcut={`${MOD}+B`}>
          <button
            type="button"
            onClick={toggleSidebar}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
            aria-label={collapsed ? "Expandir barra lateral" : "Recolher barra lateral"}
          >
            <PanelLeft className="size-4" />
          </button>
        </Tip>
      </div>

      <div className="flex flex-col gap-1 px-2 pb-2">
        <InvestigationSwitcher collapsed={collapsed} />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className={cn(
            "flex h-7 items-center gap-2 rounded-md bg-background px-2 text-sm text-faint-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none",
            "hover:text-muted-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
            collapsed && "justify-center px-0",
          )}
          aria-label="Buscar e executar comandos"
        >
          <Search className="size-3.5 shrink-0" />
          {!collapsed && (
            <>
              <span className="flex-1 text-left">Buscar…</span>
              <Kbd>{MOD} K</Kbd>
            </>
          )}
        </button>
      </div>

      <nav className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 py-1">
        {NAV.map((item) => (
          <NavRow key={item.to} item={item} collapsed={collapsed} badge={item.to === "/review" ? waiting : undefined} />
        ))}
      </nav>

      <div className="flex flex-col gap-px border-t border-border px-2 py-2">
        {NAV_FOOTER.map((item) => (
          <NavRow key={item.to} item={item} collapsed={collapsed} />
        ))}
        <div className={cn("mt-1 flex items-center gap-1", collapsed && "flex-col")}>
          <Tip content={theme === "dark" ? "Tema claro" : "Tema escuro"} side={collapsed ? "right" : "top"}>
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
              aria-label="Alternar tema"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </Tip>
          <Tip content="Agente" side={collapsed ? "right" : "top"} shortcut={`${MOD}+J`}>
            <button
              type="button"
              onClick={() => toggleRightPanel("agent")}
              aria-pressed={rightPanel === "agent"}
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
                rightPanel === "agent" && "bg-accent text-foreground",
              )}
              aria-label="Abrir agente"
            >
              <Bot className="size-4" />
            </button>
          </Tip>
        </div>
      </div>
    </aside>
  );
}
