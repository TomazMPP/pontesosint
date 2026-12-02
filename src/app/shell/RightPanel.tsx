import { X } from "lucide-react";
import { useUi, type RightPanel as Which } from "@/app/store";
import { Tabs, SegmentedList, SegmentedTab } from "@/components/ui/tabs";
import { Inspector } from "@/features/inspector/Inspector";
import { AgentPanel } from "@/features/agent/AgentPanel";

export function RightPanel({ which }: { which: Which }) {
  const setRightPanel = useUi((s) => s.setRightPanel);
  return (
    <aside className="flex h-full min-w-0 flex-col bg-background" aria-label="Painel lateral">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        <Tabs value={which} onValueChange={(v) => setRightPanel(v as Which)}>
          <SegmentedList>
            <SegmentedTab value="inspector">Detalhes</SegmentedTab>
            <SegmentedTab value="agent">Agente</SegmentedTab>
          </SegmentedList>
        </Tabs>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setRightPanel(null)}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
          aria-label="Fechar painel"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1">{which === "agent" ? <AgentPanel /> : <Inspector />}</div>
    </aside>
  );
}
