# Arquitetura

Estado em 2026-12-03. Cada seção ou item traz um status:

- **implementado**: existe no código e tem teste ou foi conferido.
- **parcial**: parte existe, parte falta (o texto diz qual).
- **planejado (Mx)**: ainda não existe; Mx é o marco do [roadmap](roadmap.md).

As decisões e suas alternativas estão em [decisoes.md](decisoes.md). As notas
de pesquisa que embasaram a stack estão em [pesquisa/](pesquisa/README.md).

## 1. Visão geral

Status: parcial (o MVP e os instaladores estão no código; o app não cifra o
banco nem o cofre e o SQLCipher foi adiado, ver ADR-006).

Pontes OSINT é um app desktop local para um único usuário. Ele transforma
informação pública dispersa em perfis de pessoas, relações e relatórios, e
guarda fonte e confiabilidade em cada item. Um processo Tauri 2 hospeda a
interface React num webview. O núcleo Rust é dono do disco: banco SQLite,
cofre de evidências e chaves no keychain do sistema. O webview fala com o núcleo
só por IPC. A lógica de domínio fica em repositórios TypeScript que escrevem SQL
através de uma ponte protegida por um authorizer do SQLite e por triggers. Não
há servidor, conta, nuvem nem multiusuário. Hoje existem o banco, os
repositórios com testes, a busca, o cofre, o keychain, o shell e as telas
(investigações, entidades, canvas, evidências, notas, busca, revisão,
ferramentas, relatórios, agente e Configurações). O núcleo Rust também faz a
rede do checador de usernames e do agente, gera o PDF dos relatórios, faz
backup, restauração e exportação de uma investigação. Os instaladores do
Windows (MSI e NSIS) saem de `pnpm tauri build`. O app não cifra o banco nem o
cofre: a proteção é a criptografia do disco, como o BitLocker (ADR-006 em
[decisoes.md](decisoes.md)).

## 2. Avaliação da stack pedida

Versões conferidas em `node_modules/*/package.json` e em `src-tauri/Cargo.lock`
em 2026-12-02. "Adotado" é usado como pedido; "adaptado" é usado com mudança;
"adiado" fica para depois do marco indicado ou do MVP.

| Item pedido | Decisão | Versão real | Por quê |
|---|---|---|---|
| Tauri | adotado. Status: implementado | crate `tauri` 2.13.0, `@tauri-apps/api` e `@tauri-apps/cli` 2.13.0, Rust edition 2024 | Binário pequeno, núcleo Rust, acesso ao keychain do SO, sem Node no processo do app. Ver ADR-001. |
| React | adotado. Status: implementado | `react` 19.3.1, Vite 8.4.1 | Ecossistema do canvas (React Flow) e das primitivas de UI. |
| TypeScript | adotado. Status: implementado | `typescript` 6.0.3 | A pesquisa (`pesquisa/desktop-stack.md`) sugeria TS 7. O projeto está em 6.0.3 e não há decisão registrada sobre a troca; reavaliar. |
| Tailwind | adotado. Status: implementado | `tailwindcss` e `@tailwindcss/vite` 4.3.5 | Tokens em `src/styles/globals.css` (tema escuro por padrão, um só acento, cores `--cat-*` por categoria de entidade). |
| shadcn/ui | adaptado: Base UI no lugar. Status: implementado | `@base-ui/react` 1.9.0 | Primitivas próprias em `src/components/ui` sobre Base UI, sem CLI do shadcn e sem Radix como dependência direta. `cmdk` 1.1.1 (paleta) ainda traz pacotes `@radix-ui/*` como dependência transitiva. Ver ADR-005. |
| SQLite | adotado. Status: implementado | `rusqlite` 0.43.0 com `bundled`, `serde_json`, `hooks`; `libsqlite3-sys` 0.40.0 | Um arquivo, transações, triggers, FTS5, JSON. A versão do SQLite embutido não foi conferida em execução: a pesquisa diz 3.54.1, e Configurações mostra o valor real (`app_info.sqliteVersion`). |
| React Flow / XYFlow | adotado para o canvas. Status: implementado | `@xyflow/react` 13.0.3, `elkjs` 0.12.2 | Nós são componentes React, bom para cartões de entidade editáveis. Layout com `elkjs` num Web Worker (`src/lib/elk.ts`). Ver ADR-010. |
| Cytoscape / Sigma | Cytoscape descartado; Sigma adiado. Status: planejado (pós-MVP) | não instalados; pesquisa cita Sigma 4.0.6 e graphology 0.26.0 | O canvas da investigação não precisa de WebGL. Sigma + graphology ficam para o explorador global de grafo. graphology cobre os algoritmos que motivariam o Cytoscape. |
| Agentes multi-provedor | adaptado: loop próprio. Status: implementado | `@anthropic-ai/sdk` 1.16.0 | Loop pequeno em TS (`src/agent/`) sobre uma interface de provedor; adaptador Anthropic com `@anthropic-ai/sdk` e adaptador compatível com OpenAI (OpenAI, OpenRouter, abliteration.ai, Ollama). Os dois mandam o corpo pronto ao proxy Rust (`llm_request`), que escolhe o host, injeta a chave e registra o envio. Ver ADR-009 e ADR-017. |
| Playwright | adiado. Status: planejado (pós-MVP) | não instalado | Só como helper externo opcional para captura de páginas. Não roda dentro do app e não é fallback do checador de usernames. |
| FTS5 | adotado. Status: implementado | parte do SQLite embutido | Dois índices sobre a mesma tabela `search_doc`: `search_fts` (unicode61) e `search_tri` (trigram). Ver ADR-004. |
| Armazenamento local de evidências | adotado. Status: implementado | `sha2` 0.11.3 | Cofre endereçado por conteúdo em `vault/ab/cd/<sha256>`, hash conferido em toda leitura (`src-tauri/src/vault.rs`). |
| Python auxiliar | adiado. Status: planejado (pós-MVP) | não usado | O MVP não exige Python. Ferramentas Python (por exemplo maigret, socid_extractor) entram depois, só como processos externos opcionais. Ver ADR-007. |

Outras dependências relevantes:

| Pacote | Versão | Uso | Status |
|---|---|---|---|
| `@tanstack/react-query` | 5.108.4 | cache de leitura e invalidação por tabela (`src/app/query.ts`) | implementado |
| `react-router` | 8.5.3 | hash router com rotas lazy (`src/app/router.tsx`). A pesquisa sugeria TanStack Router; ficou React Router. | implementado |
| `zustand` | 5.1.0 | estado de UI persistido em `localStorage` (`src/app/store.ts`) | implementado |
| `cmdk` | 1.1.1 | paleta de comandos (`src/app/palette.tsx`) | implementado |
| `react-resizable-panels` | 4.27.0 | painéis do shell | implementado |
| `lucide-react` | 1.86.0 | ícones | implementado |
| `ulid` | 3.0.2 | IDs ordenáveis (`monotonicFactory` em `src/repo/core.ts`) | implementado |
| `keyring` | 4.2.0 (`keyring-core` 1.1.0) | chaves de API no keychain do SO (`src-tauri/src/secrets.rs`). Testado só no Windows. | implementado |
| `tauri-plugin-dialog` | 2.9.0 | seletor de arquivo, diálogo de salvar e confirmação nativa, usados só pelo Rust | implementado |
| `tauri-plugin-opener` | 2.7.3 | abre links `http(s)` no navegador do sistema, depois de um clique (`src/features/agent/open-link.ts`, `src/features/reports/open-link.ts`). A capability só libera `open_url` para `http://` e `https://` | implementado |
| `reqwest` | 0.13.5 (rustls) | toda a rede do app: checador (`tools/wmn.rs`), proxy de LLM (`llm/`), busca e leitura de páginas do agente (`tools/search.rs`, `tools/fetch.rs` sobre `tools/net.rs`). Redirects desligados no cliente; `fetch_url` segue até 5 à mão, conferindo cada um | implementado |
| `tokio` | 1.54.1 | `watch` para cancelar as execuções do agente (`egress.rs`), prazos das requisições e servidores locais dos testes. Os comandos bloqueantes usam `tauri::async_runtime::spawn_blocking`. A feature `process` ainda não tem uso | implementado |
| `futures-util`, `url` | 0.3.34, 2.5.9 | leitura das respostas em pedaços (`llm/`, `tools/net.rs`, `tools/wmn.rs`); análise e checagem de endereços | implementado |
| `encoding_rs` | 0.8.44 | decodifica os corpos do checador (`tools/wmn.rs`) | implementado |
| `typst`, `typst-as-lib` | 0.15.1, 0.18.0 | PDF dos relatórios (`reports.rs`): modelo fixo no binário, sem pacotes, rede ou fontes do sistema | implementado |
| `zod` | 4.6.7 | valida a entrada das ferramentas do agente (`src/agent/registry.ts`, `src/agent/tools/`) | implementado |
| `vitest` | 5.1.2 | testes dos repositórios | implementado |
| `better-sqlite3` | 13.2.0 | driver SQLite dos testes (`src/lib/db/testing.ts`) | implementado |
| `@sqlite.org/sqlite-wasm` | 3.54.1-build1 | driver da pré-visualização no navegador | implementado |

## 3. Fronteiras de processo

Status: implementado.

```
+--------------------------------------------------------------------+
| WEBVIEW (WebView2 no Windows)       código confiável, sem rede     |
|                                                                    |
|  React 19: src/app (shell, rotas, paleta), src/features (telas)    |
|  TanStack Query: useDb(key, fn, tables) / useAction(fn)            |
|  Repositórios TS: src/repo/*  recebem Ctx { db, actor, reason }    |
|  Drivers: src/lib/db  (TauriDriver no app)                         |
|  IPC tipado à mão: src/lib/ipc.ts                                  |
|  src/agent: loop, adaptadores LLM, ferramentas e política          |
+-------------------------------+------------------------------------+
                                |  IPC do Tauri (invoke, Channel)
                                |  capability: só os comandos do app
                                |  CSP: connect-src ipc: http://ipc.localhost
+-------------------------------v------------------------------------+
| NÚCLEO RUST (src-tauri/src)                                        |
|                                                                    |
|  commands.rs  db_select | db_execute | db_batch                    |
|     -> db.rs  Mutex<Connection>, authorizer authorize_bridge,      |
|               triggers do schema, migrações próprias               |
|  commands.rs  vault_*  -> vault.rs (sha256, verifica leitura)      |
|  commands.rs  secret_* -> secrets.rs (valor nunca volta ao webview)|
|  commands.rs  wmn_*    -> tools/wmn.rs (checador de usernames)     |
|  commands.rs  llm_request | llm_cancel -> llm/ (proxy, chave)      |
|               web_search | fetch_url -> tools/ (busca, páginas)    |
|               todos passam por egress.rs: execução, orçamento, log |
|  commands.rs  backup_* -> backup.rs, investigation_export          |
|               -> export.rs; save.rs: export_save e relatórios      |
|  reports.rs   report_export_pdf (Typst) | report_save_file         |
|  commands.rs  native_confirm | app_info                            |
+---------+----------------+------------------+----------------------+
          |                |                  |                |
          v                v                  v                v
  app_data_dir/      app_data_dir/vault/   keychain do SO   rede, só pelo
  pontesosint.db     ab/cd/<sha256>        serviço          Rust e com
  (WAL, texto puro)  (texto puro)          com.pontes.osint registro
```

Regras da fronteira:

- O webview nunca escolhe caminhos de arquivo. Importação, exportação, backup
  e restauração abrem o diálogo nativo no Rust (`vault_import_files`,
  `vault_export`, `export_save`, `report_export_pdf`, `report_save_file`,
  `backup_create`, `backup_restore`, `investigation_export`). Os arquivos
  salvos passam todos por `save.rs`: o webview só sugere um nome e uma das
  extensões conhecidas ou, no `vault_export`, um nome para o arquivo do
  cofre. `safe_name` tira do nome sugerido separadores de caminho, caracteres
  de controle e reservados, e também os invisíveis: controles de direção do
  texto (bidi), caracteres de largura zero, de preenchimento e de tag, e os
  outros que o Unicode manda desenhar como nada. Assim `foto<RLO>gpj.exe`
  não aparece como `fotoexe.jpg` no diálogo nem no disco. Também junta cada
  sequência de espaços num espaço só, para que `fatura.pdf      .hta` não
  esconda o `.hta` no fim da caixa do diálogo; a cela braile vazia (U+2800)
  e a nota nula (U+1D159) contam como espaço, porque são desenhadas como um
  vão sem serem espaço para o Unicode. E tira pontos e espaços das
  pontas (os do fim o Windows tiraria ao salvar).
  No `vault_export` o nome pode vir de texto de fora (título de página, URL,
  nome de usuário). O Rust lê as linhas de `evidence` daquele arquivo,
  inclusive as removidas (`save::stored`), e confere a extensão do nome com o
  mime gravado (`save::export_extension`). Conteúdo ativo (página HTML, XML,
  SVG e os outros tipos `+xml`, página salva MHTML, e-mail EML) só combina
  com `.txt`, para abrir como texto e não rodar nada. Se não combinar, ou se
  for uma extensão que o Windows executa (`.exe`, `.hta`, `.lnk`, `.js`,
  Office com macro e as outras da lista `EXECUTABLE`), acrescenta a extensão
  que cabe (`save::fitting_extension`) ou `.bin`: uma página HTML com título
  `fatura.hta` sai como `fatura.hta.txt`, e uma com título `perfil.html`
  como `perfil.html.txt`. Bytes de tipo desconhecido (sem mime, ou
  `application/octet-stream`) só combinam com `.bin`, porque a lista do que o
  Windows executa nunca é completa: `acesso.rdp` sai como `acesso.rdp.bin`.
  A exceção é o arquivo que a pessoa importou (soltou na janela ou escolheu
  no diálogo, linha com `origin = 'user'`) com aquele nome e sem mime que
  diga outra coisa: ele sai com o nome com que entrou, mesmo executável ou
  de conteúdo ativo, porque o mime dele veio do próprio nome. No webview,
  `exportName` (`src/features/evidence/view.ts`) já sugere a extensão de
  `exportExtension` para o que não tem nome de arquivo; o Rust confere de
  novo. No Windows, o arquivo cujos bytes vieram de fora
  (`save::from_outside`: alguma linha com `origin` diferente de `user`, ou
  nenhuma linha) ganha a marca de origem: o fluxo `Zone.Identifier` com
  `ZoneId=3` (`zone.rs`), como um download do navegador. A marca não leva
  URL, e uma falha ao gravá-la vai para o log sem desfazer a exportação. A
  exportação da investigação segue as mesmas regras. Decisão e limites no
  ADR-015 de [decisoes.md](decisoes.md).
  Arquivos soltos na janela ficam guardados no Rust (`Drops`, em
  `commands.rs`). O webview entrega um `Channel` a `drop_watch`, recebe por
  ele só quantos chegaram e chama `vault_import_dropped`. Status:
  implementado.
- `native_confirm` faz a pergunta num diálogo nativo. O texto pode trazer o
  que veio de fora (título de evidência, trecho de uma afirmação do agente,
  nome de entidade, título de fonte), então o Rust escreve cada caractere
  que ninguém vê como `[U+XXXX]`: um controle bidi não reordena a frase e
  nada some da vista. A regra é a de `visible` em `src/agent/visible.ts`:
  controles (menos quebra de linha e tabulação, que ficam), os invisíveis de
  `save::invisible` e os outros caracteres de formatação (`format_char`: os
  sinais árabes, siríacos e kaithi desenhados sobre os dígitos seguintes e
  os controles de hieróglifos egípcios). Nomes de arquivo mantêm estes
  últimos: `safe_name` não mudou. Um teste em `commands.rs` percorre todos
  os pontos de código contra a tabela do que o TS esconde (`UNSEEN_IN_TS`),
  e um teste em `src/lib/confirm.test.ts` lê essa tabela e confere `quote()`.
  Título até 120 caracteres, texto até 4.000 e botão até 40, contados como
  aparecem: o marcador conta inteiro. Título e botão guardam o começo. Um
  texto mais longo guarda o começo e o fim, com `[…]` entre eles, para que o
  aviso ou o lembrete do fim continue no diálogo. Nenhum corte parte um
  marcador. Título, texto e botão passam por isso; a restauração de backup
  mostra a data e a versão lidas do manifesto pelo mesmo `visible`.
  O botão de cancelar se chama "Cancelar" (`CANCEL_LABEL`). O plugin de
  diálogo devolve esse botão, o Esc e o fechar da janela como "Cancelar", e
  conta como "sim" um resultado igual ao rótulo de confirmar. Por isso
  `confirm_button_label` recusa um rótulo de confirmar que, já escrito e
  cortado em 40, diga "Cancelar" em qualquer caixa ou com espaços em volta.
  O comando falha com "O botão de confirmar não pode se chamar Cancelar." e
  nada é confirmado. Só o nosso código escolhe rótulos, então a recusa
  aponta um erro a corrigir. Um teste em `commands.rs` confere a regra.
  Antes do diálogo, o agente já corta a mensagem com `clip()`, de
  `src/lib/confirm.ts`: a mesma conta de `quote()`, sem partir marcador nem
  caractere, com teste em `confirm.test.ts` ([agente.md](agente.md),
  seção 7). Status: implementado.
- O webview grava e apaga chaves, mas só lê se cada uma existe
  (`secret_status` devolve `{name, configured}`). `secrets::get` é só do Rust.
  Status: implementado.
- O webview não tem rede: a CSP só permite `connect-src ipc:
  http://ipc.localhost`. Toda chamada externa (LLM, checador, busca, leitura de
  páginas) é um comando Rust com destino decidido no Rust, orçamento e
  registro (ver "Rede"). Status: implementado.
- O webview só chama o que a capability `default` lista: os comandos do app
  e abrir links `http(s)`. Nenhuma permissão de evento. Status: implementado.

## 4. Estrutura de pastas

### Real

Status: implementado.

```
src/
  main.tsx                 entrada: QueryClientProvider, RouterProvider, providers de UI
  app/
    router.tsx             createHashRouter com rotas lazy
    query.ts               queryClient, useDb, useAction, invalidação por tabela
    palette.tsx            paleta (cmdk + Dialog do Base UI)
    store.ts               estado de UI (zustand, persistido)
    links.ts
    shell/                 AppShell, Sidebar, RightPanel, nav.ts, shortcuts.ts
  components/
    ui/                    primitivas sobre Base UI: dialog, menu, popover, select,
                           tabs, toast, tooltip; button (cva), input, misc, overlay.ts
    domain/                data-table, entity-chip, entity-icon, page, search-hit,
                           snippet, status (status epistêmico por forma)
  domain/
    model.ts               ENTITY_TYPES, STATUSES, RELIABILITY, RELATION_TYPES,
                           ATTRIBUTE_PROPS, PLATFORMS e interfaces
    normalize.ts           normalizeEmail, normalizePhone, normalizeUrl, dedupeKey,
                           detectSelector e afins
    platform-id.ts         esquemas de id por plataforma, grafia canônica,
                           chave do id, data de criação pelo id
    wmn.ts, wmn-dataset.ts da entrada do WhatsMyName à conta
    canvas.ts, canvas-layout.ts, report/
  repo/
    core.ts                Actor, Ctx, commit(), auditStmt(), helpers de SQL
    entities.ts            entidades e deduplicação de seletores
    statements.ts          atributos e relações (status, confiança, retratação)
    investigations.ts      investigações e membros
    evidence.ts            evidências, citações, fontes
    notes.ts               notas e hipóteses
    review.ts, matches.ts  pendências; resolução de identidade
    audit.ts               histórico e configurações
    search.ts              busca FTS e candidatos a duplicata
    tools.ts               execuções e resultados das ferramentas, triagem
    canvas*.ts, report*.ts canvas e relatórios
    agent.ts, approvals.ts sessões, execuções, chamadas e aprovações do agente
    *.test.ts              testes sobre o MemoryDriver (better-sqlite3), que
                           aplica as migrações de src-tauri/migrations
  agent/                   loop (runner.ts), provedores (providers/), ferramentas
                           (tools/, registry.ts), política de rede, preços, prompt,
                           decisão dos pedidos (decide.ts), números pt-BR
                           (numbers.ts)
  lib/
    db/                    driver.ts, tauri-driver.ts, index.ts, events.ts,
                           browser-driver.ts, demo-seed.ts, testing.ts
    ipc.ts                 wrappers dos comandos não SQL
    confirm.ts, elk.ts, utils.ts
  features/                telas: investigations, entities, canvas, evidence,
                           notes, search, review, tools, reports, agent,
                           settings, inspector
  styles/globals.css

src-tauri/
  src/
    main.rs, lib.rs        setup: abre o banco, migra, cria o cofre, registra
                           comandos; testes que conferem comandos e capability
    commands.rs            comandos IPC
    db.rs                  conexão, PRAGMAs, migrações, authorizer, testes
    vault.rs               cofre endereçado por conteúdo, mime e extensão,
                           testes
    secrets.rs             keychain
    egress.rs              saída do agente: execução em andamento, orçamento,
                           só-local por investigação, log em agent_egress,
                           cancelamento e regras por host
    llm/mod.rs             proxy de LLM: provedores e caminhos fixos, chave do
                           keychain, resposta em pedaços por Channel
    tools/net.rs           uma requisição do agente: só endereços públicos,
                           endereço fixado depois da checagem, sem redirect
    tools/fetch.rs         fetch_url: corpo no cofre, só texto e metadados voltam
    tools/html.rs          texto de uma página HTML, sem executar nada
    tools/search.rs        web_search: Brave, Tavily ou Exa, com a chave do usuário
    tools/wmn.rs           checador de nomes de usuário: rede e corpos no cofre;
                           a busca do agente registra cada requisição em
                           agent_egress
    tools/wmn/ids.rs       id da conta lido do corpo de um perfil achado,
                           sem requisição a mais
    reports.rs             PDF dos relatórios (Typst) e arquivos de texto
    save.rs                diálogo de salvar comum a export_save, vault_export
                           e relatórios; limpa o nome, confere a extensão
                           de um arquivo do cofre com o mime gravado (conteúdo
                           ativo como .txt) e diz se os bytes vieram de fora
    zone.rs                marca de origem (Zone.Identifier) no Windows
    export.rs              uma investigação como pasta aberta, com SHA256SUMS
    backup.rs              backup e restauração do banco e do cofre
    testing.rs             só nos testes: pasta de dados e servidores locais
    error.rs               AppError (serializado como texto)
  migrations/0001_init.sql schema completo, triggers e índices de busca
  migrations/0002 a 0008   travas, canvas, ferramentas, relatórios, agente e
                           busca em citações
  migrations/0009          uma execução aberta por sessão; contaminação permanente
  migrations/0010          regras da sessão do agente: contaminação herdada e
                           canvas e relatório fixos na sessão
  capabilities/default.json  o que a janela main pode chamar
  build.rs                 lista dos comandos do app (COMMANDS) para o ACL
  tauri.conf.json, Cargo.toml
```

### Planejada

Status: nada pendente. `src/agent/`, as telas e `src-tauri/src/llm/`, que
estavam planejados aqui, existem (ver acima).

## 5. Fluxo de uma escrita

Status: implementado. Exemplo: adicionar um atributo a uma pessoa.

1. A tela chama `useAction(fn)` (`src/app/query.ts`), que envolve a função do
   repositório num `useMutation` com toast de erro.
2. A função recebe um `Ctx`. Na interface ele vem de `userCtx(reason)`
   (`src/lib/db/index.ts`), com `actor: "user"`.
3. `addAttribute(ctx, input)` (`src/repo/statements.ts`):
   - `assertStatusAllowed` recusa `status = "fact"` para atores de máquina
     (`agent:*`, `tool:*`).
   - Monta a linha com `origin = originOf(actor)`, `origin_ref`,
     `review_state = defaultReviewState(actor)` (máquina entra como
     `pending`) e `updated_by = actor`.
   - Gera `insertStmt("attribute", row)`, `auditStmt(ctx, "create", ...)` e,
     se houver evidências, as linhas de `citation`.
4. `commit()` envia tudo como um lote e anuncia as tabelas tocadas:

   ```ts
   export async function commit(ctx: Ctx, statements: Statement[], tables: string[]) {
     const res = await ctx.db.batch(statements);
     emitTablesChanged(tables);
     return res;
   }
   ```

5. `LazyDriver` delega a `TauriDriver.batch`, que chama `invoke("db_batch")`.
6. No Rust, `commands::db_batch` recusa lotes acima de 10 000 comandos e chama
   `Db::bridge_batch`: uma transação, cada comando preparado de novo sob
   `as_bridge`, com o authorizer ativo.
7. Os triggers rodam dentro da mesma transação:
   - `attribute_machine_no_fact_ins` aborta se um agente ou ferramenta tentar
     gravar fato;
   - `attribute_search_ai` insere em `search_doc`;
   - `search_doc_ai` atualiza `search_fts` e `search_tri`.
8. A transação faz commit (ou tudo volta) e o Rust devolve `ExecResult[]`
   (`changes`, `lastInsertRowid`).
9. `emitTablesChanged(["attribute", "search_doc"])` dispara o listener em
   `src/app/query.ts`, que invalida as queries cujo `meta.tables` cruza com
   essas tabelas e também as que não declaram `meta.tables`. Os `useDb`
   afetados buscam de novo.

Toda escrita de dado pelos repositórios tem auditoria, inclusive vínculos e
configurações. A tabela `investigation` não tem coluna de ator
(`updated_by`); quem mexeu nela só aparece no `audit_log`.

Leituras seguem o caminho inverso: `useDb(key, fn, tables)` chama a função do
repositório, que usa `db.select` -> `db_select`. O Rust só aceita comandos
`readonly()`, roda sob o authorizer e recusa resultados acima de 50 000
linhas (`MAX_ROWS`).

O evento de tabelas é só dentro do webview (`src/lib/db/events.ts`). Basta
porque toda escrita passa pelos repositórios, inclusive os resultados do
checador (M6): o Rust transmite as observações e o TypeScript grava.

## 6. Modelo de confiança e segurança

### Atores

Status: implementado em TS; parcial no banco.

| Ator (`Actor` em `src/repo/core.ts`) | `origin` | Pode gravar fato | Pode revisar, apagar ou consolidar |
|---|---|---|---|
| `user` | `user` | sim | sim |
| `system` | `import` | sim (uso interno e importação) | sim |
| `agent:<run>` | `agent` | não (TS e triggers) | não (TS) |
| `tool:<run>` | `tool` | não (TS e triggers) | não (TS) |

"Apagar" aqui é a exclusão lógica de entidade, nota, evidência e
investigação (`deleted_at`) e a exclusão definitiva de atributo e relação.
`assertHuman` também barra máquina em retratar, restaurar, desvincular,
remover citação, mudar papel de membro, confiabilidade de fonte, investigação e
configurações. `assertEditable` deixa a máquina editar só as linhas da própria
execução que ainda estão pendentes.

O ator é definido pelo nosso código TS, nunca escolhido pelo modelo. No M7 o
modelo só age por funções de ferramenta, e essas funções montam o `Ctx` com
`actor: "agent:<run>"`.

### review_state

Status: implementado. Tudo que um ator de máquina cria entra com
`review_state = 'pending'`. `review()`, `reviewEntity()` e `reviewNote()`
recusam atores de máquina ("Revisão é uma decisão humana"). `pendingReview` e
`pendingCounts` alimentam a fila de revisão (`src/features/review`), com as
abas Pendentes, Aprovações e Duplicatas. O selo de Revisão na barra lateral
(`reviewBadgeCount`) soma os registros pendentes e os pedidos do agente que
esperam aprovação.

### Triggers

Status: implementado.

- `attribute_machine_no_fact_ins` e `relation_machine_no_fact_ins`: abortam
  um `INSERT` com `status = 'fact'` quando `origin` é `agent` ou `tool`, ou
  quando `updated_by` começa com `agent` ou `tool`.
- `attribute_machine_no_fact_upd` e `relation_machine_no_fact_upd`: abortam um
  `UPDATE OF status` que muda para `fact` quando o novo `updated_by` começa
  com `agent` ou `tool`. Uma pessoa pode promover uma linha de máquina.
- `evidence_hash_immutable` e `evidence_collected_immutable`: `sha256` e
  `collected_at` não mudam depois de gravados.
- `audit_log_append_only`: bloqueia `UPDATE` em `audit_log`. O `DELETE` é
  bloqueado pelo authorizer.
- `*_cleanup_citations`: limpam citações quando o alvo é apagado.
- `*_search_ai/au/ad` e `search_doc_ai/ad/au`: mantêm os índices de busca;
  linhas apagadas logicamente ou retratadas saem do índice.
- `agent_run_taint_stays` (0009): a única mudança aceita em
  `agent_run.tainted` é de `0` para `1`. Qualquer outra aborta o `UPDATE`
  ("run taint is permanent"), inclusive valores como `'x'` ou `-1`, que uns
  leitores tomariam por limpo, e o `NULL` que `UPDATE OR REPLACE` trocaria
  pelo padrão `0`. Uma execução que leu conteúdo de fora continua marcada, e a
  marca passa adiante.
- Índice único parcial `agent_run_one_open` (0009): no máximo uma execução
  `running` ou `waiting_approval` por sessão. `createRun` e `reopenRun` já
  conferem a regra; o índice a mantém também contra corrida ou bug. Numa base
  antiga com duas abertas na mesma sessão, a migração deixa aberta só a mais
  nova (maior ULID). As outras terminam como `failInterruptedRuns` termina uma
  execução perdida (`failed`, `interrompido`): aprovações pendentes expiram,
  chamadas `running` viram `error` e as que esperavam aprovação viram
  `denied`. Cada execução e aprovação alterada ganha uma linha de auditoria
  com ator `system`. Testes: `db.rs` e `src/repo/migration-0009.test.ts`.

### Authorizer da ponte SQL

Status: implementado (`authorize_bridge` em `src-tauri/src/db.rs`, ativo só
durante comandos vindos do webview).

| Ação | Regra |
|---|---|
| `SELECT`, leitura, CTE recursiva | permitido |
| `INSERT` | negado em `_migrations`, `sqlite_master`, `sqlite_schema` |
| `UPDATE`, `DELETE` | negado nas tabelas acima e em `audit_log` |
| funções | todas, menos `load_extension` |
| `PRAGMA` | só leitura de `data_version`, `page_size`, `page_count`, `freelist_count`, `schema_version` |
| DDL, `ATTACH`, `DETACH`, transações, savepoints, `VACUUM`, o resto | negado |

A conexão abre com `foreign_keys = ON` e `trusted_schema = OFF`. Testes:
`bridge_cannot_escape_its_sandbox`, `select_rejects_writes_and_batch_is_atomic`,
`search_index_follows_rows_under_the_authorizer`,
`machines_cannot_assert_facts_and_evidence_is_immutable`.

### CSP e capabilities

Status: implementado (`src-tauri/tauri.conf.json`,
`src-tauri/capabilities/default.json`).

- CSP de produção: `default-src 'self'`, `script-src 'self'`, sem frames, sem
  objetos, `base-uri 'none'`, `form-action 'none'`, `connect-src ipc:
  http://ipc.localhost`. `style-src` aceita `'unsafe-inline'`. A `devCsp`
  libera scripts inline e o servidor do Vite em `localhost:1420`.
- `withGlobalTauri: false`.
- `Object.prototype` congelado antes de qualquer código do app, por
  `public/freeze-prototype.js`, o primeiro script do `index.html`. O
  `freezePrototype` do Tauri fica desligado. Ele faz só
  `Object.freeze(Object.prototype)`, e com isso atribuir uma propriedade
  herdada (`constructor`, `toString`...) a um objeto comum lança erro em
  modo estrito. O d3-color, que o canvas carrega, faz
  `prototype.constructor = ...` e derrubava a tela. O script troca cada
  propriedade de dados do prototype por getter e setter antes de congelar,
  como o SES: a atribuição cria uma propriedade própria no objeto, e mexer
  no `Object.prototype` continua proibido. Como roda no `index.html`, vale
  também na prévia do navegador, onde um erro desse tipo aparece antes de
  chegar ao app. Só o `Object.prototype` é protegido: `Function.prototype`
  e `Array.prototype` não eram congelados antes e continuam não sendo.
  Testes em `src/lib/freeze-prototype.test.ts`.
- `build.rs` passa a lista `COMMANDS` ao `tauri_build` como manifesto do app
  (`AppManifest::commands`). Cada comando ganha uma permissão
  `allow-<nome>`, e o Tauri recusa um comando que nenhuma capability libera.
- A janela `main` recebe só:
  - `allow-*` de cada comando do app;
  - `opener:allow-open-url`, com escopo `http://*` e `https://*`.
  Nada de `core:default` (janela, webview, menu, bandeja, caminhos, eventos)
  nem de `opener:default` (`open_path`, `reveal_item_in_dir`). Nenhuma
  permissão do plugin de diálogo vai para o webview; os diálogos são abertos
  pelos comandos Rust.
- Um comando novo entra em três lugares: `generate_handler!` em `lib.rs`,
  `COMMANDS` em `build.rs` e `capabilities/default.json`. O `tauri_build`
  recusa uma permissão que não existe, e os testes de `lib.rs` conferem que
  as três listas batem e que o webview não ganhou outra permissão do core ou
  de plugin.
- Arquivos soltos na janela: o Tauri manda `tauri://drag-drop`, com os
  caminhos, só a quem escuta o evento, e sem `core:event:allow-listen` o
  webview não escuta nenhum (o ACL não tem escopo por nome de evento, por
  isso nenhum fica liberado). O Rust guarda os caminhos quando a janela
  recebe o drop e manda ao webview só a contagem, pelo `Channel` que o
  webview entregou a `drop_watch`; vale o último entregue. `onFilesDropped`
  em `src/lib/ipc.ts` guarda a assinatura de antes (recebe o callback e
  devolve a função de cancelar), pede um só `Channel` para todos os ouvintes
  e, fora do Tauri, não faz nada. Se `drop_watch` for recusado, nenhum
  arquivo solto é contado: `watchDrops` avisa no console (o erro não traz
  caminho) e o próximo ouvinte pede de novo. O teste
  `the_webview_gets_nothing_else` (`lib.rs`) confere que, fora os comandos
  do app, só `opener:allow-open-url` sobra.

### Keychain e cofre

Status: implementado.

- Chaves de API ficam no keychain do SO sob o serviço `com.pontes.osint`. Só
  os nomes de `secrets::ALLOWED` são aceitos (`anthropic`, `openai`,
  `openrouter`, `abliteration`, `brave`, `tavily`, `exa`). `secrets::set` apara espaços e aceita
  de 1 a 4096 bytes.
- O cofre grava num arquivo temporário só seu (`tmp/<sha256>.<pid>.<n>.part`,
  criado com `create_new`), faz sync e renomeia. Duas gravações do mesmo
  conteúdo ao mesmo tempo dão certo. Aceita até 200 MB por blob
  (`MAX_BLOB_BYTES`). `valid_hash` exige 64 hex minúsculos, o que
  impede path traversal. `read()` recalcula o hash e falha se não bater.
- Ao abrir, `Vault::new` apaga de `tmp/` os `.part` parados há mais de uma
  hora, que um travamento ou uma queda de energia deixou. Um mais novo pode
  ser de outra cópia do app no meio de uma gravação e fica. É melhor esforço:
  o que não der para ler ou apagar fica para a próxima vez.
- O backup (`backup.rs`) copia o cofre inteiro. O manifesto lista como
  faltando todo arquivo que o banco promete e o cofre não tem intacto:
  evidências, exportações de relatório, corpos enviados ao provedor e as
  imagens do canvas que os relatórios mostram (`assetSha256` em `report.doc`
  e `report_version.doc`, lidos com `json_tree`). A restauração não exige
  que o manifesto liste as imagens: um backup de antes disso não listava uma
  imagem perdida.
- A restauração trata o backup como entrada de fora. O manifesto tem de ser
  um arquivo comum e é lido até 64 MB; um blob que ele lista acima de
  `MAX_BLOB_BYTES` é recusado antes de ser lido, `hash_file` só lê arquivo
  comum e `Vault::adopt`, que lê o blob de novo para guardá-lo, só aceita
  arquivo comum, confere o tamanho no mesmo arquivo aberto que lê e para de
  ler passado o limite. Uma cópia do banco que falha no meio (a do backup
  ou a `antes-da-restauracao-<data>.db`) é apagada com o `-journal`, o
  `-wal` e o `-shm`, para não passar por uma cópia inteira.
- A exportação de uma investigação (`export.rs`) leva as evidências dela, as
  exportações dos relatórios dela e as imagens que esses relatórios mostram,
  das versões também, e só de relatórios não apagados. Uma imagem que falta
  no cofre entra na lista `missing` de `investigacao.json`. Cada evidência
  sai como `arquivos/<sha256>.<ext>`, com a extensão do mime de todas as
  linhas daquele arquivo (`save::fitting_extension`), nunca do nome:
  conteúdo ativo sai como `.txt`, como no `vault_export`. No Windows, uma
  evidência cujos bytes vieram de fora ganha a marca de origem depois de
  conferido o hash. Relatórios e imagens são do app e só ganham a marca
  quando uma linha de evidência com o mesmo hash veio de fora (um relatório
  pode mostrar um PNG capturado). `investigacao.json` e `SHA256SUMS` nunca
  são marcados (ADR-015 de [decisoes.md](decisoes.md)).
- `content_text` de evidência é texto não confiável e nunca é renderizado
  como HTML.

### Rede

Status: implementado. Toda rede sai do Rust; o webview manda só o pedido.

- Checador de nomes de usuário (`tools/wmn.rs`): os hosts vêm do dataset
  fixado por hash, há orçamento por execução, redirects não são seguidos, o
  user-agent é honesto e nada sai sem um `tool_run` em `status = 'running'`.
- Proxy de LLM (`llm/`, comandos `llm_request` e `llm_cancel`): o webview
  escolhe um provedor e um caminho de uma lista fixa (Anthropic, OpenAI,
  OpenRouter e abliteration.ai na nuvem; Ollama em `localhost:11434`) e manda o corpo pronto.
  O Rust lê a chave do keychain e monta os cabeçalhos; do webview só passam
  `accept`, `anthropic-version` e `anthropic-beta`. Limites: 10 MB de
  pedido, 20 MB de resposta, 120 s no total e 30 s sem bytes. A resposta
  volta em pedaços por um `Channel`. Erros não levam chave, corpo nem
  endereço.
- Ferramentas de rede do agente: `web_search` (`tools/search.rs`: Brave,
  Tavily ou Exa, com a chave que o usuário guardou; até 10 resultados, só
  título, endereço e trecho; a resposta não é guardada) e `fetch_url`
  (`tools/fetch.rs`: o corpo vai ao cofre e só voltam texto e metadados).
  `tools/net.rs` só deixa chegar a endereços públicos (nada de loopback,
  rede privada, link-local ou metadados de nuvem), fixa o endereço checado
  para a conexão e não segue redirect; `fetch_url` segue até 5 à mão,
  checando e registrando cada um. As duas marcam a execução e a chamada como
  `tainted` antes de o conteúdo chegar ao loop.
- `egress.rs` vale para todo envio do agente. Antes de sair, numa transação:
  a execução tem de estar `running` e a chamada de ferramenta também; uma
  investigação só-local (`agent.local_only.<id>`) recusa provedor de nuvem; o
  orçamento da execução (passos de LLM, padrão 25; chamadas de rede, padrão
  40) tem de ter folga; o corpo exato vai ao cofre e uma linha a
  `agent_egress`. Depois, a linha recebe o status e o tamanho da resposta.
  Em memória, por execução: cancelamento (`llm_cancel` corta o que está em
  andamento e o que viria), balde de fichas por host (3 de cada vez, uma por
  segundo), `Retry-After` respeitado e host que recusou fica fechado.
- A busca de nomes de usuário que o agente pede (`username_scan`) também
  passa por `egress.rs`. O webview manda a `wmn_scan` só o `run_id` e o id
  da chamada. O Rust tira a execução do agente de `tool_run.initiated_by`
  (`agent:<run>`, gravado pelo nosso código TS, nunca pelo modelo) e confere
  que a chamada é a `username_scan` dessa execução. Uma busca de Ferramentas
  não aceita id de chamada, e a do agente não roda sem ele. Antes de começar,
  `egress.rs` confere execução, chamada e orçamento; a busca inteira conta
  como uma chamada de rede. Cada requisição, inclusive a nova tentativa que
  o site pede (429, ou 503 com `Retry-After`), vira uma linha
  `kind = 'username'` em `agent_egress`, com o corpo exato no cofre, antes
  de sair. Se o registro recusar (execução cancelada ou encerrada), a
  requisição não sai. Se a busca parar com uma requisição no ar (cancelada
  ou no limite de tempo), a linha recebe o que chegou até ali; sem status,
  fica como pedido sem resposta. Cancelar a execução do agente para a busca,
  e a busca conta como envio em andamento para `backup_restore`. A busca
  aberta em Ferramentas não grava em `agent_egress`: o registro dela é o
  `tool_run`.
- `backup_restore` recusa enquanto o agente trabalha: uma requisição em
  andamento ou uma execução `running` no banco. Confere antes dos diálogos e
  de novo quando o backup já foi preparado (cópia e migração do banco, arquivos
  no cofre), sob a mesma trava do banco que guarda a cópia do que estava em uso
  e faz a troca. Assim nada que comece durante a preparação passa pela
  conferência, nem se perde entre a cópia e a troca. Uma execução esperando
  aprovação não conta.

### Regras do escopo que a arquitetura precisa garantir

- "O agente nunca deverá transformar automaticamente uma hipótese em fato.
  Mudanças destrutivas, consolidação de identidades e operações externas
  sensíveis deverão exigir aprovação." Hoje: fato bloqueado para máquina (TS +
  triggers); exclusão, revisão, retratação e desvinculação bloqueadas para
  máquina (TS). As aprovações do agente existem (`approval`,
  `src/repo/approvals.ts`; regras em [agente.md](agente.md)); uma busca ou
  leitura de página que falhe nas checagens de `src/agent/network-policy.ts`
  também espera uma pessoa. O Rust só deixa sair a rede de uma chamada
  `running`. Consolidação: ver "Resolução de identidade".
- "As consultas devem respeitar as permissões das fontes, evitar contornar
  autenticação ou bloqueios e limitar a coleta a informações públicas
  legitimamente acessíveis." Implementado no checador e nas ferramentas do
  agente: sem rotação de user-agent, sem imitação de TLS, sem navegador
  headless de fallback; bloqueio vira resultado `blocked`, não nova tentativa,
  e um host que recusou fica fechado para a execução.
- "As credenciais de APIs devem ser protegidas usando mecanismos seguros do
  sistema operacional." Implementado (keychain).
- "O acesso dos agentes aos dados deve ser limitado às ações necessárias.
  Pesquisas externas não devem enviar automaticamente o conteúdo integral de
  uma investigação a terceiros." O provedor de LLM também é terceiro. O que
  entra no contexto é decidido no TS (`src/agent/`); o Rust guarda o corpo
  exato de cada envio (`agent_egress` e cofre), aplica o orçamento e o modo
  só-local da investigação.

### Resolução de identidade

Status: implementado. O schema tem `match_judgement` (com `tier` verified,
probable, possible) e `match_signal` (com `direction` for/against e peso em
bits). `findDuplicateCandidates` sugere candidatos por nome ou atributo igual.
A fila é a aba Duplicatas da Revisão (`src/features/review`): pares
candidatos, pares que o agente propôs e decisões já tomadas. A decisão é
`decideMatch` e `undoDecision` a desfaz (`src/repo/matches.ts`). Um username
igual nunca significa a mesma pessoa; só o usuário consolida, e a
consolidação pode ser desfeita (`canonical_id`, ações `merge` e `unmerge` em
`AuditAction`).

### Riscos residuais

Estes riscos existem hoje e são aceitos de propósito ou ficam para marcos
futuros. Os fechados ficam na lista, com o número de antes, e dizem o que os
fechou.

1. **O ator é declarado pelo webview.** A ponte não sabe quem está escrevendo.
   `Ctx.actor` é uma string do TS, e os triggers só olham `origin` e
   `updated_by`. Código que grava `"user"` passa. Os triggers protegem contra
   bugs, não contra código malicioso no webview.
2. **XSS significa acesso total ao banco.** Qualquer script no webview pode
   ler e escrever tudo o que o authorizer permite, chamar `vault_read` com
   qualquer hash e pular `native_confirm`. Mitigação: CSP estrita, escape do
   React, nunca renderizar HTML coletado. Hoje não há
   `dangerouslySetInnerHTML` nem `innerHTML` em `src`.
3. **`tool:*` não é barrado no banco.** Só o TS impede que ferramentas gravem
   fato. Algumas remoções de vínculo e restaurações também não conferem o
   ator (ver "Atores").
4. **`audit_log` é só-acréscimo, não autenticado.** A ponte pode inserir
   entradas falsas, mas não alterar nem apagar as existentes.
5. **Tabelas derivadas não são protegidas.** A ponte pode escrever em
   `search_doc` e nos índices FTS diretamente. Um índice corrompido se
   reconstrói a partir das tabelas de origem.
6. **O authorizer só existe no Rust.** Os drivers de teste (better-sqlite3) e
   da pré-visualização (WASM) aplicam os triggers, mas não o authorizer. As
   regras do authorizer são testadas só em `cargo test`.
7. **Banco e cofre em texto puro.** Ficam em `app_data_dir`
   (provavelmente `%APPDATA%\com.pontes.osint` no Windows; não conferido; o
   caminho real aparece em Configurações). O app não cifra nenhum dos dois, e
   backups e exportações também saem em texto puro. O SQLCipher foi adiado
   porque o build no Windows exige o Strawberry Perl (ADR-006). Use a
   criptografia de disco do SO (BitLocker, FileVault, LUKS).
8. **Uma conexão atrás de um `Mutex`.** Leituras longas bloqueiam escritas.
   Suficiente para um usuário; reavaliar se o checador (M6) escrever muito em
   paralelo.
9. **Caminhos de arquivos soltos no webview.** Status: fechado. O webview
   não escuta eventos do Tauri e recebe só quantos arquivos chegaram, por um
   `Channel` (ver "CSP e capabilities").
10. **Um pânico com uma trava presa.** Status: fechado. O perfil de release
    não usa `panic = "abort"`: um pânico vira erro do comando em vez de
    fechar o app, e `reports.rs` não compila com `panic = "abort"`. O Typst
    roda numa thread própria e sem trava nenhuma: `render` só lê o cofre,
    que não tem `Mutex`, e não toca no banco. Um pânico com o `Mutex` do
    banco preso não o deixa mais inútil até reiniciar: `Db::lock` retoma a
    conexão no estado que um reinício acharia. A `Transaction` do rusqlite
    e a API de backup desfazem o que estava pela metade, uma transação ainda
    aberta leva `ROLLBACK` e os limites da ponte são desligados. Se o
    `ROLLBACK` falhar, a trava continua envenenada e a próxima chamada tenta
    de novo. As travas em memória (arquivos soltos, checador, execuções do
    agente) só fazem uma atribuição ou um acréscimo por vez e são retomadas
    direto.

## 7. Pré-visualização no navegador

Status: implementado.

- `pnpm dev` sobe o Vite em `http://localhost:1420`. Aberto num navegador
  comum (fora do Tauri), `src/lib/db/index.ts` carrega
  `src/lib/db/browser-driver.ts`: SQLite WASM em memória, com as mesmas
  migrações de `src-tauri/migrations` carregadas via `import.meta.glob`.
- O banco começa com dados fictícios de `src/lib/db/demo-seed.ts`, gravados
  pelos repositórios reais com os atores `user` e `agent:demo`. Com `?empty`
  na URL, começa vazio.
- Comandos não SQL (cofre, chaves, diálogos) rejeitam com "Disponível apenas
  no app desktop."
- Não há authorizer nesse driver. Tudo some ao recarregar a página.
- O driver só é importado quando `import.meta.env.DEV` é verdadeiro. No build
  de produção fora do Tauri o banco rejeita com "O banco de dados só está
  disponível no app desktop." Conferido em 2026-12-02: depois de `pnpm build`,
  `dist/` não contém arquivo `.wasm` nem as strings do seed ou do driver WASM.

## 8. Como verificar

Rodar na raiz do projeto (os comandos Cargo dentro de `src-tauri`):

| Comando | O que cobre | Resultado esperado |
|---|---|---|
| `pnpm check` | `tsc --noEmit` + `vitest run` (repositórios, migrações, agente, canvas, relatórios, telas) | tsc limpo e todos os testes passam |
| `pnpm build` | `tsc --noEmit` + `vite build` | build ok; o tamanho do chunk principal aparece na saída do Vite |
| `cargo test` | migrações (0010 inclusa), authorizer, triggers, cofre, rede do agente com servidores locais, registro da busca do agente, relatórios, backup, exportação, marca de origem (só no Windows), comandos e capability | todos passam, menos `live_sites_answer`, ignorado porque usa a rede |
| `cargo clippy --all-targets` | lint do núcleo Rust | sem avisos |
| `cargo build` | build script: gera as permissões dos comandos e valida a capability | ok |

A tabela não guarda contagens de testes nem tamanhos: mudam a cada rodada. O
resultado de uma rodada é a saída dos comandos.

Para rodar o app: `pnpm tauri dev`. O Tauri chama `pnpm dev` antes
(`beforeDevCommand`) e `pnpm build` antes do empacotamento
(`beforeBuildCommand`).
