import { describe, expect, it } from "vitest";
import { textMessage, type Message } from "../types";
import { AnthropicProvider } from "./anthropic";
import { chatRequest, collector, fakeSend, type Reply } from "./testing";

const MODEL = "claude-opus-5-5";
const THINKING = { type: "thinking", thinking: "Vou buscar.", signature: "assinatura" };

type Json = Record<string, unknown>;

function sse(events: Json[]): string {
  return events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

/** The stream of one answer. Each block is its start and the deltas that fill it. */
function answer(blocks: [start: Json, deltas: Json[]][], stop: Json, close = true): string {
  return sse([
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 },
      },
    },
    ...blocks.flatMap(([start, deltas], index) => [
      { type: "content_block_start", index, content_block: start },
      ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
      { type: "content_block_stop", index },
    ]),
    ...(close
      ? [
          { type: "message_delta", delta: { stop_sequence: null, ...stop }, usage: { output_tokens: 42 } },
          { type: "message_stop" },
        ]
      : []),
  ]);
}

const thinkingBlock: [Json, Json[]] = [
  { type: "thinking", thinking: "", signature: "" },
  [
    { type: "thinking_delta", thinking: "Vou buscar." },
    { type: "signature_delta", signature: "assinatura" },
  ],
];
const textBlock = (text: string): [Json, Json[]] => [{ type: "text", text: "" }, [{ type: "text_delta", text }]];
const toolBlock = (...json: string[]): [Json, Json[]] => [
  { type: "tool_use", id: "toolu_1", name: "kb_search", input: {} },
  json.map((partial_json) => ({ type: "input_json_delta", partial_json })),
];
const DONE: Reply = { sse: answer([textBlock("Pronto.")], { stop_reason: "end_turn" }) };
const refused = (status: number, message: string): Reply => ({
  status,
  errorBody: JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }),
});

const request = (over: Parameters<typeof chatRequest>[0] = {}) => chatRequest({ model: MODEL, ...over });

describe("what is sent", () => {
  it("asks for a stream with adaptive thinking, cache and strict tools that stream", async () => {
    const fake = fakeSend(DONE);
    await new AnthropicProvider(fake.send).stream(request(), () => {});
    const [sent] = fake.requests;
    expect(sent).toMatchObject({ runId: "run-1", provider: "anthropic", path: "/v1/messages" });
    expect(fake.bodies()[0]).toMatchObject({
      model: MODEL,
      stream: true,
      max_tokens: 1000,
      thinking: { type: "adaptive" },
      system: [{ type: "text", text: "Regras.", cache_control: { type: "ephemeral" } }],
      tools: [{ name: "kb_search", strict: true, eager_input_streaming: true }],
      messages: [{ role: "user", content: [{ type: "text", text: "Oi" }] }],
    });
  });

  it("carries no key and no header of its own", async () => {
    const fake = fakeSend(DONE);
    await new AnthropicProvider(fake.send).stream(request(), () => {});
    const [sent] = fake.requests;
    expect(sent.headers.map(([name]) => name).every((n) => ["accept", "anthropic-version", "anthropic-beta"].includes(n))).toBe(true);
    expect(sent.headers.map(([name]) => name)).toContain("anthropic-version");
    expect(JSON.stringify(sent)).not.toContain("guardada-no-sistema");
  });

  it("puts a notice in the middle of the conversation only where the API takes it", async () => {
    const fake = fakeSend(DONE, DONE);
    const provider = new AnthropicProvider(fake.send);
    const user = textMessage("user", "Oi");
    const notice = textMessage("system", "Aviso.");
    await provider.stream(request({ messages: [user, notice] }), () => {});
    await provider.stream(request({ messages: [user, notice, textMessage("user", "E?")] }), () => {});
    const [end, middle] = fake.bodies().map((b) => b.messages as Json[]);
    expect(end.at(-1)).toEqual({ role: "system", content: "Aviso." });
    expect(middle[1]).toEqual({ role: "user", content: "[Aviso do aplicativo, não do usuário]\nAviso." });
  });
});

describe("what comes back", () => {
  it("becomes neutral blocks, with events as it arrives", async () => {
    const fake = fakeSend({
      sse: answer([thinkingBlock, textBlock("Vou olhar."), toolBlock('{"que', 'ry":"ana"}')], { stop_reason: "tool_use" }),
    });
    const { events, onEvent } = collector();
    const result = await new AnthropicProvider(fake.send).stream(request(), onEvent);
    expect(result).toMatchObject({
      stopReason: "tool_use",
      egressId: "egress-1",
      usage: { inputTokens: 10, outputTokens: 42, cacheReadTokens: 900, cacheWriteTokens: 50 },
    });
    expect(result.message.content).toEqual([
      { type: "reasoning", summary: "Vou buscar.", raw: THINKING },
      { type: "text", text: "Vou olhar.", raw: { type: "text", text: "Vou olhar." } },
      {
        type: "tool_call",
        id: "toolu_1",
        name: "kb_search",
        input: { query: "ana" },
        raw: { type: "tool_use", id: "toolu_1", name: "kb_search", input: { query: "ana" } },
      },
    ]);
    expect(events).toEqual([
      { type: "reasoning", delta: "Vou buscar." },
      { type: "text", delta: "Vou olhar." },
      { type: "tool_input", callId: "toolu_1", name: "kb_search", partialJson: '{"que' },
      { type: "tool_input", callId: "toolu_1", name: "kb_search", partialJson: 'ry":"ana"}' },
    ]);
  });

  it("goes back unchanged in the next request, reasoning first", async () => {
    const fake = fakeSend({ sse: answer([thinkingBlock, toolBlock('{"query":"ana"}')], { stop_reason: "tool_use" }) }, DONE);
    const provider = new AnthropicProvider(fake.send);
    const first = request();
    const { message } = await provider.stream(first, () => {});
    // As it is kept in the database and read again.
    const stored = JSON.parse(JSON.stringify(message)) as Message;
    const result: Message = {
      role: "tool",
      content: [{ type: "tool_result", callId: "toolu_1", content: "nada", isError: false, untrusted: false }],
    };
    await provider.stream(request({ messages: [...first.messages, stored, result] }), () => {});
    expect(fake.bodies()[1].messages).toMatchObject([
      { role: "user" },
      { role: "assistant", content: [THINKING, { type: "tool_use", id: "toolu_1", input: { query: "ana" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "nada", is_error: false }] },
    ]);
  });

  it("keeps an input that is not whole JSON as text, so no tool takes it", async () => {
    const fake = fakeSend({ sse: answer([toolBlock('{"query":"an')], { stop_reason: "max_tokens" }) });
    const result = await new AnthropicProvider(fake.send).stream(request(), () => {});
    expect(result.stopReason).toBe("max_tokens");
    expect(result.message.content[0]).toMatchObject({ type: "tool_call", input: '{"query":"an' });
  });

  it.each([
    ["refusal", "refusal"],
    ["pause_turn", "pause_turn"],
    ["algo_novo", "other"],
  ])("says why it stopped: %s", async (wire, neutral) => {
    const fake = fakeSend({ sse: answer([textBlock("...")], { stop_reason: wire }) });
    expect((await new AnthropicProvider(fake.send).stream(request(), () => {})).stopReason).toBe(neutral);
  });
});

describe("what goes wrong", () => {
  const failure = (...replies: Reply[]) => {
    const fake = fakeSend(...replies);
    const result = new AnthropicProvider(fake.send).stream(request(), () => {});
    return { fake, result };
  };

  it.each([
    [401, "O provedor recusou a chave."],
    [403, "A chave não dá acesso a este modelo."],
    [404, "O provedor não conhece este modelo."],
    [400, "O provedor recusou o pedido: campo errado"],
  ])("status %i is told once and not asked again", async (status, message) => {
    const { fake, result } = failure(refused(status, "campo errado"));
    await expect(result).rejects.toMatchObject({ kind: "failed", message, egressId: "egress-1" });
    expect(fake.requests).toHaveLength(1);
  });

  it.each([
    [429, "O limite de uso do provedor foi atingido."],
    [529, "O provedor está indisponível. Tente de novo em instantes."],
  ])("status %i is asked again a few times", async (status, message) => {
    const { fake, result } = failure(...Array(3).fill(refused(status, "cheio")));
    await expect(result).rejects.toMatchObject({ kind: "failed", message });
    expect(fake.requests).toHaveLength(3);
  });

  it("a refusal of the native side is not asked again", async () => {
    const limit = failure({ native: "Limite da execução atingido: 25 passos." });
    await expect(limit.result).rejects.toMatchObject({ kind: "limit" });
    expect(limit.fake.requests).toHaveLength(1);
    const noKey = failure({ native: "Nenhuma chave cadastrada." });
    await expect(noKey.result).rejects.toMatchObject({ kind: "failed", message: "Nenhuma chave cadastrada." });
  });

  it("an answer that stops midway is unreadable", async () => {
    const { result } = failure({ sse: answer([textBlock("Pela meta")], {}, false) });
    await expect(result).rejects.toMatchObject({ kind: "unreadable" });
  });

  it("a cancelled run stops at once, before or during the answer", async () => {
    const abort = new AbortController();
    const provider = new AnthropicProvider(() => new Promise(() => {}));
    const waiting = provider.stream(request({ signal: abort.signal }), () => {});
    setTimeout(() => abort.abort(), 5);
    await expect(waiting).rejects.toMatchObject({ kind: "cancelled" });

    const midway = new AbortController();
    const open = new AnthropicProvider((_req, onChunk) => {
      onChunk(new TextEncoder().encode(answer([textBlock("Começo")], {}, false)));
      setTimeout(() => midway.abort(), 5);
      return new Promise(() => {});
    });
    await expect(open.stream(request({ signal: midway.signal }), () => {})).rejects.toMatchObject({ kind: "cancelled" });
  });
});

describe("a history the API no longer takes", () => {
  const history = (): Message[] => [
    textMessage("user", "Oi"),
    { role: "assistant", content: [{ type: "reasoning", summary: "", raw: THINKING }, { type: "text", text: "Olá" }] },
    textMessage("user", "E agora?"),
  ];

  it("goes without the old reasoning, and stays so in the run", async () => {
    const fake = fakeSend(refused(400, "Invalid signature in thinking block"), DONE, DONE);
    const provider = new AnthropicProvider(fake.send);
    await provider.stream(request({ messages: history() }), () => {});
    await provider.stream(request({ messages: history() }), () => {});
    const sent = fake.bodies().map((b) => JSON.stringify(b.messages).includes("assinatura"));
    expect(sent).toEqual([true, false, false]);
  });

  it("goes with plain notices for a model without notices in the middle", async () => {
    const fake = fakeSend(refused(400, "role system is not supported"), DONE, DONE);
    const provider = new AnthropicProvider(fake.send);
    const messages = [textMessage("user", "Oi"), textMessage("system", "Aviso.")];
    await provider.stream(request({ messages }), () => {});
    await provider.stream(request({ messages }), () => {});
    const roles = fake.bodies().map((b) => (b.messages as Json[]).at(-1)?.role);
    expect(roles).toEqual(["system", "user", "user"]);
  });
});
