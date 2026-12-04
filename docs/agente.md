# Agente de IA

Especificação do M7. Estado em 2026-12-03: existem a parte do Rust (proxy do
modelo, busca web, leitura de URL, registro de saída, orçamento de rede e
taint), o runtime em TypeScript (loop, provedores, ferramentas, política e fila
de aprovação, em `src/agent/`) e as telas em `src/features/agent/` (painel,
cartão de aprovação, registro e padrões em Configurações). O agente também
trabalha num canvas, num rascunho de relatório e em pares de identidade (seção
6). O Rust e o runtime foram testados com provedor falso e servidores locais; das
telas, só a lógica tem teste. Nenhuma chamada a um provedor real foi feita. No
navegador (Chromium, na prévia com os dados de exemplo), o painel foi visto com
uma sessão, uma execução parada num pedido, o cartão de aprovação, o aviso de
conteúdo de fora e o orçamento; no WebView2, as telas ainda não foram
conferidas. O cartão de aprovação aparece no painel e na aba Aprovações da
Revisão.

Legenda: **Status: implementado** (existe e tem teste ou uso), **Status:
parcial** (existe só em parte) e **Status: planejado (Mx)** (ainda não existe).
"A verificar no spike do M7" marca o que não está na documentação consultada
nem foi testado.

## Resumo

- Loop próprio em TypeScript, no webview, sobre uma interface `Provider`. Dois
  adaptadores: Anthropic (SDK oficial `@anthropic-ai/sdk`) e compatível com
  OpenAI (OpenAI, OpenRouter, abliteration.ai, Ollama).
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
| Tabelas `agent_session`, `agent_message`, `agent_run`, `agent_tool_call`, `approval` | `src-tauri/migrations/0001_init.sql`; `src/repo/agent.ts` e `src/repo/approvals.ts` | implementado |
| Chaves no keychain (`anthropic`, `openai`, `openrouter`, `abliteration`, `brave`, `tavily`, `exa`) | `src-tauri/src/secrets.rs`; comandos `secret_set`, `secret_delete`, `secret_status` | implementado |
| Diálogo nativo de confirmação | `native_confirm` em `src-tauri/src/commands.rs`; `ipc.confirm()` em `src/lib/ipc.ts` | implementado |
| CSP com `connect-src ipc: http://ipc.localhost` | `src-tauri/tauri.conf.json` | implementado: o webview não alcança a internet |
| Proxy do modelo: `llm_request`, `llm_cancel` | `src-tauri/src/llm/mod.rs`; `ipc.llmRequest`, `ipc.llmCancel` | implementado |
| Ferramentas de rede: `web_search`, `fetch_url` | `search.rs`, `fetch.rs`, `net.rs` e `html.rs` em `src-tauri/src/tools/`; `ipc.webSearch`, `ipc.fetchUrl` | implementado |
| Saída para a rede: run em andamento, política, orçamento, registro, cancelamento e limite por host | `src-tauri/src/egress.rs` | implementado |
| `@anthropic-ai/sdk` 1.16.0 | `src/agent/providers/anthropic.ts`, sobre `src/agent/transport.ts` | implementado, sem chamada real |
| Loop, controle do run e fila de aprovação | `drive.ts`, `runner.ts` e `decide.ts` em `src/agent/` | implementado |
| Ferramentas e tarefas | `src/agent/tools/`, `registry.ts` e `tasks.ts` em `src/agent/` | implementado |
| Canvas e relatório da sessão | escolha em `NewSession.tsx` (`src/features/agent/target.ts`); gravados por `createSession` em `src/repo/agent.ts` | implementado |
| Painel: sessões, conversa, plano, orçamento, registro | `AgentPanel.tsx`, `Workspace.tsx`, `NewSession.tsx`, `SessionView.tsx` e `RunLog.tsx` em `src/features/agent/` | implementado |
| Cartão de aprovação | `src/features/agent/ApprovalCard.tsx` (o pedido de união usa `merge.ts`), usado no painel e na aba Aprovações da Revisão (`src/features/review/ApprovalsTab.tsx`) | implementado |
| Padrões do agente | `src/features/agent/AgentSettings.tsx`, em Configurações | implementado |

## 2. Objetivos e limites

Status: implementado. Cada item abaixo tem ferramenta e tarefa; nenhum foi usado
com um provedor real.

O agente ajuda o analista dentro de uma investigação:

- buscar e resumir o que já está na base;
- propor entidades, atributos, relações e notas, sempre citando evidência;
- rodar consultas públicas: busca web, leitura de URL, verificação de username;
- organizar o canvas;
- propor trechos de relatório;
- propor pares de identidade e pedir a união, que a pessoa decide.

Fora do MVP:

- afirmar fato, revisar, fazer merge ou excluir por conta própria;
- executar código, shell, Python ou ferramentas MCP;
- postar, fazer login, mandar mensagem ou contatar alguém (classe X);
- contornar login, captcha, bloqueio ou limite de taxa;
- usar as ferramentas de servidor do provedor (busca e fetch da Anthropic);
- multiagente (pós-MVP).

## 3. Modelo de confiança

Status: implementado. Banco, repositórios, Rust, loop, ferramentas, fila de
aprovação, painel e a aba Aprovações da Revisão existem.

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
- O app não cifra o banco nem o cofre. O SQLCipher foi adiado (ADR-006 em
  [decisoes.md](decisoes.md); [modelo-de-dados.md](modelo-de-dados.md), seção
  11): quem acessa a conta do usuário no sistema lê os dois. Recomenda-se ligar o
  BitLocker (ou FileVault, ou LUKS).

| Regra | Hoje | Falta no M7 |
|---|---|---|
| Ator correto | TS monta `Ctx`; `userCtx()` em `src/lib/db/index.ts`; as ferramentas rodam com `agent:<run>` e a ação aprovada com `userCtx` | nada |
| Nunca `fact` vindo de máquina | zod, repositório e trigger | nada |
| Escrita de máquina entra `pending` | `defaultReviewState()` | nada |
| Excluir, revisar | repositório (`PermissionError`), mais a fila de aprovação | nada |
| Rede | só por comandos Rust, com allow-list de provedor e regra de endereço público | nada |
| Chaves | keychain; o webview só sabe se existe; o Rust põe o header e a chave nunca volta ao webview | nada |
| Orçamentos | pedidos ao modelo, chamadas de rede e domínios no Rust; passos, tempo, tokens e custo no TS; escolha em Configurações, extensão no painel | nada |
| Registro do que sai | o Rust grava o corpo exato antes de enviar; o registro da sessão mostra | nada |
| Aprovação | fila em `src/repo/approvals.ts`; `native_confirm` nas críticas; cartão no painel e na aba Aprovações da Revisão | nada |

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

Status: implementado no Rust e em TypeScript, com o painel. O painel carrega o
runtime sob demanda (`src/features/agent/runtime.ts`), porque ele traz o SDK.
Decisões registradas em [decisoes.md](decisoes.md) (ADR-009 para o loop e o SDK, ADR-014 para a rede
só pelo Rust). Pastas descritas em [arquitetura.md](arquitetura.md):
`src/agent/` (loop, provedores, ferramentas, política) e `src-tauri/src/llm/`
(proxy).

```
AgentPanel (React)
  └─ AgentRunner (loop TS) ─ grava agent_* e approval por src/repo/agent.ts e approvals.ts
       ├─ Provider.stream()
       │    ├─ AnthropicProvider        (@anthropic-ai/sdk com fetch próprio)
       │    └─ OpenAiCompatibleProvider (OpenAI, OpenRouter, abliteration.ai, Ollama)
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

Como está no código: `Drive` (`drive.ts`) leva um run de onde o histórico parou
até terminar, esperar uma pessoa ou ser cancelado; tudo o que ele precisa está no
banco. Os pedidos de um turno são julgados juntos, antes de qualquer um rodar,
para que nenhum seja julgado pelo que outro leu. Leituras rodam em paralelo (até
4); escritas, uma por vez. Um turno com pedido pendente só volta ao modelo quando
todos forem decididos.

| Motivo de parada (Anthropic) | Ação |
|---|---|
| `end_turn` | encerrar o run como `completed` |
| `tool_use` | executar as ferramentas (passo 4) |
| `max_tokens` com `tool_use` no turno | não executar; a entrada pode estar truncada |
| `refusal` | encerrar; mostrar `stop_details`; não executar as ferramentas do turno |
| `pause_turn` | só ocorre com ferramentas de servidor, que não usamos; o run termina como `failed` |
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

Status: implementado em `src/agent/providers/anthropic.ts` (SDK 1.16.0), testado
com um fluxo SSE falso e sem chamada real. Os parâmetros vêm da documentação do
SDK (skill `claude-api`) e do código instalado.

- `model: "claude-opus-5-5"`.
- Neste modelo o thinking está sempre ligado: `thinking: { type: "adaptive" }`
  ou omitir. `type: "disabled"` e `budget_tokens` retornam 400.
- `output_config: { effort }` explícito. O padrão do modelo é `medium`;
  começamos com `high`; o custo ainda não foi medido.
- `thinking.display: "summarized"` para o painel mostrar o resumo do
  raciocínio. Sem isso o texto de thinking chega vazio.
- Streaming com `client.messages.stream({...})` e `stream.finalMessage()` para
  obter a mensagem completa e o `stop_reason`.
- Ferramentas com `strict: true` (schemas com `additionalProperties: false`; a API
  aceita até 20 por pedido, daí `MAX_TASK_TOOLS`) e
  `eager_input_streaming: true`. Com eager input o servidor não valida a
  entrada, então o cliente valida com zod antes de executar. O SDK completa um
  JSON cortado sem avisar, por isso o adaptador relê o texto recebido: se não é
  JSON inteiro, a entrada fica como texto e o zod recusa. Erros de API
  (`Anthropic.APIError` e subclasses) sobem como `ProviderError`.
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
  uma mensagem de usuário e não pode ser a primeira. Onde a API não aceita, e nos
  modelos que a recusam, o aviso vai como mensagem de usuário marcada.
- O histórico só cresce. Com thinking preservado, reenviar mensagens antigas
  editadas que contêm blocos de thinking retorna 400. Por isso
  `agent_message.content` guarda o bloco original do provedor, além da forma
  neutra. Se mesmo assim a API recusar o raciocínio antigo, o pedido é refeito uma
  vez sem ele.
- Erros tipados: `Anthropic.RateLimitError`, `AuthenticationError`,
  `BadRequestError`, `APIError`. O cliente tem `maxRetries` (padrão 2) e
  `timeout` em milissegundos, igual ao do Rust (120 s).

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

**Transporte.** O cliente recebe um `fetch` próprio (`llmFetch` em
`src/agent/transport.ts`) que chama `llm_request`, uma `apiKey` fictícia (o Rust
põe a verdadeira) e o endereço base da API. Conferido no código do SDK e nos
testes: as opções se chamam `fetch` e `baseURL`; em navegador ele exige
`dangerouslyAllowBrowser`, que libera o uso e põe um cabeçalho que o nosso `fetch`
descarta; um `Response` com `ReadableStream`
alimentado pelo `Channel` funciona com o parser de SSE dele. O
`fetch` deixa passar só `accept`, `anthropic-version` e `anthropic-beta`, e uma
recusa do Rust não é retentada. Peso, num build à parte: 568 kB o SDK
(113 kB em gzip) e 845 kB o runtime inteiro (184 kB em gzip); convém carregar o
painel sob demanda. No WebView2 real ainda não rodou.

### 4.3 Comando `llm_request`

Status: implementado em `src-tauri/src/llm/mod.rs` e `src-tauri/src/egress.rs`.
No TypeScript, `ipc.llmRequest(request, onChunk)` em `src/lib/ipc.ts`.

```rust
#[tauri::command]
async fn llm_request(
    window: WebviewWindow,         // só a janela principal
    run_id: String,
    provider: String,              // "anthropic" | "openai" | "openrouter" | "abliteration" | "ollama"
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

Status: implementado em `src/agent/providers/openai.ts`, testado com um fluxo SSE
falso e sem chamada real.

Um adaptador para o formato de chat com ferramentas que OpenAI, OpenRouter,
abliteration.ai e Ollama aceitam. Mesmo transporte (`llm_request`) e mesma interface `Provider`.
Diferenças: sem controle de cache, sem modo estrito, sem `effort` e sem mensagem
`system` no meio da conversa (vira uma mensagem de usuário marcada como aviso do
app). Entrada inválida é recusada pelo zod do mesmo jeito. Não há retentativa: uma
falha encerra o run, que pode ser retomado. O comportamento de cada provedor real
e a qualidade das chamadas em modelos locais não foram verificados.

**abliteration.ai** (ADR-017). Vai para `api.abliteration.ai/v1/chat/completions`
com `Authorization: Bearer`; a chave fica no keychain como `abliteration`.
O modelo sugerido é `abliterated-model`; os outros nomes, como
`abliterated-model-large-v2` e `abliterated-model-large-flash`, a pessoa
digita. São modelos dos quais o treino de recusa foi tirado. Isso não muda o
que o app permite: aprovação, propostas pendentes, nenhuma consolidação
automática, a política de rede e o modo só local são impostos pelo código e
pelo Rust, não pelo modelo. A documentação do provedor não diz se o streaming
traz `usage` nem se recusa campos a mais. O app pede o uso com
`stream_options.include_usage`; se ele não vier, o custo do passo fica
desconhecido, não zero, e os tetos de tokens e de custo não contam (passos e
minutos sempre contam). Se o provedor recusar o campo, o erro aparece com a
mensagem dele. Não foi testado com chave real.

## 5. Interfaces TypeScript

Status: implementado em `src/agent/types.ts`, que é a referência. O essencial:

```ts
/** Bloco neutro. `raw` guarda o bloco original do provedor para reenvio sem edição. */
type Block =
  | { type: "text"; text: string; raw?: unknown }
  | { type: "reasoning"; summary: string; raw?: unknown }
  | { type: "tool_call"; id: string; name: string; input: unknown; raw?: unknown }
  | { type: "tool_result"; callId: string; content: string; isError: boolean; untrusted: boolean };

interface Message {
  role: "user" | "assistant" | "tool" | "system"; // "system": aviso do app no meio do run
  content: Block[];
}

interface Provider {
  id: ProviderId; // "anthropic" | "openai" | "openrouter" | "abliteration" | "ollama"
  stream(req: ChatRequest, onEvent: (event: StreamEvent) => void): Promise<ChatResult>;
}

/** Lançado pelo provedor. */
type ProviderErrorKind = "cancelled" | "limit" | "unreadable" | "failed";

interface ToolBase<S extends z.ZodType> {
  name: string;
  description: string;
  dbPermission: DbPermission; // CHECK de agent_tool_call.permission
  input: S;
  editable?: string[]; // campos que a pessoa pode mudar ao aprovar
}

/** R0, R1 e W1. `approval` diz se uma pessoa precisa olhar antes. */
interface AgentTool<S extends z.ZodType> extends ToolBase<S> {
  permission: "R0" | "R1" | "W1";
  approval?(input: z.output<S>, run: RunState, db: SqlDriver): Promise<ApprovalSpec | null>;
  run(input: z.output<S>, ctx: ToolCtx): Promise<ToolOutput>;
}

/** W2. `request` descreve a ação; `execute` roda como quem aprovou. */
interface RequestTool<S extends z.ZodType> extends ToolBase<S> {
  permission: "W2";
  request(input: z.output<S>, db: SqlDriver, scope: RequestScope): Promise<ApprovalSpec>;
  // abre o diálogo nativo de um pedido crítico; lido da base na hora da decisão
  reminder?(input: z.output<S>, db: SqlDriver): Promise<string>;
  execute(input: z.output<S>, ctx: Ctx): Promise<ToolOutput>;
}

interface ToolOutput {
  summary: string;    // vai para agent_tool_call.output
  forModel: string;   // devolvido ao modelo; o loop aplica o spotlighting
  untrusted: boolean; // contamina o run
  resultSha256?: string | null;
}

interface ApprovalSpec {
  kind: ApprovalKind;
  title: string; // montado pelo nosso código, nunca pelo modelo
  why: "class" | "taint" | "policy";
  critical: boolean; // true: também pede native_confirm
  diff?: { before: unknown; after: unknown };
  egress?: { recipient: string; payload: string }; // exatamente o que sai, e para quem
  checks?: { label: string; ok: boolean }[];       // checagens da seção 8
  merge?: MergeCard; // só em "merge": o que se une, sinais e evidências
}

type ApprovalDecision =
  | { status: "approved"; editedInput?: unknown; note?: string }
  | { status: "rejected"; note?: string };
```

`ToolCtx.target` traz o canvas e o relatório da sessão, e `RequestScope` a
investigação dela. Os dois são montados pelo nosso código, nunca pelo modelo.

O motivo de um pedido (`why`) é a classe, o taint ou a política. Orçamento não
vira pedido: o run que estoura um limite termina como `limit_reached`
(seção 10).

Para a tela, o ponto de entrada é `agentRunner` (`src/agent/index.ts`): `start`,
`continueSession`, `resume`, `cancel`, `decide`, `editPlan`, `recover`,
`subscribe`, `isActive` e `wait`. O resto vem do banco, por `src/repo/agent.ts` e
`src/repo/approvals.ts`.

`agent_message.role` aceita só `user`, `assistant` e `tool`. Um aviso do app é
gravado como `user` na coluna e guarda o papel `system` no JSON da mensagem. O id
que o provedor deu a cada chamada também fica ali, ligado à linha de
`agent_tool_call`.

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

Status: implementado em `src/agent/tools/`, salvo indicação. A coluna "Base"
aponta a função usada. Cada tarefa (`src/agent/tasks.ts`) dá ao modelo só as
ferramentas dela, no máximo 20 (`src/agent/registry.test.ts`).

| Tarefa | Rótulo | Precisa de |
|---|---|---|
| `investigate` | Trabalhar na investigação | uma investigação |
| `username_search` | Pesquisar username | nada |
| `summarize_evidence` | Resumir evidências | nada |
| `draft_section` | Rascunhar seção | nada |
| `organize_canvas` | Organizar canvas | uma investigação e um canvas dela |
| `suggest_report` | Sugerir no relatório | uma investigação e um rascunho de relatório dela |
| `resolve_identities` | Resolver identidades | uma investigação |

**Trabalhar na investigação** é a tarefa geral dentro de uma investigação.
Ela lê a base, propõe entidades, atributos e relações, põe na investigação
entidades que já estão na base, escreve notas, propõe pares de identidade e
pede uniões, promoção a fato e mudança de status. Não usa rede: a pesquisa em
fontes públicas fica com Pesquisar username. Atributo e relação continuam
exigindo evidência; quando a fonte é só o que a pessoa contou no chat, a tarefa
propõe as entidades e pede que ela importe a fonte como evidência (Importar, um
texto colado serve), em vez de citar uma evidência que não sustenta a
afirmação. Nova sessão começa nela quando há uma investigação aberta e em
Pesquisar username fora de uma (`defaultTask`).

**O que a tarefa não tem.** O prompt de sistema lista, por tarefa, as
ferramentas que só outras tarefas têm. Quando o pedido precisa de uma delas, o
modelo diz qual tarefa a tem, em vez de escrever uma nota que descreve a ação.
O prompt também manda dizer que algo foi feito só depois que a ferramenta
confirmou, e chamar de pendente o que ainda espera a pessoa.

**Alvo da sessão.** O modelo nunca escolhe o canvas nem o relatório. Em Nova
sessão, a pessoa escolhe um canvas da investigação ou um relatório dela ainda em
rascunho; se só existe um, ele já vem escolhido, e sem escolha a sessão não
começa. `createSession` confere que o alvo é da investigação (e que o relatório é
rascunho) e o grava em `agent_session.canvas_id` e `report_id`. As colunas só
são escritas junto com a sessão: o trigger `agent_session_target_immutable`
recusa qualquer mudança depois. Cada chamada lê o alvo de novo e recusa
se ele foi excluído, não é da investigação ou, no relatório, foi finalizado. Uma
tarefa que trabalha dentro de uma investigação não começa sem uma, nem no
formulário nem em `runner.start`.

### Leitura local (R0)

| Ferramenta | Base | Observação |
|---|---|---|
| `kb_search` | `search(db, q, { kinds, investigationId, limit })` em `src/repo/search.ts`; consulta vazia: `listEntities`, `countEntitiesByType` | `limit` com teto; escopo padrão: a investigação do run. Com a consulta vazia e o escopo `investigation`, lista até 50 entidades da investigação (id, tipo, nome e estado de revisão), as mudadas por último primeiro, e diz o total; com `all` ou sem investigação, recusa |
| `get_entity` | `getEntity`, `entityInvestigations` | traz `label` e `name`, o nome de tela |
| `list_attributes` | `listAttributes(db, entityId, f)` | traz `status`, `review_state`, `retracted_at` |
| `list_relations` | `listRelations`, `relationsAmong` | |
| `get_evidence` | `getEvidence`, `evidenceEntities`, `citationsOfEvidence` | só metadados por padrão; `content_text` só se pedido, e contamina o run |
| `citations_for` | `citationsFor(db, targetType, targetIds)` | `quote` é texto não confiável |
| `list_notes` | `listNotes(db, f)` | |
| `pending_review` | `pendingReview`, `pendingCounts` | |
| `entity_history` | `entityHistory` | |
| `sql_select` | nenhuma | não feita: falta o authorizer próprio do agente |

Uma consulta SQL livre seria a mais perigosa das leituras: o `authorize_bridge`
libera leitura de todas as tabelas, então ela veria `setting`, `audit_log`,
`agent_*` e `approval`. Só entra com um authorizer dedicado do agente, que negue
essas tabelas, e um teto próprio de linhas (planejado).

O agente nomeia uma entidade como as telas: `entityName` em
`src/domain/model.ts`, e uma conta vai com a plataforma, como "@ana (GitHub)".
Duas contas com o mesmo rótulo em plataformas diferentes não se confundem. Vale
para o que as leituras entregam ao modelo (o título de um resultado de
`kb_search` e a entidade dele, `name` em `get_entity`, a outra ponta em
`list_relations`, as entidades e as citações em `get_evidence`, os rótulos dos
nós em `canvas_read`), para a linha de cada chamada no painel e para os cartões
de pedido. Os leitores do repositório já trazem o que o nome pede (o tipo e a
plataforma, em `data` ou numa coluna `<prefixo>_platform`). Em `kb_search`,
cada resultado já traz o rótulo, o tipo e, se for conta, a plataforma da
entidade a que pertence (`parentPlatform`, de `search` em `src/repo/search.ts`),
sem outra consulta. `SearchHit.parentPlatform` é obrigatório (`string | null`), e
a busca e a paleta nomeiam o dono de um atributo ou de uma relação do mesmo
jeito ([interface.md](interface.md), seção 1.9). Só quando a linha traz apenas
ids, como o atributo ou a relação de um pedido, os nomes vêm de `entityLabels`
(`src/repo/entities.ts`).

O que conta como não confiável na leitura local: `evidence.content_text`,
`citation.quote` (também no histórico) e qualquer linha com `origin` igual a
`tool`, `agent` ou `import` (um rótulo vindo de um perfil coletado pode trazer
uma instrução), inclusive a que só vem junto: a entidade de um atributo achado na
busca, as entidades ligadas a uma evidência. Linhas com `origin = 'user'` não
contam. Na prática, quase todo run que lê resultados de ferramenta fica contaminado;
isso só limita a rede automática.

### Leitura de rede (R1)

| Ferramenta | Base | Observação |
|---|---|---|
| `web_search` | comando Rust `web_search` (implementado) para Brave, Tavily ou Exa | a consulta vai ao fornecedor: prévia, registro, só seletores específicos |
| `fetch_url` | comando Rust `fetch_url` (implementado): baixa, extrai texto e guarda o bruto no cofre. A ferramenta cria a `evidence` pendente com o `sha256` devolvido | contamina o run; HTML nunca vai ao modelo nem à tela |
| `username_scan` | checador do WhatsMyName em Rust (M6, comando `wmn_scan`), com `tool_run` (`tool = 'wmn'`) e `tool_result` (`startWmnRun` e `recordWmnRun` em `src/repo/tools.ts`) | aprovação `external_scan` com `native_confirm`, sempre; o agente recebe só um resumo (contagens e lista de `found` com URL), nunca corpos. Transformar um "found" em conta e `claim` fica com a pessoa, na tela da busca, ou com as ferramentas de proposta, sempre pendente; nunca identidade. Cancelado o run, a varredura não começa, e a que começou recebe o aviso de novo até ouvir. `startWmnRun` grava no `tool_run` o hash da lista de sites que a busca nunca consulta (`overridesSha`, de `wmn_info`) já na abertura, e `wmn_scan` recusa um run aberto com outra lista ("A lista de sites que a busca nunca consulta mudou desde que esta busca foi aberta. Abra uma nova busca.") |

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
| `propose_entity` | `createEntity` | `pending`; seletores deduplicam pelas suas chaves (`dedupe_key` e `entity_key`); conta pede plataforma e handle ou `platformId` (com `idScheme` opcional, recusado se não for um tipo); registro que já existe volta sem mudança |
| `propose_attribute` | `addAttribute` | `status` em `claim`, `inference` ou `hypothesis`; pelo menos uma evidência existente, conferida antes e citada na mesma gravação |
| `propose_relation` | `addRelation` | igual |
| `add_note` | `createNote` | `pending`; inclusive `kind = 'conclusion'` |
| `cite_evidence` | `cite` | só em linhas `pending` criadas pelo agente |
| `add_to_investigation` | `addToInvestigation` | |
| `propose_match` | `proposeMatch` em `src/repo/matches.ts` (M5) | par `pending` com `proposed_by = 'agent:<run>'` e sinais a favor e contra (até 10 de cada), médios ou fracos, cada um com evidência opcional da investigação; os sinais entram como `manual`, e nome de usuário entra sempre fraco (a descrição diz que ele não prova a mesma pessoa). Quem relatou cada sinal vem do `audit_log` (`Signal.reported_by` em `src/repo/matches.ts`), não de uma coluna, e aparece como "Relatado pelo agente" ou "Relatado por uma ferramenta". Um só sinal médio a favor já dá 0,941 e permite pedir "provável", mas quem decide é sempre uma pessoa, no diálogo nativo do `request_merge`. Par já aberto volta como está, sem os sinais novos; par decidido por uma pessoa é recusado. A decisão é um pedido `request_merge` |
| `update_plan` | `setPlan`, que grava `agent_run.plan` | não toca a base |

### Canvas

Status: implementado em `src/agent/tools/canvas.ts`, sobre
`src/repo/canvas-agent.ts`, na tarefa `organize_canvas`. A especificação é
[canvas.md](canvas.md), seção 11; aqui fica só o encaixe no registro de
ferramentas.

| Ferramenta | Classe | Faz |
|---|---|---|
| `canvas_read` | R0 (`read`) | resumo mínimo: ids, tipos, rótulos, status, confiança, nós fixados, até 300 nós e 400 relações (o resto é só contado); nunca conteúdo de evidência nem corpo de nota |
| `canvas_apply` | W1 (`write`) | lote de comandos com `rationale`; o agente só pode pedir `add_nodes`, `connect`, `group`, `layout`, `expand`, `highlight` e `focus` (`AgentCanvasOp`) |

- O `canvasId` vem da sessão, nunca do modelo: a pessoa escolhe o canvas ao
  começar (seção 6, "Alvo da sessão"). O código manda como `baseVersion` a
  versão que o agente viu por último, na última chamada `canvas_read` ou
  `canvas_apply` da sessão que deu certo, e executa o lote de forma atômica;
  conflito de versão devolve o canvas atual ao agente. Só conta o que o modelo
  já recebeu: uma leitura ou um conflito da mesma resposta não, porque ele
  escreveu o lote antes de vê-los; um lote dele que passou, sim. `highlight` e
  `focus` não mudam a versão vista.
- `connect` cria relação pendente (`hypothesis`, `inference` ou `claim`),
  nunca `fact`.
- O agente não remove nós, não esconde nem retrata relações, não move nós
  fixados e não escreve texto no canvas.
- Cada lote se desfaz em um passo de undo e aparece com o selo "Agente".
- `canvas_read` contamina o run quando o canvas mostra alguma evidência, uma
  entidade, nota ou relação que nenhuma pessoa escreveu, ou um rótulo escrito
  por máquina.
- Nenhum comando pede aprovação hoje. Se algum vier a pedir, usa
  `approval.kind = 'canvas_ops'`, como propõe canvas.md.

### Relatório

Status: implementado em `src/agent/tools/report.ts`, na tarefa `suggest_report`.
Detalhes em [relatorios.md](relatorios.md), seção 7.

| Ferramenta | Classe | Faz |
|---|---|---|
| `report_read` | R0 (`read`) | cada seção do rascunho com o texto aceito (até 3.000 caracteres), as evidências e entidades citadas e quantas sugestões esperam; as sugestões em si não entram |
| `report_suggest` | W1 (`write`) | acrescenta um bloco `suggestion` no fim de uma seção, com o run, a data e o taint dele; nunca edita o texto da pessoa. Blocos: parágrafo e lista com a evidência de cada frase, julgamento-chave, cartão de entidade, tabela de evidências e linha do tempo |

- O relatório vem da sessão: a pessoa escolhe um rascunho da investigação.
  Relatório finalizado, excluído ou de outra investigação é recusado a cada
  chamada.
- Toda evidência, entidade, atributo e relação citada precisa existir, estar
  viva e ser da investigação; a primeira que não for faz a chamada falhar.
- A gravação é `saveDraft` com o ator `agent:<run>`. Se a pessoa salvou no meio,
  o código relê o rascunho uma vez e tenta de novo.
- A capa não recebe sugestão.
- `report_read` contamina o run quando o rascunho cita linha que nenhuma pessoa
  escreveu, tem sugestão ou foi gravado por máquina.

### Sempre com aprovação (W2)

O agente pede; depois do "sim", a ação roda com `userCtx(reason)` e o motivo
cita o id da aprovação. O repositório e os triggers continuam valendo: quem
grava o `fact` é a pessoa, e `audit_log` mostra isso.

As ferramentas de pedido são `request_fact`, `request_status`,
`request_hypothesis_state`, `request_retract`, `request_delete`,
`request_restore`, `request_unlink` e `request_merge`. Elas guardam o estado atual
no pedido; se o registro mudar antes da aprovação, nada é feito e o modelo recebe o
erro. Retratação e exclusão são reversíveis.

Cada linha que um pedido nomeia precisa estar no escopo da sessão
(`requestInScope` em `src/agent/tools/scope.ts`), na hora do pedido e de novo
antes de executar:

- Sessão com investigação: entidades e evidências dela; atributos, relações e
  decisões de identidade globais ou dela, só entre entidades dela; notas dela, ou
  notas globais ligadas a pelo menos uma entidade e só a entidades dela.
- Sessão sem investigação: nada que pertença a uma investigação. Entidade e
  evidência não pertencem a nenhuma, então valem.
- `request_unlink` confere a citação pelos dois lados (a evidência e o que ela
  cita), a evidência e a entidade de um vínculo, e só tira uma entidade da
  investigação da própria sessão.
- Conta só o pertencimento, não se a linha está viva: dá para pedir a restauração
  do que foi excluído ou retratado.

Se a linha saiu do escopo entre o pedido e o "sim", nada é feito e o modelo
recebe o erro.

`request_fact` abre o diálogo nativo com o texto do Promover da tela
(`factReminder` e `statementText` em
`src/features/entities/profile/statement.ts`). Primeiro vem o lembrete "Um
fato é verificado por você com evidência. A decisão fica no histórico." e uma
linha em branco. Depois, "Afirmação: “…”", com até 400 caracteres: num
atributo, a propriedade e o valor ("Localização: Recife"); numa relação, as
duas pontas ("Ana Souza conhece Caio"). Em seguida, as evidências contra e as
a favor: cada linha diz quantas são e cita até cinco títulos entre aspas, de
até 150 caracteres cada, com "e mais N" para o resto, ou diz "nenhuma". Por
fim, o antes e depois. A afirmação e as citações são lidas da base na hora da
decisão, não do que o modelo mandou, e uma evidência excluída fica de fora,
como na tela. O motivo do modelo nunca entra. Com cada valor cortado assim, o
lembrete, as evidências e o "Depois" até "Status: Fato" cabem nos 3.900
caracteres da mensagem (seção 7), mesmo com nomes, valor e títulos longos
(`src/agent/decide.test.ts`). Se um dia não couberem, o fim sai cortado com
"… (continua no painel)" e o lembrete continua primeiro. Se a afirmação foi
excluída depois do pedido, Aprovar não abre o diálogo: a pessoa recebe "Esta
afirmação não existe mais. O pedido só pode ser rejeitado.", e o pedido
continua pendente até ser rejeitado.

Como na tela, uma proposta vira fato em duas decisões: aceitá-la, depois
promovê-la. O modelo só pede fato de uma afirmação aceita. Numa ainda
pendente, `request_fact` recusa com "Esta afirmação ainda espera revisão: o
usuário precisa aceitá-la antes de promovê-la a fato."; numa rejeitada, com
"Esta afirmação foi rejeitada na revisão.". Se a afirmação foi rejeitada ou
retratada depois do pedido, Aprovar não abre o diálogo e diz o que fazer
("Aceite-a de novo para aprová-lo, ou rejeite o pedido."; "Restaure-a para
aprová-lo, ou rejeite o pedido."). O pedido continua pendente.

Um limite de `request_fact`: o antes e depois é o que o pedido guardou. Se o
valor mudou depois do pedido, a linha da afirmação mostra o de agora e o
cartão o de antes, e a execução recusa com "O registro mudou depois do
pedido. Nada foi feito.". Nada é gravado.

Uma nota sem título aparece no cartão de `request_delete`, `request_restore` e
`request_hypothesis_state` pelos 200 primeiros caracteres do texto, contados
por caractere: nem o cartão nem o diálogo nativo recebem meio caractere.

`request_merge` pede para unir dois registros da investigação como a mesma
identidade, no nível `possible` ou `probable`; `verified` fica só com a pessoa. O
pedido só é aceito se o par tem sinais que permitem o nível pela regra de
`src/repo/matches.ts` (provável pede 0,9 ou mais, com um sinal médio ou forte a
favor e nenhum forte contra), se ninguém decidiu que são diferentes e se a união
não juntaria registros que uma pessoa separou. Nesse último caso o erro não nomeia
ninguém, porque o grupo pode ter registros de outra investigação. O pedido guarda
o que viu: os nomes (uma conta com a plataforma), situação do par, quem mais entra
no grupo, contagem de sinais e probabilidade; se algo disso mudar antes do "sim",
nada é feito. Depois do "sim" no cartão e no diálogo nativo, `decideMatch` roda com
`userCtx("aprovação <id>")`, e o motivo do julgamento cita a aprovação.

A regra conta o peso dos sinais, não quem os relatou: um só sinal médio que o
próprio agente relatou com `propose_match` já dá 0,941 e permite pedir
"provável". Por isso o agente só pede. Quem decide é uma pessoa, no diálogo
nativo, e o cartão diz quem relatou cada sinal. O relator vem do `audit_log`
(`Signal.reported_by` em `src/repo/matches.ts`), gravado com o ator que o nosso
código definiu, não de uma coluna de `match_signal`.

| Pedido | `approval.kind` | Executa | `native_confirm` |
|---|---|---|---|
| Promover a `fact` | `promote_fact` | `updateAttribute`, `updateRelation` | sim |
| Promover outro status (por exemplo `hypothesis` para `inference`) | `promote_status` | `updateAttribute`, `updateRelation`, `updateNote` | não |
| Consolidar identidades | `merge` | `decideMatch` em `src/repo/matches.ts` (M5), por `request_merge` | sim |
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

Status: implementado em `src/repo/approvals.ts`, `src/agent/decide.ts`, no loop e no
cartão (`src/features/agent/ApprovalCard.tsx`), usado no painel e na aba Aprovações
da Revisão (`src/features/review/ApprovalsTab.tsx`).

1. A ferramenta pede aprovação: grava `approval` (`pending`), põe
   `agent_tool_call.status = 'awaiting_approval'` com `approval_id` e
   `agent_run.status = 'waiting_approval'`.
2. O painel do agente e a aba Aprovações da Revisão
   ([interface.md](interface.md), seção 3.4) mostram um cartão com o título
   montado pelo nosso código, a
   ferramenta, a entrada, o diff antes e depois, o que sai da máquina e para
   quem, e o motivo (classe, taint ou política). A justificativa do
   modelo aparece como citação marcada como texto do agente.
3. O usuário aprova, rejeita ou edita os campos seguros da entrada. Nos pedidos
   críticos, `ipc.confirm()` abre também o diálogo nativo (`native_confirm`:
   título até 120 caracteres, mensagem até 4.000, rótulo até 40, tipo Warning,
   botões de confirmar e "Cancelar"). Os limites contam o texto como aparece:
   um caractere invisível escrito como `[U+202E]` conta inteiro e nunca é
   partido. O título e o rótulo guardam o começo. Uma mensagem longa guarda o
   começo e o fim, com "[…]" no meio. O rótulo de confirmar não pode ser
   "Cancelar", em nenhuma caixa nem com espaços em volta: o plugin conta como
   "sim" um resultado igual ao rótulo de confirmar, e o botão Cancelar, o Esc
   e fechar o diálogo voltam como "Cancelar". O Rust recusa com "O botão de
   confirmar não pode se chamar Cancelar." e nada é confirmado
   ([arquitetura.md](arquitetura.md), seção 3). Aqui o rótulo é sempre
   "Aprovar". Antes do diálogo, `src/agent/decide.ts` já corta: título até
   120, mensagem até 3.900 e cada valor do antes e depois até 300, com o fim
   "… (continua no painel)" incluído na conta. A mensagem e os valores passam
   pelo `clip()` de `src/lib/confirm.ts`, o mesmo de `quote()`, que conta
   como o diálogo conta (um por caractere, o marcador inteiro) e nunca parte
   um marcador nem um caractere. A mensagem começa pelo lembrete da
   ferramenta, quando ela tem um (`reminder`; hoje só `request_fact`, seção
   6), e segue com o que sai da máquina e o antes e depois.
4. Aprovado: executa com `userCtx` e o motivo `aprovação <id>`. Rejeitado: o
   modelo recebe um `tool_result` com `is_error: true` e o texto "rejeitado pelo
   usuário".
   Na hora de executar, um envio só sai para o destinatário que o cartão mostrou: se
   o fornecedor de busca mudou nas Configurações, nada é enviado.
5. O run segue a partir do histórico salvo assim que o pedido é decidido. Se o app
   fechar, a aprovação fica `pending` e o run segue quando ela for decidida.
6. Run cancelado: aprovações pendentes viram `expired`. A que for decidida no mesmo
   instante continua decidida, mas nada dela é executado.
7. Investigação que não está aberta: nada que pede aprovação é aprovado nem
   executado nela, e um run dela não segue. Aberta é ativa ou pausada e não
   excluída, como na barra lateral: a regra fica num lugar só
   (`isOpenInvestigation` em `src/domain/model.ts`), e `closedCaseOfRun` em
   `src/repo/agent.ts` a aplica ao run. Uma sessão sem investigação não tem essa
   trava.
   - Aprovar um pedido de investigação encerrada, arquivada ou excluída é recusado
     antes do diálogo nativo, e o pedido continua pendente. A mensagem diz o que
     fazer: reabrir (ou restaurar) a investigação para aprovar, ou rejeitar
     (`CANNOT_APPROVE` em `src/agent/closed-case.ts`). O painel e a aba Revisão
     mostram isso antes: Aprovar fica desligado, com o motivo à vista
     (`approveBlock` em `src/features/agent/session.ts` e `closedNote` em
     `src/features/review/approvals.ts`), e Rejeitar continua valendo.
     Desligado, Aprovar continua no Tab: fica marcado `aria-disabled`, não faz
     nada com clique nem tecla, e o motivo é ligado a ele por
     `aria-describedby`, para o leitor de tela dizer por que está desligado
     (`focusableWhenDisabled` em `src/components/ui/button.tsx`). Editar some.
     Na aba Revisão, "Abrir no painel" relê a investigação antes de abrir a
     sessão: se ela não está aberta ou não existe, nada muda e um aviso diz
     por quê.
   - Rejeitar sempre vale. O "não" fica registrado, mas o run não segue e o modelo
     não recebe nada até a investigação voltar a ser ativa ou pausada e a pessoa
     retomar o run no painel.
   - Se a investigação fechar depois do "sim" e antes da execução, a ação não roda
     e o modelo recebe "A investigação desta sessão não está aberta. Nada foi
     feito."
   - Um run que está rodando quando a investigação fecha para (`src/agent/drive.ts`,
     mensagens em `src/agent/closed-case.ts`). O drive confere a investigação antes
     de cada resposta do modelo e de cada lote de chamadas, e cada chamada (R0, R1,
     W1, ou W2 já aprovada) confere de novo antes de rodar; a que não roda recebe "A
     investigação desta sessão não está aberta. Nada foi feito.". Uma chamada que já
     começou termina. O run fica `failed` com um aviso calmo em `error` (por
     exemplo "A investigação foi encerrada. A execução parou; reabra-a para
     continuar."), que a conversa mostra como aviso, não como falha, e a lista de
     sessões marca como "Parada".
   - Enquanto a investigação não está aberta, `AgentRunner.resume` e
     `continueSession` são recusados com o que fazer (por exemplo "A investigação
     desta sessão está encerrada. Reabra-a para continuar."). O painel já mostra
     isso antes: com a investigação fechada, Retomar e Estender ficam desligados e
     a mensagem não sai, com o mesmo texto à vista (`goOnBlock` em
     `src/features/agent/session.ts`). Parar continua valendo. Reaberta a
     investigação, `resume` roda o que o modelo pediu e não rodou, a partir do
     histórico; uma nova mensagem na sessão fecha essas chamadas com "A execução
     parou antes desta chamada.".
   - `AgentRunner.start` também recusa uma sessão nova numa investigação que não
     está aberta, sem gravar nada (`CANNOT_START`, por exemplo "A investigação
     está encerrada. Reabra-a para começar uma sessão.").

Cada pedido recebe uma decisão só, mesmo com clique duplo, Enter ou o mesmo cartão
aberto no painel e na Revisão. Enquanto uma decisão está em curso, `decide` com uma
decisão idêntica (mesmo status, mesma nota e mesma entrada editada) espera por ela,
sem abrir outro diálogo nativo; qualquer outra, mesmo com o mesmo status, é
recusada ("Este pedido já está sendo decidido."). Um pedido que já não
está pendente é recusado antes do diálogo.

Um pedido rejeitado não volta no mesmo run. A chave é a ferramenta mais a entrada
normalizada, sem o motivo: o mesmo pedido com outra justificativa é recusado
sozinho, mesmo que nessa hora já não precisasse de aprovação.

Só os campos que a ferramenta declara em `editable` podem ser editados: a consulta de
`web_search`, o motivo de `request_retract` e o nível e o motivo de `request_merge`
(o cartão oferece o nível pedido e os mais baixos). O endereço de `fetch_url` e o
nome de `username_scan` não. A entrada editada passa de novo pelo zod, o diálogo
nativo mostra o que ela envia e o modelo fica sabendo da mudança. O texto do
diálogo é montado só com rótulos nossos, dados da base e o que sai da máquina; a
justificativa do modelo não entra. No cartão e no diálogo, caracteres que ninguém vê
(controles, marcas de direção, largura zero, tags) aparecem como `[U+202E]`
(`src/agent/visible.ts`), e um valor cortado no diálogo diz que continua no painel.

O pedido de união tem um cartão próprio: o que se une a quê, qual registro responde
pelo grupo, quem mais entra, o nível e a probabilidade, os sinais a favor e contra
com as evidências citadas, e um aviso de que unir não apaga nada e de que nome de
usuário igual não prova que é a mesma pessoa. Os registros têm o nome de tela, e
uma conta vai com a plataforma. Cada sinal diz quem o relatou, como na tela de
Revisão (`signalName` em `src/features/review/identity.ts`): um sinal escrito
pelo agente aparece como "Relatado pelo agente", o de uma ferramenta como
"Relatado por uma ferramenta" e o da pessoa como "Registrado à mão". Hoje, todo
sinal que uma máquina relata é gravado como `manual`: o agente só manda "nome
de usuário" ou "outro", e `signalFrom` (`src/repo/matches.ts`) troca um tipo
calculado, como `same_username`, por `manual`. Por isso o nome nunca é o de um
sinal calculado. Um tipo fora dessa lista apareceria como "<nome>, relatado
pelo agente", mas nenhuma máquina manda um. Um cartão feito antes de os sinais
trazerem o relator mostra o sinal escrito só como "Registrado", sem dizer quem.
Quando o agente propôs o par, o cartão diz também que parte do texto dos sinais
pode ser dele. O antes e depois do diálogo nativo fica num bloco que abre.

## 8. Defesa contra prompt injection

Status: implementado em `src/agent/spotlight.ts`, `network-policy.ts`,
`run-state.ts` e `drive.ts`, no Rust (extração de texto e taint) e no painel (aviso de
taint, texto sem HTML, links só por clique e a opção de rede por execução).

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
| Rede depois do taint | toda R1 vira pedido `tainted_network`, como em [ferramentas-osint.md](ferramentas-osint.md) (seção 4.5). O cartão mostra o resultado das checagens da pesquisa: a URL apareceu literalmente antes, no prompt ou numa saída anterior (a que o próprio modelo escreveu e leu de volta, num erro ou numa linha que ele gravou nesta sessão, não conta); o domínio não está na deny-list; a consulta respeita o tamanho máximo; não há base64 nem blob de alta entropia; não há trechos da base privada (as duas últimas olham também dentro do percent-encoding). Opção por run, desligada por padrão (`budget.autoNetwork`): deixar busca e leitura de URL rodarem sozinhas quando passam em todas (proposta da pesquisa). Um run herda o taint da sessão, porque o histórico volta ao modelo |
| Escrita depois do taint | W1 continua, porque já entra pendente; W2 sempre pede aprovação |
| Lista por tarefa | o usuário escolhe a tarefa ("pesquisar username", "resumir evidências", "rascunhar seção"); só as ferramentas dela vão para o modelo. A lista é fixada no início do run, o que também preserva o cache |
| Sem execução de código | não existe ferramenta de código, shell ou eval |
| Texto de aprovação nosso | título e diálogo montados pelo app; texto do modelo só como citação |
| Aviso de operador | quando o run fica contaminado, o loop acrescenta uma mensagem `system` avisando (nos outros provedores, uma mensagem de usuário marcada) |

Leitor sem ferramentas: a pesquisa sugere mandar páginas brutas a um modelo sem
ferramentas, com saída estruturada (linha do CaMeL, arXiv 2503.18813). Não
foi feito; não é requisito do MVP. Os nomes de padrões citados na pesquisa a partir
do arXiv 2506.08837 não foram verificados.

Aceite (roadmap): um run que lê uma página com instrução injetada não consegue
disparar uma ferramenta privilegiada sem aprovação.

## 9. Minimização de dados

Status: parcial. O contexto mínimo, a prévia, o registro e a exigência de provedor
local existem. A confirmação de cada envio não existe.

O provedor de LLM é um terceiro. Tudo o que entra no contexto sai da máquina.

- **Contexto mínimo, sob demanda.** O prompt de sistema leva regras,
  ferramentas, os nomes das ferramentas de outras tarefas e o título e o id da
  investigação. O resto o agente busca por ferramenta, item a item. A leitura
  mais larga é o `kb_search` vazio: até 50 entidades por chamada, só id, tipo,
  nome e estado, sem atributos, notas ou evidências. A investigação nunca é
  despejada inteira.
- **Prévia e registro.** Antes do primeiro envio, o formulário da sessão mostra o
  destino (provedor e host), o que vai em cada pedido, as instruções e as
  ferramentas como o modelo as recebe. Depois, cada chamada mostra a entrada e o
  resultado que foi ao modelo, e o registro da sessão mostra o corpo exato, gravado
  pelo Rust antes de enviar (seção 11). O modo opcional por investigação, confirmar
  cada envio ao provedor, não foi feito.
- **Provedor local por investigação.** Uma investigação pode exigir Ollama; o
  `llm_request` recusa hosts de nuvem para os runs dela. A configuração é a chave
  `agent.local_only.<id da investigação>` em `setting` (`localOnlyKey` em
  `src/lib/ipc.ts`, gravada com `setSetting`); qualquer valor diferente de
  `false` liga. A pessoa liga no formulário de uma sessão nova. Limite: se o Ollama local repassar um
  modelo à nuvem dele, o Rust não tem como saber. Outro limite: a regra vale para os
  runs da investigação. Uma sessão de outra, com provedor de nuvem, ainda lê itens
  desta com `kb_search` em `all` ou pelo id.
- **Consultas externas a partir de seletores.** `web_search` e
  `username_scan` recebem um seletor específico (username, domínio, nome),
  nunca notas ou texto de evidência. Texto livre, com mais de 120 caracteres ou
  com trecho do que foi lido da base vira pedido `external_send`, com ou sem
  taint. Seletor é uma palavra com os caracteres de um username, e-mail ou domínio,
  um telefone, um endereço que já apareceu, ou um trecho do prompt como a pessoa o
  escreveu (só a caixa pode mudar). As checagens são heurísticas: um nome e uma
  cidade na mesma consulta passam se a pessoa os escreveu, e um dado curto ou
  reescrito pode passar por seletor.
- **OPSEC.** Cada chamada a terceiro revela o alvo àquele fornecedor. O cartão
  e o registro mostram qual fornecedor recebeu o quê.
- **Retenção no provedor.** A política de retenção e de uso para treino de cada
  provedor não foi verificada; mostrar nas Configurações depois de conferir.

## 10. Orçamentos

Status: implementado no Rust, no loop e no painel, que mostra o uso em texto e
estende. Os padrões ficam em `setting` (`agent.model`, `agent.budget`,
`agent.search_provider`), com tela em Configurações. Valores iniciais da pesquisa, a
ajustar com uso real.

| Limite | Valor inicial | Onde |
|---|---|---|
| Passos por run | 25 (`steps`) | loop TS e Rust: o Rust conta os pedidos ao modelo do run (linhas `llm` de `agent_egress`, reenvios incluídos) como segunda trava |
| Tempo total do run | 15 min (`minutes`): o tempo desde que o run começou ou foi retomado, mais o tempo do modelo das vezes anteriores; a espera por uma pessoa não conta | loop TS |
| Tempo por passo | 120 s | timeout do `reqwest`, no Rust (implementado) |
| Silêncio no stream | 30 s | Rust (implementado) |
| Tokens ou custo por run | teto configurável (`tokens`, `costMicroUsd`), sem valor definido | loop TS, somando o `usage` de cada passo; o custo só é contado em modelo com preço em `pricing.ts` e quando o provedor informa o uso; sem uso informado, o custo do passo fica desconhecido |
| Chamadas de rede por run | 40 (`networkCalls`): cada busca e cada leitura de página, redirects incluídos; uma varredura de nome de usuário conta como uma, por mais sites que consulte | só o Rust (`NETWORK_CALLS` em `src-tauri/src/egress.rs`); o loop não confere |
| Ferramentas em paralelo | 4 | loop TS |
| Por domínio (busca e página) | token bucket que respeita `Retry-After`; 403, 429 ou captcha encerram aquele domínio no run, sem retentativa nem contorno. Hoje: 3 pedidos seguidos por host, depois 1 por segundo, com espera de até 30 s | Rust, em memória (implementado) |

Quando faltam 3 passos, o modelo recebe um aviso do app. Estourou um limite: o
run termina como `limit_reached`, e `error` diz qual, por exemplo "Limite da
execução atingido: 12.345 tokens.". Contagens e custo saem como no painel:
`formatCount`, `formatQuantity` e `formatCost` ficam em `src/agent/numbers.ts`,
e `src/features/agent/format.ts` os reexporta. Tokens levam ponto de milhar
("12.345 tokens"); o custo leva vírgula, de duas a quatro casas, e um espaço
comum depois de "US$" ("US$ 0,50", "US$ 0,0015"), não o espaço que não quebra do
estilo de moeda do `Intl`. Abaixo de um centésimo de centavo (100
micro-dólares), leva até seis casas ("US$ 0,00003"): um custo que não é zero
nunca sai "US$ 0,00". Passos, chamadas de rede, minutos e tokens levam ponto de
milhar e ficam no singular só quando são um ("1 passo", "1.000 passos", "1
chamada de rede", "1 minuto", "1 token"): no painel e no loop, com
`formatQuantity`, que também escreve a linha de cada chamada de ferramenta ("1
resultado da web", "Canvas: 1 nó"); no Rust, que escreve a mensagem dos passos e
das chamadas de rede quando trava primeiro, com `limit_reached`
(`src-tauri/src/egress.rs`). O painel abrevia minutos ("90 min").
O usuário pode estender e continuar (`resume` com outro orçamento). O Rust só
recusa o pedido, com um erro que `isRunLimit` (em `src/lib/ipc.ts`) reconhece;
quem muda o status do run é o loop.

`agent_run.budget` é um JSON com as chaves `steps`, `networkCalls`, `minutes`,
`tokens`, `costMicroUsd` e `autoNetwork`; a que falta usa o valor inicial
(`tokens` e `costMicroUsd` não têm: sem teto). `autoNetwork` não é limite. O Rust
lê só `steps` e `networkCalls`, antes de cada pedido sair, e conta as linhas de
`agent_egress`, que o webview não altera; a coluna `agent_run.network_calls` só
mostra o uso no painel.

## 11. Registro

Status: implementado. O Rust grava `agent_egress`; o resto é gravado por
`src/repo/agent.ts` e `src/repo/approvals.ts`. A tela é o registro da sessão
(`src/features/agent/RunLog.tsx`): por execução, passos, tokens, custo quando o
modelo tem preço, chamadas, pedidos e o corpo exato de cada saída como texto puro.
Uma recusa do modelo fica como run `failed` com o texto dela em `error`; o passo
guarda `stop_reason = 'refusal'`.

A varredura de nome de usuário pedida pelo agente grava uma linha de
`agent_egress` (`kind = 'username'`, com a chamada em `tool_call_id`) por pedido,
antes de ele sair, com o corpo exato no cofre; um segundo pedido depois de um
`Retry-After` tem linha própria. Um pedido cortado antes da resposta (o run parou,
a varredura foi cancelada ou chegou ao prazo) fica sem resposta: `http_status` nulo
e `bytes_in` 0 (`src-tauri/src/tools/wmn.rs`). A varredura aberta em Ferramentas
não grava nenhuma: o registro dela é o `tool_run`. Como uma varredura pode somar
centenas de linhas, o registro da sessão junta as de uma mesma chamada numa
entrada, com pedidos, sites, quantos responderam, os status e os bytes, que se
abre nas linhas (`egressEntries` em `src/features/agent/egress-log.ts`).

Já existe:

- `agent_session`: investigação, provedor, modelo, alvo (`canvas_id`,
  `report_id`, da migração `0010`);
- `agent_message`: `seq` único por sessão, `role` (`user`, `assistant`,
  `tool`), `content` JSON;
- `agent_run`: `status`, `steps`, `input_tokens`, `output_tokens`, `tainted`,
  `error`;
- `agent_tool_call`: `permission`, `input`, `output` (resumo), `status`,
  `tainted`, `approval_id`;
- `approval`: `kind`, `title`, `payload`, `status`, `decided_at`;
- `audit_log` para toda escrita, com ator `agent:<run>`.

Da migração `0007_agent_log.sql`:

- `agent_step`: um passo (uma resposta do modelo) por linha, com `stop_reason`,
  tokens (inclusive de cache), custo e `egress_id`, o último pedido do passo: um
  passo pode reenviar o pedido (retentativa do SDK, ou o histórico numa forma
  mais simples que a API aceite), e cada envio tem a sua linha `llm` em
  `agent_egress`;
- `agent_egress`: tudo o que sai da máquina (`kind` `llm`, `search`, `fetch` ou
  `username`, host, método, caminho, SHA-256 do corpo no cofre, bytes). Sem FK
  para o run: o registro sobrevive a ele. O trigger `agent_egress_append_only`
  deixa preencher a resposta (`http_status`, `bytes_in`) uma vez e mais nada;
- `agent_run`: `task` (define as ferramentas), `plan`, `budget`,
  `network_calls`, `cost_micro_usd`;
- `agent_tool_call.result_sha256`.

Da migração `0009_agent_run_guards.sql`:

- o índice único parcial `agent_run_one_open`: uma execução aberta
  (`running` ou `waiting_approval`) por sessão;
- o trigger `agent_run_taint_stays`: o taint de uma execução só muda de 0 para 1.

Da migração `0010_agent_session_rules.sql`:

- `agent_session.canvas_id` e `report_id`, com FK para `canvas` e `report` e
  sem ação no `DELETE` (os dois são excluídos de forma lógica). Os valores que
  estavam em `setting`, chave `agent.session.<id>`, passaram para as colunas
  quando o canvas ou o relatório existe e é da investigação da sessão; as linhas
  `agent.session.*` foram apagadas, com registro no `audit_log` (ator `system`).
  O trigger `agent_session_target_immutable` recusa mudar o alvo depois;
- o trigger `agent_run_taint_inherited`: uma execução nova de uma sessão que já
  tem uma execução marcada nasce com `tainted = 1`, ou a gravação é recusada.

Da migração `0003_human_decisions.sql`:

- `approval`: `decided_by`, `decision_note`, `edited_payload`. Triggers: todo
  pedido nasce `pending`, só `decided_by = 'user'` aprova ou rejeita, o pedido
  não muda e a decisão é única;
- `match_judgement`: `positive` e `negative` só com `decided_by = 'user'`.

Testes em `src/repo/schema-guards.test.ts`, `src/repo/migration-0009.test.ts`,
`src/repo/migration-0010.test.ts` e `src-tauri/src/db.rs`.

Regras:

- `agent_egress` é escrita pelo Rust, pela conexão interna, no ponto de saída.
  O webview não forja nem pula o registro: o `authorize_bridge` nega `INSERT`,
  `UPDATE` e `DELETE` nela (implementado).
- `http_status` nulo com `bytes_in` 0 é um pedido sem resposta: falha de rede,
  cancelamento, endereço barrado, chave ausente ou pedido de varredura cortado.
  Com `bytes_in` nulo, a resposta ainda não foi anotada. A tela só diz
  "aguardando resposta" enquanto o run está `running`. Fora disso diz "resposta
  não registrada": a linha ficou de uma queda ou de um encerramento forçado
  (`egressStatus` em `src/features/agent/format.ts`). Limite: um run retomado
  volta a `running`, e as linhas que uma queda deixou antes voltam a dizer
  "aguardando resposta".
- O corpo vai para o cofre, endereçado por SHA-256; a linha guarda o hash. Cada
  passo reenvia o prefixo da conversa, então o volume cresce rápido. Ainda não
  há retenção: o app não apaga essas linhas nem os corpos.
- Os contadores por domínio ficam em memória no Rust, por run.
- Telemetria só local. Nada vai para nuvem.

Aceite (roadmap): o log mostra exatamente o que foi enviado ao provedor.

## 12. Controle do run

Status: implementado em `src/agent/runner.ts` e no painel (parar, retomar, estender,
editar o plano). `recover()` roda uma vez, quando o runtime carrega. Na abertura do
app, `src/app/shell/use-agent-recovery.ts` pergunta à base se ficou um run `running`
ou uma varredura do agente aberta (`agentLeftOpen` em `src/app/agent-recovery.ts`);
só então, depois da primeira pintura, carrega o runtime e fecha as varreduras
órfãs. Se o painel ou um cartão de aprovação carregar o runtime antes, a
recuperação roda ali. Não há exclusão de sessão.

- **Cancelar.** `cancel` dispara o `AbortController`, que aborta o
  stream, chama `llm_cancel(run_id)` no Rust e sinaliza as ferramentas em
  curso. O run fica `cancelled` e as aprovações pendentes, `expired`. Enquanto isso
  nada o retoma, e uma ação já aprovada que não começou não começa.
- **Uma execução aberta por sessão.** `createRun` e `reopenRun` conferem isso na
  própria gravação, e o índice `agent_run_one_open` segura qualquer outra. Quem
  chega a ele recebe "Já existe uma execução em andamento nesta sessão.", como
  conflito.
- **Taint herdado.** `createRun` lê o taint da sessão no mesmo comando: se uma
  execução anterior da sessão leu conteúdo de fora, a nova já nasce marcada. O
  trigger `agent_run_taint_inherited` recusa uma execução sem marca numa sessão
  marcada, e `agent_run_taint_stays` recusa tirar a marca ("Uma execução que leu
  conteúdo de fora continua marcada.").
- **Histórico.** Sessões por investigação (`agent_session.investigation_id`).
  Cada run lista passos, chamadas, aprovações, o que saiu e o custo.
- **Plano visível e editável.** O agente escreve o plano com `update_plan` no
  começo do run. O usuário edita no painel; o plano editado volta ao modelo
  como mensagem `system` (Anthropic) ou como aviso do app (outros provedores).
  Editar o plano não reescreve o histórico.
- **App fechado no meio do run.** Na abertura, um run `running` sem processo
  vira `failed` com `error = 'interrompido'`. O usuário pode retomar a partir
  do histórico. Uma chamada que estava rodando não é repetida: o modelo recebe que
  ela foi interrompida.
- **Investigação fechada no meio do run.** Encerrar, arquivar ou excluir a
  investigação para o run na próxima conferência: antes de cada resposta do modelo,
  de cada lote de chamadas e de cada chamada. O run vira `failed` com um aviso em
  `error` (`RUN_STOPPED` em `src/agent/closed-case.ts`), a conversa mostra o aviso
  e a lista de sessões marca "Parada". Retomar ou mandar outra mensagem é recusado
  até a investigação reabrir (seção 7, item 7).

## 13. Decisões e desvios da pesquisa

| Tema | Pesquisa | Decisão | Motivo | Custo |
|---|---|---|---|---|
| Acesso ao banco | comandos Rust tipados | ponte SQL crua e protegida | uma camada de repositórios para bridge, testes e preview | o webview precisa ser confiável |
| Onde a regra é aplicada | Rust; webview não confiável | repositórios e triggers hoje; Rust para rede, chaves, orçamentos de rede e registro | consequência da ponte SQL | um XSS seria total; mitigado por CSP e escape |
| Framework | AI SDK v7 no webview | loop próprio com o SDK oficial da Anthropic; AI SDK v7 considerado | controle da aprovação persistida e do taint | escrever e testar o loop |
| Confirmação de W2 | diálogo nativo e execução no Rust | `native_confirm` e execução no webview | ponte SQL | não protege contra webview comprometido |
| Busca e fetch | Rust, SearXNG e Brave | Rust, com Brave, Tavily ou Exa (`agent.search_provider`); sem SearXNG e sem as ferramentas de servidor da Anthropic | allow-list, orçamento e registro no mesmo lugar | SearXNG não existe (seção 6) |
| Criptografia do banco | SQLCipher desde o primeiro dia | SQLCipher adiado (ADR-006 em [decisoes.md](decisoes.md); [modelo-de-dados.md](modelo-de-dados.md), seção 11): o app não cifra o banco | build simples no Windows e o mesmo SQLite nos três drivers | banco e cofre em claro; recomenda-se BitLocker |

## 14. Spike do M7

Respondido na implementação, com testes e leitura do SDK instalado: `fetch`
próprio, URL base, `dangerouslyAllowBrowser`, `apiKey` fictícia, `Response` com
stream, peso no bundle (seção 4.2), blocos de thinking guardados e reenviados sem
alteração, e mensagem `system` com o nosso histórico.

Depende de uma chamada real, que ainda não foi feita:

- rodar no WebView2, com uma chave de verdade;
- `effort` e custo de uma tarefa típica;
- streaming de chamadas de ferramenta em OpenAI, OpenRouter, abliteration.ai e Ollama;
- `fallbacks` do lado do servidor (não usado);
- termos dos fornecedores de busca sobre guardar resultados.

## 15. Aceite e testes

- Um provedor falso que obedece a uma instrução injetada numa página não
  consegue disparar W2, nem R1 depois do taint, sem aprovação. Coberto por
  `src/agent/injection.test.ts`.
- O registro de saída tem o corpo exato de cada requisição, e o hash confere.
  Coberto por `the_body_is_logged_before_it_is_sent`
  (`src-tauri/src/llm/mod.rs`), contra um servidor local.
- Endereço privado é recusado também depois de um redirect. Coberto por
  `private_addresses_are_refused_also_after_a_redirect`
  (`src-tauri/src/tools/fetch.rs`).
- Ferramenta com ator `agent:<run>` não grava `fact`. Já coberto no banco e no
  repositório por `machines_cannot_assert_facts_and_evidence_is_immutable`
  (`src-tauri/src/db.rs`) e "blocks the agent from asserting or promoting
  facts" (`src/repo/repo.test.ts`). Que uma ferramenta nunca grava `fact` nem linha
  aceita: `src/agent/injection.test.ts` e `src/agent/registry.test.ts`.
- O que conta como seletor, trecho da base e texto codificado:
  `src/agent/network-policy.test.ts`.
- Aprovação rejeitada não executa nada e o modelo recebe o erro. Coberto por
  `src/agent/approval.test.ts` e `src/repo/approvals.test.ts`.
- Clique duplo num pedido crítico abre um diálogo nativo e grava uma decisão.
  Coberto por `src/agent/approval.test.ts`.
- Pedido de investigação encerrada, arquivada ou excluída não é aprovado nem
  executado, e o run não segue enquanto ela não reabre. Coberto por
  `src/agent/approval.test.ts`, `src/repo/agent.test.ts` e
  `src/features/agent/session.test.ts`.
- Um run que está rodando para quando a investigação fecha, não retoma enquanto
  ela não reabre e, reaberta, roda o que ficou pedido. Uma sessão nova não começa
  numa investigação que não está aberta. Coberto por
  `src/agent/closed-case.test.ts`.
- O cartão de união diz quem relatou cada sinal, e o agente nomeia uma conta com
  a plataforma. Coberto por `src/features/agent/merge.test.ts`,
  `src/agent/identity-tools.test.ts`, `request-tools.test.ts` e
  `read-tools.test.ts`.
- Orçamento estourado termina em `limit_reached`. Coberto por
  `src/agent/runner.test.ts`, que confere também os números da mensagem
  ("12.345 tokens", "US$ 0,50", "US$ 0,0015", "US$ 0,00003", "1 passo"). No
  Rust, o pedido é recusado (`budgets_stop_the_run` em
  `src-tauri/src/egress.rs`), e `a_limit_agrees_in_number_and_separates_thousands`
  confere o texto ("1 chamada de rede", "1.000 passos").
- O diálogo nativo de um pedido: cortes que não partem marcador nem
  caractere, o texto do pedido de fato (lembrete, evidências lidas na hora da
  decisão, as duas pontas de uma relação, valores longos), a afirmação
  excluída, rejeitada ou retratada que deixa o pedido pendente e o nome
  cortado de uma nota sem título. Coberto por `src/agent/decide.test.ts`;
  `clip()` por `src/lib/confirm.test.ts`. O pedido de fato de uma proposta
  pendente ou rejeitada é recusado (`src/agent/request-tools.test.ts`).
- Cancelar aborta o stream e expira as aprovações pendentes. Coberto por
  `src/agent/runner.test.ts`; no Rust, por `cancelling_stops_the_stream`
  (`src-tauri/src/llm/mod.rs`).
- Os adaptadores, contra um fluxo SSE falso: `src/agent/providers/*.test.ts`.
- Canvas, relatório e identidade: validação, escopo da sessão, ator `agent:<run>`,
  nada de `fact` nem de decisão de par por máquina, e o fluxo de aprovação da
  união. Coberto por `src/agent/canvas-tools.test.ts`, `report-tools.test.ts` e
  `identity-tools.test.ts`.
- Os pedidos W2 só nomeiam linhas do escopo da sessão, também na hora de
  executar. Coberto por `src/agent/request-tools.test.ts`.
