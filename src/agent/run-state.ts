/** What the history of a session says, for the network policy. */
import type { SearchProvider } from "@/lib/ipc";
import type { AgentRun, AgentSession, StoredMessage } from "@/repo/agent";
import { urlsIn } from "./network-policy";
import type { ToolRegistry } from "./registry";
import { unmark } from "./spotlight";
import { textOf, toolCallsOf, type RunState } from "./types";

export const DEFAULT_MODEL = { provider: "anthropic", model: "claude-opus-5-5" } as const;

/** `setting` key with the search provider of the agent. */
export const SEARCH_PROVIDER_KEY = "agent.search_provider";
export const DEFAULT_SEARCH_PROVIDER: SearchProvider = "brave";

export function runState(
  run: AgentRun,
  session: AgentSession,
  messages: StoredMessage[],
  registry: ToolRegistry,
  searchProvider: SearchProvider,
): RunState {
  const prompts: string[] = [];
  const results: string[] = [];
  const localText: string[] = [];
  const toolOf = new Map<string, string>();
  for (const { message } of messages) {
    if (message.role === "user") prompts.push(textOf(message));
    for (const call of toolCallsOf(message)) toolOf.set(call.id, call.name);
    for (const block of message.content) {
      if (block.type !== "tool_result") continue;
      const text = unmark(block.content);
      results.push(text);
      if (registry.get(toolOf.get(block.callId) ?? "")?.permission === "R0") localText.push(text);
    }
  }
  return {
    runId: run.id,
    investigationId: session.investigation_id,
    tainted: run.tainted,
    autoNetwork: run.budget.autoNetwork === true,
    prompts,
    seenUrls: new Set([...prompts, ...results].flatMap(urlsIn)),
    localText,
    searchProvider,
  };
}
