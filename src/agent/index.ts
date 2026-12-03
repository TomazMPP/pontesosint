/** The runtime as the app uses it. */
import { confirmAction } from "@/lib/confirm";
import { db, userCtx } from "@/lib/db";
import { ipc } from "@/lib/ipc";
import { AnthropicProvider } from "./providers/anthropic";
import { OpenAiCompatibleProvider } from "./providers/openai";
import { createRegistry, TOOLS } from "./registry";
import { AgentRunner } from "./runner";
import type { Provider, ProviderId } from "./types";

const providers: Record<ProviderId, Provider> = {
  anthropic: new AnthropicProvider(),
  openai: new OpenAiCompatibleProvider("openai"),
  openrouter: new OpenAiCompatibleProvider("openrouter"),
  abliteration: new OpenAiCompatibleProvider("abliteration"),
  ollama: new OpenAiCompatibleProvider("ollama"),
};

export const agentRunner = new AgentRunner({
  db,
  registry: createRegistry(TOOLS),
  provider: (id) => providers[id],
  userCtx,
  confirm: confirmAction,
  llmCancel: ipc.llmCancel,
});
