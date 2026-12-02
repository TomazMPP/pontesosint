/** The agent runtime is heavy (it brings the provider SDK), so it loads on demand. */
import type { AgentRunner } from "@/agent/runner";
import { usePanel } from "./panel-store";

let loading: Promise<AgentRunner> | null = null;

export function loadRunner(): Promise<AgentRunner> {
  loading ??= start().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

async function start(): Promise<AgentRunner> {
  const { agentRunner } = await import("@/agent");
  await agentRunner.recover();
  agentRunner.subscribe((runId, event) => usePanel.getState().onEvent(runId, event));
  return agentRunner;
}
