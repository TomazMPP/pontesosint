import { useRef } from "react";
import { Outlet, useLocation } from "react-router";
import { Group, Panel, Separator, useDefaultLayout, type LayoutStorage } from "react-resizable-panels";
import { useUi } from "@/app/store";
import { CommandPalette } from "@/app/palette";
import { Sidebar } from "./Sidebar";
import { RightPanel } from "./RightPanel";
import { useFocusKeeper } from "./focus";
import { useGlobalShortcuts } from "./shortcuts";
import { useActiveInvestigationGuard } from "./active-investigation";
import { useAgentRecovery } from "./use-agent-recovery";

const layoutStorage: LayoutStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* layout just won't persist */
    }
  },
};

function Main() {
  const ref = useRef<HTMLElement>(null);
  useFocusKeeper(ref, useLocation().pathname);
  return (
    <main ref={ref} className="h-full min-w-0 overflow-hidden">
      <Outlet />
    </main>
  );
}

export function AppShell() {
  useGlobalShortcuts();
  useActiveInvestigationGuard();
  useAgentRecovery();
  const rightPanel = useUi((s) => s.rightPanel);
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "pontes.shell",
    panelIds: rightPanel ? ["main", "right"] : ["main"],
    storage: layoutStorage,
  });

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <Sidebar />
      <Group orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged} className="min-w-0 flex-1">
        <Panel id="main" minSize="420px">
          <Main />
        </Panel>
        {rightPanel && (
          <>
            <Separator className="relative w-px bg-border outline-none after:absolute after:inset-y-0 after:-right-1 after:-left-1 after:content-[''] data-[separator=active]:bg-ring data-[separator=hover]:bg-border-strong" />
            <Panel id="right" defaultSize="360px" minSize="300px" maxSize="55%">
              <RightPanel which={rightPanel} />
            </Panel>
          </>
        )}
      </Group>
      <CommandPalette />
    </div>
  );
}
