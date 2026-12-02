# Agent layer research: TypeScript agent loop in a Tauri 2 webview (checked 2026-12-02)

## 1. Vercel AI SDK: the current major is v7

**Versions**
- `ai@7.0.187` is the latest on npm (Apache-2.0, `engines: node>=22`). `ai@6.0.341` was also released on 2026-12-01, so v6 is still maintained ([releases](https://github.com/vercel/ai/releases), [npm](https://registry.npmjs.org/ai/latest)).
- AI SDK 7 shipped on 2026-06-25 ([blog](https://vercel.com/blog/ai-sdk-7)).
- v6 went GA on 2025-12-22 (secondary source: [issoh.co.jp](https://www.issoh.co.jp/tech/details/10402/)).

**What changes in v7** ([migration guide](https://ai-sdk.dev/docs/migration-guides/migration-guide-7-0))
- Packages are ESM-only.
- Renames: `system`→`instructions`, `stepCountIs`→`isStepCount`, `fullStream`→`stream`, `onFinish`→`onEnd`.
- `needsApproval` is deprecated in favour of `toolApproval`.
- The MCP HTTP/SSE transports now default to `redirect: 'error'` (redirects are blocked unless you opt in).
- Codemod: `npx @ai-sdk/codemod v7`.

**Agent loop** ([ToolLoopAgent reference](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent))
- `ToolLoopAgent` stops at `isStepCount(20)` by default. `isLoopFinished()` exists, but the docs warn it can run away.
- Other options: `prepareStep` (change model, tools or settings per step), `activeTools`, `toolCallConcurrency`, structured `output`, and `onStepError`/`onAbort`.
- `generate()` and `stream()` accept `abortSignal` and `timeout: {totalMs, stepMs, firstChunkMs, chunkMs}`. A timeout aborts with `TimeoutError`.
- v7 also adds:
  - typed `runtimeContext`, shared across steps and approval functions;
  - per-tool `toolsContext` / `contextSchema`;
  - a `reasoning` option that maps to each provider's native setting;
  - per-step performance stats.

**Human-in-the-loop** ([tool approvals](https://ai-sdk.dev/docs/agents/tool-approvals.md))
- `toolApproval` can be set per tool or as one function. Rules return `'not-applicable' | 'approved' | 'denied' | 'user-approval'`.
- Rule functions receive the typed input plus `messages` and `runtimeContext`, which is where taint-aware policy can plug in.
- A pending approval surfaces as a `tool-approval-request` part. You answer with a `tool-approval-response` and call the agent again; the SDK keeps no state between calls.
- `experimental_toolApprovalSecret` HMAC-signs requests, binding tool name, call ID and input. It rejects unsigned or invalid approvals (fail-closed).
- Limits: provider-executed tools and subagent tools cannot use `toolApproval`.

**Tools**
- Tools take zod or Standard Schema input schemas. Mastra and OpenAI Agents also accept zod 3.25 and 4.

**Custom fetch**
- Provider factories accept `fetch` ("Custom fetch implementation… can be used as a middleware to intercept requests"), plus `baseURL` and `headers` ([Anthropic provider](https://ai-sdk.dev/providers/ai-sdk-providers/anthropic), [intercepting fetch](https://ai-sdk.dev/examples/providers/intercepting-fetch-requests)).

**Providers**
- First-party: Anthropic, OpenAI, Google (in v7 `createGoogleGenerativeAI` is renamed `createGoogle`), and `@ai-sdk/openai-compatible`.
- OpenRouter: `@openrouter/ai-sdk-provider`. Its v7 line needs `ai@^7.0.144`; v6 users should pin 2.9.1 (Apache-2.0) ([repo](https://github.com/OpenRouterTeam/ai-sdk-provider)).
- Ollama: the community packages `ollama-ai-provider-v2` and `ai-sdk-ollama`. The docs say the latter has more reliable tool calling ([docs](https://ai-sdk.dev/providers/community-providers/ollama)). Ollama's own `/v1` endpoint also works with the openai-compatible provider.

**MCP client** ([docs](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools))
- `@ai-sdk/mcp` `createMCPClient` is not marked experimental.
- Transports: stdio, HTTP, SSE, and a custom `MCPTransport` interface. HTTP and SSE support OAuth.
- Also supports resources, prompts, completions and elicitation.

**Running in a browser: UNVERIFIED**
- The docs never say whether the core loop runs inside a browser or webview.
- The core is fetch and Web-Streams based, so it should work. The Node ≥22 requirement applies to Node runtimes.
- Prototype this in week 1.

## 2. Alternatives

| Option | Status (verified) | Fit |
|---|---|---|
| **Mastra** | `@mastra/core` 1.87.0; Apache-2.0 plus a source-available `ee/` licence; ~30k stars ([repo](https://github.com/mastra-ai/mastra)) | Depends on hono, ws, execa and posthog-node ([npm](https://registry.npmjs.org/@mastra/core/latest)), so it needs a Node sidecar, not the webview. Workflows, memory and Studio are more than one user needs. |
| **LangGraph.js / LangChain v1** | `@langchain/langgraph` 1.7.6, released 2026-12-01 ([releases](https://github.com/langchain-ai/langgraphjs/releases)) | `humanInTheLoopMiddleware` supports approve/edit/reject/respond but needs a checkpointer and `thread_id` ([docs](https://docs.langchain.com/oss/javascript/langchain/human-in-the-loop)). Heavy abstraction, Node-oriented. |
| **OpenAI Agents SDK JS** | `@openai/agents` 0.23.1, MIT, still 0.x ([npm](https://registry.npmjs.org/@openai/agents/latest)) | OpenAI-first. Has MCP, plus `RunState` and `RunToolApprovalItem` for HITL. Using other providers through the AI SDK adapter is UNVERIFIED. Supported runtimes are Node 22+, Deno and Bun. |
| **Raw provider SDKs** | n/a | Full control, but you rebuild multi-provider tool-call and stream normalisation yourself. |

## 3. Prompt-injection defenses, 2024–2026

**Framing**
- Simon Willison's "lethal trifecta" (2025-06-16) is private data plus untrusted content plus a way to send data out ([post](https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/)).
- Meta's "Agents Rule of Two" (2025-10-31) says one session should not combine all three of: [A] untrusted input, [B] sensitive data, and [C] changing state or communicating externally. If it must, it needs human-in-the-loop approval ([Meta](https://ai.meta.com/blog/practical-ai-agent-security/)).
- An OSINT agent always has [A] and [B], so [C] must be gated. Outbound network requests count as [C], because a URL or query string can carry data out.

**Heuristic layers (useful, not a guarantee)**
- Spotlighting (Microsoft, 2024-03) uses delimiting, datamarking or encoding. It cut attack success from >50% to <2% on GPT models ([arXiv 2403.14720](https://arxiv.org/abs/2403.14720)).
- "The Attacker Moves Second" (2025-10, USENIX Sec '26) used adaptive attacks against 12 published defenses. Attack success was >90% for most, even though most originally reported near zero ([arXiv 2510.09023](https://arxiv.org/abs/2510.09023)).
- So detectors and prompt tricks are defense in depth only.

**Design-level defenses**
- **CaMeL** (DeepMind, 2025-03, v2 2025-06): a privileged LLM writes a plan from the trusted query, and a quarantined LLM handles untrusted data. Capabilities and taint are enforced when tools are called. It solves 77% of AgentDojo tasks with provable security, against 84% undefended ([arXiv 2503.18813](https://arxiv.org/abs/2503.18813)).
- **FIDES** (Microsoft, 2025): confidentiality and integrity labels with deterministic policy enforcement ([arXiv 2505.23643](https://arxiv.org/abs/2505.23643)).
- **"Design Patterns for Securing LLM Agents"** (2025-06) ([arXiv 2506.08837](https://arxiv.org/abs/2506.08837)). Pattern names are from memory, not the abstract: Action-Selector, Plan-Then-Execute, LLM Map-Reduce, Dual LLM, Code-Then-Execute, Context-Minimization.
- **2026 follow-ups:**
  - Multi-agent "boundary laundering": untrusted output from one agent becomes trusted input to the next ([arXiv 2610.05640](https://arxiv.org/html/2610.05640)).
  - PACE, Progent and Conflux ([arXiv 2611.08768](https://arxiv.org/pdf/2611.08768)).
  - Open gap: labelling provenance of tool outputs that sit in the context window.

**Practical consensus**
- Tool allow-lists and least privilege.
- Taint that escalates privileged calls to approval.
- Structured extraction by a tool-less reader model.
- Output sanitisation: no raw HTML, and no auto-loading of remote images, which are an exfiltration channel.

## 4. Web search and reader APIs

| Service | Pricing / free tier (fetched today) | Notes |
|---|---|---|
| **Brave Search API** | Search $5 per 1k; $5 free credits a month (the headline says "up to $20"); 50 QPS ([page](https://brave.com/search/api/)) | Independent index. The FAQ says storing results or training on them **needs a custom plan**, so keep URLs only and fetch the pages yourself as evidence. |
| **Tavily** ("by Nebius") | Free 1,000 credits a month; pay-as-you-go $0.008 per credit; $30/mo for 4k credits ([pricing](https://www.tavily.com/pricing)). Basic search 1 credit, advanced 2; extract 1 credit per 5 URLs ([credits](https://docs.tavily.com/documentation/api-credits)) | Returns LLM-ready content. The Nebius relationship is not explained. |
| **Exa** | $10 free credits a month; search $4–$15 per 1k depending on mode; contents $1 per 1k pages ([pricing](https://exa.ai/pricing)) | Semantic search. Zero Data Retention only on Growth and above. |
| **SearXNG** | Free, self-hosted; AGPL-3.0; 40.1k stars; last commit 2026-12-01 ([repo](https://github.com/searxng/searxng)) | The JSON format has to be enabled in `settings.yml`. It scrapes upstream engines, which often block or CAPTCHA it. Per the project's constraints, disable blocked engines and never route around them. |
| **Jina Reader** (now Elastic) | No key: 20 RPM, and `s.jina.ai` is blocked. Free key: 10M tokens, Reader 500 RPM, Search 100 RPM ([page](https://jina.ai/reader/)) | States it respects site access controls and does not bypass anti-bot measures. robots.txt checking is opt-in via the `X-Robots-Txt` header. |

**OPSEC:** every third-party search or reader call tells that vendor who you are investigating.

## Recommendation for this project

1. **Framework:** AI SDK v7 (`ai@7.0.x`, `ToolLoopAgent`, `toolApproval`), loop running in the webview. Pin exact versions. Skip Mastra, LangGraph and OpenAI Agents. If running in the webview fails the week-1 spike, fall back to a Node 24 sidecar running the same code.

2. **Rust is the policy enforcement point; the webview is not trusted.**
   - Tauri CSP: `connect-src ipc: http://ipc.localhost` only, so the webview cannot reach the internet directly.
   - Use Tauri 2 capabilities to scope which commands the webview can call.
   - Every tool command re-checks permission class, taint and budget on the Rust side. The `toolApproval` and `prepareStep`/`activeTools` logic in TypeScript is only UX.

3. **Key-free providers via a custom fetch.**
   - Every provider gets `fetch: rustFetch` and `apiKey: "managed"`.
   - `rustFetch` calls `invoke('llm_request', {provider, url, body}, channel)`. Rust checks the host against an allow-list (each provider's official host plus `localhost:11434` for Ollama), reads the key from the OS keychain with the `keyring` crate, and sets `x-api-key` / `Authorization` / `x-goog-api-key`.
   - Rust streams SSE chunks back over `tauri::ipc::Channel` into a `ReadableStream`, and wires `AbortSignal` to a cancel command.
   - Map role aliases with `customProvider`: `planner` (Claude/GPT-class), `reader` (cheap, no tools), `local` (Ollama through `@ai-sdk/openai-compatible`).

4. **Tool registry with permission classes**, declared in Rust and mirrored as zod schemas:

| Class | Examples | Policy |
|---|---|---|
| R0 local-read | KB query, read evidence | auto |
| R1 net-read | search, fetch URL | auto within budget, then taint the run |
| W1 kb-write | add entity, add claim | auto, but saved as `claim`/`inference` with agent provenance and pending review |
| W2 destructive/merge | delete, merge identities, promote to `fact` | always approval |
| X external | anything that posts, logs in or contacts someone | not implemented |
| MCP / Python | MCP tools, Python helper | approval by default until the user reclassifies the tool |

5. **Taint and approval queue.**
   - When an R1 or MCP result enters context, the run is marked `tainted` in Rust and in `runtimeContext`.
   - After that, R1 calls auto-run only if they pass deterministic exfiltration checks:
     - the URL appeared verbatim in the user prompt or an earlier tool output;
     - the domain is not on the deny-list;
     - the query length is capped;
     - the arguments contain no base64 or high-entropy blobs and no substrings from the private KB.
   - Anything that fails escalates to `user-approval`. W2 always escalates.
   - Pending approvals live in an SQLite `approvals` table. Messages are persisted, and the run resumes with `tool-approval-response`.
   - For W2, confirm through a native Rust dialog (`tauri-plugin-dialog`) so a compromised webview cannot approve on its own.

6. **Dual-LLM reading.** Raw pages go only to the tool-less `reader` model, with zod structured output (`{handles[], links[], claims[], bio:string}`). Free-text fields are spotlighted with a random per-run delimiter plus datamarking before the planner sees them. Never put raw HTML in the planner's context.

7. **Rendering.**
   - Sanitised markdown only: no `rehype-raw`, remote images blocked, links show the full domain and open through Rust `open_url`.
   - Fetched HTML is never rendered. Show extracted text or a Playwright screenshot from the vault.

8. **Budgets.**
   - Steps: `isStepCount(25)`.
   - Time: `timeout {totalMs: 15m, stepMs: 120s, chunkMs: 30s}`.
   - Spend: a per-run token/$ cap enforced in `onStepEnd` via abort.
   - Concurrency: `toolCallConcurrency: 4`.
   - Per-domain rate limits: a Rust token bucket that honours `Retry-After`. A 403, 429 or CAPTCHA is terminal for that domain: no retries, no workarounds.

9. **Logging and provenance.**
   - SQLite tables `agent_runs`, `agent_steps` and `tool_calls` record args, sha256 of the result, taint label, approval decision, tokens and cost.
   - Raw outputs go to the evidence vault. Each agent-created fact references its `tool_call_id`.
   - Use an AI SDK 7 `registerTelemetry` sink or the `onStepEnd`/`onToolExecutionEnd` callbacks to write locally; no cloud telemetry.

10. **MCP.** Rust runs servers with `rmcp`, which implements the 2026-07-28 spec and handles child-process stdio and streamable HTTP ([repo](https://github.com/modelcontextprotocol/rust-sdk)). The webview's `createMCPClient` connects through a custom `MCPTransport` bridged over IPC. All MCP outputs count as untrusted.

11. **Search stack.**
   - Default: self-hosted SearXNG, using only engines that are not blocked.
   - Paid fallback: Brave API.
   - Exa: optional, for semantic "find pages about X" queries.
   - Page reading: local Rust fetch plus readability. Jina is an opt-in fallback for JS-heavy pages, ahead of Playwright.
   - Show a per-call OPSEC warning when a target string would go to a third-party API.

**UNVERIFIED:**
- the AI SDK core loop running inside the Tauri webview;
- `WorkflowAgent` being usable without Vercel infrastructure;
- the current status of the OpenAI Agents AI SDK adapter;
- the names of the design patterns in 2506.08837;
- whether Mastra's posthog telemetry is on by default.