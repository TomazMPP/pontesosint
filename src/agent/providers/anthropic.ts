/**
 * Claude through the official SDK. The SDK builds the request and reads the
 * stream; the bytes go through the Rust `llm_request`, which holds the key.
 */
import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { llmFetch, transportError, type Exchange, type LlmSend } from "../transport";
import {
  ProviderError,
  textOf,
  type Block,
  type ChatRequest,
  type ChatResult,
  type Message,
  type Provider,
  type StopReason,
  type StreamEvent,
  type ToolSpec,
} from "../types";
import { noticeText } from "./notice";

type Wire = Anthropic.MessageParam;

/** The SDK wants a key to start. Ours never leaves the keychain: Rust drops this one. */
const NO_KEY = "guardada-no-sistema";
const BASE_URL = "https://api.anthropic.com";
const TIMEOUT_MS = 120_000;

export class AnthropicProvider implements Provider {
  readonly id = "anthropic";
  private readonly send?: LlmSend;
  /** Models that refused a notice in the middle of the conversation. */
  private readonly noSystemTurn = new Set<string>();
  /** Messages of a run, from the start, whose reasoning the API no longer accepts. */
  private readonly strippedUpTo = new Map<string, number>();

  constructor(send?: LlmSend) {
    this.send = send;
  }

  async stream(req: ChatRequest, onEvent: (event: StreamEvent) => void): Promise<ChatResult> {
    const exchange: Exchange = { egressId: null, nativeError: null };
    try {
      return await this.attempt(req, onEvent, exchange);
    } catch (error) {
      throw toProviderError(error, exchange, req.signal);
    }
  }

  /** A history the API refuses is sent again in a weaker form: no old reasoning, then plain notices. */
  private async attempt(
    req: ChatRequest,
    onEvent: (event: StreamEvent) => void,
    exchange: Exchange,
  ): Promise<ChatResult> {
    try {
      return await this.once(req, onEvent, exchange);
    } catch (error) {
      if (exchange.nativeError !== null || !(error instanceof Anthropic.BadRequestError)) throw error;
      const reasoningUpTo = req.messages.findLastIndex(hasReasoning) + 1;
      if (/thinking/i.test(error.message) && reasoningUpTo > (this.strippedUpTo.get(req.runId) ?? 0)) {
        this.strippedUpTo.set(req.runId, req.messages.length);
        return this.attempt(req, onEvent, exchange);
      }
      if (!this.noSystemTurn.has(req.model) && req.messages.some((m) => m.role === "system")) {
        this.noSystemTurn.add(req.model);
        return this.attempt(req, onEvent, exchange);
      }
      throw error;
    }
  }

  private async once(
    req: ChatRequest,
    onEvent: (event: StreamEvent) => void,
    exchange: Exchange,
  ): Promise<ChatResult> {
    const client = new Anthropic({
      apiKey: NO_KEY,
      baseURL: BASE_URL,
      fetch: llmFetch({ runId: req.runId, provider: "anthropic", path: "/v1/messages", send: this.send }, exchange),
      timeout: TIMEOUT_MS,
      dangerouslyAllowBrowser: true,
      logLevel: "off",
      openTelemetry: false,
    });
    const strippedUpTo = this.strippedUpTo.get(req.runId) ?? 0;
    const history = req.messages.map((m, i) => (i < strippedUpTo ? withoutReasoning(m) : m));
    const stream = client.messages.stream(
      {
        model: req.model,
        max_tokens: req.maxOutputTokens,
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages: toWire(history, !this.noSystemTurn.has(req.model)),
        tools: req.tools.map(toTool),
        tool_choice: { type: "auto" },
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: req.effort ?? "high" },
        cache_control: { type: "ephemeral" },
      },
      { signal: req.signal },
    );

    const inputs = new Map<string, string>();
    const open = new Map<number, { id: string; name: string }>();
    stream.on("streamEvent", (event) => {
      if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
        open.set(event.index, event.content_block);
        inputs.set(event.content_block.id, "");
      }
      if (event.type !== "content_block_delta") return;
      const { delta } = event;
      if (delta.type === "text_delta") onEvent({ type: "text", delta: delta.text });
      if (delta.type === "thinking_delta") onEvent({ type: "reasoning", delta: delta.thinking });
      const tool = open.get(event.index);
      if (delta.type === "input_json_delta" && tool) {
        inputs.set(tool.id, (inputs.get(tool.id) ?? "") + delta.partial_json);
        onEvent({ type: "tool_input", callId: tool.id, name: tool.name, partialJson: delta.partial_json });
      }
    });

    const message = await stream.finalMessage();
    return {
      message: { role: "assistant", content: message.content.map((block) => toBlock(block, inputs)) },
      stopReason: toStopReason(message.stop_reason),
      usage: {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
      },
      refusal: message.stop_details?.type === "refusal" ? refusalText(message.stop_details) : undefined,
      egressId: exchange.egressId,
    };
  }
}

// ------------------------------------------------------------------ to the API

function toTool(spec: ToolSpec): Anthropic.Tool {
  return {
    name: spec.name,
    description: spec.description,
    input_schema: transformJSONSchema(spec.inputSchema) as Anthropic.Tool.InputSchema,
    strict: true,
    eager_input_streaming: true,
  };
}

const hasReasoning = (m: Message) => m.content.some((b) => b.type === "reasoning");

function withoutReasoning(message: Message): Message {
  return { ...message, content: message.content.filter((b) => b.type !== "reasoning") };
}

/** Pure function of the history, so the same prefix always becomes the same bytes. */
function toWire(messages: Message[], systemTurns: boolean): Wire[] {
  const wire: Wire[] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role !== "system") {
      const content = message.content.flatMap(toParam);
      if (content.length > 0) wire.push({ role: message.role === "assistant" ? "assistant" : "user", content });
      continue;
    }
    // The API takes a system turn after a user one, when the model speaks next.
    let last = i;
    while (messages[last + 1]?.role === "system") last++;
    const texts = messages.slice(i, last + 1).map(textOf);
    const next = messages[last + 1];
    const allowed = systemTurns && wire.at(-1)?.role === "user" && (!next || next.role === "assistant");
    if (allowed) wire.push({ role: "system", content: texts.join("\n\n") });
    else wire.push({ role: "user", content: noticeText(texts.join("\n\n")) });
    i = last;
  }
  return wire;
}

function toParam(block: Block): Anthropic.ContentBlockParam[] {
  // The API refuses blank text, even its own.
  if (block.type === "text" && !block.text.trim()) return [];
  if ("raw" in block && block.raw !== undefined) return [block.raw as Anthropic.ContentBlockParam];
  switch (block.type) {
    case "text":
      return [{ type: "text", text: block.text }];
    case "tool_call":
      return [{ type: "tool_use", id: block.id, name: block.name, input: block.input }];
    case "tool_result":
      return [{ type: "tool_result", tool_use_id: block.callId, content: block.content, is_error: block.isError }];
    case "reasoning":
      return [];
  }
}

// ------------------------------------------------------------------ from the API

function toBlock(block: Anthropic.ContentBlock, inputs: Map<string, string>): Block {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text, raw: { type: "text", text: block.text } };
    case "thinking":
      return { type: "reasoning", summary: block.thinking, raw: block };
    case "tool_use":
      return {
        type: "tool_call",
        id: block.id,
        name: block.name,
        input: parseStrictly(inputs.get(block.id), block.input),
        raw: { type: "tool_use", id: block.id, name: block.name, input: block.input },
      };
    default:
      // redacted_thinking, and server blocks we never ask for.
      return { type: "reasoning", summary: "", raw: block };
  }
}

/** The SDK repairs a truncated input in silence; a text that is not JSON is kept as text, which no schema takes. */
function parseStrictly(streamed: string | undefined, tolerant: unknown): unknown {
  if (!streamed) return tolerant;
  try {
    return JSON.parse(streamed) as unknown;
  } catch {
    return streamed;
  }
}

function toStopReason(reason: Anthropic.StopReason | null): StopReason {
  switch (reason) {
    case "end_turn":
    case "tool_use":
    case "max_tokens":
    case "refusal":
    case "pause_turn":
    case "stop_sequence":
      return reason;
    default:
      return "other";
  }
}

function refusalText(details: Anthropic.RefusalStopDetails): string {
  return [details.category, details.explanation].filter(Boolean).join(": ");
}

function toProviderError(error: unknown, exchange: Exchange, signal: AbortSignal): ProviderError {
  const known = transportError(exchange, signal);
  if (known) return known;
  const of = (kind: ProviderError["kind"], message: string) => new ProviderError(kind, message, exchange.egressId);
  if (error instanceof Anthropic.AuthenticationError) return of("failed", "O provedor recusou a chave.");
  if (error instanceof Anthropic.PermissionDeniedError) return of("failed", "A chave não dá acesso a este modelo.");
  if (error instanceof Anthropic.NotFoundError) return of("failed", "O provedor não conhece este modelo.");
  if (error instanceof Anthropic.RateLimitError) return of("failed", "O limite de uso do provedor foi atingido.");
  if (error instanceof Anthropic.OverloadedError || error instanceof Anthropic.InternalServerError) {
    return of("failed", "O provedor está indisponível. Tente de novo em instantes.");
  }
  if (error instanceof Anthropic.APIConnectionError) return of("failed", "A conexão com o provedor falhou.");
  if (error instanceof Anthropic.APIError) {
    return of("failed", `O provedor recusou o pedido: ${error.apiMessage ?? error.message}`);
  }
  if (error instanceof Anthropic.AnthropicError) return of("unreadable", "A resposta do provedor chegou quebrada.");
  return of("failed", error instanceof Error ? error.message : String(error));
}
