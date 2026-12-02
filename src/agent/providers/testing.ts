/** Stands for the Rust side of `llm_request`: answers in order and keeps what was asked. Only for tests. */
import type { LlmRequest, LlmResponse } from "@/lib/ipc";
import type { LlmSend } from "../transport";
import type { ChatRequest, StreamEvent } from "../types";

export interface Reply {
  /** Text of a stream that worked, sent a few bytes at a time. */
  sse?: string;
  status?: number;
  errorBody?: string;
  /** The native side refused before sending anything. */
  native?: string;
}

export function fakeSend(...replies: Reply[]): { send: LlmSend; requests: LlmRequest[]; bodies(): Record<string, unknown>[] } {
  const requests: LlmRequest[] = [];
  const send: LlmSend = async (request, onChunk) => {
    requests.push(request);
    const reply = replies.shift();
    if (!reply) throw new Error("Pedido a mais.");
    if (reply.native) throw new Error(reply.native);
    const bytes = new TextEncoder().encode(reply.sse ?? "");
    for (let i = 0; i < bytes.length; i += 7) onChunk(bytes.slice(i, i + 7));
    const response: LlmResponse = {
      egressId: `egress-${requests.length}`,
      status: reply.status ?? 200,
      retryAfter: reply.status ? "0.01" : null,
      bytes: bytes.length,
      errorBody: reply.errorBody ?? null,
    };
    return response;
  };
  return { send, requests, bodies: () => requests.map((r) => JSON.parse(r.body) as Record<string, unknown>) };
}

export function chatRequest(over: Partial<ChatRequest> = {}): ChatRequest {
  return {
    runId: "run-1",
    model: "modelo",
    system: "Regras.",
    messages: [{ role: "user", content: [{ type: "text", text: "Oi" }] }],
    tools: [
      {
        name: "kb_search",
        description: "Busca na base.",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string", minLength: 1 } },
          required: ["query"],
          additionalProperties: false,
        },
      },
    ],
    maxOutputTokens: 1000,
    signal: new AbortController().signal,
    ...over,
  };
}

export function collector(): { events: StreamEvent[]; onEvent: (event: StreamEvent) => void } {
  const events: StreamEvent[] = [];
  return { events, onEvent: (event) => events.push(event) };
}
