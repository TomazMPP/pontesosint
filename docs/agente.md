# Agente de IA

Especificação do M7. Estado em 2026-12-02: nada do agente roda ainda. As
tabelas existem, o painel é um placeholder, o SDK não está instalado e não há
comando de rede no Rust.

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
- Hoje a regra vive nos repositórios e nos triggers. No M7 o Rust passa a
  controlar rede, chaves, orçamentos de rede e o registro do que sai.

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
| Máquina não registra nem promove `fact` | `assertStatusAllowed()` em `src/repo/statements.ts`; triggers `attribute_agent_no_fact_ins/upd` e `relation_agent_no_fact_ins/upd` | implementado (os triggers só olham `agent`) |
| Máquina não exclui nem revisa | `PermissionError` em `delete*`, `hardDelete` e `review*` | implementado |
| Tabelas `agent_session`, `agent_message`, `agent_run`, `agent_tool_call`, `approval` | `src-tauri/migrations/0001_init.sql` | parcial: tabelas sem repositório |
| Chaves no keychain (`anthropic`, `openai`, `openrouter`, `brave`, `tavily`, `exa`) | `src-tauri/src/secrets.rs`; comandos `secret_set`, `secret_delete`, `secret_status` | implementado |
| Diálogo nativo de confirmação | `native_confirm` em `src-tauri/src/commands.rs`; `ipc.confirm()` em `src/lib/ipc.ts` | implementado |
| CSP com `connect-src ipc: http://ipc.localhost` | `src-tauri/tauri.conf.json` | implementado: o webview não alcança a internet |
| `reqwest` 0.13.5 (rustls, stream) | `src-tauri/Cargo.toml` | dependência presente, sem uso |
| Comando de rede (`llm_request` e ferramentas) | nenhum | planejado (M7) |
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

Status: parcial. Banco e repositórios existem; a parte do Rust é planejada (M7).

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
| Rede | não existe | só por comandos Rust com allow-list |
| Chaves | keychain; o webview só sabe se existe | o Rust põe o header; a chave nunca volta ao webview |
| Orçamentos | não existem | passos e tokens no TS; chamadas de rede e domínios no Rust |
| Registro do que sai | não existe | o Rust grava o corpo exato antes de enviar |
| Aprovação | tabela `approval` sem uso | fila no painel do agente e na aba Aprovações da Revisão; `native_confirm` nas críticas |

Limite honesto: `native_confirm` é chamado pelo webview e devolve um booleano
ao webview. Ele protege contra o modelo (o texto do diálogo é nosso e a decisão
é humana), não contra um webview comprometido. A pesquisa propõe que o Rust
execute a ação depois do diálogo, o que só funciona se a escrita também sair do
webview. Isso contraria a decisão da ponte SQL.

### Lacunas a fechar antes do M7

Status: planejado (M7). Conferidas no código atual; o contexto está em
[modelo-de-dados.md](modelo-de-dados.md), seções 6 e 7.

| Lacuna | Onde | Proposta |
|---|---|---|
| Triggers de fato olham só `agent%`, não `tool:` | `0001_init.sql` | estender para `origin IN ('agent','tool')` e `updated_by LIKE 'tool:%'` |
| `updateNote` não tem guarda de máquina (muda `kind` e `hypothesis_state`) | `src/repo/notes.ts` | máquina só edita nota própria e `pending` |
| `updateAttribute` e `updateRelation` deixam máquina mudar o `value` de linha aceita ou `fact` | `src/repo/statements.ts` | máquina só edita linha própria e `pending` |
| `retract*`, `restore*`, `restoreEntity`, `restoreEvidence`, `restoreInvestigation`, `uncite`, `unlinkEvidenceEntity`, `removeFromInvestigation`, `removeEvidenceFromInvestigation`, `setNoteEntities` e `setSourceReliability` aceitam máquina | repositórios | recusar máquina; o agente pede por `approval` |
| `match_judgement.decided_by` não é forçado e não há repositório | schema; M5 | repositório recusa `positive` e `negative` vindos de máquina |

## 4. Arquitetura

Status: planejado (M7). Decisões registradas em
[decisoes.md](decisoes.md) (ADR-009 para o loop e o SDK, ADR-014 para a rede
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

Status: planejado (M7).

```rust
#[tauri::command]
async fn llm_request(
    // estado do app omitido
    run_id: String,
    provider: String,              // "anthropic" | "openai" | "openrouter" | "ollama"
    path: String,                  // por exemplo "/v1/messages"
    headers: Vec<(String, String)>,
    body: String,                  // o JSON exato que vai sair
    on_chunk: tauri::ipc::Channel<Vec<u8>>,
) -> AppResult<LlmResponseMeta>    // status HTTP, Retry-After, bytes
```

O que o Rust faz, em ordem:

1. Resolve o host a partir de `provider` numa tabela fixa: o host oficial de
   cada provedor e `localhost:11434` para o Ollama. O webview não manda URL
   livre. `path` também passa por allow-list, e só `POST` é aceito.
2. Confere a política da investigação (provedor local obrigatório) e o
   orçamento do run.
3. Grava o corpo no registro de saída (seção 11) antes de enviar.
4. Lê a chave do keychain (`SERVICE = "com.pontes.osint"`) e põe o header do
   provedor: `x-api-key` para a Anthropic, `Authorization: Bearer` para os
   compatíveis com OpenAI. Descarta qualquer header de autenticação vindo do
   webview e repassa os outros por allow-list. O Ollama não tem chave, e
   `secrets.rs` não tem entrada para ele.
5. Envia com `reqwest` em streaming e repassa os bytes pelo `Channel`.
6. Cancela a requisição quando o run é cancelado (`llm_cancel(run_id)`,
   planejado).

O comando fica liberado só para a janela principal, pelas capabilities do
Tauri 2.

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
| `web_search` | comando Rust (planejado) para o fornecedor configurado | a consulta vai ao fornecedor: prévia, registro, só seletores específicos |
| `fetch_url` | comando Rust (planejado): baixa, extrai texto, guarda o bruto no cofre e cria `evidence` com `sha256` | contamina o run; HTML nunca vai ao modelo nem à tela |
| `username_scan` | checador do WhatsMyName em Rust (M6, proposta `wmn_scan`), com `tool_run` (`tool = 'wmn'`) e `tool_result` | aprovação `external_scan` com `native_confirm`, sempre; o agente recebe só um resumo (contagens e lista de `found` com URL), nunca corpos; cada "found" vira conta e `claim` pendentes, nunca identidade |

`username_scan` espalha o handle por cerca de 690 sites, e cada requisição
revela o nome investigado a um terceiro. Por isso pede aprovação sempre, mesmo
antes do taint, como define [ferramentas-osint.md](ferramentas-osint.md)
(seções 3.10 e 4.6). O mesmo vale para os próximos adaptadores de rede.

Fornecedores de busca, segundo a pesquisa (números não conferidos de novo):
Brave a US$ 5 por mil consultas, com plano específico para guardar resultados;
Tavily com 1.000 créditos grátis por mês; Exa com US$ 10 grátis por mês;
SearXNG próprio (AGPL). A pesquisa sugere SearXNG como padrão e Brave como
alternativa paga. Guardar resultados de busca como evidência depende dos termos
de cada fornecedor: a verificar.

### Escrita na base (W1)

A cadeia de proteção: o enum do zod não tem `fact`; `assertStatusAllowed()`
recusa `fact` de máquina; `defaultReviewState()` em `src/repo/core.ts` grava
`pending`; os triggers `*_agent_no_fact_*` barram no banco.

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

Status: planejado (M7).

Premissa: nenhuma defesa por prompt é completa. Na pesquisa, ataques adaptativos
passaram por mais de 90% das defesas publicadas que foram testadas (arXiv
2510.09023). Por isso a arquitetura limita o dano. O agente tem dados privados
e lê conteúdo não confiável; o terceiro elemento da "lethal trifecta", um canal
de saída, fica sob controle depois do taint (a "Rule of Two" da Meta).

| Camada | Regra |
|---|---|
| Spotlighting | conteúdo não confiável entra entre delimitadores com marcador aleatório por run e datamarking; o prompt de sistema diz que aquilo é dado. No artigo (arXiv 2403.14720) o sucesso do ataque caiu de mais de 50% para menos de 2% nos testes deles; não é garantia |
| Nada de HTML | o Rust extrai o texto; a tela mostra texto escapado pelo React; HTML buscado nunca é renderizado; imagens remotas bloqueadas pela CSP; links aparecem com o domínio completo e só abrem por clique do usuário |
| Taint | o run fica `tainted` quando entra conteúdo não confiável (seção 6). O Rust marca o run sozinho quando devolve conteúdo de rede para ele |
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

Status: planejado (M7).

O provedor de LLM é um terceiro. Tudo o que entra no contexto sai da máquina.

- **Contexto mínimo, sob demanda.** O prompt de sistema leva regras,
  ferramentas e o título e o id da investigação. O resto o agente busca por
  ferramenta, item a item. A investigação nunca é despejada inteira.
- **Prévia e registro.** O painel mostra, a cada passo, o que entrou no
  contexto (entidades, atributos, trechos de evidência). O Rust grava o corpo
  exato de cada requisição antes de enviar (seção 11). Modo opcional por
  investigação: confirmar cada envio ao provedor.
- **Provedor local por investigação.** Uma investigação pode exigir Ollama; o
  `llm_request` recusa hosts de nuvem para os runs dela. Onde guardar essa
  configuração (chave em `setting` ou coluna nova) fica para a implementação.
- **Consultas externas a partir de seletores.** `web_search` e
  `username_scan` recebem um seletor específico (username, domínio, nome),
  nunca notas ou texto de evidência. Texto livre acima do teto vira pedido
  `external_send`.
- **OPSEC.** Cada chamada a terceiro revela o alvo àquele fornecedor. O cartão
  e o registro mostram qual fornecedor recebeu o quê.
- **Retenção no provedor.** A política de retenção e de uso para treino de cada
  provedor não foi verificada; mostrar nas Configurações depois de conferir.

## 10. Orçamentos

Status: planejado (M7). Valores iniciais da pesquisa, a ajustar no spike.

| Limite | Valor inicial | Onde |
|---|---|---|
| Passos por run | 25 | loop TS; o Rust conta chamadas a `llm_request` por run como segunda trava |
| Tempo total do run | 15 min | loop TS |
| Tempo por passo | 120 s | loop TS e timeout do `reqwest` |
| Silêncio no stream | 30 s | Rust |
| Tokens ou custo por run | teto configurável, sem valor definido | loop TS, somando o `usage` de cada passo |
| Chamadas de rede por run | teto configurável, sem valor definido | Rust |
| Ferramentas em paralelo | 4 | loop TS |
| Por domínio | token bucket que respeita `Retry-After`; 403, 429 ou captcha encerram aquele domínio no run, sem retentativa nem contorno | Rust, em memória |

Estourou um limite: o run termina como `limit_reached`. O usuário pode estender
e continuar.

## 11. Registro

Status: parcial. As tabelas base existem; faltam colunas e tabelas.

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

Proposta para a próxima migração. A `0001` ainda pode ser editada até o
primeiro release; nesse caso o `CHECK` de `agent_message.role` ganha `system`
no lugar, sem reconstruir a tabela.

```sql
-- Um pedido ao provedor por linha.
CREATE TABLE agent_step (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES agent_run(id) ON DELETE CASCADE,
  step               INTEGER NOT NULL,
  provider           TEXT NOT NULL,
  model              TEXT NOT NULL,
  egress_id          TEXT,              -- agent_egress da requisição
  stop_reason        TEXT,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd     INTEGER,           -- pela tabela de preços em configuração
  error              TEXT,
  started_at         TEXT NOT NULL,
  finished_at        TEXT,
  UNIQUE (run_id, step)
);

-- Tudo o que sai da máquina. Escrita só pelo Rust.
CREATE TABLE agent_egress (
  id           TEXT PRIMARY KEY,
  run_id       TEXT REFERENCES agent_run(id) ON DELETE SET NULL,
  tool_call_id TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('llm','search','fetch','username')),
  host         TEXT NOT NULL,
  method       TEXT NOT NULL,
  path         TEXT NOT NULL,
  body_sha256  TEXT NOT NULL CHECK (length(body_sha256) = 64), -- corpo no cofre
  bytes_out    INTEGER NOT NULL,
  http_status  INTEGER,
  bytes_in     INTEGER,
  sent_at      TEXT NOT NULL
);
CREATE TRIGGER agent_egress_append_only BEFORE UPDATE ON agent_egress
BEGIN SELECT RAISE(ABORT, 'egress log is append-only'); END;

ALTER TABLE agent_run ADD COLUMN task TEXT;  -- tarefa escolhida; define as ferramentas
ALTER TABLE agent_run ADD COLUMN plan TEXT CHECK (plan IS NULL OR json_valid(plan));
ALTER TABLE agent_run ADD COLUMN budget TEXT CHECK (budget IS NULL OR json_valid(budget));
ALTER TABLE agent_run ADD COLUMN network_calls INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_run ADD COLUMN cost_micro_usd INTEGER;

ALTER TABLE agent_tool_call ADD COLUMN result_sha256 TEXT;

ALTER TABLE approval ADD COLUMN decided_by TEXT;  -- sempre 'user'
ALTER TABLE approval ADD COLUMN decision_note TEXT;
ALTER TABLE approval ADD COLUMN edited_payload TEXT
  CHECK (edited_payload IS NULL OR json_valid(edited_payload));
```

Regras:

- `agent_egress` é escrita pelo Rust, pela conexão interna, no ponto de saída.
  O webview não forja nem pula o registro. O `authorize_bridge` passa a negar
  `UPDATE` e `DELETE` nela, como já faz com `audit_log`.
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
- Ferramenta com ator `agent:<run>` não grava `fact`. Já coberto no banco e no
  repositório por `agent_cannot_assert_facts_and_hashes_are_immutable`
  (`src-tauri/src/db.rs`) e "blocks the agent from asserting or promoting
  facts" (`src/repo/repo.test.ts`).
- Aprovação rejeitada não executa nada e o modelo recebe o erro.
- Orçamento estourado termina em `limit_reached`.
- Cancelar aborta o stream e expira as aprovações pendentes.
