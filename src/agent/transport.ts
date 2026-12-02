/**
 * A `fetch` that goes through the Rust `llm_request`. The address and the key
 * never exist here: Rust knows the provider, reads the key from the keychain,
 * logs the body and only then sends it.
 */
import { ipc, isRunLimit, type LlmRequest, type LlmResponse } from "@/lib/ipc";
import { ProviderError, type ProviderId } from "./types";

export type LlmSend = (req: LlmRequest, onChunk: (chunk: Uint8Array) => void) => Promise<LlmResponse>;

/** What the HTTP answer does not tell: the log row, and a refusal of the native side. */
export interface Exchange {
  egressId: string | null;
  nativeError: unknown;
}

export interface TransportOptions {
  runId: string;
  provider: ProviderId;
  path: LlmRequest["path"];
  send?: LlmSend;
}

const FORWARDED = ["accept", "anthropic-version", "anthropic-beta"];

export function llmFetch(opts: TransportOptions, exchange: Exchange): typeof fetch {
  const send = opts.send ?? ipc.llmRequest;

  return (_input, init) =>
    new Promise<Response>((resolve, reject) => {
      const headers = new Headers(init?.headers);
      const request: LlmRequest = {
        runId: opts.runId,
        provider: opts.provider,
        path: opts.path,
        headers: FORWARDED.flatMap((name): [string, string][] => {
          const value = headers.get(name);
          return value === null ? [] : [[name, value]];
        }),
        body: String(init?.body ?? ""),
      };

      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
      let state: "waiting" | "open" | "closed" = "waiting";

      const open = () => {
        if (state === "waiting") {
          resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
        }
        state = "open";
      };
      const fail = (error: unknown) => {
        if (state === "open") controller.error(error);
        else reject(error);
        state = "closed";
      };

      const { signal } = init ?? {};
      const onAbort = () => fail(new DOMException("aborted", "AbortError"));
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });

      const onChunk = (chunk: Uint8Array) => {
        if (state === "closed") return;
        open();
        controller.enqueue(chunk);
      };
      const onEnd = (res: LlmResponse) => {
        exchange.egressId = res.egressId;
        if (state === "closed") return;
        if (res.status < 200 || res.status >= 300) return resolve(errorResponse(res));
        open();
        controller.close();
      };
      const onError = (error: unknown) => {
        if (state === "closed") return;
        exchange.nativeError = error;
        if (state === "open") fail(error);
        else resolve(nativeRefusal());
      };

      void send(request, onChunk)
        .then(onEnd, onError)
        .finally(() => signal?.removeEventListener("abort", onAbort));
    });
}

function errorResponse(res: LlmResponse): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (res.retryAfter) headers.set("retry-after", res.retryAfter);
  return new Response(res.errorBody ?? "", { status: res.status, headers });
}

/** Asking again would get the same refusal, so the SDK is told not to. */
function nativeRefusal(): Response {
  return new Response("{}", { status: 400, headers: { "content-type": "application/json", "x-should-retry": "false" } });
}

/** What the transport alone knows about a failure: we stopped it, or the native side refused. */
export function transportError(exchange: Exchange, signal: AbortSignal): ProviderError | null {
  if (signal.aborted) return new ProviderError("cancelled", "Execução cancelada.", exchange.egressId);
  const native = exchange.nativeError;
  if (native === null) return null;
  const message = native instanceof Error ? native.message : String(native);
  return new ProviderError(isRunLimit(native) ? "limit" : "failed", message, exchange.egressId);
}
