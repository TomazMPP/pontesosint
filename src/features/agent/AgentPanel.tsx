import { Bot } from "lucide-react";
import { EmptyState } from "@/components/ui/misc";

/** Placeholder until the agent runtime (milestone M7) lands. */
export function AgentPanel() {
  return (
    <EmptyState
      icon={<Bot />}
      title="Agente"
      description="O agente com ferramentas e aprovações chega na etapa 8 do MVP."
      className="h-full"
    />
  );
}
