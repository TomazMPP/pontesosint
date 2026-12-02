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
  const localText: string[] = [];
  const seenUrls = new Set<string>();
  const toolOf = new Map<string, string>();
  let written = "";
  for (const { message } of messages) {
    const calls = toolCallsOf(message);
    for (const call of calls) toolOf.set(call.id, call.name);
    if (message.role === "assistant") written += bare(JSON.stringify([textOf(message), calls.map((c) => c.input)]));
    if (message.role === "user") {
      prompts.push(textOf(message));
      for (const url of urlsIn(textOf(message))) seenUrls.add(url);
    }
    for (const block of message.content) {
      if (block.type !== "tool_result") continue;
      const text = unmark(block.content);
      // An address the model wrote and read back was not given by anybody.
      for (const url of urlsIn(text)) if (!written.includes(bare(url))) seenUrls.add(url);
      if (registry.get(toolOf.get(block.callId) ?? "")?.permission === "R0") localText.push(text);
    }
  }
  return {
    runId: run.id,
    investigationId: session.investigation_id,
    tainted: run.tainted,
    autoNetwork: run.budget.autoNetwork === true,
    prompts,
    seenUrls,
    localText,
    searchProvider,
  };
}

/** Without what differs between an address as written and as the app gives it back. */
function bare(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("\\", "")
    .replace(/^https?:\/\/(www\.)?/, "")
    .replace(/\/$/, "");
}
