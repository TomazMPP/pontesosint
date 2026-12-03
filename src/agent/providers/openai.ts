/**
 * Providers that speak the chat completions format: OpenAI, OpenRouter,
 * abliteration.ai and the local Ollama. They vary in reasoning, usage and tool streaming, so nothing
 * here is trusted: zod validates every tool input before it runs.
 */
import type { LlmRequest } from "@/lib/ipc";
import { llmFetch, transportError, type Exchange, type LlmSend } from "../transport";
import {
  ProviderError,
  textOf,
  toolCallsOf,
  type Block,
  type ChatRequest,
  type ChatResult,
  type Message,
  type Provider,
  type StopReason,
  type StreamEvent,
  type Usage,
} from "../types";
import { noticeText } from "./notice";

type CompatibleId = "openai" | "openrouter" | "abliteration" | "ollama";

const PATH: Record<CompatibleId, LlmRequest["path"]> = {
  openai: "/v1/chat/completions",
  openrouter: "/api/v1/chat/completions",
  abliteration: "/v1/chat/completions",
  ollama: "/v1/chat/completions",
};

interface WireToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface Chunk {
  choices?: {
    delta?: {
      content?: string | null;
      /** OpenRouter and Ollama; some models use `reasoning_content`. */
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
  } | null;
  error?: { message?: string } | null;
}

export class OpenAiCompatibleProvider implements Provider {
  readonly id: CompatibleId;
  private readonly send?: LlmSend;

  constructor(id: CompatibleId, send?: LlmSend) {
    this.id = id;
    this.send = send;
  }

  async stream(req: ChatRequest, onEvent: (event: StreamEvent) => void): Promise<ChatResult> {
    const exchange: Exchange = { egressId: null, nativeError: null };
    const request = llmFetch({ runId: req.runId, provider: this.id, path: PATH[this.id], send: this.send }, exchange);
    try {
      const response = await request("", { method: "POST", body: this.body(req), signal: req.signal });
      if (!response.ok) throw new Error(await refusalOf(response));
      const answer = new Answer(onEvent);
      for await (const chunk of readChunks(response)) answer.add(chunk);
      return { ...answer.result(), egressId: exchange.egressId };
    } catch (error) {
      throw toProviderError(error, exchange, req.signal);
    }
  }

  private body(req: ChatRequest): string {
    const limit = this.id === "openai" ? "max_completion_tokens" : "max_tokens";
    return JSON.stringify({
      model: req.model,
      messages: [{ role: "system", content: req.system }, ...req.messages.flatMap(toWire)],
      tools: req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      })),
      stream: true,
      stream_options: { include_usage: true },
      [limit]: req.maxOutputTokens,
    });
  }
}

// ------------------------------------------------------------------ to the API

function toWire(message: Message): Record<string, unknown>[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: textOf(message) }];
    case "system":
      return [{ role: "user", content: noticeText(textOf(message)) }];
    case "tool":
      return message.content.flatMap((b) =>
        b.type === "tool_result"
          ? [{ role: "tool", tool_call_id: b.callId, content: b.isError ? `Erro: ${b.content}` : b.content }]
          : [],
      );
    case "assistant": {
      const calls = toolCallsOf(message).map((b) => b.raw);
      return [{ role: "assistant", content: textOf(message) || null, ...(calls.length > 0 && { tool_calls: calls }) }];
    }
  }
}

// ------------------------------------------------------------------ from the API

/** Server-sent events: one JSON object per `data:` line. */
async function* readChunks(response: Response): AsyncGenerator<Chunk> {
  if (!response.body) throw new Unreadable();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data && data !== "[DONE]") yield parseChunk(data);
    }
    if (done) return;
  }
}

class Unreadable extends Error {}

function parseChunk(data: string): Chunk {
  let chunk: Chunk;
  try {
    chunk = JSON.parse(data) as Chunk;
  } catch {
    throw new Unreadable();
  }
  if (chunk.error) throw new Error(`O provedor recusou o pedido: ${chunk.error.message ?? "sem detalhe"}`);
  return chunk;
}

/** Puts the pieces of a streamed answer together. */
class Answer {
  private text = "";
  private reasoning = "";
  private finish: string | null = null;
  private readonly calls = new Map<number, WireToolCall>();
  private usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  private readonly onEvent: (event: StreamEvent) => void;

  constructor(onEvent: (event: StreamEvent) => void) {
    this.onEvent = onEvent;
  }

  add(chunk: Chunk): void {
    if (chunk.usage) this.usage = toUsage(chunk.usage);
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) this.finish = choice.finish_reason;
    const { content, reasoning, reasoning_content, tool_calls } = choice.delta ?? {};
    const thought = reasoning ?? reasoning_content;
    if (content) {
      this.text += content;
      this.onEvent({ type: "text", delta: content });
    }
    if (thought) {
      this.reasoning += thought;
      this.onEvent({ type: "reasoning", delta: thought });
    }
    for (const [position, part] of (tool_calls ?? []).entries()) this.addCall(part.index ?? position, part);
  }

  private addCall(index: number, part: { id?: string; function?: { name?: string; arguments?: string } }): void {
    const call = this.calls.get(index) ?? {
      id: part.id || `call_${index}`,
      type: "function" as const,
      function: { name: "", arguments: "" },
    };
    call.function.name += part.function?.name ?? "";
    call.function.arguments += part.function?.arguments ?? "";
    this.calls.set(index, call);
    if (part.function?.arguments) {
      this.onEvent({
        type: "tool_input",
        callId: call.id,
        name: call.function.name,
        partialJson: part.function.arguments,
      });
    }
  }

  result(): Omit<ChatResult, "egressId"> {
    if (this.finish === null) throw new Unreadable();
    const content: Block[] = [];
    if (this.reasoning) content.push({ type: "reasoning", summary: this.reasoning });
    if (this.text) content.push({ type: "text", text: this.text });
    for (const call of this.calls.values()) {
      content.push({ type: "tool_call", id: call.id, name: call.function.name, input: parseInput(call), raw: call });
    }
    return {
      message: { role: "assistant", content },
      stopReason: toStopReason(this.finish, this.calls.size > 0),
      usage: this.usage,
    };
  }
}

/** Text that is not JSON stays text, which no tool schema accepts. */
function parseInput(call: WireToolCall): unknown {
  const text = call.function.arguments;
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function toUsage(usage: NonNullable<Chunk["usage"]>): Usage {
  const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    inputTokens: Math.max(0, (usage.prompt_tokens ?? 0) - cached),
    outputTokens: usage.completion_tokens ?? 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

function toStopReason(finish: string, hasCalls: boolean): StopReason {
  if (finish === "length") return "max_tokens";
  if (finish === "content_filter") return "refusal";
  // Some servers answer `stop` even when the turn has tool calls.
  if (finish === "tool_calls" || finish === "stop") return hasCalls ? "tool_use" : "end_turn";
  return "other";
}

async function refusalOf(response: Response): Promise<string> {
  if (response.status === 401) return "O provedor recusou a chave.";
  if (response.status === 404) return "O provedor não conhece este modelo.";
  if (response.status === 429) return "O limite de uso do provedor foi atingido.";
  if (response.status >= 500) return "O provedor está indisponível. Tente de novo em instantes.";
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return `O provedor recusou o pedido: ${body?.error?.message ?? `status ${response.status}`}`;
}

function toProviderError(error: unknown, exchange: Exchange, signal: AbortSignal): ProviderError {
  const known = transportError(exchange, signal);
  if (known) return known;
  if (error instanceof Unreadable) {
    return new ProviderError("unreadable", "A resposta do provedor chegou quebrada.", exchange.egressId);
  }
  return new ProviderError("failed", error instanceof Error ? error.message : String(error), exchange.egressId);
}
