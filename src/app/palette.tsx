/**
 * Command palette (Ctrl/⌘+K): navigation, actions and live global search.
 * cmdk handles keyboard selection; filtering is ours so search hits are
 * never dropped by fuzzy scoring.
 */
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Command } from "cmdk";
import { Dialog as D } from "@base-ui/react/dialog";
import { Bot, FolderPlus, Moon, PanelRight, Search, Sun, UserPlus, Shapes, type LucideIcon } from "lucide-react";
import { useUi } from "@/app/store";
import { useDb } from "@/app/query";
import { hitHref } from "@/app/links";
import { search, type SearchHit } from "@/repo/search";
import { normalizeText } from "@/domain/normalize";
import { HitIcon, HitText, hitKindLabel } from "@/components/domain/search-hit";
import { Kbd, Spinner } from "@/components/ui/misc";
import { NAV, NAV_FOOTER } from "./shell/nav";

interface Cmd {
  id: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
  group: "Ir para" | "Ações";
  run: () => void;
}

function Item({ value, onSelect, children }: { value: string; onSelect: () => void; children: ReactNode }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex min-h-8 cursor-default items-center gap-2.5 rounded-md px-2 py-1 text-sm text-foreground outline-none select-none data-[selected=true]:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      {children}
    </Command.Item>
  );
}

const groupClass =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-faint-foreground [&_[cmdk-group-heading]]:uppercase";

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const theme = useUi((s) => s.theme);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim());

  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const go = (to: string) => {
    close();
    navigate(to);
  };

  const openHit = (hit: SearchHit) => {
    const href = hitHref(hit);
    if (href) return go(href);
    close();
    useUi.getState().select({ kind: hit.kind, id: hit.refId });
  };

  const commands: Cmd[] = useMemo(() => {
    const ui = useUi.getState();
    return [
      ...[...NAV, ...NAV_FOOTER].map<Cmd>((n) => ({
        id: `go:${n.to}`,
        label: n.label,
        icon: n.icon,
        hint: n.chord,
        group: "Ir para",
        run: () => go(n.to),
      })),
      { id: "new:investigation", label: "Nova investigação", icon: FolderPlus, group: "Ações", run: () => go("/investigations?new=1") },
      { id: "new:person", label: "Nova pessoa", icon: UserPlus, group: "Ações", run: () => go("/people?new=1") },
      { id: "new:entity", label: "Nova entidade", icon: Shapes, group: "Ações", run: () => go("/entities?new=1") },
      {
        id: "toggle:agent",
        label: "Abrir ou fechar o agente",
        icon: Bot,
        group: "Ações",
        run: () => {
          close();
          ui.toggleRightPanel("agent");
        },
      },
      {
        id: "toggle:inspector",
        label: "Abrir ou fechar os detalhes",
        icon: PanelRight,
        group: "Ações",
        run: () => {
          close();
          ui.toggleRightPanel("inspector");
        },
      },
      {
        id: "toggle:theme",
        label: theme === "dark" ? "Usar tema claro" : "Usar tema escuro",
        icon: theme === "dark" ? Sun : Moon,
        group: "Ações",
        run: () => {
          close();
          ui.setTheme(theme === "dark" ? "light" : "dark");
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  const q = normalizeText(deferred);
  const matched = q ? commands.filter((c) => normalizeText(c.label).includes(q)) : commands;

  const { data: hits = [], isFetching } = useDb(
    ["palette-search", deferred],
    (db) => search(db, deferred, { limit: 20 }),
    ["search_doc", "entity", "citation"],
    { enabled: open && deferred.length >= 2, keepPrevious: true },
  );

  return (
    <D.Root open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <D.Portal>
        <D.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-(--dur-2) data-starting-style:opacity-0 data-ending-style:opacity-0 dark:bg-black/60" />
        <D.Popup
          aria-label="Paleta de comandos"
          className="fixed top-[14vh] left-1/2 z-50 w-[620px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-xl bg-popover text-foreground shadow-[var(--e3),var(--top)] outline-none transition-[opacity,scale] duration-(--dur-2) ease-out data-starting-style:scale-[0.98] data-starting-style:opacity-0 data-ending-style:scale-[0.98] data-ending-style:opacity-0"
        >
          <Command shouldFilter={false} loop label="Paleta de comandos">
            <div className="flex h-11 items-center gap-2 border-b border-border px-3">
              <Search className="size-4 shrink-0 text-faint-foreground" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Buscar pessoas, contas, evidências… ou digite um comando"
                className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint-foreground"
              />
              {isFetching && <Spinner />}
              <Kbd>Esc</Kbd>
            </div>
            <Command.List label="Resultados e comandos" className="max-h-[56vh] overflow-y-auto p-1.5">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
                {deferred.length >= 2 ? "Nada encontrado." : "Digite para buscar."}
              </Command.Empty>

              {hits.length > 0 && (
                <Command.Group heading="Resultados" className={groupClass}>
                  {hits.map((h) => (
                    <Item key={`${h.kind}:${h.refId}`} value={`hit:${h.kind}:${h.refId}`} onSelect={() => openHit(h)}>
                      <HitIcon hit={h} />
                      <HitText hit={h} />
                      <span className="shrink-0 text-2xs text-faint-foreground">{hitKindLabel(h)}</span>
                    </Item>
                  ))}
                  {deferred.length >= 2 && (
                    <Item value="hit:all" onSelect={() => go(`/search?q=${encodeURIComponent(deferred)}`)}>
                      <Search />
                      <span className="flex-1">Ver todos os resultados para “{deferred}”</span>
                    </Item>
                  )}
                </Command.Group>
              )}

              {(["Ações", "Ir para"] as const).map((group) => {
                const items = matched.filter((c) => c.group === group);
                if (!items.length) return null;
                return (
                  <Command.Group key={group} heading={group} className={groupClass}>
                    {items.map((c) => (
                      <Item key={c.id} value={c.id} onSelect={c.run}>
                        <c.icon />
                        <span className="flex-1">{c.label}</span>
                        {c.hint && <span className="font-mono text-2xs text-faint-foreground">{c.hint}</span>}
                      </Item>
                    ))}
                  </Command.Group>
                );
              })}
            </Command.List>
          </Command>
        </D.Popup>
      </D.Portal>
    </D.Root>
  );
}
