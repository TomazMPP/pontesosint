import { describe, expect, it } from "vitest";
import { textMessage, type Message } from "../types";
import { OpenAiCompatibleProvider } from "./openai";
import { chatRequest, collector, fakeSend, type Reply } from "./testing";

const sse = (...chunks: unknown[]): Reply => ({
  sse: `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`,
});
const delta = (delta: unknown, finish_reason: string | null = null) => ({ choices: [{ delta, finish_reason }] });
const DONE = sse(delta({ content: "Pronto." }), delta({}, "stop"));

const call = (index: number, part: Record<string, unknown>) => delta({ tool_calls: [{ index, ...part }] });

describe("what is sent", () => {
  it("goes to the path of each provider, with its name for the limit", async () => {
    for (const [id, path, limit] of [
      ["openai", "/v1/chat/completions", "max_completion_tokens"],
      ["openrouter", "/api/v1/chat/completions", "max_tokens"],
      ["abliteration", "/v1/chat/completions", "max_tokens"],
      ["ollama", "/v1/chat/completions", "max_tokens"],
    ] as const) {
      const fake = fakeSend(DONE);
      await new OpenAiCompatibleProvider(id, fake.send).stream(chatRequest(), () => {});
      expect(fake.requests[0]).toMatchObject({ provider: id, path, headers: [] });
      expect(fake.bodies()[0]).toMatchObject({ stream: true, stream_options: { include_usage: true }, [limit]: 1000 });
      expect(fake.bodies()[0].tools).toMatchObject([{ type: "function", function: { name: "kb_search" } }]);
    }
  });

  it("turns notices, calls and results into the messages of the format", async () => {
    const fake = fakeSend(sse(call(0, { id: "c1", function: { name: "kb_search", arguments: "{}" } }), delta({}, "tool_calls")), DONE);
    const provider = new OpenAiCompatibleProvider("openai", fake.send);
    const { message } = await provider.stream(chatRequest(), () => {});
    const result: Message = {
      role: "tool",
      content: [{ type: "tool_result", callId: "c1", content: "falhou", isError: true, untrusted: false }],
    };
    const messages = [textMessage("user", "Oi"), message, result, textMessage("system", "Aviso.")];
    await provider.stream(chatRequest({ messages }), () => {});
    expect(fake.bodies()[1].messages).toEqual([
      { role: "system", content: "Regras." },
      { role: "user", content: "Oi" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "c1", type: "function", function: { name: "kb_search", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "c1", content: "Erro: falhou" },
      { role: "user", content: "[Aviso do aplicativo, não do usuário]\nAviso." },
    ]);
  });
});

describe("what comes back", () => {
  it("puts text, reasoning, parallel calls and usage together", async () => {
    const fake = fakeSend(
      sse(
        delta({ reasoning: "Penso. " }),
        delta({ content: "Olá, " }),
        delta({ content: "já vou." }),
        call(0, { id: "c1", function: { name: "kb_search", arguments: "" } }),
        call(1, { id: "c2", function: { name: "kb_search", arguments: '{"query":"b"}' } }),
        call(0, { function: { arguments: '{"query":' } }),
        call(0, { function: { arguments: '"ação"}' } }),
        delta({}, "tool_calls"),
        { choices: [], usage: { prompt_tokens: 100, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 60 } } },
      ),
    );
    const { events, onEvent } = collector();
    const result = await new OpenAiCompatibleProvider("openrouter", fake.send).stream(chatRequest(), onEvent);
    expect(result).toMatchObject({
      stopReason: "tool_use",
      egressId: "egress-1",
      usage: { inputTokens: 40, outputTokens: 7, cacheReadTokens: 60, cacheWriteTokens: 0 },
    });
    expect(result.message.content).toMatchObject([
      { type: "reasoning", summary: "Penso. " },
      { type: "text", text: "Olá, já vou." },
      { type: "tool_call", id: "c1", input: { query: "ação" } },
      { type: "tool_call", id: "c2", input: { query: "b" } },
    ]);
    expect(events.map((e) => e.type)).toEqual(["reasoning", "text", "text", "tool_input", "tool_input", "tool_input"]);
  });

  it("keeps an input that is not JSON as text, so no tool takes it", async () => {
    const fake = fakeSend(sse(call(0, { id: "c1", function: { name: "kb_search", arguments: '{"q' } }), delta({}, "length")));
    const result = await new OpenAiCompatibleProvider("ollama", fake.send).stream(chatRequest(), () => {});
    expect(result.stopReason).toBe("max_tokens");
    expect(result.message.content).toMatchObject([{ input: '{"q' }]);
  });

  it.each([
    ["stop", "end_turn"],
    ["content_filter", "refusal"],
    ["algo_novo", "other"],
  ])("says why it stopped: %s", async (wire, neutral) => {
    const fake = fakeSend(sse(delta({ content: "..." }), delta({}, wire)));
    expect((await new OpenAiCompatibleProvider("openai", fake.send).stream(chatRequest(), () => {})).stopReason).toBe(neutral);
  });
});

describe("what goes wrong", () => {
  const failure = (reply: Reply) => new OpenAiCompatibleProvider("openai", fakeSend(reply).send).stream(chatRequest(), () => {});

  it.each<[Reply, string, string]>([
    [{ status: 401, errorBody: "{}" }, "failed", "O provedor recusou a chave."],
    [{ status: 429, errorBody: "{}" }, "failed", "O limite de uso do provedor foi atingido."],
    [{ status: 400, errorBody: '{"error":{"message":"campo"}}' }, "failed", "O provedor recusou o pedido: campo"],
    [{ native: "Limite da execução atingido: 25 passos." }, "limit", "Limite da execução atingido: 25 passos."],
    [sse({ error: { message: "caiu" } }), "failed", "O provedor recusou o pedido: caiu"],
    [{ sse: "data: {quebrado\n\n" }, "unreadable", "A resposta do provedor chegou quebrada."],
    [sse(delta({ content: "Pela meta" })), "unreadable", "A resposta do provedor chegou quebrada."],
  ])("%j", async (reply, kind, message) => {
    await expect(failure(reply)).rejects.toMatchObject({ kind, message });
  });

  it("a cancelled run stops at once", async () => {
    const abort = new AbortController();
    const provider = new OpenAiCompatibleProvider("ollama", () => new Promise(() => {}));
    const waiting = provider.stream(chatRequest({ signal: abort.signal }), () => {});
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ kind: "cancelled" });
  });
});
