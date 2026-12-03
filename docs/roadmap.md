# Roadmap

Os marcos seguem a ordem do MVP pedida no escopo. Cada um entrega algo que
abre, funciona e tem teste. Um marco só fecha quando os critérios de aceite
passam e `pnpm check`, `pnpm build`, `cargo test` e `cargo clippy` ficam
limpos.

Estado em 2026-12-03. Os dez marcos têm código, telas e testes no Vitest e no
Rust. O build de release abre no WebView2 e mostra as telas com o banco real.
`pnpm tauri build` gera os instaladores em português. Nenhum provedor de LLM,
API de busca ou página de verdade foi chamado: os testes usam falsos. Cada
marco diz o que existe, o que falta e os limites. Os limites que valem para o
app todo estão em [Riscos e limites](#riscos-e-limites).

| Marco | Entrega | Estado | Aceite |
|---|---|---|---|
| M0 | App desktop + SQLite | feito | coberto por teste |
| M1 | Pessoas e identidades | feito | a conferir no app |
| M2 | Investigações | feito | coberto por teste |
| M3 | Canvas | feito, com lacunas | 300 nós sem medição |
| M4 | Notas e evidências | feito | a conferir no app |
| M5 | Busca, revisão e duplicatas | feito | coberto por teste |
| M6 | Primeira integração OSINT | feito, menos "Verificar dataset" | só com sites falsos |
| M7 | Agente de IA | feito | só com provedor falso |
| M8 | Relatórios iniciais | parcial | coberto por teste; sem prévia do PDF |
| M9 | Endurecimento e empacotamento | feito; SQLCipher adiado, sem marco | coberto por teste |

"Coberto por teste" quer dizer que um teste automático faz o que o aceite
pede. "A conferir no app" quer dizer que o aceite depende de usar a tela, e
isso ainda não foi feito.

## M0. App desktop + SQLite

Feito.

- O app abre com Tauri 2 e cria `pontesosint.db` e `vault/` no diretório de
  dados do app. As migrações `0001` a `0010` rodam uma vez cada
  (`_migrations`) e nunca são editadas.
- A ponte SQL recusa `ATTACH`, mudança de schema, escrita de `PRAGMA` e escrita
  em tabelas protegidas (`src-tauri/src/db.rs`, testes
  `bridge_cannot_escape_its_sandbox` e `select_rejects_writes_and_batch_is_atomic`).
- Os triggers impedem que um ator de máquina afirme ou promova fato e tornam o
  hash da evidência imutável (`machines_cannot_assert_facts_and_evidence_is_immutable`).
- O cofre grava por SHA-256, confere o hash na leitura e recusa path traversal
  (`src-tauri/src/vault.rs`).
- As chaves de API ficam no keychain do sistema (`src-tauri/src/secrets.rs`).
  Configurações mostra se cada chave existe, sem revelar o valor.
- O shell tem sidebar, paleta (Ctrl/⌘+K), painéis redimensionáveis e tema
  claro e escuro (`src/app/shell/`).
- `pnpm dev` num navegador comum abre a interface com SQLite em WASM e dados
  fictícios (`src/lib/db/browser-driver.ts`, `demo-seed.ts`); `?empty` começa
  vazio. Nada disso entra no build de produção.

## M1. Pessoas e identidades

Feito: repositórios (`src/repo/entities.ts`, `statements.ts`, `tags.ts`) e
telas (`src/features/entities/`).

- Listas de Pessoas e Entidades com tabela densa, filtros na URL (texto, tipo,
  investigação, revisão, tag, excluídas), seleção múltipla e ações em lote.
- Diálogo de criação que sugere o tipo pelo texto e mostra o registro que já
  existe, em vez de duplicar. Nome igual de pessoa é só um aviso.
- Perfil em abas: resumo, identidades, redes, interesses, linha do tempo,
  relações, notas, hipóteses, evidências e histórico. Cada afirmação mostra
  status, confiança, fonte e evidências, e pode ser editada, promovida pelo
  usuário ou retratada com motivo.
- O histórico vem do `audit_log`.
- Toda conta aparece com a plataforma, "@ana (GitHub)", pela regra de
  `entityName` (`src/domain/model.ts`): nas telas, nos cartões do canvas, no
  relatório e no que o agente lê. Onde outra coluna ou linha já mostra a
  plataforma, o handle fica sozinho ([`interface.md`](interface.md), seção
  1.9).

Aceite: criar uma pessoa, ligar duas contas com evidência, retratar um atributo
com motivo e ver as três ações no histórico, tudo sem tocar no mouse depois de
abrir a paleta. A conferir no app.

## M2. Investigações

Feito: repositório (`src/repo/investigations.ts`) e telas
(`src/features/investigations/`).

- Lista com filtro por texto e status, e página da investigação com as abas
  Visão geral, Membros, Notas, Evidências e Atividade.
- Criar pela paleta, pelo seletor da sidebar ou por `?new=1`. A investigação
  criada vira a ativa.
- Adicionar uma entidade da base global sem copiá-la, com papel (alvo,
  relacionado, referência).
- Exportar a investigação numa pasta (seção M9).

Falta: o botão de relatório na página da investigação (ver
[`interface.md`](interface.md), seção 3.8).

Aceite: a mesma pessoa aparece em duas investigações com papéis diferentes, e
uma afirmação feita no contexto de uma investigação mostra de onde veio. Teste
"keeps one record, one role per investigation and the origin of each
statement" (`src/repo/investigations.test.ts`).

## M3. Canvas

Feito, com lacunas: `src/repo/canvas*.ts` e `src/features/canvas/`.
Especificação em [`canvas.md`](canvas.md).

- `@xyflow/react` com nós de entidade, evidência, nota, grupo e texto. As
  arestas são visões de relações reais, com o estilo do status epistêmico.
- Layout automático com elkjs num Web Worker, só para nós não fixados.
- Vários canvases por investigação, barramento de comandos com undo e redo,
  filtros, expandir nó a partir do banco, grupos e cores.
- Ligar dois nós cria uma relação `hypothesis`, que o usuário confirma ou
  descarta, ou uma anotação.
- Exportar PNG, SVG e JSON, e inserir a imagem num rascunho de relatório.
- Os atalhos globais (Ctrl+B, Ctrl+I, `g` e letra) não disparam no canvas.

Falta:

- importar JSON;
- mover nós para dentro e para fora de grupos;
- renomear grupo e texto;
- apagar anotação;
- o campo de investigação ao desenhar uma ligação.

Aceite: 300 nós continuam fluidos; fechar e reabrir o app restaura posições e
viewport; apagar um nó do canvas não apaga a entidade. Os 300 nós não foram
medidos. O resto tem teste (`src/repo/canvas.test.ts`,
`src/repo/canvas-commands.test.ts`).

## M4. Notas e evidências

Feito: repositórios e cofre (`src/repo/evidence.ts`, `src/repo/notes.ts`,
`src-tauri/src/vault.rs`) e telas (`src/features/evidence/`,
`src/features/notes/`, `src/features/inspector/`).

- Importar arquivos pelo seletor nativo ou soltando na tela, colar texto ou
  registrar só metadados. Cada um ganha hash, URL, data, ferramenta e
  entidades ligadas.
- Ver a evidência com segurança: imagem por blob e o resto como texto puro,
  nunca HTML executável.
- Citar uma evidência em atributo, relação, nota ou entidade, com posição
  (apoia, contradiz, contexto), trecho e localizador.
- Notas por tipo (nota, observação, hipótese, conclusão), estado de
  hipótese e restauração de nota excluída.
- Inspector com detalhes de entidade, atributo, relação, nota, evidência e
  investigação.

Limite: soltar arquivos (`drop_watch`, `vault_import_dropped`) e o diálogo
nativo de salvar ainda não foram usados no app aberto.

Aceite: uma afirmação mostra a evidência que a apoia e a que a contradiz; o hash
exibido bate com o arquivo exportado. O cofre confere o hash antes de
exportar; a exportação no app aberto está a conferir.

## M5. Busca, revisão e duplicatas

Feito: `src/repo/search.ts`, `review.ts`, `matches.ts`, `approvals.ts` e as
telas `src/features/search/` e `src/features/review/`.

- Página de busca (`/search?q=`) com filtros por investigação, status e tipo,
  resultados agrupados e navegação por teclado. A paleta busca ao vivo.
- Revisão com três abas: Pendentes (aceitar e rejeitar em lote), Aprovações do
  agente e Duplicatas. O selo da sidebar soma as propostas e os pedidos à
  espera.
- Duplicatas: candidatos por seletor e por nome, comparação lado a lado com
  sinais a favor e contra, níveis verificado, provável e possível, e união
  reversível feita só pelo usuário.

Aceite: buscar parte de um hash, de um handle ou de um trecho de evidência
encontra o item certo (teste "finds part of a hash, of a handle and of an
evidence text", `src/repo/search.test.ts`); uma união desfeita volta ao
estado anterior sem perder afirmações (`src/repo/matches.test.ts`).

## M6. Primeira integração OSINT

Feito, menos "Verificar dataset". Especificação em
[`ferramentas-osint.md`](ferramentas-osint.md).

- Checador de nome de usuário nativo em Rust sobre o dataset do WhatsMyName,
  fixado por hash, com atribuição CC BY-SA 4.0 (`src-tauri/src/tools/wmn.rs`).
- User-agent fixo e honesto, limites por host, sem contornar bloqueios.
- Tela Ferramentas com alcance antes de buscar, progresso, filtros por
  resultado e triagem (`src/features/tools/`, `src/repo/tools.ts`).
- O resultado vira evidência no cofre e contas pendentes com alegação `claim`;
  nunca liga a conta à pessoa sozinho.
- A execução guarda o SHA-256 da lista de sites que o app nunca consulta. Se a
  lista mudou, o Rust recusa a busca.

Falta: "Verificar dataset" (seção 3.9 de `ferramentas-osint.md`).

Aceite: uma busca de handle registra a evidência bruta com hash, cria propostas
pendentes e mostra `blocked` ou `rate_limited` honestamente quando o site
recusa. Coberto por teste com sites falsos (`src/repo/tools.test.ts` e os
testes de `wmn.rs`); nenhum site real foi consultado.

## M7. Agente de IA

Feito: `src/agent/`, `src/features/agent/`, `src-tauri/src/llm/`,
`src-tauri/src/egress.rs` e `src-tauri/src/tools/`. Especificação em
[`agente.md`](agente.md).

- Loop próprio em TypeScript. Provedores Anthropic, OpenAI, OpenRouter e
  Ollama; a chave fica no Rust e nunca volta ao webview.
- Ferramentas com classes de permissão, fila de aprovação, orçamentos, taint
  após conteúdo externo e registro do corpo exato de cada envio.
- Busca na web por Brave, Tavily ou Exa, e leitura de página, só pelo Rust.
- A busca de nome de usuário pedida pelo agente grava uma linha `username` em
  `agent_egress` por pedido, antes de ele sair, e conta como uma chamada de
  rede. O registro da sessão junta esses pedidos num grupo.
- Tarefas sobre canvas, relatório e identidades, com alvo gravado na sessão.
- Se a investigação fecha, a execução para e mostra "Parada", não "Falhou".
  Retomar, continuar e aprovar ficam desligados, com o motivo; rejeitar
  continua. Uma sessão nova numa investigação fechada é recusada.
- Tudo o que o agente escreve entra pendente. Ele nunca afirma nem promove
  fato. Excluir, unir identidades e buscar fora só acontecem com a aprovação
  do usuário, e a decisão fica no nome dele.

Falta: excluir sessão, detectar o Ollama, confirmar cada envio e mostrar a
retenção de cada provedor ([`interface.md`](interface.md), seção 2.3). Os
limites do schema estão em [Riscos e limites](#riscos-e-limites).

Aceite: um run que lê uma página com instrução injetada não consegue disparar
uma ferramenta privilegiada sem aprovação; o log mostra exatamente o que foi
enviado ao provedor. Coberto por teste com provedor falso
(`src/agent/injection.test.ts`). Nenhuma chamada real foi feita.

## M8. Relatórios iniciais

Parcial: `src/repo/report*.ts`, `src/domain/report/`, `src/features/reports/`
e `src-tauri/src/reports.rs`. Especificação em [`relatorios.md`](relatorios.md).

- Editor com as seções do modelo e citações ligadas a evidências reais.
- O agente sugere blocos; o usuário edita e aceita ou rejeita.
- Exportar Markdown, HTML e PDF (Typst, no Rust). Uma citação quebrada ou
  retratada bloqueia a exportação.
- Finalizar grava uma versão com hash; "Nova revisão" volta ao rascunho.
- A imagem do canvas entra pelo canvas.

Falta:

- prévia do PDF no app;
- o botão de relatório na página da investigação;
- usar o diálogo de salvar no app aberto.

Inserir blocos é pela barra e por atalho. Não há menu de barra (`/`), por
decisão.

Aceite: o PDF exportado lista as fontes na ordem de citação e traz a atribuição
do WhatsMyName quando há resultados dele. Coberto por teste
(`renders_every_block_and_the_appendix` em `src-tauri/src/reports.rs` e
`src/repo/report-wmn.test.ts`).

## M9. Endurecimento e empacotamento

Feito. O SQLCipher foi adiado, sem marco ([`decisoes.md`](decisoes.md),
ADR-006).

- Backup e restauração de banco e cofre, com manifesto e SHA-256 de cada
  arquivo; as chaves nunca entram (`src-tauri/src/backup.rs`, em
  Configurações).
- Exportação de uma investigação numa pasta aberta: `investigacao.json`, os
  arquivos e `SHA256SUMS` (`src-tauri/src/export.rs`).
- Exportar uma evidência dá ao arquivo uma extensão que combina com o tipo
  dela. Uma extensão que não combina, ou que executa, ganha a certa no fim;
  um tipo desconhecido só sai como `.bin`
  ([`modelo-de-dados.md`](modelo-de-dados.md), seção 5.7). Página, desenho,
  XML, página salva e e-mail saem como `.txt`, pela mesma regra na evidência
  sozinha e na pasta da investigação. Exportado sozinho, o arquivo que a
  própria pessoa importou mantém o nome.
- No Windows, um arquivo exportado que veio de fora recebe a marca de origem
  (`Zone.Identifier`), inclusive a imagem de relatório que é o PNG de uma
  evidência de fora ([`decisoes.md`](decisoes.md), ADR-015).
- Os diálogos nativos de confirmação escrevem como `[U+202E]` os caracteres
  que ninguém veria, contam o texto como aparece e não partem esse marcador.
  Uma mensagem longa guarda o começo e o fim. As confirmações destrutivas
  citam o valor de fora com `quote` (`src/lib/confirm.ts`). O agente corta
  antes do diálogo pela mesma conta (`clip`). Um botão de confirmar que se
  chame "Cancelar" é recusado, porque o plugin contaria o Cancelar e o Esc
  como "sim".
- Comandos IPC restritos (`AppManifest::commands` em `src-tauri/build.rs` e
  `src-tauri/capabilities/default.json`), sem `core:default`. O webview tem só
  os comandos do app e abrir links `http` e `https`.
- Ícones em `src-tauri/icons/`.
- Instaladores do Windows em português: MSI (WiX, `pt-BR`) e NSIS
  (`PortugueseBR`), gerados por `pnpm tauri build`.

Limite: o banco, o cofre, os backups e as exportações ficam em texto puro
(ver [Riscos e limites](#riscos-e-limites)).

Aceite: restaurar um backup numa máquina limpa reproduz as investigações e as
evidências com os mesmos hashes. Teste
`a_clean_machine_gets_the_same_base_with_the_same_hashes`.

## Depois do MVP

- Correlação avançada: hashing perceptual de avatares, similaridade de nomes,
  sinais de escrita e de fuso.
- Mais integrações: ExifTool, captura web (screenshot, SingleFile, WARC),
  Maigret ou Sherlock como processos opcionais.
- Explorador global de grafo com Sigma e graphology.
- Multiagente e relatórios avançados.

## Riscos e limites

### Limites conhecidos

- **Banco e cofre sem criptografia.** O SQLCipher foi adiado, sem marco: no
  Windows o build pediria o Strawberry Perl ([`decisoes.md`](decisoes.md),
  ADR-006). Quem tem acesso à conta do usuário lê o banco e o cofre. Backups
  e exportações também saem em texto puro. Ligue o BitLocker (ou FileVault,
  ou LUKS).
- **SearXNG não existe.** A busca na web do agente usa Brave, Tavily ou Exa.
- **Nada externo foi chamado.** Nenhum provedor de LLM, API de busca ou página
  de verdade. Os testes usam falsos.
- **"Só provedor local" vale por investigação.** A opção vale para as sessões
  daquela investigação. O Rust confere pela investigação da sessão
  (`check_local_only`, `src-tauri/src/egress.rs`).
- **Canvas.** Faltam importar JSON, mover nós entre grupos, renomear grupo e
  texto, apagar anotação e o campo de investigação ao desenhar uma ligação.
  A fluidez com 300 nós não foi medida. A imagem exportada segue o tema da
  tela: no tema escuro, sai com fundo escuro.
- **Relatórios.** Sem prévia do PDF. Sem menu de barra, por decisão.
- **Lacunas de schema do agente.**
  - `agent_message.role` não tem `system`: o aviso do app fica como `user`, com
    o papel no JSON.
  - `agent_run.status` não tem recusa: uma recusa do modelo vira `failed`, e
    o passo guarda `stop_reason = 'refusal'`.
  - O id da chamada de ferramenta do provedor fica só no JSON da mensagem, sem
    coluna. O id da resposta do provedor não é guardado.
- **Não usado no app aberto.** Soltar arquivos e os diálogos nativos de
  salvar.
- **Um sinal basta para "provável".** Um só sinal médio a favor que o agente
  relatou com `propose_match` já dá 0,941 e permite pedir "provável". Quem
  decide a união é sempre uma pessoa, no diálogo nativo
  ([`agente.md`](agente.md)).
- **Marca de origem só no Windows, e sem garantia.** A marca
  (`Zone.Identifier`) é gravada só no Windows; no macOS e no Linux o app não
  grava o atributo de quarentena, e esse caminho não foi conferido. Num disco
  FAT ou exFAT, ou numa pasta de rede que não guarda a marca, o arquivo sai
  sem ela, e a pessoa não é avisada ([`decisoes.md`](decisoes.md), ADR-015).
- **Importação baixada perde a marca.** Um arquivo que a pessoa baixou pelo
  navegador e importou sai como dela e não recebe marca, mesmo que tivesse uma
  ao entrar.
- **Office e PDF dependem da marca.** Documentos do Office e PDFs mantêm a
  extensão. Sem a marca, o Modo de Exibição Protegido do Office não entra.
- **Relatório HTML com dois nomes.** Na pasta da investigação, um relatório
  HTML sai como `.txt`; salvo pelo próprio relatório, sai como `.html`.
- **Pedido de fato recusado só depois do "sim".** `request_fact` não confere
  a revisão. Numa afirmação ainda pendente ou rejeitada, o diálogo "Promover
  a fato" abre e, depois do "sim", o modelo recebe "Aceite a proposta antes
  de registrá-la como fato". Se o valor mudou depois do pedido, o diálogo
  mostra a afirmação de agora ao lado do antes e depois guardado no pedido, e
  a execução recusa com "O registro mudou depois do pedido. Nada foi feito."
  Nos dois casos nada é gravado ([`agente.md`](agente.md), seção 6).
- **Pedido de rede de um run retomado.** Uma linha de `agent_egress` que uma
  queda deixou sem resposta volta a dizer "aguardando resposta" quando o run
  é retomado ([`agente.md`](agente.md), seção 11).
- **Passos e minutos sem plural.** A mensagem de limite atingido
  (`src/agent/drive.ts`) escreve passos e minutos crus, como "1 passos" e
  "1 minutos", e passos sem separador de milhar. O painel também escreve
  "1 passos" (`budgetLimits` e `budgetParts` em
  `src/features/agent/format.ts`). Um teto de custo abaixo de US$ 0,00005
  aparece como "US$ 0,00".
- **Aviso de segurança numa dependência.** O `pnpm audit --prod` aponta
  GHSA-x3ff-w252-2g7j (moderado, sem versão corrigida) em
  `@stablelib/ed25519`, que chega pelo `@anthropic-ai/sdk` (via
  `standardwebhooks`). O código vai no pacote do agente, mas o app nunca
  verifica webhooks, então ele não roda.
- **Registro do agente sem retenção.** O app não apaga as linhas de
  `agent_egress` nem os corpos no cofre. Uma busca de nome de usuário pode
  somar centenas de linhas.

### Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| O webview declara o ator das escritas; um XSS teria acesso total ao banco | Alto | CSP restrita, React escapando texto, nunca renderizar HTML buscado; o modelo nunca escolhe o ator; rede só pelo Rust |
| Prompt injection em páginas e saídas de ferramentas | Alto | Conteúdo externo como dado marcado, taint do run, aprovação para ferramentas privilegiadas, nada vira fato sem o usuário |
| Dados da investigação vazarem para o provedor de LLM ou para buscas externas | Alto | Contexto mínimo sob demanda, prévia e registro do que sai, provedor local por investigação |
| Falsos positivos de nome de usuário tratados como identidade | Alto | Resultado é sempre `claim` pendente; nome igual não prova pessoa; evidência a favor e contra |
| Dataset do WhatsMyName arquivado fica desatualizado | Médio | Tratar como pista; mostrar a data do snapshot; outras fontes depois do MVP |
| Banco, cofre, backups e exportações em claro no disco | Médio | Criptografia de disco do sistema (BitLocker); SQLCipher adiado, sem marco |
| Coleta que fere termos de uso das fontes | Médio | Só dados públicos, sem contornar login, captcha ou bloqueio, sem rotação de IP ou user-agent |
| Editar uma migração já aplicada | Baixo | Não se edita: toda mudança de schema é um arquivo novo |
