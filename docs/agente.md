# Agente de IA

Especificação do M7. Estado em 2026-12-02: a parte do Rust existe (proxy do
modelo, busca web, leitura de URL, registro de saída, orçamento de rede e
taint), com testes contra servidores locais e nenhuma chamada a um provedor
real. Nada a usa ainda: não há loop, o painel é um placeholder e o SDK não está
instalado.

Legenda: **Status: implementado** (existe e tem teste ou uso), **Status:
parcial** (existe só em parte) e **Status: planejado (Mx)** (ainda não existe).
"A verificar no spike do M7" marca o que não está na documentação consultada
nem foi testado.

## Resumo

- Loop próprio em TypeScript, no webview, sobre uma interface `Provider`. Dois
  adaptadores: Anthropic (SDK oficial `@anthropic-ai/sdk`) e compatível com
  OpenAI (OpenAI, OpenRouter, Ollama).
- Rede e chaves só no Rust. O adaptador chama o comando `llm_request`, que
  valida o host numa allow-list, lê a chave do keychain e devolve o stream por
  `Channel`. A chave nunca chega ao webview.
- Modelo padrão `claude-opus-5-5`, thinking adaptativo, streaming.
- O modelo só age por ferramentas registradas. Cada uma tem classe de
  permissão, schema zod e efeito de taint, e monta `Ctx` com ator
  `agent:<run>`.
- Tudo o que o agente escreve entra como pendente, nunca como `fact`. Merge,
  exclusão, promoção de status e envio externo com dados da investigação pedem
  aprovação.
- Conteúdo externo é dado, não instrução: spotlighting, HTML buscado nunca é
  renderizado, o run fica contaminado (taint) e a rede passa a exigir
  aprovação.
- O provedor de LLM é um terceiro: contexto mínimo e sob demanda, prévia e
  registro de tudo o que sai, provedor local opcional por investigação.
- A regra de escrita vive nos repositórios e nos triggers. O Rust controla
  rede, chaves, orçamentos de rede e o registro do que sai.

Regras do spec que este documento atende:

> "O agente nunca deverá transformar automaticamente uma hipótese em fato.
> Mudanças destrutivas, consolidação de identidades e operações externas
> sensíveis deverão exigir aprovação."

> "As consultas devem respeitar as permissões das fontes, evitar contornar
> autenticação ou bloqueios e limitar a coleta a informações públicas
> legitimamente acessíveis."

> "As credenciais de APIs devem ser protegidas usando mecanismos seguros do
> sistema operacional."

> "O acesso dos agentes aos dados deve ser limitado às ações necessárias.
> Pesquisas externas não devem enviar automaticamente o conteúdo integral de uma
> investigação a terceiros."

## 1. O que já existe

| Peça | Onde | Status |
|---|---|---|
| Ator `agent:<run>`, `isMachine()`, `defaultReviewState()` (máquina grava `pending`) | `src/repo/core.ts` | implementado |
| Máquina não registra nem promove `fact` | `assertStatusAllowed()` em `src/repo/statements.ts`; triggers `attribute_machine_no_fact_ins/upd` e `relation_machine_no_fact_ins/upd` | implementado |
| Máquina não exclui, revisa, retrata, restaura nem desvincula | `assertHuman` nos repositórios | implementado |
| Máquina só edita linha da própria execução e `pending` | `assertEditable` em `src/repo/core.ts` | implementado |
| Tabelas `agent_session`, `agent_message`, `agent_run`, `agent_tool_call`, `approval` | `src-tauri/migrations/0001_init.sql` | parcial: tabelas e travas, sem repositório |
| Chaves no keychain (`anthropic`, `openai`, `openrouter`, `brave`, `tavily`, `exa`) | `src-tauri/src/secrets.rs`; comandos `secret_set`, `secret_delete`, `secret_status` | implementado |
| Diálogo nativo de confirmação | `native_confirm` em `src-tauri/src/commands.rs`; `ipc.confirm()` em `src/lib/ipc.ts` | implementado |
| CSP com `connect-src ipc: http://ipc.localhost` | `src-tauri/tauri.conf.json` | implementado: o webview não alcança a internet |
| Proxy do modelo: `llm_request`, `llm_cancel` | `src-tauri/src/llm/mod.rs`; `ipc.llmRequest`, `ipc.llmCancel` | implementado |
| Ferramentas de rede: `web_search`, `fetch_url` | `search.rs`, `fetch.rs`, `net.rs` e `html.rs` em `src-tauri/src/tools/`; `ipc.webSearch`, `ipc.fetchUrl` | implementado |
| Saída para a rede: run em andamento, política, orçamento, registro, cancelamento e limite por host | `src-tauri/src/egress.rs` | implementado |
| `@anthropic-ai/sdk` | não instalado | planejado (M7) |
| Painel do agente | `src/features/agent/AgentPanel.tsx` (só texto fixo) | planejado (M7) |

## 2. Objetivos e limites

Status: planejado (M7).

O agente ajuda o analista dentro de uma investigação:

- buscar e resumir o que já está na base;
- propor entidades, atributos, relações e notas, sempre citando evidência;
- rodar consultas públicas: busca web, leitura de URL, verificação de username;
- organizar o canvas;
- propor trechos de relatório.

Fora do MVP:

- afirmar fato, revisar, fazer merge ou excluir por conta própria;
- executar código, shell, Python ou ferramentas MCP;
- postar, fazer login, mandar mensagem ou contatar alguém (classe X);
- contornar login, captcha, bloqueio ou limite de taxa;
- usar as ferramentas de servidor do provedor (busca e fetch da Anthropic);
- multiagente (pós-MVP).

## 3. Modelo de confiança

Status: parcial. Banco, repositórios e a parte do Rust existem; o loop, as
ferramentas e as aprovações são planejados (M7).

**Decisão: o webview é código confiável.** A pesquisa
([pesquisa/agent-layer.md](pesquisa/agent-layer.md)) recomenda o oposto: Rust
como ponto de aplicação da política, webview não confiável e comandos Rust
tipados. Escolhemos uma ponte SQL crua, mas protegida (`db_select`,
`db_execute`, `db_batch` com `authorize_bridge` em `src-tauri/src/db.rs`).
Motivo: uma só camada de repositórios serve o app (bridge Rust), os testes
(better-sqlite3) e o preview no navegador (WASM). Custo: o webview precisa
continuar sendo só código nosso, porque um XSS teria acesso total ao banco.

Consequências:

- O ator é definido pelo nosso TypeScript, nunca pelo modelo. O modelo não tem
  como pedir `user`.
- O agente só age por funções de ferramenta que montam `Ctx` com
  `actor: agent:<runId>`. Nenhuma ferramenta aceita `Ctx` vindo do modelo.
- Risco residual de XSS: CSP restrita, React escapando texto, HTML buscado
  nunca renderizado, imagens remotas bloqueadas (`img-src 'self' data: blob:`).
- Rede só pelo Rust. Se o SDK tentar um `fetch` direto, a CSP bloqueia.
- SQLCipher fica para o M9.

| Regra | Hoje | No M7 |
|---|---|---|
| Ator correto | TS monta `Ctx`; `userCtx()` em `src/lib/db/index.ts` | ferramentas montam `Ctx` de agente; ação aprovada roda com `userCtx` |
| Nunca `fact` vindo de máquina | repositório e trigger | igual |
| Escrita de máquina entra `pending` | `defaultReviewState()` | igual |
| Excluir, revisar | repositório (`PermissionError`) | igual, mais a fila de aprovação |
| Rede | só por comandos Rust, com allow-list de provedor e regra de endereço público | igual |
| Chaves | keychain; o webview só sabe se existe; o Rust põe o header e a chave nunca volta ao webview | igual |
| Orçamentos | pedidos ao modelo, chamadas de rede e domínios no Rust | mais passos, tempo e tokens no TS |
| Registro do que sai | o Rust grava o corpo exato antes de enviar | igual |
| Aprovação | tabela `approval` sem uso | fila no painel do agente e na aba Aprovações da Revisão; `native_confirm` nas críticas |

Limite honesto: `native_confirm` é chamado pelo webview e devolve um booleano
ao webview. Ele protege contra o modelo (o texto do diálogo é nosso e a decisão
é humana), não contra um webview comprometido. A pesquisa propõe que o Rust
execute a ação depois do diálogo, o que só funciona se a escrita também sair do
webview. Isso contraria a decisão da ponte SQL.

### Lacunas do primeiro levantamento

Status: fechadas nos repositórios, na migração `0002` e na `0003`, que exige
`decided_by = 'user'` para `positive` e `negative` em `match_judgement`
([modelo-de-dados.md](modelo-de-dados.md), seções 6 e 7).

## 4. Arquitetura

Status: parcial. O lado Rust existe; o TypeScript é planejado (M7).
Decisões registradas em [decisoes.md](decisoes.md) (ADR-009 para o loop e o SDK, ADR-014 para a rede
só pelo Rust). Pastas previstas em [arquitetura.md](arquitetura.md):
`src/agent/` (loop, provedores, ferramentas, política) e `src-tauri/src/llm/`
(proxy).

```
AgentPanel (React)
  └─ AgentRunner (loop TS) ─ grava agent_* e approval por um repositório novo
       ├─ Provider.stream()
       │    ├─ AnthropicProvider    (@anthropic-ai/sdk com fetch próprio)
       │    └─ OpenAICompatProvider (OpenAI, OpenRouter, Ollama)
       │          └─ invoke("llm_request", ..., Channel)
       │                └─ Rust: allow-list, orçamento, registro, keychain, reqwest
       └─ ToolRegistry
            ├─ ferramentas locais → repositórios (Ctx agent:<run>) → SqlDriver → db_*
            └─ ferramentas de rede → comandos Rust (busca, fetch, username)
```

### 4.1 Loop

1. Montar o pedido: prompt de sistema fixo, ferramentas da tarefa, histórico
   da sessão.
2. `provider.stream()` com `AbortSignal`. O painel mostra o texto e o resumo
   do raciocínio em tempo real.
3. Tratar o motivo de parada (tabela abaixo).
4. Para cada chamada de ferramenta: validar a entrada com zod (`safeParse`),
   checar classe, lista da tarefa, taint e orçamento. Se precisar de
   aprovação, gravar `approval`, marcar o run `waiting_approval` e esperar.
5. Executar, gravar `agent_tool_call` e montar o resultado com spotlighting
   quando o conteúdo não é confiável.
6. Devolver todos os resultados do turno numa única mensagem. Falha vai com
   `is_error: true`.
7. Repetir até `end_turn`, orçamento esgotado, recusa ou cancelamento.

| Motivo de parada (Anthropic) | Ação |
|---|---|
| `end_turn` | encerrar o run como `completed` |
| `tool_use` | executar as ferramentas (passo 4) |
| `max_tokens` com `tool_use` no turno | não executar; a entrada pode estar truncada |
| `refusal` | encerrar; mostrar `stop_details`; não executar as ferramentas do turno |
| `pause_turn` | só ocorre com ferramentas de servidor, que não usamos; registrar como erro |
| `stop_sequence` | encerrar o turno |

**Por que loop próprio.**

| Opção | Avaliação |
|---|---|
| Loop próprio sobre `Provider` | escolhido: pausa de aprovação persistida no banco, taint entre passos, provedores trocáveis, sem framework extra no webview, e um provedor falso deixa o loop testável |
| Tool Runner do SDK (`client.beta.messages.toolRunner` com `betaZodTool`) | beta e só Anthropic; aprovação persistida e taint ficariam presos dentro de `run()` |
| Vercel AI SDK v7 (`ai@7.0.x`, `ToolLoopAgent`, `toolApproval`) | considerado; era a recomendação da pesquisa. Rodar o loop dele no webview não foi verificado, e ele põe mais uma abstração sobre o provedor |
| Mastra 1.87.0 | precisa de Node |
| LangGraph.js 1.7.6, OpenAI Agents JS 0.23.1 | mais peso do que o loop pede |

### 4.2 Adaptador Anthropic

Status: planejado (M7). Os parâmetros abaixo vêm da documentação do SDK
consultada (skill `claude-api`, arquivos de TypeScript). O resto está marcado.

- `model: "claude-opus-5-5"`.
- Neste modelo o thinking está sempre ligado: `thinking: { type: "adaptive" }`
  ou omitir. `type: "disabled"` e `budget_tokens` retornam 400.
- `output_config: { effort }` explícito. O padrão do modelo é `medium`;
  começamos com `high` e medimos custo no spike.
- `thinking.display: "summarized"` para o painel mostrar o resumo do
  raciocínio. Sem isso o texto de thinking chega vazio.
- Streaming com `client.messages.stream({...})` e `stream.finalMessage()` para
  obter a mensagem completa e o `stop_reason`.
- Ferramentas com `strict: true` (schemas com `additionalProperties: false`) e
  `eager_input_streaming: true`. Com eager input o servidor não valida a
  entrada, então o cliente valida com zod antes de executar. Só o erro de JSON
  do SDK conta como entrada inválida; erros de API (`Anthropic.APIError` e
  subclasses) sobem.
- `tool_choice` forçado (`any` ou `tool`) retorna 400 no Opus 5.5. Fica `auto`,
  e o prompt orienta.
- Sem prefill de assistente.
- Cache de prompt: o prefixo segue a ordem ferramentas, sistema, mensagens.
  Prompt de sistema e lista de ferramentas ficam fixos durante o run (nada de
  data e hora no sistema); `cache_control: { type: "ephemeral" }`; conferir
  `usage.cache_read_input_tokens`.
- Avisos do app no meio do run (taint, orçamento restante, plano editado) vão
  como mensagem `{ role: "system" }` dentro de `messages`. Pela documentação,
  ela carrega autoridade de operador e preserva o cache. Precisa vir depois de
  uma mensagem de usuário e não pode ser a primeira.
- O histórico só cresce. Com thinking preservado, reenviar mensagens antigas
  editadas que contêm blocos de thinking retorna 400. Por isso
  `agent_message.content` guarda o bloco original do provedor, além da forma
  neutra.
- Erros tipados: `Anthropic.RateLimitError`, `AuthenticationError`,
  `BadRequestError`, `APIError`. O cliente tem `maxRetries` (padrão 2) e
  `timeout` em milissegundos (padrão 10 min), a ajustar ao orçamento de tempo.

Não usamos:

- `web_search_20260209` e `web_fetch_20260209`. Rodam na Anthropic, fora da
  allow-list, dos orçamentos e do registro do Rust, e levam a consulta por
  mais um caminho.
- O Tool Runner (seção 4.1).

Avaliar no spike:

- `fallbacks` do lado do servidor (beta `server-side-fallback-2026-07-01`),
  para quando o modelo recusa.
- `output_config.task_budget` (beta `task-budgets-2026-03-13`, mínimo de 20.000
  tokens). É só indicativo; o orçamento que vale é o nosso (seção 10).

**Transporte.** A ideia é passar ao cliente um `fetch` próprio que chama
`llm_request`, uma `apiKey` fictícia (o Rust põe a verdadeira) e o endereço
base da API. A documentação consultada não descreve estes pontos, então todos
ficam **a verificar no spike do M7**:

- o nome e o contrato da opção de `fetch` próprio em `new Anthropic({...})`;
- o nome da opção de URL base no TypeScript;
- se o SDK recusa rodar em ambiente de navegador sem `dangerouslyAllowBrowser`,
  e o que essa opção desliga;
- montar um `Response` com `ReadableStream` alimentado pelo `Channel` sem
  quebrar o parser de SSE do SDK;
- o peso do SDK no bundle do Vite.

Plano B, se o SDK não rodar no webview: o adaptador lê direto do `Channel` os
eventos SSE documentados (`message_start`, `content_block_start`,
`content_block_delta` com `text_delta`, `thinking_delta` ou
`input_json_delta`, `content_block_stop`, `message_delta`, `message_stop`),
pelo mesmo `llm_request`, sem o SDK.

### 4.3 Comando `llm_request`

Status: implementado em `src-tauri/src/llm/mod.rs` e `src-tauri/src/egress.rs`.
No TypeScript, `ipc.llmRequest(request, onChunk)` em `src/lib/ipc.ts`.

```rust
#[tauri::command]
async fn llm_request(
    window: WebviewWindow,         // só a janela principal
    run_id: String,
    provider: String,              // "anthropic" | "openai" | "openrouter" | "ollama"
    path: String,                  // por exemplo "/v1/messages"
    headers: Vec<(String, String)>,
    body: String,                  // o JSON exato que vai sair
    on_chunk: Channel<InvokeResponseBody>, // bytes crus; chegam como ArrayBuffer
) -> AppResult<LlmResponseMeta>    // egressId, status, retryAfter, bytes, errorBody
```

O que o Rust faz, em ordem:

1. Resolve o host a partir de `provider` numa tabela fixa: o host oficial de
   cada provedor e `localhost:11434` para o Ollama. O webview não manda URL
   livre. `path` também passa por allow-list, e só `POST` é aceito.
2. Confere se o run existe e está `running`, a política da investigação
   (provedor local obrigatório, seção 9) e o orçamento do run (seção 10).
3. Grava o corpo no registro de saída (seção 11) antes de enviar.
4. Lê a chave do keychain (`SERVICE = "com.pontes.osint"`) e põe o header do
   provedor: `x-api-key` para a Anthropic, `Authorization: Bearer` para os
   compatíveis com OpenAI. Do webview só passam `accept`, `anthropic-version`
   e `anthropic-beta`; o resto, inclusive todo header de autenticação, é
   descartado. O `content-type` é sempre JSON. O Ollama não tem chave, e
   `secrets.rs` não tem entrada para ele.
5. Envia com `reqwest` em streaming e repassa os bytes pelo `Channel`. Não
   segue redirect e não usa o proxy do sistema.
6. Cancela a requisição quando o run é cancelado (`llm_cancel(run_id)`). O
   cancelamento vale para o run inteiro, inclusive as ferramentas de rede: nada
   mais sai por ele até o app fechar.

| Limite | Valor |
|---|---|
| Tempo total | 120 s |
| Silêncio entre bytes | 30 s |
| Corpo do pedido | 10 MB |
| Resposta | 20 MB |
| Corpo de erro | 64 KB |

Detalhes que o adaptador precisa saber:

- Só uma resposta 2xx passa pelo `Channel`. Nas outras o corpo vem em
  `errorBody`, com a chave trocada por `[chave]` se o provedor a repetir.
  Redirect chega como status 3xx.
- Blocos grandes do `Channel` podem chegar depois da resposta do comando.
  `ipc.llmRequest` espera todos antes de resolver.
- Cada pedido conta como um passo no orçamento, inclusive as retentativas do
  SDK (`maxRetries`).
- Mensagens de erro são nossas e não trazem chave, corpo nem endereço.

Só a janela principal pode chamar os comandos do agente. A checagem é em tempo
de execução (`window.label()`), não pelas capabilities: no Tauri 2, declarar
comandos do app no manifesto passa a exigir permissão para todos eles.

### 4.4 Adaptador compatível com OpenAI

Status: planejado (M7).

Um adaptador para o formato de chat com ferramentas que OpenAI, OpenRouter e
Ollama aceitam. Mesmo transporte (`llm_request`) e mesma interface `Provider`.
As diferenças entram em `Provider.capabilities`: sem controle de cache, sem
mensagem `system` no meio da conversa (vira uma mensagem de usuário marcada
como aviso do app), raciocínio e modo estrito variam por modelo. Entrada
inválida é recusada pelo zod do mesmo jeito. O formato exato do streaming de
chamadas de ferramenta em cada provedor e a qualidade das chamadas em modelos
locais ficam a verificar no spike do M7.

## 5. Interfaces TypeScript

Status: planejado (M7). Esboço; os nomes finais saem da implementação.

```ts
import { z } from "zod";
import type { Ctx } from "@/repo/core";

// ---------- provedor

export type ProviderId = "anthropic" | "openai" | "openrouter" | "ollama";

/** Bloco neutro. `raw` guarda o bloco original do provedor para reenvio sem edição. */
export type Block =
  | { type: "text"; text: string }
  | { type: "reasoning"; summary: string; raw?: unknown }
  | { type: "tool_call"; id: string; name: string; input: unknown; raw?: unknown }
  | { type: "tool_result"; callId: string; content: string; isError: boolean; untrusted: boolean };

export interface Message {
  role: "user" | "assistant" | "tool" | "system"; // "system": aviso do app no meio do run
  content: Block[];
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>; // JSON Schema gerado do zod, additionalProperties: false
}

export interface ChatRequest {
  runId: string;
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxOutputTokens: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max"; // só Anthropic
  signal: AbortSignal;
}

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "tool_input"; callId: string; name: string; partialJson: string };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export type StopReason =
  | "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause_turn" | "stop_sequence" | "other";

export interface ChatResult {
  message: Message;
  stopReason: StopReason;
  usage: Usage;
  refusalDetails?: unknown;
}

export interface Provider {
  id: ProviderId;
  capabilities: {
    promptCache: boolean;
    midRunSystem: boolean; // aceita mensagem system no meio do histórico
    strictTools: boolean;
    reasoningSummary: boolean;
  };
  stream(req: ChatRequest, onEvent: (e: StreamEvent) => void): Promise<ChatResult>;
}

// ---------- ferramentas

export type PermissionClass = "R0" | "R1" | "W1" | "W2";
/** Valores do CHECK de agent_tool_call.permission. */
export type DbPermission = "read" | "write" | "destructive" | "network" | "sensitive";

export interface TaintEffect {
  /** O resultado traz conteúdo não confiável e contamina o run. */
  taints: boolean | ((output: ToolOutput) => boolean);
  /** O que fazer se o run já estiver contaminado. */
  whenTainted: "allow" | "check_exfiltration" | "approval" | "deny";
}

export interface EgressPreview {
  recipient: string; // fornecedor ou host que recebe
  payload: string;   // exatamente o que sai
}

export interface RunState {
  runId: string;
  investigationId: string | null;
  tainted: boolean;
  seenUrls: Set<string>; // URLs que apareceram literalmente no prompt ou em saídas anteriores
  used: { steps: number; networkCalls: number; inputTokens: number; outputTokens: number };
}

export interface ToolCtx extends Ctx {
  actor: `agent:${string}`;
  runId: string;
  investigationId: string | null;
  signal: AbortSignal;
}

export interface ToolOutput {
  summary: string;  // vai para agent_tool_call.output
  forModel: string; // devolvido ao modelo, já com spotlighting se não for confiável
  untrusted: boolean;
  created?: { table: string; id: string }[];
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  permission: PermissionClass;
  dbPermission: DbPermission;
  input: S;
  taint: TaintEffect;
  egress?: (input: z.infer<S>) => EgressPreview | null;
  needsApproval?: (input: z.infer<S>, run: RunState) => ApprovalSpec | null;
  run(input: z.infer<S>, ctx: ToolCtx): Promise<ToolOutput>;
}

// ---------- aprovação

export type ApprovalKind =
  | "promote_fact" | "promote_status" | "merge" | "delete"
  | "retract" | "restore" | "unlink"
  | "external_send" | "external_scan" | "tainted_network"
  | "canvas_ops"; // reservado em canvas.md

export interface ApprovalSpec {
  kind: ApprovalKind;
  title: string; // montado pelo nosso código, nunca pelo modelo
  why: "class" | "taint" | "budget" | "policy";
  critical: boolean; // true: também pede native_confirm
  diff?: { before: unknown; after: unknown };
  egress?: EgressPreview;
}

export interface ApprovalRequest extends ApprovalSpec {
  id: string;         // approval.id
  runId: string;
  toolCallId: string; // agent_tool_call.id
  tool: string;
  input: unknown;     // entrada já validada pelo zod
  modelRationale?: string; // texto do modelo, exibido como citação não confiável
  createdAt: string;
}

export type ApprovalDecision =
  | { status: "approved"; editedInput?: unknown; note?: string }
  | { status: "rejected"; note?: string };
```

`agent_message.role` hoje aceita só `user`, `assistant` e `tool`. Guardar a
mensagem `system` exige mudar o `CHECK` (seção 11).

### Classes de permissão

Adaptadas de R0/R1/W1/W2/X da pesquisa.

| Classe | Exemplos | Política | `agent_tool_call.permission` |
|---|---|---|---|
| R0 leitura local | busca na base, ler entidade | automática | `read` |
| R1 leitura de rede | busca web, ler URL, varredura de username | busca e leitura de URL: automáticas dentro do orçamento até o taint, depois aprovação. Adaptadores como a varredura: aprovação sempre | `network` |
| W1 escrita na base | propor atributo, nota, nó no canvas | automática, sempre `pending`, nunca `fact` | `write` |
| W2 sempre aprovação | merge, excluir, promover status, envio externo | aprovação; `native_confirm` nas críticas | `destructive` ou `sensitive` |
| X externo | postar, fazer login, contatar | não implementado | nenhum |

## 6. Ferramentas

Status: planejado (M7), salvo indicação. Nomes provisórios. A coluna "Base"
aponta a função que já existe.

### Leitura local (R0)

| Ferramenta | Base | Observação |
|---|---|---|
| `kb_search` | `search(db, q, { kinds, investigationId, limit })` em `src/repo/search.ts` | `limit` com teto; escopo padrão: a investigação do run |
| `get_entity` | `getEntity`, `entityInvestigations`, `entityLabels` | |
| `list_attributes` | `listAttributes(db, entityId, f)` | traz `status`, `review_state`, `retracted_at` |
| `list_relations` | `listRelations`, `relationsAmong` | |
| `get_evidence` | `getEvidence`, `evidenceEntities`, `citationsOfEvidence` | só metadados por padrão; `content_text` só se pedido, e contamina o run |
| `citations_for` | `citationsFor(db, targetType, targetIds)` | `quote` é texto não confiável |
| `list_notes` | `listNotes(db, f)` | |
| `pending_review` | `pendingReview`, `pendingCounts` | |
| `entity_history` | `entityHistory` | |
| `sql_select` | `db.select`: ponte só leitura (`prepared.readonly()`), teto `MAX_ROWS = 50_000` | desligada por padrão; contamina o run |

`sql_select` é a mais perigosa das leituras. O `authorize_bridge` libera
leitura de todas as tabelas, então ela veria `setting`, `audit_log`, `agent_*`
e `approval`. Proposta: desligada por padrão, ligada só por tarefa, com teto de
linhas próprio bem abaixo de 50.000 e, se continuar existindo, um authorizer
dedicado do agente que nega essas tabelas (planejado).

O que conta como não confiável na leitura local: `evidence.content_text`,
`citation.quote`, a saída de `sql_select` e qualquer linha com `origin` igual a
`tool`, `agent` ou `import` (um rótulo vindo de um perfil coletado pode trazer
uma instrução). Linhas com `origin = 'user'` não contam. Na prática, quase todo
run que lê resultados de ferramenta fica contaminado; isso só limita a rede
automática.

### Leitura de rede (R1)

| Ferramenta | Base | Observação |
|---|---|---|
| `web_search` | comando Rust `web_search` (implementado) para Brave, Tavily ou Exa | a consulta vai ao fornecedor: prévia, registro, só seletores específicos |
| `fetch_url` | comando Rust `fetch_url` (implementado): baixa, extrai texto e guarda o bruto no cofre. A `evidence` com o `sha256` devolvido é criada pela ferramenta em TypeScript (planejado) | contamina o run; HTML nunca vai ao modelo nem à tela |
| `username_scan` | checador do WhatsMyName em Rust (M6, comando `wmn_scan`), com `tool_run` (`tool = 'wmn'`) e `tool_result` | aprovação `external_scan` com `native_confirm`, sempre; o agente recebe só um resumo (contagens e lista de `found` com URL), nunca corpos; cada "found" vira conta e `claim` pendentes, nunca identidade |

`username_scan` espalha o handle por cerca de 690 sites, e cada requisição
revela o nome investigado a um terceiro. Por isso pede aprovação sempre, mesmo
antes do taint, como define [ferramentas-osint.md](ferramentas-osint.md)
(seções 3.10 e 4.6). O mesmo vale para os próximos adaptadores de rede.

Como os comandos funcionam (`ipc.webSearch` e `ipc.fetchUrl`):

- Recebem o run e a linha de `agent_tool_call`, que precisa existir com
  `status = 'running'` e ser daquele run. Chamada negada ou à espera de
  aprovação não sai. A aprovação em si (taint, `tainted_network`) é conferida
  pelo loop, não pelo Rust.
- `outcome` é `ok`, `blocked`, `rate_limited`, `refused` (nossas regras
  barraram) ou `error`, com um código curto em `detail`. Bloqueio é resultado,
  nunca algo a contornar.
- `web_search`: consulta de 1 a 400 caracteres, numa linha; até 10 resultados
  com título, endereço e trecho, sem marcação. A resposta do fornecedor não é
  guardada, só o pedido (no registro). SearXNG não existe: falta decidir onde
  guardar o endereço da instância.
- `fetch_url`: só http e https, sem usuário e senha na URL. O endereço é
  conferido depois da resolução de nome e em cada redirect (até 5), e a conexão
  fica presa aos endereços conferidos. Barrados: loopback, privados, link-local,
  CGNAT, multicast, documentação, reservados e metadados de nuvem. A linha do
  registro é gravada antes da resolução de nome, que já revela o host.
- Página: até 2 MB e 20 s por pedido (acima de 2 MB o corpo é cortado e
  `truncated` avisa), texto até 200.000 caracteres. O HTML é lido sem executar
  nada; o que não é texto vai para o cofre com `detail = 'no_text'`. Resposta de
  erro não é guardada.
- User agent fixo e honesto, o mesmo do checador; sem cookies e sem `Referer`.
  Este documento não define regra para `robots.txt`, e os comandos não o
  consultam.

Fornecedores de busca, segundo a pesquisa (números não conferidos de novo):
Brave a US$ 5 por mil consultas, com plano específico para guardar resultados;
Tavily com 1.000 créditos grátis por mês; Exa com US$ 10 grátis por mês;
SearXNG próprio (AGPL). A pesquisa sugere SearXNG como padrão e Brave como
alternativa paga. Guardar resultados de busca como evidência depende dos termos
de cada fornecedor: a verificar.

### Escrita na base (W1)

A cadeia de proteção: o enum do zod não tem `fact`; `assertStatusAllowed()`
recusa `fact` de máquina; `defaultReviewState()` em `src/repo/core.ts` grava
`pending`; os triggers `*_machine_no_fact_*` barram no banco.

| Ferramenta | Base | Regra |
|---|---|---|
| `propose_entity` | `createEntity` | `pending`; seletores deduplicam por `dedupe_key` |
| `propose_attribute` | `addAttribute` | `status` em `claim`, `inference` ou `hypothesis`; pelo menos uma evidência existente, conferida antes e citada com `cite` pela mesma ferramenta |
| `propose_relation` | `addRelation` | igual |
| `add_note` | `createNote` | `pending`; inclusive `kind = 'conclusion'` |
| `cite_evidence` | `cite` | só em linhas `pending` criadas pelo agente |
| `add_to_investigation` | `addToInvestigation` | |
| `propose_match` | repositório de `match_judgement` (M5, ainda não existe) | `judgement = 'pending'`, `proposed_by = 'agent:<run>'`; a decisão é um pedido `merge` |
| `update_plan` | grava `agent_run.plan` (coluna proposta) | não toca a base |

### Canvas

Status: planejado (M3 para o barramento, M7 para o agente). A especificação
é [canvas.md](canvas.md), seção 11; aqui fica só o encaixe no registro de
ferramentas.

| Ferramenta | Classe | Faz |
|---|---|---|
| `canvas_read` | R0 (`read`) | resumo mínimo: ids, tipos, rótulos, status, confiança, nós fixados; nunca conteúdo de evidência nem corpo de nota |
| `canvas_apply` | W1 (`write`) | lote de comandos com `rationale`; o agente só pode pedir `add_nodes`, `connect`, `group`, `layout`, `expand`, `highlight` e `focus` (`AgentCanvasOp`) |

- O `canvasId` vem da sessão e da investigação em foco, não do modelo. O
  código lê `canvas.version` e executa o lote de forma atômica; conflito de
  versão devolve o estado novo ao agente.
- `connect` cria relação pendente (`hypothesis`, `inference` ou `claim`),
  nunca `fact`.
- O agente não remove nós, não esconde nem retrata relações, não move nós
  fixados e não escreve texto no canvas.
- Cada lote se desfaz em um passo de undo e aparece com o selo "Agente".
- Pedidos de canvas que precisem de aprovação usam `approval.kind =
  'canvas_ops'`, como propõe canvas.md.

### Relatório

`report_suggest` (W1) insere uma sugestão no rascunho, nunca edita direto, e só
cita IDs de evidência que existem. Status: planejado (M8). Detalhes em
[relatorios.md](relatorios.md).

### Sempre com aprovação (W2)

O agente pede; depois do "sim", a ação roda com `userCtx(reason)` e o motivo
cita o id da aprovação. O repositório e os triggers continuam valendo: quem
grava o `fact` é a pessoa, e `audit_log` mostra isso.

| Pedido | `approval.kind` | Executa | `native_confirm` |
|---|---|---|---|
| Promover a `fact` | `promote_fact` | `updateAttribute`, `updateRelation` | sim |
| Promover outro status (por exemplo `hypothesis` para `inference`) | `promote_status` | `updateAttribute`, `updateRelation`, `updateNote` | não |
| Consolidar identidades | `merge` | repositório de merge (M5) | sim |
| Excluir | `delete` | `delete*` | sim |
| Retratar, restaurar, remover citação, desvincular | `retract`, `restore`, `unlink` | `retract*`, `restore*`, `uncite`, `unlink*`, `removeFromInvestigation` | não |
| Envio externo com dados da investigação | `external_send` | ferramenta de rede | sim |
| Varredura de username e outros adaptadores de rede | `external_scan` | `username_scan` | sim |
| Busca ou leitura de URL depois do taint | `tainted_network` | ferramenta R1 | não |

"Envio externo com dados da investigação" é qualquer saída para um terceiro
que leve mais do que um seletor isolado: texto de nota ou de evidência,
combinação de seletores (nome mais cidade), trecho de relatório. O provedor de
LLM segue a regra da seção 9.

### Fora (X)

Execução de código, shell, Python e MCP: não implementado. A pesquisa sugere
MCP com aprovação por padrão; fica para depois do MVP.

## 7. Fila de aprovação

Status: planejado (M7). A tabela `approval` existe.

1. A ferramenta pede aprovação: grava `approval` (`pending`), põe
   `agent_tool_call.status = 'awaiting_approval'` com `approval_id` e
   `agent_run.status = 'waiting_approval'`.
2. O painel do agente e a aba Aprovações da Revisão
   ([interface.md](interface.md), seção 3.4) mostram um cartão com o título
   montado pelo nosso código, a
   ferramenta, a entrada, o diff antes e depois, o que sai da máquina e para
   quem, e o motivo (classe, taint, orçamento ou política). A justificativa do
   modelo aparece como citação marcada como texto do agente.
3. O usuário aprova, rejeita ou edita os campos seguros da entrada. Nos pedidos
   críticos, `ipc.confirm()` abre também o diálogo nativo (`native_confirm`:
   título até 120 caracteres, mensagem até 4.000, rótulo até 40, tipo Warning,
   botões de confirmar e "Cancelar").
4. Aprovado: executa com `userCtx` e o motivo `aprovação <id>`. Rejeitado: o
   modelo recebe um `tool_result` com `is_error: true` e o texto "rejeitado pelo
   usuário".
5. O run segue a partir do histórico salvo. Se o app fechar, a aprovação fica
   `pending` e o run pode ser retomado.
6. Run cancelado: aprovações pendentes viram `expired`.

Um pedido rejeitado não volta no mesmo run (chave: ferramenta mais entrada
normalizada). Faltam no schema quem decidiu, a nota da decisão e a entrada
editada (seção 11).

## 8. Defesa contra prompt injection

Status: parcial. O Rust extrai o texto e marca o taint; o resto é planejado (M7).

Premissa: nenhuma defesa por prompt é completa. Na pesquisa, ataques adaptativos
passaram por mais de 90% das defesas publicadas que foram testadas (arXiv
2510.09023). Por isso a arquitetura limita o dano. O agente tem dados privados
e lê conteúdo não confiável; o terceiro elemento da "lethal trifecta", um canal
de saída, fica sob controle depois do taint (a "Rule of Two" da Meta).

| Camada | Regra |
|---|---|
| Spotlighting | conteúdo não confiável entra entre delimitadores com marcador aleatório por run e datamarking; o prompt de sistema diz que aquilo é dado. No artigo (arXiv 2403.14720) o sucesso do ataque caiu de mais de 50% para menos de 2% nos testes deles; não é garantia |
| Nada de HTML | o Rust extrai o texto; a tela mostra texto escapado pelo React; HTML buscado nunca é renderizado; imagens remotas bloqueadas pela CSP; links aparecem com o domínio completo e só abrem por clique do usuário |
| Taint | o run fica `tainted` quando entra conteúdo não confiável (seção 6). O Rust marca o run e a chamada (`agent_run.tainted`, `agent_tool_call.tainted`) sozinho, antes de devolver o que um servidor respondeu (implementado) |
| Rede depois do taint | toda R1 vira pedido `tainted_network`, como em [ferramentas-osint.md](ferramentas-osint.md) (seção 4.5). O cartão mostra o resultado das checagens da pesquisa: a URL apareceu literalmente antes, no prompt ou numa saída anterior; o domínio não está na deny-list; a consulta respeita o tamanho máximo; não há base64 nem blob de alta entropia; não há trechos da base privada. Opção por run, desligada por padrão: deixar busca e leitura de URL rodarem sozinhas quando passam em todas (proposta da pesquisa) |
| Escrita depois do taint | W1 continua, porque já entra pendente; W2 sempre pede aprovação |
| Lista por tarefa | o usuário escolhe a tarefa ("pesquisar username", "resumir evidências", "rascunhar seção"); só as ferramentas dela vão para o modelo. A lista é fixada no início do run, o que também preserva o cache |
| Sem execução de código | não existe ferramenta de código, shell ou eval |
| Texto de aprovação nosso | título e diálogo montados pelo app; texto do modelo só como citação |
| Aviso de operador | quando o run fica contaminado, o loop acrescenta uma mensagem `system` avisando (Anthropic) |

Leitor sem ferramentas: a pesquisa sugere mandar páginas brutas a um modelo sem
ferramentas, com saída estruturada (linha do CaMeL, arXiv 2503.18813). Avaliar
no M7; não é requisito do MVP. Os nomes de padrões citados na pesquisa a partir
do arXiv 2506.08837 não foram verificados.

Aceite (roadmap): um run que lê uma página com instrução injetada não consegue
disparar uma ferramenta privilegiada sem aprovação.

## 9. Minimização de dados

Status: parcial. O registro e a exigência de provedor local existem no Rust; o
resto é planejado (M7).

O provedor de LLM é um terceiro. Tudo o que entra no contexto sai da máquina.

- **Contexto mínimo, sob demanda.** O prompt de sistema leva regras,
  ferramentas e o título e o id da investigação. O resto o agente busca por
  ferramenta, item a item. A investigação nunca é despejada inteira.
- **Prévia e registro.** O painel mostra, a cada passo, o que entrou no
  contexto (entidades, atributos, trechos de evidência). O Rust grava o corpo
  exato de cada requisição antes de enviar (seção 11). Modo opcional por
  investigação: confirmar cada envio ao provedor.
- **Provedor local por investigação.** Uma investigação pode exigir Ollama; o
  `llm_request` recusa hosts de nuvem para os runs dela. A configuração é a chave
  `agent.local_only.<id da investigação>` em `setting` (`localOnlyKey` em
  `src/lib/ipc.ts`, gravada com `setSetting`); qualquer valor diferente de
  `false` liga. Ainda não há tela para ela. Limite: se o Ollama local repassar um
  modelo à nuvem dele, o Rust não tem como saber.
- **Consultas externas a partir de seletores.** `web_search` e
  `username_scan` recebem um seletor específico (username, domínio, nome),
  nunca notas ou texto de evidência. Texto livre acima do teto vira pedido
  `external_send`.
- **OPSEC.** Cada chamada a terceiro revela o alvo àquele fornecedor. O cartão
  e o registro mostram qual fornecedor recebeu o quê.
- **Retenção no provedor.** A política de retenção e de uso para treino de cada
  provedor não foi verificada; mostrar nas Configurações depois de conferir.

## 10. Orçamentos

Status: parcial. O que é do Rust existe; o loop TS é planejado (M7). Valores
iniciais da pesquisa, a ajustar no spike.

| Limite | Valor inicial | Onde |
|---|---|---|
| Passos por run | 25 (`steps`) | loop TS; o Rust conta chamadas a `llm_request` por run como segunda trava (implementado) |
| Tempo total do run | 15 min | loop TS |
| Tempo por passo | 120 s | loop TS e timeout do `reqwest` |
| Silêncio no stream | 30 s | Rust (implementado) |
| Tokens ou custo por run | teto configurável, sem valor definido | loop TS, somando o `usage` de cada passo |
| Chamadas de rede por run | 40 (`networkCalls`); cada redirect conta | Rust (implementado) |
| Ferramentas em paralelo | 4 | loop TS |
| Por domínio | token bucket que respeita `Retry-After`; 403, 429 ou captcha encerram aquele domínio no run, sem retentativa nem contorno. Hoje: 3 pedidos seguidos por host, depois 1 por segundo, com espera de até 30 s | Rust, em memória (implementado) |

Estourou um limite: o run termina como `limit_reached`. O usuário pode estender
e continuar. O Rust só recusa o pedido, com um erro que `isRunLimit` (em
`src/lib/ipc.ts`) reconhece; quem muda o status do run é o loop.

`agent_run.budget` é um JSON com as chaves `steps` e `networkCalls`; a que falta
usa o valor inicial. O Rust conta as linhas de `agent_egress`, que o webview não
altera.

## 11. Registro

Status: parcial. O schema está completo e o Rust grava `agent_egress`; faltam
repositório e escrita do resto.

Já existe:

- `agent_session`: investigação, provedor, modelo;
- `agent_message`: `seq` único por sessão, `role` (`user`, `assistant`,
  `tool`), `content` JSON;
- `agent_run`: `status`, `steps`, `input_tokens`, `output_tokens`, `tainted`,
  `error`;
- `agent_tool_call`: `permission`, `input`, `output` (resumo), `status`,
  `tainted`, `approval_id`;
- `approval`: `kind`, `title`, `payload`, `status`, `decided_at`;
- `audit_log` para toda escrita, com ator `agent:<run>`.

Da migração `0007_agent_log.sql`:

- `agent_step`: um pedido ao provedor por linha, com `stop_reason`, tokens
  (inclusive de cache), custo e `egress_id`;
- `agent_egress`: tudo o que sai da máquina (`kind` `llm`, `search`, `fetch` ou
  `username`, host, método, caminho, SHA-256 do corpo no cofre, bytes). Sem FK
  para o run: o registro sobrevive a ele. O trigger `agent_egress_append_only`
  deixa preencher a resposta (`http_status`, `bytes_in`) uma vez e mais nada;
- `agent_run`: `task` (define as ferramentas), `plan`, `budget`,
  `network_calls`, `cost_micro_usd`;
- `agent_tool_call.result_sha256`.

Da migração `0003_human_decisions.sql`:

- `approval`: `decided_by`, `decision_note`, `edited_payload`. Triggers: todo
  pedido nasce `pending`, só `decided_by = 'user'` aprova ou rejeita, o pedido
  não muda e a decisão é única;
- `match_judgement`: `positive` e `negative` só com `decided_by = 'user'`.

Testes em `src/repo/schema-guards.test.ts` e `src-tauri/src/db.rs`.

Regras:

- `agent_egress` é escrita pelo Rust, pela conexão interna, no ponto de saída.
  O webview não forja nem pula o registro: o `authorize_bridge` nega `INSERT`,
  `UPDATE` e `DELETE` nela (implementado).
- `http_status` nulo com `bytes_in` 0 é um pedido sem resposta: falha de rede,
  cancelamento, endereço barrado ou chave ausente.
- O corpo vai para o cofre, endereçado por SHA-256; a linha guarda o hash. Cada
  passo reenvia o prefixo da conversa, então o volume cresce rápido; a
  retenção é configurável.
- Os contadores por domínio ficam em memória no Rust, por run.
- Telemetria só local. Nada vai para nuvem.

Aceite (roadmap): o log mostra exatamente o que foi enviado ao provedor.

## 12. Controle do run

Status: planejado (M7).

- **Cancelar.** O botão do painel dispara o `AbortController`, que aborta o
  stream, chama `llm_cancel(run_id)` no Rust e sinaliza as ferramentas em
  curso. O run fica `cancelled` e as aprovações pendentes, `expired`.
- **Histórico.** Sessões por investigação (`agent_session.investigation_id`).
  Cada run lista passos, chamadas, aprovações, o que saiu e o custo.
- **Plano visível e editável.** O agente escreve o plano com `update_plan` no
  começo do run. O usuário edita no painel; o plano editado volta ao modelo
  como mensagem `system` (Anthropic) ou como aviso do app (outros provedores).
  Editar o plano não reescreve o histórico.
- **App fechado no meio do run.** Na abertura, um run `running` sem processo
  vira `failed` com `error = 'interrompido'`. O usuário pode retomar a partir
  do histórico.

## 13. Decisões e desvios da pesquisa

| Tema | Pesquisa | Decisão | Motivo | Custo |
|---|---|---|---|---|
| Acesso ao banco | comandos Rust tipados | ponte SQL crua e protegida | uma camada de repositórios para bridge, testes e preview | o webview precisa ser confiável |
| Onde a regra é aplicada | Rust; webview não confiável | repositórios e triggers hoje; Rust para rede, chaves, orçamentos de rede e registro | consequência da ponte SQL | um XSS seria total; mitigado por CSP e escape |
| Framework | AI SDK v7 no webview | loop próprio com o SDK oficial da Anthropic; AI SDK v7 considerado | controle da aprovação persistida e do taint | escrever e testar o loop |
| Confirmação de W2 | diálogo nativo e execução no Rust | `native_confirm` e execução no webview | ponte SQL | não protege contra webview comprometido |
| Busca e fetch | Rust, SearXNG e Brave | igual; ferramentas de servidor da Anthropic não | allow-list, orçamento e registro no mesmo lugar | |
| Criptografia do banco | | SQLCipher no M9 | foco do MVP | banco em claro até lá |

## 14. Spike do M7

A verificar antes de implementar:

- SDK no webview: opção de `fetch` próprio, URL base, `dangerouslyAllowBrowser`,
  `apiKey` fictícia, `Response` com stream vindo do `Channel`, peso no bundle.
- Guardar os blocos de thinking em `agent_message` e reenviá-los sem alteração.
- Mensagem `system` no meio do run com o nosso formato de histórico.
- `effort` e custo de uma tarefa típica.
- Streaming de chamadas de ferramenta em OpenAI, OpenRouter e Ollama.
- `fallbacks` do lado do servidor.
- Termos dos fornecedores de busca sobre guardar resultados.

## 15. Aceite e testes

- Um provedor falso que obedece a uma instrução injetada numa página não
  consegue disparar W2, nem R1 depois do taint, sem aprovação.
- O registro de saída tem o corpo exato de cada requisição, e o hash confere.
  Coberto por `the_body_is_logged_before_it_is_sent`
  (`src-tauri/src/llm/mod.rs`), contra um servidor local.
- Endereço privado é recusado também depois de um redirect. Coberto por
  `private_addresses_are_refused_also_after_a_redirect`
  (`src-tauri/src/tools/fetch.rs`).
- Ferramenta com ator `agent:<run>` não grava `fact`. Já coberto no banco e no
  repositório por `machines_cannot_assert_facts_and_evidence_is_immutable`
  (`src-tauri/src/db.rs`) e "blocks the agent from asserting or promoting
  facts" (`src/repo/repo.test.ts`).
- Aprovação rejeitada não executa nada e o modelo recebe o erro.
- Orçamento estourado termina em `limit_reached`. No Rust, o pedido é recusado
  (`budgets_stop_the_run` em `src-tauri/src/egress.rs`).
- Cancelar aborta o stream e expira as aprovações pendentes. A parte do stream é
  coberta por `cancelling_stops_the_stream` (`src-tauri/src/llm/mod.rs`).
