# Relatórios

Especificação do M8. Estado em 2026-12-03: o núcleo existe (tabelas com
triggers, repositório, modelo do documento, validador, resolvedor, documento
inicial e exportação em Markdown, HTML e PDF) e as telas `/reports` e
`/reports/:id` também (lista, editor Tiptap, verificação, versões, finalizar e
exportar). A imagem do grafo entra direto do canvas (seção 5.1), e o agente
sugere blocos com `report_suggest` (seção 7). As telas ainda não foram
conferidas num navegador nem no app aberto.

Legenda: **Status: implementado** (existe e tem teste ou uso), **Status:
parcial** (existe só em parte) e **Status: planejado (Mx)** (ainda não existe).
"A verificar" marca o que não foi testado neste projeto.

## Resumo

- Modelo fixo com dez seções obrigatórias, mais capa, escopo e apêndice de
  fontes.
- Linguagem do ICD 203: termos fixos de probabilidade e, em frase separada,
  confiança alta, moderada ou baixa.
- Editor Tiptap v3, só com pacotes MIT. Nós próprios para citação, cartão de
  entidade, linha do tempo, imagem do grafo, tabela de evidências e
  julgamento-chave.
- O documento é JSON versionado (`schemaVersion`) guardado em `report.doc`.
- Toda afirmação cita evidência que existe. Citação quebrada, retratada ou
  excluída bloqueia a exportação. O agente só insere IDs que existem, e só
  como sugestão que o usuário aceita.
- Finalizar congela uma versão com hash, por decisão humana. Reabrir cria um
  novo rascunho; as versões ficam.
- Exportação em Markdown, HTML e PDF, a partir de uma única representação
  resolvida. PDF pelo Typst embutido no Rust. O PDF do WebView2 fica como
  extra opcional no Windows, depois.
- Quando o relatório usa resultados do WhatsMyName, a atribuição CC BY-SA 4.0
  entra sozinha e não pode ser removida.

## 1. O que já existe

| Peça | Onde | Status |
|---|---|---|
| `report`, `report_version`, `report_citation`, `report_export` e os triggers | `0001_init.sql`, `0006_reports.sql` (seção 11) | implementado |
| Repositório: criar, listar, ler, salvar, versões, finalizar, reabrir, excluir e restaurar, exportações | `src/repo/reports.ts` | implementado |
| Modelo do documento, `ReportIR`, Markdown e HTML | `src/domain/report/` | implementado |
| Validador, resolvedor e documento inicial | `src/repo/report-validate.ts`, `report-resolve.ts`, `report-initial.ts` | implementado |
| PDF e diálogo de salvar | `src-tauri/src/reports.rs`, `src-tauri/resources/report/report.typ` | implementado |
| Exportar com registro | `exportReport` em `src/features/reports/export.ts` | implementado; chamado pelo menu Exportar |
| Rotas `/reports` e `/reports/:id` | `src/app/router.tsx`; `src/features/reports/ReportsPage.tsx` e `ReportPage.tsx` | implementado |
| Leituras do editor: afirmações a citar, imagens, cartões | `src/repo/report-editor.ts` | implementado |
| Evidência com `sha256`, `url`, `final_url`, `collected_at`, `published_at`, `collector`, `tool`, `derived_from` | tabela `evidence`; `src/repo/evidence.ts` | implementado |
| Citações (`citation`: `evidence_id` com `ON DELETE RESTRICT`, `stance`, `locator`, `quote`) | `cite`, `citationsFor`, `citationsOfEvidence` em `src/repo/evidence.ts` | implementado |
| Cofre endereçado por SHA-256, com checagem de integridade na leitura | `src-tauri/src/vault.rs`; comandos `vault_put_text`, `vault_put_bytes`, `vault_read`, `vault_export` | implementado |
| Imagem do canvas no relatório | `insertGraphImage` em `src/repo/reports.ts`; `src/domain/report/insert.ts`; `ReportDialog.tsx` em `src/features/canvas/` | implementado (seção 5.1) |
| Rótulos de status e de Admiralty | `STATUS_LABEL`, `RELIABILITY_LABEL`, `CREDIBILITY_LABEL` em `src/domain/model.ts` | implementado |
| Rótulos de origem e de revisão | `ORIGIN_LABEL` e `REVIEW_LABEL` em `src/domain/model.ts`; o texto do relatório usa `ORIGIN_TEXT` e `REVIEW_TEXT` (`src/repo/report-resolve.ts`) | implementado |
| Abrir link no navegador do sistema | `openLink` e `openableUrl` em `src/lib/open-link.ts`, os mesmos do painel do agente | implementado |
| Relações entre um conjunto de entidades | `relationsAmong` em `src/repo/statements.ts` | implementado; inclui rejeitadas e não filtra investigação (ver [canvas.md](canvas.md), seção 15) |
| Typst | `typst`, `typst-layout` e `typst-pdf` 0.15.1; `typst-as-lib` 0.18.0 | implementado |
| Tiptap | `@tiptap/core`, `pm`, `react`, `starter-kit` e `extension-unique-id` 3.35.1 | implementado |
| Resultados do WhatsMyName | [ferramentas-osint.md](ferramentas-osint.md), seção 3 | implementado |
| Ferramentas do agente `report_read` e `report_suggest`, tarefa "Sugerir no relatório" | `src/agent/tools/report.ts`, `src/agent/tasks.ts` | implementado (seção 7) |

## 2. Estrutura do relatório

Status: implementado (M8). `buildInitialDoc` (`src/repo/report-initial.ts`)
monta o documento de uma investigação com capa, escopo e as dez seções,
preenchidas com o que a base tem; seção sem conteúdo recebe "Nada a relatar.".
O sumário executivo nasce só com a frase de escopo, porque julgamento-chave é
do autor. A seção 7 (grafo) nasce com "Nada a relatar.", porque a imagem
depende do canvas na tela; a primeira imagem do canvas toma o lugar dessa frase
(seção 5.1). O editor não deixa apagar, repetir nem mudar a ordem de uma seção.

**Decisão.** Modelo fixo. As dez seções do escopo existem sempre, na ordem
abaixo, e não podem ser apagadas. Uma seção sem conteúdo mostra "Nada a
relatar" escrito pelo usuário, nunca some.

| # | Seção | Conteúdo | De onde vem |
|---|---|---|---|
| 1 | Sumário executivo | 2 a 5 julgamentos-chave (`keyJudgment`) e o escopo em uma frase | autor; o agente pode sugerir |
| 2 | Perfil | `entityCard` de cada alvo, com os atributos aceitos e o status de cada um | `investigation_entity.role = 'subject'`; `listAttributes` |
| 3 | Identidades | contas, apelidos e e-mails ligados ao alvo, com o nível de cada ligação e as evidências a favor e contra | `match_judgement` (`tier`), `match_signal` (`direction` `for` e `against`), relações `owns_account` e `uses_email` |
| 4 | Redes | pessoas e organizações ligadas, em texto e tabela | `relation`, filtrando rejeitadas e retratadas |
| 5 | Interesses | interesses e atividades | atributos como `interest` e `bio` |
| 6 | Linha do tempo | eventos em ordem | nó `timeline` |
| 7 | Grafo | imagem do canvas com legenda | nó `graphImage` |
| 8 | Evidências principais | as evidências que sustentam os julgamentos | nó `evidenceTable` |
| 9 | Inconsistências | o que se contradiz | citações com `stance = 'contradicts'`, valores diferentes para a mesma propriedade, sinais `against`, hipóteses refutadas |
| 10 | Pontos não confirmados | alegações sem corroboração, hipóteses abertas, itens ainda pendentes de revisão, achados do WhatsMyName sem outra fonte | `status` `claim` e `hypothesis`, `review_state = 'pending'`, `hypothesis_state = 'open'` |

Regras de identidade, que valem para a seção 3 e para o agente:

- Username idêntico nunca prova que é a mesma pessoa. É no máximo um sinal
  `same_username` ("mesmo nome de usuário") a favor.
- A seção mostra evidências a favor e contra lado a lado.
- O nível vem de `match_judgement.tier`: verificado, provável ou possível
  ([modelo-de-dados.md](modelo-de-dados.md), seção 10).
- Só uma pessoa consolida identidades, e a consolidação é reversível. O
  relatório mostra o estado atual, não decide nada.

Como o documento inicial nomeia:

- Uma conta sai com a plataforma, como nas telas (`entityName` em
  `src/domain/model.ts`): "@ana (GitHub)", porque duas contas muitas vezes
  têm o mesmo nome de usuário. Rótulo que já cita a plataforma, ou plataforma
  `other`, fica como está; pessoas e contas sem plataforma saem pelo rótulo.
  O mesmo nome vale fora do documento inicial: no texto das afirmações
  (apêndice de fontes, linha do tempo, citações no editor), nos eventos da
  linha do tempo e no aviso do WhatsMyName no validador.
- O título do cartão de entidade diz o nome e, num só parêntese, o tipo e,
  se a entidade não está aceita, o estado de revisão: "Ana (pessoa)", "Ana
  (pessoa, pendente de revisão)". Numa conta, a plataforma entra no mesmo
  parêntese, logo depois do tipo: "@ana (conta, GitHub)", nunca "@ana
  (GitHub) (conta)". A regra de quando a plataforma aparece é a de
  `entityName`. No editor, o formulário do cartão mostra a conta já escolhida
  com a plataforma ao lado, ao abrir e depois de trocar. Aberto antes de o
  texto ser lido de novo, como logo depois de inserir o cartão, o formulário
  mostra a conta assim que a leitura chega.
- Cada sinal de uma comparação de identidade sai com o nome que a Revisão
  mostra (`signalName` em `src/domain/signals.ts`, a mesma lista de nomes),
  com a inicial minúscula no meio da frase; sigla fica como está: "A favor,
  mesmo nome de usuário.", "Contra, IDs de plataforma diferentes.". Tipo sem
  nome na lista sai como está, sem os sublinhados ("other city"). O sinal
  registrado por uma pessoa, guardado como `manual`, sai como "registrado à
  mão" ("A favor, registrado à mão: …").
- Se uma máquina relatou o sinal, o nome diz quem relatou, como na Revisão:
  "relatado pelo agente" ou "relatado por uma ferramenta". Um tipo que só a
  comparação produz, como `same_username` ou `location_conflict`, é guardado
  como `manual` quando alguém o relata (`signalFrom` em
  `src/repo/matches.ts`), e o sinal `manual` diz só quem relatou ("A favor,
  relatado pelo agente: …"). O agente só manda `same_username` ou um sinal
  sem tipo, então todo sinal dele sai assim hoje.
  Um tipo fora dessa lista levaria o nome antes ("Contra, other city,
  relatado por uma ferramenta: …"), mas nenhuma máquina relata um hoje.
  Quem relatou vem do `audit_log` do julgamento, não do sinal, e é lido por
  `signalReporters` em `src/repo/matches.ts`, o mesmo leitor da Revisão.
  Sinal que o motor grava ao decidir não tem quem relatou e sai só pelo nome.

Partes extras, sugeridas pela pesquisa ([pesquisa/reports-editor.md](pesquisa/reports-editor.md)):

| Parte | Conteúdo | Status |
|---|---|---|
| Capa | título, id do relatório, versão, data, rótulo de autoria, marcação TLP; o texto escrito na seção sai logo abaixo, e o editor diz isso numa dica | implementado (gerada no `ReportIR`) |
| Escopo e método | `investigation.purpose`, ferramentas usadas, limites legais e éticos | implementado no documento inicial |
| Apêndice de fontes | seção 9.5 | implementado |
| Atribuições | WhatsMyName (seção 10); outras licenças de dados não existem ainda | implementado |
| Avaliação das fontes, hipóteses alternativas, glossário, registro de ferramentas, cadeia de custódia completa | | pós-MVP |

O rótulo de autoria é texto livre definido pelo usuário. O app não preenche
nome nem e-mail sozinho.

Cada afirmação no texto mostra o status epistêmico pela mesma forma da
interface ([interface.md](interface.md), seção 3.8): Fato, Alegação,
Inferência ou Hipótese.

## 3. Linguagem e confiança

Status: parcial (M8). Os termos, as faixas e a frase de confiança saem nos três
formatos, e o documento inicial escreve cada status com a fórmula dele. No
editor, probabilidade e confiança são escolhidas em listas. A sugestão de faixa
a partir de `confidence` não foi feita: o autor sempre escolhe.

**Decisão.** Julgamentos usam os sete termos de probabilidade do ICD 203
(assinado em 2015-01-02, alterado em 2022-01-21, segundo a pesquisa). A
confiança vai em frase separada. Os termos em português são tradução nossa.

| ICD 203 | Termo no relatório | Faixa |
|---|---|---|
| almost no chance / remote | quase nenhuma chance | 01 a 05% |
| very unlikely / highly improbable | muito improvável | 05 a 20% |
| unlikely / improbable | improvável | 20 a 45% |
| roughly even chance / roughly even odds | chances praticamente iguais | 45 a 55% |
| likely / probable | provável | 55 a 80% |
| very likely / highly probable | muito provável | 80 a 95% |
| almost certain / nearly certain | quase certo | 95 a 99% |

Regras:

- No `keyJudgment` a probabilidade é escolhida numa lista, não digitada. O
  texto mostra o termo e a faixa: "Avaliamos como provável (55 a 80%) que...".
- A confiança (alta, moderada ou baixa) vai numa linha própria, com a base:
  "Confiança: moderada. Base: [E-2], [E-5]." O ICD 203 pede que as duas não
  apareçam na mesma frase. A escala de três níveis é a prática usual e a que
  adotamos.
- Desvio da pesquisa: o exemplo dela põe as duas na mesma linha
  ("Likely (55–80%) · Moderate confidence"). Aqui ficam separadas.
- `confidence` (0 a 100) em atributos e relações serve para ordenar e filtrar
  ([modelo-de-dados.md](modelo-de-dados.md), seção 2). O editor pode sugerir a
  faixa do ICD a partir dele, mas o autor confirma. A confiança analítica nunca
  é derivada do número.
- Status para texto: `fact` vira afirmação direta; `claim`, "segundo [fonte]";
  `inference`, "inferimos que"; `hypothesis` só aparece em "Pontos não
  confirmados" ou como hipótese explícita. Para que cada um desses começos
  leia bem, um atributo vira uma oração com verbo, escrita por propriedade
  (`ATTRIBUTE_CLAUSE` em `src/repo/report-initial.ts`): "Inferimos que Ana se
  interessa por "Fotografia"", "Segundo exemplo.org, a localização de Ana é
  "Recife"". O artigo concorda com a propriedade, nunca com a pessoa. Uma
  propriedade sem frase própria vira "o atributo [nome] de [entidade] é [valor]".

**Admiralty.** No apêndice de fontes, cada fonte leva a confiabilidade
(`source.reliability`, A a F) e cada afirmação citada, a credibilidade
(`credibility`, 1 a 6), com os rótulos de `src/domain/model.ts`. O código foi
conferido só em fontes secundárias; STANAG 2511 e AJP-2.1 não foram lidos.

**Palavras que colidem.** "Provável" aparece em três lugares: o termo do ICD
(55 a 80%), o nível de identidade `probable` e a credibilidade 2
("Provavelmente verdadeira"). No relatório:

- nível de identidade sempre com a palavra "nível": "nível: provável";
- credibilidade sempre como código: "credibilidade 2";
- termo do ICD sempre com a faixa.

## 4. Editor

Status: implementado (`src/features/reports/editor/`), com os desvios abaixo.
Os testes cobrem a ida e volta entre documento e editor, colar, mover blocos,
sugestões e salvamento. Nenhuma conferência em navegador foi feita.

**Decisão.** Tiptap v3 (a pesquisa registra 3.35.1, de 2026-11-27), só com
pacotes MIT. Os nós do relatório são nossos.

| Item | Licença ou estado, segundo a pesquisa | Uso |
|---|---|---|
| Núcleo, StarterKit, `@tiptap/react` | MIT | sim |
| UniqueID | MIT | sim: ids estáveis para âncoras e sugestões |
| TableOfContents, DragHandle | MIT | não, desvio: o sumário é nosso (as seções são fixas) e o DragHandle pede os pacotes de colaboração (Yjs) |
| Details, Emoji, FileHandler, InvisibleCharacters, Mathematics | MIT | não no M8 |
| `@tiptap/static-renderer` | MIT | não: o HTML sai do nosso serializador (seção 9.2) |
| `@tiptap/suggestion` | MIT | não: sem menu de barra; inserir é pela barra e por atalho |
| `@tiptap/markdown` | MIT, mas Beta | não: o Markdown sai do nosso serializador (seção 9.1) |
| Pages | pago e Beta; sem impressão pelo navegador | não |
| Conversion, Comments, Collaboration, AI Toolkit | pagos | não |

Ressalvas:

- Nada da nuvem da Tiptap. Nenhuma chave, nenhuma chamada de rede.
- Os cinco pacotes pedidos foram conferidos no `package.json` instalado: todos
  MIT. Proposta: um script que falha o build se aparecer pacote `@tiptap` sem
  MIT (planejado).
- Colar: só passa o que o schema conhece. Não existe nó de HTML cru. Links só
  com `http` ou `https`, sempre com o domínio completo visível, abertos com
  Ctrl e clique pelo `tauri-plugin-opener`. Um link recusado fica como texto.
  Imagens coladas são descartadas: o schema não tem nó de imagem por URL (a CSP,
  `img-src 'self' data: blob:`, já bloquearia). Texto colado nunca traz seção
  nem sugestão.
- O corretor ortográfico fica desligado no texto, para o conteúdo não ir a
  serviço externo do sistema ou do webview.
- Texto vindo de evidência (`content_text`, `quote`) entra como texto simples.
- React 19 em StrictMode: montado em jsdom sem erros no console. Peso: a página
  do relatório é um arquivo à parte, carregado só ao abrir, de 505 kB (162 kB
  comprimido).
- Atalhos: dentro do texto, Ctrl+B, Ctrl+I e Ctrl+K são negrito, itálico e link,
  porque o shell os ignora em `contentEditable` ([interface.md](interface.md),
  seção 2.5). Ctrl+Shift+E cita, Ctrl+Enter edita o nó selecionado e Alt com
  seta move o bloco.
- Inserir e editar um nó abre um formulário. A citação escolhe uma evidência da
  investigação e, se houver, a afirmação da base que ela sustenta, com o status
  e "aguardando revisão". No texto aparecem o número e a forma do status; o
  título da evidência e o texto da afirmação ficam na dica do mouse. Confiança e
  origem da afirmação não aparecem no texto.
- Reordenar é por Alt com seta, pelos botões da barra ou, nos nós próprios,
  arrastando pela faixa do topo.
- O texto é salvo sozinho 600 ms depois da última tecla, ao sair da janela e ao
  sair da página. O cabeçalho diz o estado (salvo, não salvo, salvando). Se o
  relatório mudou em outro lugar, o app pergunta: recarregar ou manter o da tela.
- A UI em volta (barra, seletor de evidência, painel de validação) usa os
  componentes de `src/components/ui`. Uma leitura que falha, na lista, no
  relatório, nas versões, na verificação ou num formulário, mostra `ReadError`:
  "Nada foi alterado." e a mensagem do erro.

## 5. Modelo do documento

Status: implementado em `src/domain/report/doc.ts` (tipos, schemas zod e
`parseReportDoc`, com limite de 20 níveis) e no schema do editor
(`src/features/reports/editor/nodes.ts`). A imagem do grafo entra de dois
jeitos: pelo canvas (seção 5.1) ou, no editor, com um PNG que já está entre as
evidências da investigação; neste caso a investigação precisa ter um canvas
para o nó apontar.

**Decisão.** JSON do Tiptap (ProseMirror) dentro de um envelope versionado,
guardado em `report.doc` e validado com zod na leitura e antes de gravar.

```ts
export interface ReportDoc {
  schemaVersion: 1;
  meta: {
    title: string;
    investigationId: string;
    authorLabel?: string; // texto livre do usuário
    tlp?: "TLP:CLEAR" | "TLP:GREEN" | "TLP:AMBER" | "TLP:AMBER+STRICT" | "TLP:RED";
  };
  content: { type: "doc"; content: SectionNode[] }; // tipos nossos, no formato do Tiptap
}

type StatementRef = { table: "attribute" | "relation" | "note"; id: string };

/** Atributos dos nós próprios. */
export interface ReportNodes {
  section: { key: SectionKey }; // as dez seções e as extras; não pode ser removido
  citation: {                   // inline, atômico
    evidenceId: string;
    statement?: StatementRef;   // a afirmação da base que este trecho reproduz
    citationId?: string;        // citation.id, quando a ligação já existe na base
    locator?: string;           // página, seletor, tempo
    evidenceSha256: string | null; // copiado na inserção
  };
  entityCard: { entityId: string; fields: string[] }; // props de attribute
  timeline: { items: { table: "attribute" | "relation" | "evidence" | "entity"; id: string }[] };
  graphImage: {
    canvasId: string;
    viewport: { x: number; y: number; zoom: number };
    assetSha256: string;        // PNG no cofre
    caption: string;
  };
  evidenceTable: {
    evidenceIds: string[];
    columns: ("ref" | "title" | "url" | "kind" | "collected_at" | "source" | "reliability" | "sha256")[];
  };
  keyJudgment: {                // bloco com texto; o texto também cita
    likelihood:
      | "almost_no_chance" | "very_unlikely" | "unlikely" | "roughly_even"
      | "likely" | "very_likely" | "almost_certain";
    confidence: "high" | "moderate" | "low";
    basis: string[];            // evidence ids, pelo menos um
  };
  suggestion: { runId: string; createdAt: string; tainted: boolean }; // envolve blocos
}

type SectionKey =
  | "summary" | "profile" | "identities" | "networks" | "interests"
  | "timeline" | "graph" | "evidence" | "inconsistencies" | "unconfirmed"
  | "cover" | "scope";
```

Regras:

- Os nós guardam só referências. Valores (nome, URL, data) são lidos da base
  na hora de mostrar e de exportar. Um rascunho acompanha a base; uma versão
  final, não (seção 8).
- `graphImage` usa PNG gerado do canvas com `html-to-image` fixado em 1.11.11
  ([decisoes.md](decisoes.md), ADR-010), guardado no cofre. A imagem é
  capturada quando o usuário insere o nó, não na exportação (seção 5.1).
  Atualizar a imagem de um nó já inserido é planejado; hoje se insere outra e
  se apaga a antiga.
- `section` não pode ser removido: um plugin do ProseMirror recusa transações
  que apagam, repetem ou trocam a ordem de uma seção. O schema também recusa
  seção repetida ou fora de ordem, e o validador bloqueia quando falta uma das
  dez.
- Os blocos padrão aceitos são parágrafo, título, listas, citação em bloco,
  código e linha horizontal. Um atributo desconhecido é descartado; um nó
  desconhecido é recusado.
- Mudou o schema: `schemaVersion` sobe e uma função de migração em TS
  converte na leitura. Versões finais nunca são migradas no lugar; os
  migradores ficam no código enquanto houver versão antiga.
- Hash: SHA-256 do JSON canônico (chaves ordenadas, sem espaço), com ordenação
  simples (`src/domain/report/canonical.ts`), não JCS (RFC 8785).
- A marcação TLP segue o TLP 2.0 do FIRST; os rótulos não foram conferidos na
  fonte.
- Link: só `http` e `https`, até 8000 caracteres já normalizado. Um endereço
  maior, vindo da base, sai como texto. Abrir um link usa `openableUrl`
  (`src/lib/open-link.ts`), que também recusa usuário ou senha antes do
  domínio, como no painel do agente. O relatório aceita esse link; o clique
  nele não abre nada e avisa por quê.

### 5.1 Imagem do canvas

Status: implementado, com testes das partes puras e do repositório
(`src/domain/report/insert.test.ts`, `src/repo/reports.test.ts`,
`src/features/reports/editor/draft.test.ts` e `editing.test.ts`,
`src/features/canvas/export-image.test.ts`) e do comando no Rust
(`src-tauri/src/commands.rs`). Não testado no app aberto: nenhuma imagem foi
gerada pelo webview.

- No canvas, o botão Exportar abre um menu com "Exportar arquivo…" e "Inserir
  em relatório…". O segundo lista os rascunhos não excluídos da mesma
  investigação; o usuário escolhe um (se houver só um, ele já vem escolhido) e
  a legenda, que começa com o nome do canvas. Rascunhos de título igual (todo
  relatório novo começa como "Relatório: <investigação>") mostram também
  quando mudaram pela última vez. Sem rascunho, o diálogo diz como conseguir
  um ("Novo relatório", ou "Nova revisão" de um relatório final) e oferece "Ir
  para Relatórios". Se o usuário fecha o diálogo antes de a imagem entrar, um
  erro chega como aviso (toast), em vez de sumir com o diálogo.
- A imagem sai da vista Canvas pela mesma rotina da exportação
  ([canvas.md](canvas.md), seção 9), sem seleção. O lado maior vai até
  1.600 px (o PNG tem o dobro de pixels, até 10,24 megapixels), para que um PDF
  com várias imagens fique dentro dos limites da exportação (20 MB por imagem,
  100 megapixels no total).
- Os bytes vão ao cofre pelo comando `vault_put_bytes`: corpo cru do IPC, nada
  em base64, até 20 MB; corpo vazio ou que não veio em bytes é recusado. O
  webview recebe só o SHA-256 e o tamanho, nunca um caminho.
- `insertGraphImage(ctx, reportId, imagem)` lê o rascunho, põe o nó no fim da
  seção Grafo e grava com `saveDraft`, com o ator da tela e o `updated_at`
  lido. Se o editor salvou no meio, relê e tenta mais uma vez. Relatório final
  ou excluído recusa.
- Uma seção que só diz "Nada a relatar." (ou está vazia) perde essa frase
  quando a imagem entra (`appendBlock` e `saysNothing` em
  `src/domain/report/insert.ts`). Texto do usuário fica, e a imagem vai depois
  dele. Uma linha com citação também fica, mesmo que o texto dela seja só
  "Nada a relatar.".
- `canvasId` é o canvas aberto. `viewport` é a transformação que levou o
  canvas à imagem (`getViewportForBounds`), não a vista da tela. Ela está em
  pixels CSS: com metade da largura e da altura do PNG (que tem o dobro de
  pixels), diz que parte do canvas a imagem mostra.
- Com o editor aberto, a imagem entra como transação do editor, fora do
  desfazer, como a sugestão do agente (`addedBlocks` em `src/repo/reports.ts`,
  `appendBlocks` no editor). Trocar "Nada a relatar." pela imagem só é aceito
  como acréscimo quando a seção não tinha mais nada. `addedSuggestions`, que
  confere a escrita da máquina, continua recusando `graphImage`.

**Decisão.** A imagem do canvas não vira evidência e não ganha linha própria
em tabela nenhuma: nem `evidence`, nem uma tabela de imagens do canvas. Ela
não é material coletado de uma fonte, e sim um desenho do que o analista
montou. Como evidência, entraria na lista de evidências, na tabela e no
apêndice de fontes, e poderia ser citada como se provasse algo. Uma tabela
nova pediria migração. O nó guarda `canvasId`, `viewport` e o SHA-256 do PNG
no cofre, e o validador segue sem conferir o PNG (seção 6). Custos:

- O PNG só é achado pelo documento do relatório, pelos `assetSha256` de
  `report.doc` e `report_version.doc` (lidos com `json_tree`). O backup
  (`src-tauri/src/backup.rs`) sempre copiou o cofre inteiro, imagens
  incluídas, e o manifesto agora lista em `missing` uma imagem que o banco
  cita e o cofre perdeu. A restauração não exige as imagens no manifesto:
  backups anteriores não as listavam, e uma imagem não vale recusar a base
  inteira. Restaurado o backup em outro computador, o relatório exporta com a
  imagem, desde que o PNG estivesse no cofre quando o backup foi feito.
- A exportação da investigação (`src-tauri/src/export.rs`) copia as imagens
  dos relatórios não excluídos do caso e das versões deles como
  `arquivos/<sha256>.png`, e lista em `missing` de `investigacao.json` uma
  que o cofre perdeu. Relatórios de outras investigações e excluídos ficam
  fora. No Windows, uma imagem recebe a marca de origem quando os mesmos bytes
  são de uma evidência que veio de fora, como um PNG capturado e escolhido no
  editor. Vale mesmo se essa evidência foi removida ou é de outro caso. A
  imagem tirada do canvas não tem evidência e sai sem marca. Os relatórios
  exportados que a pasta leva seguem a mesma regra
  ([decisoes.md](decisoes.md), ADR-015).
- Se a gravação falhar depois de guardar o PNG, o arquivo fica no cofre sem
  referência. O cofre não apaga arquivos soltos.
- A imagem sai com as cores do tema da tela (`render` em
  `src/features/canvas/export-image.ts` copia o DOM como está). No tema
  escuro, entra no relatório um PNG de fundo escuro, e o PDF é claro. Para uma
  imagem clara, troque o tema antes de inserir (planejado: gerar sempre no
  tema claro).

## 6. Regra de citação

Status: implementado. O validador (`validateReport`) devolve o lugar de cada
problema e bloqueia finalizar e exportar. O editor contorna o trecho (linha
cheia bloqueia, tracejada avisa) e lista tudo no painel Verificação; clicar
leva ao lugar.

**Decisão.** Toda afirmação cita evidência que existe na base. O validador
roda ao salvar (mostra avisos no texto) e bloqueia finalizar e exportar.
Salvar um rascunho com problema é permitido.

Bloqueia:

| Caso | Como detecta |
|---|---|
| Evidência não existe | `getEvidence` devolve nulo |
| Evidência excluída | `evidence.deleted_at` preenchido. Evidência não tem retratação; excluir é o equivalente |
| Afirmação citada foi retratada | `retracted_at` preenchido em `attribute` ou `relation` |
| Afirmação citada não existe mais | id que não está na base, ou nota excluída (acrescentado na implementação: é a "citação quebrada" de [interface.md](interface.md), seção 3.8) |
| Afirmação citada foi rejeitada | `review_state = 'rejected'` |
| Hash diferente | `evidenceSha256` do nó diferente de `evidence.sha256`, com os dois preenchidos. O trigger `evidence_hash_immutable` torna isso improvável; checamos assim mesmo |
| `keyJudgment` sem base | `basis` vazio, ou um id de `basis` cai num dos casos acima |
| Sugestão não resolvida | ainda existe nó `suggestion` |
| Seção obrigatória ausente | falta um `section` das dez |

Avisa, sem bloquear:

| Caso | Motivo |
|---|---|
| Evidência sem `sha256` | não dá para provar integridade; o nó passa a guardar o hash quando ele aparecer |
| Afirmação citada ainda `pending` | ninguém revisou |
| Evidência fora de `investigation_evidence` | pode ser de outra investigação |
| Evidência não ligada à afirmação na base | o nó tem `statement`, mas `citation` não liga aquela evidência àquela afirmação |
| Parágrafo sem citação nas seções 2 a 6, 9 e 10 | afirmação sem fonte |
| Entidade de um cartão ou da linha do tempo não existe mais | o item não aparece |
| Conta em "Identidades" que só o WhatsMyName aponta | seção 10 |

Numeração e notas:

- Cada evidência recebe `[E-n]` pela ordem da primeira citação no documento.
- Na primeira citação, nota de rodapé com título, fonte e data de coleta. Nas
  seguintes, só `[E-n]`.
- O apêndice de fontes segue a mesma ordem. É o aceite do roadmap: "o PDF
  exportado lista as fontes na ordem de citação".

**Onde roda.** O validador e o resolvedor são TypeScript e leem a base pelos
repositórios. O validador não confere se o PNG de um `graphImage` está no
cofre; se faltar, a exportação falha com erro. A pesquisa propõe resolver no
Rust, na exportação. Aqui a regra
de dados mora nos repositórios ([decisoes.md](decisoes.md), ADR-002), então o
Rust recebe a representação já resolvida e só renderiza.

**Onde a evidência é usada.** A tabela `report_citation` (seção 11) liga
relatório, versão e evidência. Ela responde "em que relatórios esta evidência
aparece" no inspector e, com `ON DELETE RESTRICT`, impede excluir de vez uma
evidência citada por uma versão final.

## 7. Rascunho do agente

Status: implementado (M8 e M7), com testes em
`src/agent/report-tools.test.ts`; ainda não conferido no app com um modelo
real. O repositório confere a escrita da máquina (`saveDraft` com ator de
agente): só aceita acrescentar `suggestion` do próprio run, sem `graphImage`,
com ids que existem e evidência da investigação. O editor mostra a sugestão,
aceita ou rejeita (o bloco inteiro) e recebe as que chegam com ele aberto.

O agente escreve pela tarefa "Sugerir no relatório" (`suggest_report`,
`src/agent/tasks.ts`). Ao abrir a sessão, a pessoa escolhe um rascunho da
investigação aberta (o alvo da sessão); um relatório final não aparece. As
ferramentas ficam em `src/agent/tools/report.ts`:

- `report_read`, classe R0: lê o rascunho da sessão, seção por seção, com o
  texto aceito, as evidências e entidades citadas e quantas sugestões esperam
  a pessoa. O texto de cada seção é cortado em 3000 caracteres.
- `report_suggest`, classe W1: acrescenta um bloco `suggestion` a uma seção.
  Confere cada `evidenceId`, `entityId` e afirmação (atributo ou relação)
  contra a investigação, e o primeiro que não existe ou é de fora encerra a
  chamada com erro ao modelo. Nunca grava `graphImage` e nunca sugere na capa.
  Se a pessoa salvou no meio, relê o rascunho e tenta de novo uma vez; se ela
  salvou de novo, desiste.
- Um rascunho finalizado ou excluído no meio da sessão encerra as duas
  ferramentas com erro ao modelo.

- O agente nunca edita o texto do usuário. Ele insere blocos `suggestion` numa
  seção, com conteúdo montado de JSON validado por zod: parágrafos, listas,
  `citation`, `keyJudgment`, `entityCard`, `timeline` e `evidenceTable`. Sem
  HTML e sem `graphImage` (a imagem depende do canvas na tela).
- Só IDs que existem. A ferramenta confere cada `evidenceId`, `entityId` e
  `statement` antes de gravar. Um ID que não existe, ou de evidência fora da
  investigação, faz a ferramenta devolver erro ao modelo.
- O usuário aceita (o bloco perde o envelope), rejeita (o bloco some) ou edita
  e aceita. Aceitar é ação da interface, com ator `user`.
- O bloco mostra o run de origem e a marca de taint quando o run leu conteúdo
  externo. O texto do agente é texto, nunca instrução para o app.
- O repositório confere a escrita da máquina: o documento novo tem de ser o
  antigo mais nós `suggestion`. Qualquer outra diferença é recusada.
- Concorrência: a gravação do agente compara `report.updated_at`. Se o usuário
  salvou no meio, a ferramenta relê e tenta de novo, uma vez. Com o editor
  aberto, a sugestão entra como transação do editor.
- O agente não finaliza, não exporta e não reabre.
- Mandar dados da base ao provedor para rascunhar segue a minimização de
  [agente.md](agente.md), seção 9. Uma investigação com provedor local
  obrigatório também vale aqui.

## 8. Finalização e congelamento

Status: implementado em `src/repo/reports.ts` (`finalizeReport`,
`reopenReport`, `exportIr`), com testes, e na tela (Finalizar, Nova revisão,
Versões). Um relatório final mostra o instantâneo da última versão, sem editor.
Ler uma versão confere o SHA-256 dela. Salvar e finalizar recebem o
`updated_at` lido; se o relatório mudou no meio, nada é gravado. Depois de
finalizar, as linhas de `report_citation` do rascunho ficam.

**Finalizar** é decisão humana:

1. O repositório recusa ator de máquina.
2. O validador roda; qualquer bloqueio para tudo.
3. O resolvedor monta o instantâneo: o documento mais todos os valores que ele
   mostra (textos, URLs, datas, atributos dos cartões, linhas das tabelas,
   hashes das imagens).
4. Grava `report_version` com `version` = maior + 1, `doc` = `{ schemaVersion,
   doc, resolved }` e `sha256` do JSON canônico.
5. Grava as linhas de `report_citation` daquela versão.
6. `report.status = 'final'`.

O instantâneo existe para que reexportar uma versão final dê o mesmo
conteúdo, mesmo que a base mude depois. Reexportar uma versão final não
bloqueia por evidência excluída depois da finalização; o apêndice ganha a nota
"excluída em [data], depois da finalização".

**Reabrir** ("Nova revisão") volta `report.status` para `draft` com o
documento da última versão. As versões anteriores ficam. A próxima
finalização gera `version` + 1.

**Exportar rascunho** é permitido, com "RASCUNHO" em cada página e no nome do
arquivo. Os bloqueios da seção 6 valem igual ([interface.md](interface.md),
seção 3.8: "Uma citação quebrada ou retratada bloqueia a exportação").

Proteções no banco (seção 11):

- `report_version` não aceita `UPDATE`.
- `report.doc` não muda enquanto `status = 'final'`.
- Ator de máquina não muda `report.status`. Como nos triggers de fato, isso
  confia em `updated_by`, que o nosso TypeScript preenche.

Excluir um relatório é reversível: só uma pessoa exclui ou restaura
(`deleteReport`, `restoreReport`), e as versões, citações e exportações ficam. O
schema ainda tem `ON DELETE CASCADE`, mas o app não apaga a linha. Se o
`authorize_bridge` também deve negar `DELETE` direto em `report_version`,
depende de como o authorizer do SQLite trata exclusões em cascata: a verificar.

## 9. Exportação

Status: implementado. Os serializadores e o PDF têm testes, e o menu Exportar os
chama; com bloqueio, o menu diz o motivo e leva ao primeiro problema. O diálogo
de salvar ainda não foi exercitado no app aberto. Na prévia do navegador os
comandos nativos não existem e a exportação falha com aviso.

```
report.doc ─ validador ─ resolvedor (TS) ─ ReportIR
                                            ├─ Markdown (TS)
                                            ├─ HTML (TS)
                                            └─ report.json ─ report_export_pdf (Rust, Typst) ─ PDF
```

Uma representação resolvida (`ReportIR`) alimenta os três formatos: seções,
blocos, citações já numeradas, notas, apêndice e atribuições. Os comandos
`report_save_file` (Markdown e HTML) e `report_export_pdf` abrem o diálogo
nativo de salvar, guardam uma cópia no cofre e gravam o arquivo escolhido.
Cancelar não grava nada. Só uma pessoa exporta, e cada exportação é registrada
em `report_export` com o hash do arquivo. O arquivo é do app e não recebe marca
de origem (`Export::new` em `src-tauri/src/save.rs`). Na pasta da exportação da
investigação, a cópia de um relatório HTML sai como `.txt`
(`report_extension` em `src-tauri/src/export.rs`).

### 9.1 Markdown

- Serializador nosso sobre o `ReportIR`. Desvio da pesquisa, que sugeria
  `@tiptap/markdown`: o pacote é Beta, e uma única fonte para os três formatos
  evita diferença entre eles.
- Notas no formato `[^E-1]` do GitHub Flavored Markdown.
- Sem imagens no M8: o grafo vira legenda com o SHA-256 do PNG.
- Todo texto vindo da base é escapado para Markdown. Sublinhado e código em
  linha saem como texto comum.
- Os testes com texto hostil conferem a estrutura da saída; nenhum leitor de
  Markdown de terceiros foi usado.

### 9.2 HTML

- Arquivo único e autocontido: CSS embutido, PNG como `data:`, nenhum script.
- `<meta http-equiv="Content-Security-Policy">` com `default-src 'none';
  img-src data:; style-src 'unsafe-inline'`.
- Todo texto escapado. Links com a URL completa visível.
- Abre offline e pode ser impresso pelo navegador do leitor.

### 9.3 PDF

**Decisão.** Typst embutido no Rust é o único caminho de PDF do MVP. Comando
`report_export_pdf` (implementado), via crate `typst` com `typst-as-lib`.

| Critério | PrintToPdf do WebView2 | Typst embutido |
|---|---|---|
| Plataformas | só Windows. WebKitGTK tem o bug 212814; no macOS o `createPDF` sai sem paginação (não verificado) | Windows, macOS e Linux iguais |
| Notas de rodapé | sem notas CSS nem `target-counter` (não verificado) | `footnote()` nativo, com reuso por rótulo |
| Sumário | manual | `outline()` |
| PDF acessível | não | tagged PDF desde a 0.14; PDF/UA-1 e PDF/A-2a na 0.15 |
| Margens e cabeçalho por página | `@page` com caixas de margem desde o Chrome 131 | nativo |
| Determinismo | depende do motor do webview | o mesmo JSON gera os mesmos bytes (testado: a data do PDF é a do relatório) |
| Custo | quase zero; um job por vez | segundo template (`report.typ`) para manter ao lado do HTML; binário maior (tamanho da biblioteca não verificado; o CLI tem de 14 a 21 MB); fontes embutidas |

Versões em uso: `typst`, `typst-layout` e `typst-pdf` 0.15.1 (Apache-2.0) e
`typst-as-lib` 0.18.0 (MIT), este sem nenhum recurso opcional.

Recusados pela pesquisa: Paged.js 0.4.3 (sem release desde 2023-07-06),
react-pdf 4.9.2 (PDF sem tags), pdfmake 0.3.15 (sem notas de rodapé, não
verificado), Vivliostyle (AGPL), Typst em WASM do BlockNote (cerca de 26 MB).

PrintToPdf pode voltar depois como "imprimir como no HTML" só no Windows. Não
é requisito.

### 9.4 Segurança do Typst

Status: implementado, menos a prévia.

- `report.typ` é fixo e vai compilado dentro do binário. Os dados entram como
  arquivo virtual `report.json`, lido por `json()`.
- Nenhuma concatenação de markup. Os valores do JSON chegam como strings do
  Typst e são mostrados como texto, sem avaliar markup que venha da base.
- O `World` não tem raiz no disco nem baixa pacotes. Só enxerga o template,
  `report.json`, as fontes e os PNG passados por SHA-256 a partir do cofre.
- A entrada do comando é tipada e recusa campo desconhecido. Limites: 4 MB de
  JSON, 20 níveis de blocos, 20 imagens de até 20 MB cada e 100 megapixels no
  total, links só `http` e `https`. A renderização roda numa thread própria.
- Fontes embutidas, ambas OFL, com a licença ao lado em
  `src-tauri/resources/fonts`: Source Serif 4 (4.005: normal, itálico e
  negrito) e Inter (4.001: normal e seminegrito). Não há negrito itálico nem
  monoespaçada. Letra que nenhuma das duas tem (japonês, hebraico, emoji) sai
  como quadro vazio; a exportação não falha.
- O documento declara idioma (`pt`) e título; imagens levam texto
  alternativo. Sem isso o PDF/UA não vale. O PDF sai com tags, mas a
  conformidade com PDF/UA-1 não é exigida na geração nem foi validada.
- Prévia no app com `typst-svg` ou `typst-render`: não feita, a verificar.
- O SHA-256 do PDF vai para `report_export` e o arquivo fica no cofre.

### 9.5 Apêndice de fontes

Status: implementado. Cada evidência é um item com os campos abaixo em rótulo e
valor, não uma linha de tabela: dez colunas não cabem numa página A4. O hash
sai inteiro aqui; no nó `evidenceTable` saem os 16 primeiros caracteres.

Um item por evidência, na ordem `[E-n]`:

| Coluna | Origem |
|---|---|
| Ref. | `[E-n]` |
| Título | `evidence.title` |
| URL | `evidence.url`; `final_url` quando difere |
| Tipo | `evidence.kind` |
| Coletada em | `evidence.collected_at` |
| Publicada em | `evidence.published_at`, quando houver |
| Fonte e confiabilidade | `source.domain` e `source.reliability` com o rótulo de `RELIABILITY_LABEL` |
| Coleta | `collector`, `tool`, `tool_version` |
| Integridade | `evidence.sha256` (cópia no cofre) |
| Afirmações citadas | status epistêmico e credibilidade de cada afirmação que usa a evidência |

Estimativa de esforço da pesquisa para o editor, não verificada: 1 a 2 semanas.

## 10. WhatsMyName

Status: implementado (`src/repo/report-wmn.ts`, `src/repo/report-resolve.ts`,
`src/domain/report/attribution.ts`), com testes em
`src/repo/report-wmn.test.ts` e `src/domain/report/attribution.test.ts`.

**Decisão.** Se o relatório usa qualquer resultado do WhatsMyName, a
atribuição CC BY-SA 4.0 entra sozinha, no fim do relatório (parte
"Atribuições"). Ela é gerada no `ReportIR`, não no documento editável, então
não pode ser apagada.

Quando conta como "usa" (regra conservadora). Basta um item resolvido que
chegue a um `tool_run` com `tool = 'wmn'`:

- evidência citada com `evidence.tool = 'wmn'`, ou cuja cadeia de
  `derived_from` chega a uma assim;
- evidência citada que aparece em `tool_result.evidence_id` de um run com
  `tool = 'wmn'`;
- entidade, atributo ou relação mostrada com `origin = 'tool'` e `origin_ref`
  igual ao id de um run com `tool = 'wmn'`.

Texto: o proposto em [ferramentas-osint.md](ferramentas-osint.md), seção 3.11:

- nome do dataset;
- commit fixado `abcb19d` e o link do repositório
  (https://github.com/WebBreacher/WhatsMyName);
- o aviso de copyright do array `license` do dataset fixado, copiado sem
  alteração;
- o link da licença (https://creativecommons.org/licenses/by-sa/4.0/);
- as modificações, a partir do SHA dos overrides que cada run alcançado
  gravou em `tool_run.input.overridesSha` (`wmnOverrides`,
  `wmnAttribution`). Os runs alcançados são os das regras acima: o que
  coletou a evidência citada (ou aquela de que ela deriva), o do
  `tool_result` que aponta para ela e o que gravou a linha mostrada
  (`wmnEvidenceRuns`, `fromRun`). O texto sempre diz que os registros do
  dataset não mudaram, e então:
  - todos os runs com o SHA da lista que este build traz (`WMN_OVERRIDES`):
    quantos sites a lista deixa fora, por motivo, e o SHA-256 dela;
  - outros SHAs: a lista deles, e "Algumas buscas não registraram a lista."
    quando algum run não gravou SHA;
  - nenhum run com SHA (runs antigos): o texto geral, que diz que alguns
    sites ficam fora da consulta por uma lista própria do app;
- a frase "Os resultados são pistas a verificar, não fatos."

As linhas do apêndice de fontes que vêm do WhatsMyName levam a mesma marca.

Regras de conteúdo:

- Cada "found" é uma alegação (`claim`) sobre uma conta, nunca uma
  identidade.
- Conta cuja única base é o WhatsMyName fica em "Pontos não confirmados". Se
  aparecer em "Identidades", o validador avisa. O texto do relatório e o aviso
  dizem "busca de nome de usuário"; o nome do dataset fica só em
  "Atribuições".
- Se código que só lê o arquivo conta como "adaptação" na licença é
  interpretação não verificada. Atribuímos assim mesmo, porque relatórios
  podem sair da máquina.

## 11. Mudanças no schema

Status: implementado na migração `0006_reports.sql`, com testes em
`src/repo/schema-guards.test.ts`, e usado pelo repositório.

- `report_version_immutable`: versão salva não muda.
- `report_final_frozen`: relatório final não muda de conteúdo nem de título; para
  editar, reabrir como rascunho.
- `report_machine_no_status_ins` e `_upd`: máquina não cria final, não finaliza
  nem reabre.
- `report_citation` (`report_id`, `version`, `evidence_id`): que evidências cada
  versão cita. `version = 0` é o rascunho. A FK da evidência é `RESTRICT`.
- `report_export`: cada arquivo exportado, com formato e SHA-256 no cofre.

`report_citation` com `version = 0` é regravada a cada salvamento do
rascunho. As linhas de versões finais não mudam.

## 12. Aceite e testes

Aceite do roadmap: "o PDF exportado lista as fontes na ordem de citação e traz
a atribuição do WhatsMyName quando há resultados dele."

Testes que existem:

- Validador: um teste por caso de bloqueio e de aviso da seção 6, e o lugar da
  citação quebrada (`src/repo/report-content.test.ts`).
- Triggers: `src/repo/schema-guards.test.ts`.
- Repositório (`src/repo/reports.test.ts`): máquina não cria, finaliza, reabre,
  exporta nem exclui; escrita da máquina que não seja só acréscimo de
  `suggestion` do próprio run é recusada, inclusive com id inexistente; conflito
  de gravação; versão imprime igual depois que a base muda; hash da versão.
- Exportação: o mesmo conteúdo gera o mesmo Markdown e o mesmo HTML, byte a
  byte; a ordem do apêndice é a ordem da primeira citação; texto hostil
  (Markdown, HTML, `javascript:`, Typst) fica literal nos três formatos
  (`src/domain/report/report.test.ts` e os testes de `src-tauri/src/reports.rs`,
  que compilam PDFs).
- WhatsMyName: a atribuição aparece se e só se algum item resolvido chega a um
  run com `tool = 'wmn'`, e a linha de modificações segue o SHA dos overrides
  de cada run alcançado (`src/repo/report-wmn.test.ts`).
- Agente (`src/agent/report-tools.test.ts`): `report_read` e `report_suggest`,
  ids fora da investigação, capa recusada, nova tentativa depois de um
  salvamento da pessoa, relatório finalizado ou excluído.
- Editor (`src/features/reports/editor/*.test.ts`): ida e volta entre documento
  e editor, seções protegidas, regras de colar, mover blocos, aceitar e rejeitar
  sugestão, salvamento com conflito e com sugestão ou imagem do canvas que chega
  no meio.
- Imagem do canvas: acréscimo no fim da seção, no lugar de "Nada a relatar.",
  só em rascunho, e o quadro da imagem (seção 5.1).
- Rótulos: o texto de origem e de revisão do relatório exportado fica igual
  quando os rótulos da tela mudam (`src/repo/report-content.test.ts`).
- Leituras do editor (`src/repo/report-editor.test.ts`).

Testes que faltam: os componentes da tela (não há teste de componente no
projeto) e o caminho completo no app aberto (diálogo de salvar).

## 13. A verificar

- Tamanho da biblioteca no binário de release, prévia com `typst-svg`,
  conformidade com PDF/UA-1.
- Diálogo de salvar e comandos de exportação no app aberto, nos três sistemas.
- O perfil de release usa `panic = "abort"`: um pânico interno do Typst
  fecharia o app, em vez de virar mensagem como em debug. Não observado.
- Limites do PrintToPdf (`target-counter`, notas CSS, macOS) se ele voltar.
- As telas num navegador e no app: foco depois de menus e diálogos, arrastar
  blocos, largura de 390 px, leitor de tela.
- A imagem do canvas no app aberto: tamanho real do PNG, tempo de captura num
  canvas grande, imagem no PDF.
- Tradução dos termos do ICD 203 (nossa) e rótulos do TLP 2.0.
- Admiralty conferido só em fontes secundárias.
- Interpretação de "adaptação" na CC BY-SA para código que só lê o dataset.
- Authorizer do SQLite em exclusões em cascata.
- Estimativas de esforço (da pesquisa).
