# Arquitetura

Estado em 2026-12-02. Cada seção ou item traz um status:

- **implementado**: existe no código e tem teste ou foi conferido.
- **parcial**: parte existe, parte falta (o texto diz qual).
- **planejado (Mx)**: ainda não existe; Mx é o marco do [roadmap](roadmap.md).

As decisões e suas alternativas estão em [decisoes.md](decisoes.md). As notas
de pesquisa que embasaram a stack estão em [pesquisa/](pesquisa/README.md).

## 1. Visão geral

Status: parcial (fundação pronta, telas pendentes).

Pontes OSINT é um app desktop local para um único usuário. Ele transforma
informação pública dispersa em perfis de pessoas, relações e relatórios, e
guarda fonte e confiabilidade em cada item. Um processo Tauri 2 hospeda a
interface React num webview. O núcleo Rust é dono do disco: banco SQLite,
cofre de evidências e chaves no keychain do sistema. O webview fala com o núcleo
só por IPC. A lógica de domínio fica em repositórios TypeScript que escrevem SQL
através de uma ponte protegida por um authorizer do SQLite e por triggers. Não
há servidor, conta, nuvem nem multiusuário. Hoje existem o banco, os
repositórios com testes, a busca, o cofre, o keychain, o shell da interface e
a tela de Configurações; o restante das telas, o canvas, o checador de
usernames, o agente e os relatórios estão planejados.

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
| React Flow / XYFlow | adotado para o canvas. Status: planejado (M3) | não instalado; pesquisa cita `@xyflow/react` 13.0.3 | Nós são componentes React, bom para cartões de entidade editáveis. Layout com `elkjs` ~0.12.2 num Worker. Ver ADR-010. |
| Cytoscape / Sigma | Cytoscape descartado; Sigma adiado. Status: planejado (pós-MVP) | não instalados; pesquisa cita Sigma 4.0.6 e graphology 0.26.0 | O canvas da investigação não precisa de WebGL. Sigma + graphology ficam para o explorador global de grafo. graphology cobre os algoritmos que motivariam o Cytoscape. |
| Agentes multi-provedor | adaptado: loop próprio. Status: planejado (M7) | nenhum SDK instalado | Loop pequeno em TS sobre uma interface de provedor; adaptador Anthropic com `@anthropic-ai/sdk` e adaptador compatível com OpenAI (OpenAI, OpenRouter, Ollama). As tabelas `agent_session`, `agent_message`, `agent_run`, `agent_tool_call` e `approval` já existem. Ver ADR-009. |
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
| `tauri-plugin-opener` | 2.7.3 | registrado no Rust; o pacote JS está instalado mas não é usado em `src` | parcial |
| `reqwest` | 0.13.5 (rustls) | declarada; aparece só na variante `AppError::Http` (`src-tauri/src/error.rs`); nenhuma chamada de rede | planejado (M6, M7) |
| `tokio` | 1.54.1 | declarado (`rt`, `macros`, `sync`, `time`, `process`) sem uso direto; os comandos usam `tauri::async_runtime::spawn_blocking`, que roda no tokio do Tauri. `process` fica para helpers externos | parcial |
| `futures-util`, `url` | 0.3.34, 2.5.9 | declarados, ainda sem uso em `src-tauri/src` | planejado (M6, M7) |
| `zod` | 4.6.7 | instalado, ainda não usado em `src` | planejado (M7, validação de entrada de ferramentas) |
| `vitest` | 5.1.2 | testes dos repositórios | implementado |
| `better-sqlite3` | 13.2.0 | driver SQLite dos testes (`src/lib/db/testing.ts`) | implementado |
| `@sqlite.org/sqlite-wasm` | 3.54.1-build1 | driver da pré-visualização no navegador | implementado |

## 3. Fronteiras de processo

Status: parcial. O que está marcado `[planejado]` não existe.

```
+--------------------------------------------------------------------+
| WEBVIEW (WebView2 no Windows)       código confiável, sem rede     |
|                                                                    |
|  React 19: src/app (shell, rotas, paleta), src/features (telas)    |
|  TanStack Query: useDb(key, fn, tables) / useAction(fn)            |
|  Repositórios TS: src/repo/*  recebem Ctx { db, actor, reason }    |
|  Drivers: src/lib/db  (TauriDriver no app)                         |
|  IPC tipado à mão: src/lib/ipc.ts                                  |
|  [planejado M7] src/agent: loop, adaptadores LLM, ferramentas      |
+-------------------------------+------------------------------------+
                                |  IPC do Tauri (invoke)
                                |  CSP: connect-src ipc: http://ipc.localhost
+-------------------------------v------------------------------------+
| NÚCLEO RUST (src-tauri/src)                                        |
|                                                                    |
|  commands.rs  db_select | db_execute | db_batch                    |
|     -> db.rs  Mutex<Connection>, authorizer authorize_bridge,      |
|               triggers do schema, migrações próprias               |
|  commands.rs  vault_import_files | vault_put_text | vault_read |   |
|               vault_export  -> vault.rs (sha256, verifica leitura) |
|  commands.rs  secret_set | secret_delete | secret_status           |
|               -> secrets.rs (keyring; valor nunca volta ao webview)|
|  commands.rs  native_confirm | app_info                            |
|  [planejado M7] llm/: proxy LLM, injeta a chave do keychain        |
|  [planejado M6] tools/: checador WMN, allow-list, orçamento, log   |
+---------+----------------+------------------+----------------------+
          |                |                  |                |
          v                v                  v                v
  app_data_dir/      app_data_dir/vault/   keychain do SO   rede
  pontesosint.db     ab/cd/<sha256>        serviço          [planejado]
  (WAL, texto claro  (texto claro          com.pontes.osint só pelo Rust
   até M9)            até M9)
```

Regras da fronteira:

- O webview nunca escolhe caminhos de arquivo. Importação e exportação abrem o
  diálogo nativo no Rust (`vault_import_files`, `vault_export`). Status:
  implementado.
- O webview grava e apaga chaves, mas só lê se cada uma existe
  (`secret_status` devolve `{name, configured}`). `secrets::get` é só do Rust.
  Status: implementado.
- O webview não tem rede: a CSP só permite `connect-src ipc:
  http://ipc.localhost`. Toda chamada externa futura (LLM, checador, busca) vai
  passar por comandos Rust com allow-list, orçamento e registro de
  proveniência. Status: planejado (M6, M7).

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
  repo/
    core.ts                Actor, Ctx, commit(), auditStmt(), helpers de SQL
    entities.ts            entidades e deduplicação de seletores
    statements.ts          atributos e relações (status, confiança, retratação)
    investigations.ts      investigações e membros
    evidence.ts            evidências, citações, fontes
    notes.ts               notas e hipóteses
    review.ts              contagem de pendências
    audit.ts               histórico e configurações
    search.ts              busca FTS e candidatos a duplicata
    repo.test.ts           20 testes
  lib/
    db/                    driver.ts, tauri-driver.ts, index.ts, events.ts,
                           browser-driver.ts, demo-seed.ts, testing.ts
    ipc.ts                 wrappers dos comandos não SQL
    utils.ts
  features/                settings/ e inspector/ funcionam; as demais telas
                           (investigations, entities, canvas, evidence, tools,
                           reports, search, review, agent) são placeholders
                           (features/placeholder.tsx; o painel do agente usa
                           EmptyState)
  styles/globals.css

src-tauri/
  src/
    main.rs, lib.rs        setup: abre o banco, migra, cria o cofre, registra comandos
    commands.rs            comandos IPC
    db.rs                  conexão, PRAGMAs, migrações, authorizer, testes
    vault.rs               cofre endereçado por conteúdo, testes
    secrets.rs             keychain
    error.rs               AppError (serializado como texto)
  migrations/0001_init.sql schema completo, triggers e índices de busca
  capabilities/default.json
  tauri.conf.json, build.rs, Cargo.toml
```

### Planejada

Status: planejado. Nomes provisórios.

```
src/agent/                 loop do agente, interface de provedor, adaptadores
                           (anthropic, openai-compatível), ferramentas e política (M7)
src/features/<x>/          telas reais no lugar dos placeholders (M1 a M8)
src-tauri/src/tools/       checador WMN: rede e corpos no cofre (M6)
src/repo/tools.ts          escrita em tool_run/tool_result, com auditoria (M6)
src-tauri/src/llm/         proxy LLM com allow-list de hosts e chave do keychain (M7)
src-tauri/migrations/0002_*.sql e seguintes
```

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
   - `attribute_agent_no_fact_ins` aborta se um agente tentar gravar fato;
   - `attribute_search_ai` insere em `search_doc`;
   - `search_doc_ai` atualiza `search_fts` e `search_tri`.
8. A transação faz commit (ou tudo volta) e o Rust devolve `ExecResult[]`
   (`changes`, `lastInsertRowid`).
9. `emitTablesChanged(["attribute", "search_doc"])` dispara o listener em
   `src/app/query.ts`, que invalida as queries cujo `meta.tables` cruza com
   essas tabelas e também as que não declaram `meta.tables`. Os `useDb`
   afetados buscam de novo.

Exceções conhecidas à auditoria: `setSetting` (`src/repo/audit.ts`),
`addEvidenceToInvestigation` e `removeEvidenceFromInvestigation`
(`src/repo/investigations.ts`) gravam sem `auditStmt`. A tabela
`investigation` não tem coluna de ator (`updated_by`); quem mexeu nela só
aparece no `audit_log`. Fechar essas lacunas abre o M1 (`roadmap.md`).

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
| `agent:<run>` | `agent` | não (TS e triggers) | não (TS), com as exceções abaixo |
| `tool:<nome>` | `tool` | não (só TS) | não (TS), com as exceções abaixo |

"Apagar" aqui é a exclusão lógica de entidade, nota, evidência e
investigação (`deleted_at`) e a exclusão definitiva de atributo e relação;
todas recusam máquina ("Exclusão exige aprovação humana"). Ainda não recusam
máquina: `restoreEntity`, `restoreEvidence`, `restoreInvestigation`, retratar
e restaurar atributo ou relação, `removeFromInvestigation`,
`removeEvidenceFromInvestigation`, `unlinkEvidenceEntity`, `uncite`,
`setNoteEntities` e `setSourceReliability`. Fechar essas portas antes do M7.

O ator é definido pelo nosso código TS, nunca escolhido pelo modelo. No M7 o
modelo só age por funções de ferramenta, e essas funções montam o `Ctx` com
`actor: "agent:<run>"`.

### review_state

Status: implementado. Tudo que um ator de máquina cria entra com
`review_state = 'pending'`. `review()`, `reviewEntity()` e `reviewNote()`
recusam atores de máquina ("Revisão é uma decisão humana"). `pendingReview` e
`pendingCounts` alimentam a futura fila de revisão (M5).

### Triggers

Status: implementado.

- `attribute_agent_no_fact_ins` e `relation_agent_no_fact_ins`: abortam um
  `INSERT` com `status = 'fact'` quando `origin = 'agent'` ou `updated_by`
  começa com `agent`.
- `attribute_agent_no_fact_upd` e `relation_agent_no_fact_upd`: abortam um
  `UPDATE OF status` que muda para `fact` quando o novo `updated_by` começa
  com `agent`. Uma pessoa pode promover uma linha de origem `agent`.
- Os quatro cobrem só `agent`, não `tool:*`.
- `evidence_hash_immutable` e `evidence_collected_immutable`: `sha256` e
  `collected_at` não mudam depois de gravados.
- `audit_log_append_only`: bloqueia `UPDATE` em `audit_log`. O `DELETE` é
  bloqueado pelo authorizer.
- `*_cleanup_citations`: limpam citações quando o alvo é apagado.
- `*_search_ai/au/ad` e `search_doc_ai/ad/au`: mantêm os índices de busca;
  linhas apagadas logicamente ou retratadas saem do índice.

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
`agent_cannot_assert_facts_and_hashes_are_immutable`.

### CSP e capabilities

Status: implementado (`src-tauri/tauri.conf.json`,
`src-tauri/capabilities/default.json`).

- CSP de produção: `default-src 'self'`, `script-src 'self'`, sem frames, sem
  objetos, `base-uri 'none'`, `form-action 'none'`, `connect-src ipc:
  http://ipc.localhost`. `style-src` aceita `'unsafe-inline'`. A `devCsp`
  libera scripts inline e o servidor do Vite em `localhost:1420`.
- `withGlobalTauri: false` e `freezePrototype: true`.
- A janela `main` recebe só `core:default` e `opener:default`. Nenhuma
  permissão do plugin de diálogo vai para o webview; os diálogos são abertos
  pelos comandos Rust.
- `build.rs` chama `tauri_build::build()` sem `AppManifest::commands`, então
  todos os comandos registrados ficam disponíveis para a janela. Restringir
  por capability entra no M9 (`roadmap.md`).

### Keychain e cofre

Status: implementado.

- Chaves de API ficam no keychain do SO sob o serviço `com.pontes.osint`. Só
  os nomes de `secrets::ALLOWED` são aceitos (`anthropic`, `openai`,
  `openrouter`, `brave`, `tavily`, `exa`). `secrets::set` apara espaços e aceita
  de 1 a 4096 bytes.
- O cofre grava em arquivo temporário, faz sync e renomeia. Aceita até 200 MB
  por blob (`MAX_BLOB_BYTES`). `valid_hash` exige 64 hex minúsculos, o que
  impede path traversal. `read()` recalcula o hash e falha se não bater.
- `content_text` de evidência é texto não confiável e nunca é renderizado
  como HTML.

### Rede

Status: planejado (M6, M7). Hoje o app não faz nenhuma chamada de rede;
`reqwest` só aparece no tipo de erro. O plano: toda rede sai do Rust, com allow-list de
hosts por ferramenta e por provedor, orçamento por execução, sem seguir
redirects no checador, um user-agent honesto e registro em `tool_run` e
`tool_result`.

### Regras do escopo que a arquitetura precisa garantir

- "O agente nunca deverá transformar automaticamente uma hipótese em fato.
  Mudanças destrutivas, consolidação de identidades e operações externas
  sensíveis deverão exigir aprovação." Hoje: fato bloqueado para máquina (TS +
  triggers para `agent`), exclusão e revisão bloqueadas para máquina (TS),
  com as lacunas listadas em "Atores". Aprovações (`approval`): planejado
  (M7). Consolidação: planejado (M5).
- "As consultas devem respeitar as permissões das fontes, evitar contornar
  autenticação ou bloqueios e limitar a coleta a informações públicas
  legitimamente acessíveis." Planejado (M6): sem rotação de user-agent, sem
  imitação de TLS, sem navegador headless de fallback; bloqueio vira resultado
  `blocked`, não nova tentativa.
- "As credenciais de APIs devem ser protegidas usando mecanismos seguros do
  sistema operacional." Implementado (keychain).
- "O acesso dos agentes aos dados deve ser limitado às ações necessárias.
  Pesquisas externas não devem enviar automaticamente o conteúdo integral de
  uma investigação a terceiros." Planejado (M7). O provedor de LLM também é
  terceiro: o contexto enviado a ele deve ser mínimo e visível ao usuário.

### Resolução de identidade

Status: parcial. O schema existe (`match_judgement` com `tier` verified,
probable, possible e `match_signal` com `direction` for/against e peso em
bits). `findDuplicateCandidates` sugere candidatos por nome ou atributo igual.
Fila, decisão e consolidação reversível são planejado (M5). Um username igual
nunca significa a mesma pessoa; só o usuário consolida, e a consolidação pode
ser desfeita (`canonical_id`, ações `merge` e `unmerge` em `AuditAction`).

### Riscos residuais

Estes riscos existem hoje e são aceitos de propósito ou ficam para marcos
futuros.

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
7. **Banco e cofre em texto claro até o M9.** Ficam em `app_data_dir`
   (provavelmente `%APPDATA%\com.pontes.osint` no Windows; não conferido; o
   caminho real aparece em Configurações). Até lá, use a criptografia de
   disco do SO (BitLocker, FileVault, LUKS).
8. **Uma conexão atrás de um `Mutex`.** Leituras longas bloqueiam escritas.
   Suficiente para um usuário; reavaliar se o checador (M6) escrever muito em
   paralelo.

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

| Comando | O que cobre | Resultado em 2026-12-02 |
|---|---|---|
| `pnpm check` | `tsc --noEmit` + `vitest run` (repositórios, normalização, busca) | tsc limpo; 20 de 20 testes passaram |
| `pnpm build` | `tsc --noEmit` + `vite build` | build ok; o chunk principal tem cerca de 731 kB |
| `cargo test` | migrações, authorizer, triggers, índice de busca, cofre | 7 de 7 testes passaram (5 em `db.rs`, 2 em `vault.rs`) |
| `cargo clippy --all-targets` | lint do núcleo Rust | sem avisos (a saída pode ter vindo de cache) |

Para rodar o app: `pnpm tauri dev`. O Tauri chama `pnpm dev` antes
(`beforeDevCommand`) e `pnpm build` antes do empacotamento
(`beforeBuildCommand`).

Pendência conhecida: o placeholder do agente
(`src/features/agent/AgentPanel.tsx`) diz "chega na etapa 8 do MVP". Isso
corresponde ao M7 se o M0 for a etapa 1; o texto deveria citar o marco.
