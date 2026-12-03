# Decisões de arquitetura

Registro curto das decisões (ADRs). Cada uma diz o que foi decidido, por quê,
o que ficou de fora e o que isso custa. A visão de conjunto está em
[arquitetura.md](arquitetura.md); as notas de pesquisa citadas estão em
[pesquisa/](pesquisa/README.md).

As ADRs 001 a 014 foram registradas em 2026-12-02, e a 015, a 016 e a 017
em 2026-12-03.
"Implementação" diz se a decisão já está no código: implementado, parcial ou
planejado (Mx).

Índice:

| ADR | Decisão | Implementação |
|---|---|---|
| 001 | Tauri 2 em vez de Electron | implementado |
| 002 | Ponte SQL protegida em vez de comandos Rust tipados | implementado |
| 003 | Repositórios em TS com ator explícito e commit auditado | implementado |
| 004 | FTS5 duplo (unicode61 + trigram) e coluna `keys` | implementado |
| 005 | Base UI em vez de shadcn/Radix | implementado |
| 006 | Banco e cofre sem criptografia no app; SQLCipher adiado | implementado (sem cifra); SQLCipher sem marco |
| 007 | Python fora do MVP | implementado (por ausência) |
| 008 | Checador WMN nativo em Rust | implementado |
| 009 | Loop de agente próprio + SDK oficial da Anthropic via proxy Rust | implementado |
| 010 | React Flow + elkjs no canvas; Sigma/graphology só pós-MVP | implementado (canvas); Sigma/graphology pós-MVP |
| 011 | Pré-visualização no navegador com SQLite WASM | implementado |
| 012 | Resolução de identidade só por decisão humana e reversível | parcial |
| 013 | Chaves no keychain do SO, só escrita a partir do webview | implementado |
| 014 | Rede só pelo núcleo Rust | implementado |
| 015 | Arquivos de fora exportados como texto e com marca de origem | implementado |
| 016 | IDs de plataforma comparados por esquema; nunca gravados num registro existente | implementado |
| 017 | abliteration.ai como provedor do agente | implementado |

---

## ADR-001. Tauri 2 em vez de Electron

**Contexto.** O app é desktop, local e de um usuário só. Precisa de disco,
keychain do SO e, mais tarde, de rede controlada para ferramentas e LLMs. O
escopo cita Playwright para captura de páginas.

**Decisão.** Tauri 2 (crate 2.13.0, Rust edition 2024). Playwright fica para
depois, como helper externo opcional, fora do processo do app.

**Alternativas consideradas.**

- Electron (a pesquisa cita 45.6.0): pacote de cerca de 100 MB ou mais,
  rebuild de módulos nativos a cada versão e um Node inteiro no processo onde
  agentes vão agir. Os pontos fortes dele (PDF e captura fiel de página) são
  cobertos por Typst e pelo helper do Playwright (`pesquisa/desktop-stack.md`).
- Tauri 3: ainda em alpha (3.0.0-alpha.6 segundo a pesquisa), com muitas
  quebras de API.
- App web local: sem keychain, sem diálogos nativos, sem fronteira de
  processo para segredos.

**Consequências.**

- O núcleo Rust é dono do disco, do keychain e da rede. O webview fica sem
  Node.
- O webview muda por SO (WebView2, WKWebView, WebKitGTK). Só o Windows foi
  usado até agora; macOS e Linux não foram testados.
- O plugin Stronghold está descontinuado; os segredos usam o crate `keyring`
  (ADR-013).

---

## ADR-002. Ponte SQL protegida em vez de comandos Rust tipados

**Contexto.** `pesquisa/desktop-stack.md` recomendou só comandos tipados, com
bindings gerados por `tauri-specta` (ainda release candidate) e nenhuma ponte
SQL crua. Ao mesmo tempo, a mesma lógica de domínio precisa rodar no app, nos
testes (Node) e na pré-visualização no navegador.

**Decisão.** Três comandos genéricos (`db_select`, `db_execute`, `db_batch`)
recebem SQL parametrizado do webview. Eles rodam sob o authorizer
`authorize_bridge` (`src-tauri/src/db.rs`). A lógica de domínio fica nos
repositórios TS de `src/repo`. As invariantes-chave ficam no banco, abaixo da
camada do app:

- authorizer: sem DDL, `ATTACH`, escrita de `PRAGMA`, controle de transação,
  `load_extension`, escrita em `_migrations` ou no schema, `UPDATE` ou
  `DELETE` em `audit_log`;
- triggers: agente não grava nem promove fato (só `agent`, não `tool:*`),
  hash e data de coleta da evidência são imutáveis, `audit_log` não aceita
  `UPDATE`;
- `db_select` só aceita comandos `readonly()` e até 50 000 linhas;
  `db_batch` roda tudo numa transação, até 10 000 comandos.

Por quê: uma única camada de repositórios roda sem mudança sobre a ponte Rust,
sobre better-sqlite3 nos testes e sobre SQLite WASM no navegador.

**Alternativas consideradas.**

- Comandos tipados com `tauri-specta` (recomendação da pesquisa). Exigiria
  escrever a lógica em Rust e testar só em `cargo test`, ou duplicá-la em TS
  para os testes e a pré-visualização. Dependeria também de um pacote ainda
  em release candidate.
- Ponte sem authorizer. Mais simples, mas qualquer bug no TS poderia mudar o
  schema ou apagar o histórico.

**Consequências.**

- O webview pode executar qualquer SQL que o authorizer permita. Por isso o
  webview tem que continuar sendo código confiável: nada de conteúdo de
  terceiros executando nele, nada de HTML coletado renderizado.
- Um XSS teria acesso total ao banco dentro dessas regras (ver riscos em
  `arquitetura.md`, seção 6).
- O authorizer só existe no Rust; os drivers de teste e da pré-visualização
  aplicam os triggers, mas não o authorizer.
- Reavaliar se o webview passar a exibir conteúdo externo rico, se houver
  plugins de terceiros ou se o agente precisar de garantia contra um webview
  comprometido. O caminho seria mover operações sensíveis (promover a fato,
  consolidar, apagar) para comandos Rust específicos que conferem a aprovação.

---

## ADR-003. Repositórios em TS com ator explícito e commit auditado

**Contexto.** Cada dado precisa de origem, estado de revisão e histórico.
Pessoas, agentes e ferramentas vão escrever no mesmo banco, com permissões
diferentes.

**Decisão.**

- Toda escrita passa por uma função de repositório que recebe
  `Ctx { db, actor, reason? }` (`src/repo/core.ts`).
- `Actor` é `"user" | "system" | "agent:<id>" | "tool:<id>"`.
- O repositório monta os comandos de dados e o `auditStmt` (ação, tabela,
  linha, antes, depois, motivo) no mesmo lote.
- `commit(ctx, statements, tables)` envia o lote numa transação e depois
  anuncia as tabelas tocadas para a invalidação do TanStack Query.
- Regras para atores de máquina (`isMachine`):
  - o que criam entra com `review_state = 'pending'`;
  - não podem gravar fato (`PermissionError`);
  - não podem excluir entidade, nota, evidência ou investigação (exclusão
    lógica) nem atributo ou relação ("Exclusão exige aprovação humana");
  - não podem revisar ("Revisão é uma decisão humana").
- Retratar exige motivo. Promover a fato registra a ação `promote`.

**Alternativas consideradas.**

- Auditoria só por triggers no banco. Pegaria até escritas fora dos
  repositórios, mas o trigger não sabe o motivo nem, num `DELETE`, quem
  apagou. Também exigiria um trigger com JSON de antes e depois para cada
  tabela.
- Auditoria no Rust. Exigiria comandos tipados (ADR-002).

**Consequências.**

- Uma escrita que não passe pelos repositórios não é auditada. A disciplina
  é do código, não do banco.
- Máquina não retrata, restaura, desvincula nem remove citação
  (`assertHuman`), e só edita linha da própria execução ainda pendente
  (`assertEditable`). No M7 o agente pede essas ações por `approval`, e elas
  rodam com o ator `user` e o motivo citando a aprovação.
- O `audit_log` é só-acréscimo, mas não é autenticado: o ator é declarado
  pelo webview.
- Os testes usam o mesmo código (`MemoryDriver` em `src/lib/db/testing.ts`).
  Hoje são 34 testes em `src/repo/repo.test.ts` e `src/repo/guards.test.ts`.

---

## ADR-004. FTS5 duplo (unicode61 + trigram) e coluna `keys`

**Contexto.** A busca precisa achar palavras em nomes e notas, ignorando
acentos. Também precisa achar trechos dentro de usernames, URLs, hashes e
IDs, que não têm fronteira de palavra.

**Decisão.**

- Uma tabela de documentos, `search_doc (rowid, kind, ref_id, parent_id,
  title, body, keys)`, mantida por triggers em `entity`, `attribute`,
  `relation`, `evidence`, `note` e `investigation`. Linhas apagadas
  logicamente ou retratadas saem do índice.
- Dois índices FTS5 externos sobre ela:
  - `search_fts`, com `unicode61 remove_diacritics 2`, ranqueado por
    `bm25(4.0, 1.0, 2.0)`;
  - `search_tri`, com `trigram remove_diacritics 1`, para substrings.
- `keys` guarda valores de máquina. Exemplos: `dedupe_key` e valores do JSON
  `data` da entidade, `value_norm` do atributo, `sha256` da evidência. São
  buscáveis, mas nunca exibidos; `title` e `body` são o texto legível usado
  nos snippets.
- `src/repo/search.ts`:
  - `ftsQuery` põe aspas em cada termo e acrescenta `*` (prefixo), o que
    neutraliza a sintaxe FTS digitada;
  - `trigramQuery` usa só termos com 3 caracteres ou mais, unidos por `AND`;
  - `search()` junta os acertos por palavra e depois os por substring, sem
    repetir `ref_id`.

**Alternativas consideradas.**

- Só unicode61: não acha `silva` dentro de `joao.silva88`.
- Só trigram: não ranqueia bem por palavra e não serve para termos curtos.
- `LIKE '%termo%'`: varredura completa a cada tecla.
- Motor de busca externo: mais um processo, sem necessidade no volume de um
  usuário.

**Consequências.**

- Cada escrita dispara mais triggers e o índice trigram ocupa mais espaço. O
  tamanho real não foi medido.
- Termos com menos de 3 caracteres só aparecem pelo índice de palavras.
- `remove_diacritics` no tokenizer trigram depende da versão do SQLite. A
  pesquisa não confirmou em qual versão a opção entrou. Funciona nas versões
  usadas hoje: o teste `search_index_follows_rows_under_the_authorizer` passa
  no Rust e os testes de busca passam no better-sqlite3.

---

## ADR-005. Base UI em vez de shadcn/Radix

**Contexto.** O escopo pedia shadcn/ui. A interface quer ser densa,
monocromática, com tokens próprios. A pesquisa registrou que o CLI 4 do
shadcn passou a usar Base UI como padrão em julho de 2026.

**Decisão.**

- Primitivas próprias em `src/components/ui` (dialog, menu, popover, select,
  tabs, toast, tooltip) sobre `@base-ui/react` 1.9.0.
- Estilo com tokens do Tailwind v4 em `src/styles/globals.css` e variantes
  com `class-variance-authority`.
- Sem cópia de componentes do shadcn e sem Radix como dependência direta.

**Alternativas consideradas.**

- shadcn/ui com Radix: duas bibliotecas de primitivas no mesmo app quando
  Base UI virou o padrão.
- CLI do shadcn com Base UI: o código gerado seria reescrito para os nossos
  tokens de qualquer forma.

**Consequências.**

- Nós mantemos as primitivas, incluindo acessibilidade e foco.
- `cmdk` 1.1.1 (paleta) depende de Radix por dentro, então pacotes
  `@radix-ui/*` continuam no `node_modules` como dependência transitiva.
  Trocar a paleta por um combobox do Base UI eliminaria isso; não é
  prioridade.

---

## ADR-006. Banco e cofre sem criptografia no app; SQLCipher adiado

Revista em 2026-12-03. A versão anterior dizia que o M9 traria o SQLCipher. O
M9 saiu sem ele (instaladores MSI e NSIS, backup, exportação) e o SQLCipher
ficou sem data.

**Contexto.** O escopo diz que a criptografia é opcional. A pesquisa
recomendou SQLCipher desde o primeiro dia (`bundled-sqlcipher-vendored-openssl`
no `rusqlite`), porque migrar depois é trabalhoso. No Windows, o OpenSSL
embutido exige Perl (Strawberry Perl) e o `nmake` do MSVC; NASM é opcional
(`pesquisa/desktop-stack.md`).

**Decisão.** O app não cifra o banco nem o cofre. O `rusqlite` usa a feature
`bundled`, sem cifra, e o banco fica em texto puro no disco. O cofre
(`vault/`) também. A proteção é a criptografia do disco: BitLocker no Windows
(FileVault ou LUKS em outros sistemas). O SQLCipher foi adiado, sem marco.

Por quê:

- o build no Windows continua sem Strawberry Perl;
- o mesmo SQLite roda nos três drivers (better-sqlite3 e SQLite WASM não têm
  SQLCipher);
- o escopo trata a criptografia como opcional.

**Alternativas consideradas.**

- SQLCipher desde o dia 1 (recomendação da pesquisa).
- SQLCipher no M9, como esta ADR previa antes.
- Criptografia campo a campo: quebra a busca FTS e os índices.

**Consequências.**

- Quem tem acesso à conta do usuário no SO lê o banco e o cofre.
  Recomendação: BitLocker (ou FileVault, ou LUKS) ligado.
- Backups (`backup.rs`) e exportações de investigação (`export.rs`) também
  saem em texto puro; quem os guarda decide onde.
- Se o SQLCipher vier, o custo é este. Nada disso foi testado:
  - trocar a feature do `rusqlite` e preparar o build no Windows (Strawberry
    Perl, `nmake`, OpenSSL embutido);
  - gerar uma chave aleatória e guardá-la no keychain (ADR-013). A pesquisa
    sugere, no Linux sem Secret Service, uma chave derivada de senha;
  - converter o arquivo existente uma vez por instalação, no Rust e fora da
    ponte (a ponte nega `ATTACH`). Muda o arquivo, não o schema:

    ```sql
    ATTACH DATABASE 'pontesosint.enc.db' AS enc KEY '<chave>';
    SELECT sqlcipher_export('enc');
    DETACH DATABASE enc;
    ```

    Depois: conferir, guardar o original como backup e trocar os arquivos.
- O cofre continuaria em texto claro mesmo com SQLCipher. Cifrar os blobs
  precisa de decisão própria: o nome do arquivo é o SHA-256 do conteúdo
  original, e isso precisa continuar verificável.
- Os drivers de teste e da pré-visualização seguem sem criptografia, o que é
  aceitável porque não guardam dados reais.

---

## ADR-007. Python fora do MVP

**Contexto.** Muitas ferramentas OSINT são Python (por exemplo maigret 0.6.7
e socid_extractor 0.1.2, citadas em `pesquisa/username-tools.md`). O escopo
lista um Python auxiliar.

**Decisão.** O MVP não exige Python. A primeira integração OSINT (WMN) é
nativa em Rust (ADR-008). Python e outros CLIs entram depois do MVP, só como
processos externos opcionais:

- o app detecta se a ferramenta existe e funciona sem ela;
- a versão fica registrada em `tool_run.tool_version`;
- a saída entra como claim pendente de revisão.

**Alternativas consideradas.**

- Python embutido no instalador: pacote maior e empacotamento por SO mais
  difícil.
- Exigir Python do sistema: atrito de instalação e versões imprevisíveis.

**Consequências.**

- Menos integrações no MVP e um runtime a menos para instalar e atualizar.
- `tokio` já declara a feature `process` para quando os helpers chegarem,
  mas ela ainda não é usada.

---

## ADR-008. Checador WMN nativo em Rust

**Contexto.** O conjunto WhatsMyName (WMN) foi arquivado em 2026-11-09, no
commit final `abcb19d`. Tem 691 sites e licença CC BY-SA 4.0. 67 entradas
usam códigos 3xx (64 em `m_code`, 3 em `e_code`), então seguir redirects dá
resultado errado (`pesquisa/username-tools.md`).

**Decisão.** Implementar o checador em Rust (`src-tauri/src/tools/`, M6). O
Rust faz a rede, guarda os corpos no cofre e transmite as observações; quem
grava `tool_run` e `tool_result` é o repositório TypeScript
(`src/repo/tools.ts`), com ator `tool:<run>` e auditoria, como toda escrita:

- dados fixados na URL do commit `abcb19d`, com SHA-256 conferido ao carregar
  e registrado em `tool_run.dataset_sha`;
- sem seguir redirects;
- um user-agent honesto e fixo. Sem rotação, sem imitação de TLS, sem
  navegador headless de fallback;
- limites de concorrência e orçamento por execução;
- cada site vira um `tool_result` com `outcome` (`found`, `not_found`,
  `conflicting`, `partial`, `blocked`, `rate_limited`, `error`, `skipped`;
  `partial` ainda falta no `CHECK` do schema);
- um acerto vira claim de máquina (`origin = 'tool'`,
  `review_state = 'pending'`), nunca fato. O corpo da resposta vai ao cofre
  como evidência (`body_sha256`, `evidence_id`).

**Alternativas consideradas.**

- Scripts do próprio WMN ou ferramentas Python: dependência de Python
  (ADR-007), e o checador arquivado seguia redirects.
- Rodar no webview: a CSP não permite rede e o CORS bloquearia a maioria dos
  sites.
- Sherlock ou maigret via helper: possível depois do MVP, opcional.

**Consequências.**

- Nós mantemos o parser e as regras de casamento. Como o upstream não é mais
  mantido, correções e sites novos vão num arquivo separado sob CC BY-SA.
- Distribuir os dados exige atribuição e manter a mesma licença nos dados
  adaptados.
- O Rust não escreve no banco, então as queries do webview continuam sendo
  invalidadas pelo evento que o `commit()` já emite.

---

## ADR-009. Loop de agente próprio + SDK oficial da Anthropic via proxy Rust

**Contexto.** O M7 traz um agente com ferramentas permissionadas, aprovações
e mais de um provedor. As chaves não podem chegar ao webview.
`pesquisa/agent-layer.md` recomendou o Vercel AI SDK v7 (`ai@7.0.187`, com
`ToolLoopAgent` e `toolApproval`) rodando no webview, com um `fetch` que passa
por um comando Rust. A própria pesquisa marcou como não verificado que o AI
SDK funcione dentro do webview, e previu um sidecar Node como plano B.

**Decisão.**

- Um loop pequeno em TS (`src/agent/`) sobre uma interface de provedor. O
  estado fica nas tabelas que já existem: `agent_session`, `agent_message`,
  `agent_run` (com `waiting_approval`, `limit_reached` e `tainted`),
  `agent_tool_call` e `approval`. Uma execução pausada para aprovação
  sobrevive a um reinício do app.
- Adaptador Anthropic:
  - usa o SDK oficial `@anthropic-ai/sdk`, com um `fetch` customizado que
    chama o comando Rust de proxy `llm_request` (`src-tauri/src/llm/`);
  - o webview escolhe provedor e caminho de uma lista fixa no Rust; o Rust lê
    a chave do keychain e monta os cabeçalhos. O webview só usa uma chave
    fictícia;
  - o streaming volta em pedaços de bytes por um `Channel` do Tauri;
    `llm_cancel` corta a execução de vez.
- Modelo padrão `claude-opus-5-5`, com adaptive thinking e streaming. Nesse
  modelo (fonte: documentação da API da Anthropic consultada em 2026-12-02,
  não as notas de `pesquisa/`; reconferir na spike do M7):
  - o thinking não pode ser desligado; o controle é `output_config.effort`,
    cujo padrão é `medium`, então o valor deve ser explícito;
  - `tool_choice` forçado (`any` ou `tool`) devolve erro 400; usar `auto`,
    com `strict: true` nas ferramentas quando o formato da entrada importar;
  - o loop precisa tratar `stop_reason: "refusal"`.
- Adaptador compatível com OpenAI para OpenAI, OpenRouter, abliteration.ai
  (ADR-017) e Ollama (Ollama em `localhost:11434`, também na allow-list).
- Ferramentas classificadas pela coluna `agent_tool_call.permission` (`read`,
  `write`, `destructive`, `network`, `sensitive`):
  - o ator é sempre `agent:<run>`, montado pelo nosso código;
  - escrita gera claim pendente;
  - destrutivas, sensíveis e operações externas pedem aprovação;
  - ler conteúdo externo marca a execução como `tainted`.
- Contexto mínimo e visível. O provedor de LLM é um terceiro, então:
  - resultados de ferramenta são cortados antes de entrar no histórico;
  - a investigação inteira nunca é enviada automaticamente;
  - o usuário vê o que foi enviado.

**Alternativas consideradas.**

- Vercel AI SDK v7 (recomendação da pesquisa). Recusado por quatro motivos:
  - rodar no webview não foi verificado;
  - as linhas v6 e v7 lançam versões com muita frequência;
  - aprovação persistente e retomada após reinício precisariam de código
    nosso em volta do loop dele de qualquer forma;
  - a camada de abstração atrasa recursos específicos do provedor, como
    adaptive thinking e o tratamento de recusa.
- Mastra, LangGraph e OpenAI Agents SDK: recusados na pesquisa.
- Tool Runner do SDK da Anthropic: ajudaria no loop, mas é beta e só cobre a
  Anthropic. A persistência entre reinícios continuaria sendo nossa.
- Loop em Rust: tiraria o agente do webview, mas duplicaria os repositórios
  TS (ADR-002).
- Agentes hospedados pelo provedor (por exemplo, Claude Managed Agents): o
  loop e o histórico ficariam fora da máquina, o que contraria o princípio
  local-first e a minimização de contexto.

**Consequências.**

- Nós mantemos o loop: retries, streaming, formato de resultado de
  ferramenta por provedor e limites.
- O SDK roda num ambiente de navegador e exige
  `dangerouslyAllowBrowser: true` (`src/agent/providers/anthropic.ts`). Aqui
  isso é aceitável porque a chave real nunca está no webview.
- O proxy precisa repassar respostas em streaming (SSE) pelo canal.
- O histórico enviado deve ser só-acréscimo: não editar turnos anteriores
  (os blocos de thinking dos modelos atuais dependem disso). A minimização
  acontece antes de o conteúdo entrar no histórico, não depois.
- Como o loop roda no webview, um XSS poderia dirigir o proxy. Por isso a
  lista de destinos e os orçamentos ficam no Rust, não no TS: `egress.rs`
  exige execução `running`, respeita o orçamento e o modo só-local da
  investigação e registra o corpo exato de cada envio em `agent_egress`
  antes de ele sair.

---

## ADR-010. React Flow + elkjs no canvas; Sigma/graphology só pós-MVP

**Contexto.** O M3 traz um canvas por investigação. Ele mostra cartões de
entidade, evidência, nota, grupo e texto, com edição direta. As tabelas já
existem:

- `canvas`, com viewport e `version` para concorrência otimista;
- `canvas_node`, com `kind`, `ref_id`, posição, tamanho, `pinned` e
  `collapsed`;
- `canvas_hidden_relation`, porque as arestas do canvas são vistas sobre
  `relation`, não dados próprios.

`createInvestigation` já cria um canvas "Canvas principal" para cada
investigação nova.

**Decisão.**

- `@xyflow/react` (React Flow) no canvas. A pesquisa cita 13.0.3; a 13.0.0
  saiu em 2026-11-16. A versão exata será fixada no início do M3.
- `elkjs` ~0.12.2 num Web Worker para layout (`layered`, `stress`,
  `radial`), aplicado só a nós não fixados ou à seleção. A 0.13.0 está
  descontinuada no npm.
- Sigma 4 + graphology (+ `@react-sigma/core`) ficam para o explorador
  global de grafo, depois do MVP.

**Alternativas consideradas.**

- Cytoscape.js 3.35: bom em algoritmos, mas nós em canvas (HTML só por
  overlay) e exportação SVG só por plugin GPLv3. graphology cobre os
  algoritmos.
- Sigma no canvas: WebGL é ótimo para dezenas de milhares de nós, mas ruim
  para cartões React editáveis.

**Consequências.**

- O desempenho com cerca de 1 000 nós é uma estimativa não verificada da
  pesquisa. Vai exigir nós memoizados e um nível de detalhe por zoom.
- elkjs tem licença EPL-2.0 OR GPL-3.0; usar sob EPL-2.0.
- O padrão de Worker do Vite com elkjs 0.12 não foi verificado.
- A exportação para relatório deve usar PNG via `html-to-image` fixado em
  1.11.11, como o próprio React Flow faz.

---

## ADR-011. Pré-visualização no navegador com SQLite WASM

**Contexto.** Abrir o app Tauri para cada ajuste de interface é lento, e o
desenvolvimento da UI precisa de dados realistas.

**Decisão.** Em `pnpm dev`, fora do Tauri, `src/lib/db/index.ts` carrega
`browser-driver.ts`:

- SQLite WASM (`@sqlite.org/sqlite-wasm` 3.54.1-build1) em memória;
- as mesmas migrações de `src-tauri/migrations`;
- dados fictícios gravados pelos repositórios reais (`demo-seed.ts`). Com
  `?empty` na URL, o banco começa vazio.

O driver só é importado quando `import.meta.env.DEV` é verdadeiro.

**Alternativas consideradas.**

- Mock dos repositórios: divergiria do SQL real.
- Servidor de desenvolvimento com better-sqlite3: mais um processo, e
  aproximaria a UI de uma arquitetura cliente-servidor que o app não tem.
- Sempre usar o Tauri: ciclo mais lento.

**Consequências.**

- A interface pode ser vista e testada num navegador comum, com o mesmo
  schema e os mesmos triggers.
- Não há authorizer nesse driver. Cofre, chaves e diálogos não funcionam
  ("Disponível apenas no app desktop.").
- Conferido em 2026-12-02: o build de produção não contém o driver WASM, o
  seed nem arquivos `.wasm`.

---

## ADR-012. Resolução de identidade só por decisão humana e reversível

**Contexto.** Em OSINT, o erro mais caro é juntar duas pessoas diferentes.
O mesmo username em dois sites é comum entre pessoas distintas.

**Decisão.**

- Um username igual nunca significa, sozinho, a mesma pessoa.
  `findDuplicateCandidates` só sugere.
- Cada par candidato tem um `match_judgement`:
  - `judgement`: `pending`, `positive`, `negative` ou `unsure`;
  - `tier`: `verified`, `probable` ou `possible`;
  - `proposed_by` e `decided_by`.
- Cada par tem sinais em `match_signal`, a favor e contra (`direction`), com
  peso em bits.
- Só o usuário consolida. A consolidação é reversível (`canonical_id` na
  entidade, ações `merge` e `unmerge` no `audit_log`).
- O agente pode propor e registrar sinais, nunca decidir.

**Alternativas consideradas.**

- Consolidação automática acima de um limiar: rápida, mas transforma
  hipótese em fato, o que o escopo proíbe.
- Apagar o registro duplicado: irreversível e perde a proveniência.

**Consequências.**

- Hoje existem o schema e as sugestões. A fila de revisão, a tela de
  comparação e as funções de consolidação e desfazer estão planejadas (M5).
- Toda leitura de entidade vai precisar respeitar `canonical_id` quando a
  consolidação existir.

---

## ADR-013. Chaves no keychain do SO, só escrita a partir do webview

**Contexto.** O escopo exige: "As credenciais de APIs devem ser protegidas
usando mecanismos seguros do sistema operacional."

**Decisão.**

- Crate `keyring` 4.2.0 (`keyring-core` 1.1.0 com os stores nativos de cada
  SO), serviço `com.pontes.osint`.
- Só nomes de `secrets::ALLOWED` são aceitos: `anthropic`, `openai`,
  `openrouter`, `abliteration`, `brave`, `tavily`, `exa`.
- O webview pode gravar (`secret_set`), apagar (`secret_delete`) e ver se
  existe (`secret_status`); nunca lê o valor. `secrets::get` é só do Rust,
  para o proxy de LLM (`llm_request`) e a busca (`web_search`).

**Alternativas consideradas.**

- Plugin Stronghold: descontinuado e fora do Tauri 3.
- Arquivo `.env` ou chaves no banco: legíveis por qualquer processo do
  usuário e fáceis de vazar em backup.

**Consequências.**

- Um XSS pode sobrescrever ou apagar uma chave, mas não lê-la.
- Testado só no Windows. No Linux sem Secret Service o comportamento não foi
  verificado.

---

## ADR-014. Rede só pelo núcleo Rust

**Contexto.** O escopo exige respeitar as fontes ("evitar contornar
autenticação ou bloqueios") e limitar o que vai a terceiros. O webview é o
ponto mais exposto do app.

**Decisão.**

- A CSP de produção não deixa o webview fazer rede (`connect-src ipc:
  http://ipc.localhost`).
- Toda chamada externa é um comando Rust com:
  - destino decidido no Rust: os hosts do dataset do checador, a lista fixa
    de provedores e caminhos de LLM, a lista fixa de fornecedores de busca.
    `fetch_url` aceita qualquer endereço público, nunca loopback, rede
    privada, link-local ou metadados de nuvem, e conecta no endereço que
    checou;
  - orçamento por execução (`tool_run` no checador, `agent_run.budget` no
    agente) e ritmo por host;
  - nenhum redirect seguido pelo cliente; `fetch_url` segue até 5 à mão,
    checando e registrando cada um;
  - registro de proveniência: `tool_run` e `tool_result` no checador;
    `agent_egress` (com o corpo exato no cofre) e `agent_tool_call` no
    agente.
- A capability da janela só libera os comandos do app e abrir links
  `http(s)`, nenhum evento do Tauri (ver arquitetura.md, "CSP e
  capabilities").

**Alternativas consideradas.** Liberar `connect-src` para os provedores e
chamar direto do webview. Seria mais simples, mas exporia as chaves ao webview
e tiraria do Rust o controle de orçamento e de destino.

**Consequências.**

- Cada nova integração precisa de um comando Rust, de uma entrada em
  `COMMANDS` (`src-tauri/build.rs`) e de uma permissão na capability.
- O código de rede está em `tools/wmn.rs` (checador), `llm/` (proxy),
  `tools/search.rs`, `tools/fetch.rs`, `tools/html.rs` e `tools/net.rs`
  (ferramentas do agente) e `egress.rs` (regras de todo envio do agente),
  sobre `reqwest` 0.13.5 com rustls.
- `fetch_url` não tem allow-list de hosts: o agente pode pedir qualquer
  página pública. O controle está nas checagens do TS
  (`src/agent/network-policy.ts`), na aprovação de uma pessoa quando elas
  falham, no orçamento, no ritmo por host e no registro.

---

## ADR-015. Arquivos de fora exportados como texto e com marca de origem

**Contexto.** O cofre guarda o que veio de fora: páginas capturadas, corpos
que o agente baixou, o que as ferramentas gravaram. Uma página HTML, um SVG, um
XML, uma página salva (MHTML) ou um e-mail (EML) podem rodar scripts ou
carregar coisas da rede quando abertos no navegador, no Windows ou num
programa de e-mail. Abrir a cópia exportada pode avisar quem fez a página de
que alguém a abriu. Havia duas regras de extensão:

- `vault_export` (botão Exportar da evidência) somava a extensão do tipo ao
  nome que não cabia: uma página com o título `fatura.hta` saía como
  `fatura.hta.html`, e uma página ou um SVG saíam com a própria extensão;
- a exportação da investigação (`export.rs`) olhava primeiro o nome do
  arquivo, com uma lista curta de extensões; XHTML, RSS, MHTML e EML sem
  nome conhecido saíam como `.bin`.

E nenhum arquivo exportado dizia que veio da internet. Um navegador marca o
que baixa; uma cópia tirada do cofre saía sem marca, e o Windows a abria como
um arquivo feito no próprio computador.

**Decisão.**

- **Conteúdo ativo sai como texto.** `save::active` reconhece páginas
  (`text/html`), XML (`application/xml`, `text/xml` e todo tipo terminado em
  `+xml`, o que inclui XHTML, SVG e RSS), páginas salvas
  (`multipart/related`) e e-mails (`message/rfc822`). Compara o tipo sem
  parâmetros e em minúsculas. `save::export_extension` dá `txt` a esses
  tipos e, aos outros, a extensão de `vault::extension_for`.
  `save::fitting_extension` usa a primeira extensão diferente de `bin` entre
  as linhas de evidência do arquivo, ou `bin`.
- **Uma regra só para as duas exportações.** `vault_export` passa por
  `save::Export::file`: o nome pedido fica quando a extensão cabe no tipo e
  não é das que o Windows executa; senão ganha a extensão que cabe. Uma
  página com o título `fatura.hta` sai como `fatura.hta.txt`, e uma com o
  título `perfil.html` como `perfil.html.txt`. Bytes sem tipo conhecido só
  cabem em `.bin`: `acesso.rdp` vira `acesso.rdp.bin`. A exportação da
  investigação nomeia cada evidência como `arquivos/<sha256>.<ext>`, com
  `fitting_extension` sobre o tipo de todas as linhas, sem olhar o nome.
- **O arquivo da própria pessoa fica com o nome dela.** No `vault_export`,
  uma linha com `origin = 'user'`, o mesmo nome de arquivo e um tipo que não
  diz outra coisa mantém o nome, mesmo `pagina.html` ou `logo.svg`. A pessoa
  trouxe esse arquivo, e ele já tinha esse nome antes do app. Na pasta da
  investigação o nome não conta: a mesma página sai como `<sha256>.txt`.
- **Marca de origem no Windows.** `save::from_outside` diz que os bytes
  vieram de fora quando alguma linha com o mesmo hash não é da pessoa
  (`origin` `agent`, `tool` ou `import`) ou quando nenhuma linha fala dele.
  Linhas excluídas e de outras investigações contam, porque os bytes são os
  mesmos. `zone::mark` grava no arquivo o fluxo alternativo
  `Zone.Identifier` com exatamente `[ZoneTransfer]`, `ZoneId=3` (zona
  internet), como um navegador marca um download. Não grava `ReferrerUrl`
  nem `HostUrl`: de onde veio a captura fica na investigação. A marca vai no
  caminho real do disco (`canonicalize`), então `fatura.` marca `fatura`, e
  um arquivo que não existe não é criado.
- **Onde vale.** No `vault_export`, depois de gravar o arquivo. Na pasta da
  investigação, nas cópias das evidências, depois de conferido o hash. Um
  relatório exportado ou uma imagem de relatório na pasta só é marcado
  quando uma linha de evidência com o mesmo hash veio de fora: um relatório
  pode mostrar um PNG capturado, e não só uma imagem do canvas.
- **O que nunca é marcado.** O que o app faz e salva pelo diálogo
  (`Export::new`: `export_save`, `report_save_file`, `report_export_pdf`);
  a imagem do canvas, que não tem linha de evidência; o arquivo da própria
  pessoa sem linha de fora; `investigacao.json` e `SHA256SUMS`.
- **Falha não derruba a exportação.** Um disco sem fluxos alternativos (FAT,
  exFAT, alguns compartilhamentos de rede) não guarda a marca. O erro vai
  para o log (`eprintln!`), e o arquivo exportado continua valendo. Fora do
  Windows, `zone::mark` não faz nada.
- **O webview segue a mesma regra.** `isActive`, `exportExtension` e
  `exportName` em `src/features/evidence/view.ts` espelham o Rust: um
  arquivo sem nome é oferecido como `<título>.<exportExtension>`. A tabela
  de tipos e extensões está fixada nos testes dos dois lados
  (`src-tauri/src/save.rs` e `src/features/evidence/view.test.ts`).

**Alternativas consideradas.**

- Manter `.html` e `.svg` para a página abrir bonita: abriria scripts e
  recursos remotos com um clique.
- Limpar o conteúdo (tirar scripts, reescrever links): mudaria os bytes e o
  hash, e a cópia deixaria de ser a evidência.
- Marcar tudo o que sai do app: o relatório e a pasta da investigação também
  seriam tratados como download, e a marca perderia o sentido.
- Uma coluna de proveniência em `evidence`: pediria migração, e `origin` já
  diz quem gravou a linha.
- O atributo de quarentena do macOS: o app só é testado no Windows (ver
  Consequências).

**Consequências.**

- Só o nome muda. Os bytes e o hash ficam iguais, e `SHA256SUMS` confere.
- `application/msword` agora sai como `.doc` na pasta da investigação (antes,
  `.bin`). Documentos do Office e PDFs mantêm a extensão e contam com a
  marca: o Office abre um arquivo marcado no Modo de Exibição Protegido.
- Um arquivo que a pessoa baixou no navegador e depois importou perde a
  marca do navegador: a linha é `user`, e a cópia exportada sai sem marca.
- Uma marca antiga pode ficar quando um arquivo marcado é sobrescrito por um
  que não seria marcado. O erro é marcar demais, não de menos.
- Num disco sem fluxos a marca falha calada: só o log registra, e a pessoa
  não é avisada.
- macOS e Linux não ganham marca nem atributo de quarentena. O caminho fora
  do Windows não foi verificado.
- Um relatório HTML vai para a pasta da investigação como `.txt`, mas sai
  como `.html` quando salvo pelo menu do relatório. Já era assim antes desta
  decisão.
- O manifesto JSON que o checador WMN guarda como evidência sai marcado. Não
  faz mal: um JSON não roda nada.

---

## ADR-016. IDs de plataforma comparados por esquema; nunca gravados num registro existente

**Contexto.** O handle de uma conta muda; o id que a plataforma dá a ela, em
geral, não. Mas um id só significa algo dentro do seu esquema: o GitHub dá à
mesma conta um número e um `node_id`, um id local do Mastodon só é único no
servidor dele, e o Steam escreve a mesma conta de três jeitos. Comparados
como texto, ids diferentes da mesma conta contavam contra um par verdadeiro,
e o mesmo id local em dois servidores juntava duas contas num registro pela
chave. Além disso, o registro de conta guardava uma chave só: quando o id
aparecia, a conta cadastrada pelo handle deixava de ser achada pelo handle.

**Decisão.**

- `src/domain/platform-id.ts` tem os esquemas de cada plataforma, uma grafia
  canônica por id e a chave do id. Um esquema que pede servidor nunca é
  deduzido; um id cujo esquema não se sabe não forma chave nem entra na
  comparação de registros.
- Uma conta com id tem duas chaves, a do id e a do handle, guardadas em
  `entity_key` (migração `0011`), cada uma com um só dono.
- O id pode vir de quem digita, do endereço de um perfil, do agente
  (proposta pendente) e da busca de nome de usuário. A busca lê o id só do
  corpo de um perfil achado que já baixou, sem requisição a mais, e só quando
  a resposta é sobre o nome pedido.
- Um id que a busca de nome de usuário lê é afirmação `platform_id`
  pendente, com o esquema em `qualifiers.scheme`. O agente só leva o id em
  `data` de uma proposta nova, que já entra pendente; numa conta que já
  existe, o id que ele informa é descartado. Só uma conta nova recebe o id
  em `data`; um registro que já existe nunca é alterado, nem pela busca nem
  pelo agente.
- Contas com o mesmo id nunca são juntadas sozinhas: a consolidação segue a
  ADR-012.

**Alternativas consideradas.**

- Comparar ids como texto: o erro de origem.
- Gravar o id achado na conta que já existe: transformaria o que a máquina
  leu em dado do registro sem revisão, e um erro de leitura passaria a
  decidir a deduplicação.
- Pôr as regras de leitura do id em `wmn-overrides.json`: mudaria o SHA
  fixado dos overrides, que os relatórios citam e que a busca confere ao
  retomar, sem mudar o que a busca consulta.
- Uma requisição extra por conta para buscar o id: mais rede e mais dados
  enviados a terceiros, contra a minimização.

**Consequências.**

- A próxima busca acha a mesma conta pelo id mesmo depois de uma troca de
  nome, e a conta digitada pelo handle continua achada pelo handle.
- Uma afirmação de id aceita não passa para `data` sozinha: quem quiser a
  chave pelo id edita a conta.
- Só os sites cuja resposta tem forma documentada dão id (nove regras, 31
  entradas do dataset fixado). Os outros continuam só com o handle.

---

## ADR-017. abliteration.ai como provedor do agente

**Contexto.** O usuário quer usar os modelos do abliteration.ai no agente, com
a própria chave de API. São modelos de pesos abertos dos quais o treino de
recusa foi tirado, servidos por uma API compatível com a da OpenAI
(`https://api.abliteration.ai/v1/chat/completions`, `Authorization: Bearer`,
streaming SSE, ferramentas no formato `tools`).

**Decisão.**

- Mais uma linha na tabela fixa do proxy (`src-tauri/src/llm/mod.rs`): host
  `api.abliteration.ai`, só o caminho `/v1/chat/completions`, chave
  `Bearer`. O webview não escolhe host nem caminho fora dela.
- A chave fica no keychain como `abliteration` (`secrets::ALLOWED`) e nunca
  volta ao webview, como as outras.
- O adaptador é o compatível com OpenAI, com `max_tokens`. O modelo sugerido
  é `abliterated-model`; a pessoa pode digitar outro.
- Preços de `abliterated-model`, `abliterated-model-large-v2` e
  `abliterated-model-large-flash` em `src/agent/pricing.ts`, da página de
  preços de 2026-12. Uma resposta sem uso informado tem custo desconhecido,
  não zero, para qualquer provedor.
- Nenhuma regra muda por o modelo não recusar: aprovação, propostas
  pendentes, hipótese que não vira fato, nenhuma consolidação automática, só
  dados públicos, política de rede e modo só local continuam no código e no
  Rust.

**Alternativas consideradas.**

- Pelo OpenRouter: depende de o OpenRouter oferecer esses modelos e põe mais
  um intermediário entre a investigação e o modelo.
- A rota compatível com a Anthropic (`/v1/messages`): mais um formato a
  manter no proxy para o mesmo resultado; fica fora da allow-list.

**Consequências.**

- Mais um destino de terceiros. Uma sessão com ele manda o que outra de
  nuvem mandaria; uma investigação só local o recusa no Rust.
- O provedor diz não guardar nem usar os pedidos para treino; o app não tem
  como conferir.
- Não está documentado se o streaming traz `usage` nem se campos a mais são
  recusados. Sem `usage`, os tetos de tokens e custo não contam; passos e
  minutos contam sempre. Não foi testado com chave real.
