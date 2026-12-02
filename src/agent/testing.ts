/** A provider that follows a script, and a runner over an in-memory database. Only for tests. */
import { MemoryDriver } from "@/lib/db/testing";
import type { FetchedPage } from "@/lib/ipc";
import { listMessages, mustGetRun } from "@/repo/agent";
import type { Ctx } from "@/repo/core";
import { createRegistry, TOOLS } from "./registry";
import { AgentRunner, type StartInput } from "./runner";
import type { ChatRequest, ChatResult, Provider, StopReason, StreamEvent, ToolResultBlock } from "./types";

export type Turn = (req: ChatRequest, onEvent: (event: StreamEvent) => void) => ChatResult | Promise<ChatResult>;

const USAGE = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function says(text: string, stopReason: StopReason = "end_turn"): Turn {
  return () => ({
    message: { role: "assistant", content: [{ type: "text", text }] },
    stopReason,
    usage: USAGE,
    egressId: null,
  });
}

let callCount = 0;

/** The model asks for tools, in order. */
export function calls(list: [name: string, input: unknown][], stopReason: StopReason = "tool_use"): Turn {
  return () => ({
    message: {
      role: "assistant",
      content: list.map(([name, input]) => ({ type: "tool_call", id: `call_${++callCount}`, name, input })),
    },
    stopReason,
    usage: USAGE,
    egressId: null,
  });
}

export class FakeProvider implements Provider {
  readonly id = "anthropic";
  /** What the model received, request by request. */
  readonly requests: ChatRequest[] = [];
  private readonly script: Turn[] = [];

  add(...turns: Turn[]): void {
    this.script.push(...turns);
  }

  async stream(req: ChatRequest, onEvent: (event: StreamEvent) => void): Promise<ChatResult> {
    this.requests.push({ ...req, messages: structuredClone(req.messages) });
    const turn = this.script.shift();
    if (!turn) throw new Error("O roteiro do provedor falso acabou.");
    return turn(req, onEvent);
  }
}

export class Harness {
  readonly db = new MemoryDriver();
  readonly user: Ctx = { db: this.db, actor: "user" };
  readonly provider = new FakeProvider();
  /** Native dialogs shown, and what the person answers. */
  readonly dialogs: { title: string; message: string }[] = [];
  answer = true;
  /** Runs whose network was stopped. */
  readonly stopped: string[] = [];
  runner = this.newRunner();

  /** Another runner over the same database, as after a restart. */
  newRunner(): AgentRunner {
    return new AgentRunner({
      db: this.db,
      registry: createRegistry(TOOLS),
      provider: () => this.provider,
      userCtx: (reason) => ({ db: this.db, actor: "user", reason }),
      confirm: async (title, message) => {
        this.dialogs.push({ title, message });
        return this.answer;
      },
      llmCancel: async (runId) => this.stopped.push(runId),
    });
  }

  /** Starts a run and waits until it stops. */
  async run(input: Partial<StartInput>, ...turns: Turn[]): Promise<string> {
    this.provider.add(...turns);
    const { runId } = await this.runner.start({
      investigationId: null,
      task: "username_search",
      prompt: "Pesquise ana_souza",
      ...input,
    });
    await this.runner.wait(runId);
    return runId;
  }

  /** The results the model received last in the session of the run. */
  async results(runId: string): Promise<ToolResultBlock[]> {
    const run = await mustGetRun(this.db, runId);
    const messages = (await listMessages(this.db, run.session_id)).map((m) => m.message);
    const last = messages.findLast((m) => m.role === "tool");
    return (last?.content ?? []).filter((b) => b.type === "tool_result");
  }
}

export function page(over: Partial<FetchedPage> = {}): FetchedPage {
  return {
    outcome: "ok",
    detail: null,
    url: "https://blog.example/ana",
    finalUrl: "https://blog.example/ana",
    httpStatus: 200,
    mime: "text/html",
    title: "Página da Ana",
    text: "Texto da página.",
    textTruncated: false,
    sha256: "a".repeat(64),
    size: 120,
    truncated: false,
    collectedAt: "2026-12-02T10:00:00.000Z",
    egressIds: [],
    ...over,
  };
}
