# Interface

Estado em 2026-12-03. Este documento descreve a interface do Pontes OSINT e
separa o que já existe no código do que está planejado. Os marcos estão em
[`roadmap.md`](roadmap.md); o canvas tem especificação própria em
[`canvas.md`](canvas.md).

**Decisão.** A interface é uma ferramenta de trabalho densa, escura por
padrão, com a tinta (a cor do texto) como único acento e o status epistêmico
expresso pela forma. Nenhuma tela apresenta como fato o que o usuário não
confirmou, e toda proposta de máquina (agente ou ferramenta) passa por uma fila
de revisão visível.

**Por quê.** O trabalho é ler, comparar e decidir com cuidado. Cor chamativa,
cartões de métrica e animação competem com essa leitura, e uma distinção feita
só por cor some para quem não a enxerga e no papel impresso.

Cada seção traz uma destas marcas:

| Marca | Significado |
|---|---|
| Status: implementado | Existe no código e funciona hoje |
| Status: parcial | Parte existe; a seção diz o que falta |
| Status: planejado (Mx) | Não existe; entra no marco indicado |

## Visão geral

| Área | Status | Onde está |
|---|---|---|
| Tokens, tipografia e temas | implementado | `src/styles/globals.css`, `index.html` |
| Shell: sidebar, painéis redimensionáveis, atalhos | implementado | `src/app/shell/` |
| Paleta de comandos com busca | implementado | `src/app/palette.tsx`, `src/repo/search.ts` |
| Tabela densa (ordenação, seleção simples e múltipla, teclado) | implementado | `src/components/domain/data-table.tsx` |
| Marcas de status, confiança, origem e revisão | implementado | `src/components/domain/status.tsx` |
| Configurações (chaves no keychain, padrões do agente, tema, sobre) | implementado | `src/features/settings/SettingsPage.tsx`, `src/features/agent/AgentSettings.tsx` |
| Ferramentas (busca por nome de usuário, histórico e triagem) | implementado | `src/features/tools/` |
| Inspector (painel Detalhes) | implementado | `src/features/inspector/`: entidade, atributo, relação, nota, evidência e investigação (seção 2.3) |
| Relatórios (`/reports`) e relatório (`/reports/:id`) | parcial (M8) | `src/features/reports/`; a imagem do canvas entra por `src/features/canvas/ReportDialog.tsx`; falta o botão na página da investigação (seção 3.8) |
| Canvas: lista (`/canvas`) e canvas aberto (`/canvas/:id`) | implementado; visto no navegador (prévia com os dados de exemplo), não no app | `src/repo/canvas*.ts`, `src/features/canvas/`; ver [`canvas.md`](canvas.md), seção 0 |
| Investigações, Pessoas, Entidades, Evidências, Revisão, Busca, e as páginas de perfil (`/entity/:id`) e investigação (`/investigations/:id`) | implementado; vistos no navegador (prévia com os dados de exemplo), menos Entidades e a página Busca; nenhum conferido no app | `src/features/investigations/`, `entities/`, `evidence/`, `notes/`, `review/` e `search/`. Nenhuma rota usa mais `src/features/placeholder.tsx`. Fluxos nas seções 3.1 a 3.6 |
| Painel do agente e cartão de aprovação | implementado; vistos no navegador (prévia com os dados de exemplo), não no app | `src/features/agent/`; o cartão também na aba Aprovações da Revisão (`src/features/review/ApprovalsTab.tsx`) |

## 1. Princípios visuais

### 1.1 Registro mínimo, skin mono

Status: implementado.

`index.html` declara `lang="pt-BR" class="dark" data-skin="mono"`. Os tokens
ficam em `:root` e são redefinidos em `.dark` (`src/styles/globals.css`). A
ênfase vem de inversão (fundo em tinta, texto em fundo), peso e cor de texto
(`--foreground`, `--muted-foreground`, `--faint-foreground`), nunca de matiz.
`--primary` é igual a `--foreground`.

### 1.2 Escuro primeiro

Status: implementado.

O tema padrão do store é `"dark"` (`src/app/store.ts`) e o HTML já nasce com
`class="dark"`, para não piscar claro na abertura. O tema claro existe e tem os
mesmos tokens (ver seção 7).

### 1.3 Tinta como único acento

Status: implementado.

Matiz aparece só nestes usos:

| Uso | Token | Exemplo no código |
|---|---|---|
| Erro real | `--destructive` | `toast.error`, `Input` e `Textarea` com `aria-invalid`, texto de erro do `Field`, `ReviewBadge` "Rejeitado" |
| Aviso | `--warning` | `ReviewBadge` "Aguardando revisão" |
| Categoria de entidade | `--cat-person` a `--cat-other` (12 tokens) | `EntityAvatar`, nós do canvas |

O comentário de `globals.css` fala em dois usos (erro e categorias); o
`--warning` do selo de revisão é o terceiro e deve continuar restrito a ele.
As categorias têm a mesma luminosidade e matizes distintos, com variantes para
claro e escuro. Status epistêmico nunca ganha cor.

### 1.4 Densidade de ferramenta, não painel SaaS

Status: implementado (tokens e tabela); vale para todas as telas.

- Texto de interface em 13px (`--text-sm`), texto de leitura em 14px
  (`--text-base`), rótulos em 11 e 12px (`--text-2xs`, `--text-xs`).
- Tabelas: cabeçalho de 32px (`h-8`), linha de 36px (`h-9`).
- Uma tela resolve uma tarefa. Detalhes abrem no painel direito, sem trocar de
  tela.
- Não usar cartões de KPI, heróis, gradientes, ilustrações nem gráficos
  decorativos. Contagem aparece como número tabular ao lado do rótulo.

### 1.5 Status epistêmico pela forma

Status: implementado (`StatusMark`, `StatusBadge`, classes `.status-*` e as arestas
do canvas).

| Status | Rótulo | Dica (`STATUS_HINT`) | Marca na UI | Classe | Aresta no canvas |
|---|---|---|---|---|---|
| `fact` | Fato | Verificado por você com evidência | quadrado sólido em tinta | `.status-fact` | traço sólido |
| `claim` | Alegação | Afirmado por uma fonte, não verificado | contorno fino, vazado | `.status-claim` | traço vazado (contorno) |
| `inference` | Inferência | Deduzido de outros dados | contorno tracejado | `.status-inference` | tracejado |
| `hypothesis` | Hipótese | Suposição a confirmar | hachura com contorno esmaecido | `.status-hypothesis` | pontilhado, rótulo hachurado |

A marca vem sempre com o rótulo em texto ou com `aria-label` "Status: …"
(`StatusBadge` mostra a dica num tooltip). Só uma pessoa afirma `fact`: os
triggers `attribute_machine_no_fact_*` e `relation_machine_no_fact_*` abortam
a escrita quando o autor é o agente ou uma ferramenta.

Os outros eixos ficam separados do status:

| Eixo | Componente ou vocabulário | Forma |
|---|---|---|
| Confiança 0 a 100 | `ConfidenceMeter` | barra e número, `aria-label` "Confiança N%" |
| Confiabilidade da fonte (A a F) | `RELIABILITY_LABEL` | texto "B · Geralmente confiável" |
| Credibilidade da informação (1 a 6) | `CREDIBILITY_LABEL` | texto "2 · Provavelmente verdadeira" |
| Origem | `OriginBadge` | "Agente", "Ferramenta", "Importado"; oculto quando o autor é o usuário |
| Revisão | `ReviewBadge` | "Aguardando revisão" ou "Rejeitado"; nada quando aceito |

### 1.6 Tipografia

Status: implementado.

- Inter Variable para interface e leitura, JetBrains Mono Variable para
  hashes, IDs, handles, URLs e números alinhados (`.tabular`).
- As fontes vêm empacotadas por `@fontsource-variable/*`, sem rede (a CSP só
  permite `font-src 'self' data:`).
- Títulos h1 a h3 com peso 600 e tracking -0.015em. Inter com `cv11` e `ss01`;
  a mono usa zero cortado.

### 1.7 Profundidade e movimento

Status: implementado.

- Elevação por anel mais sombras em camadas (`--e1`, `--e2`, `--e3`), não por
  cor de fundo.
- Durações de 100, 150 e 220 ms (`--dur-1` a `--dur-3`) com `--ease-out`.
  `prefers-reduced-motion` desliga as animações.
- Nada se move sem uma ação do usuário ou do agente que a explique.

### 1.8 Seleção de texto

Status: implementado.

O `body` tem `user-select: none`, para a interface se comportar como app.
Conteúdo copiável usa `.selectable`. Regra para as telas novas: todo valor que
o usuário pode querer citar ou colar (valor de atributo, trecho de evidência,
hash, URL, handle) precisa ser selecionável.

### 1.9 Conta com a plataforma

Status: implementado. A regra está em `entityName` (`src/domain/model.ts`),
com teste em `src/domain/model.test.ts`. As telas, os cartões do canvas
([canvas.md](canvas.md), seção 3), o relatório e o que o agente lê usam essa
regra.

Duas contas costumam ter o mesmo handle em sites diferentes. Por isso uma
conta aparece com a plataforma entre parênteses: "@ana (GitHub)". O nome da
plataforma vem de `platformLabel`. O rótulo fica como está quando já cita a
plataforma, quando a plataforma é "other" ou está vazia, e em todo registro
que não é conta.

Regra para as telas: o nome de uma entidade passa por `entityName`, não pelo
`label` cru. A exceção é o lugar onde uma segunda coluna ou linha já mostra a
plataforma; ali o handle fica sozinho, para a plataforma não aparecer duas
vezes:

- resultados do seletor de entidade e os chips do que foi escolhido
  (`entity-picker.tsx`): a plataforma vai à direita, em texto menor;
- acerto de uma conta na busca e na paleta (`search-hit.tsx`): "@ana ·
  GitHub", com a plataforma numa segunda parte apagada; uma conta de
  plataforma "other" sai como "@ana · Outra";
- lista de entidades e tabela de membros (`EntityTable.tsx`): a coluna
  Identificação, ou a linha sob o nome numa tabela estreita, começa pela
  plataforma;
- linha de cada conta na aba Identidades do perfil (`tabs.tsx`): a
  plataforma é o rótulo da linha e a conta é o valor;
- título do cartão de entidade no relatório (`report-resolve.ts`): a
  plataforma entra no mesmo parêntese do tipo, "@ana (conta, GitHub)".

No canvas, o cartão põe a plataforma numa linha própria, sob o nome.

O acerto de um atributo ou de uma relação, na busca e na paleta (as duas usam
`HitText`), nomeia o dono por `entityName`, como o `kb_search` do agente:
"@ana (GitHub) · Nome de usuário". O rótulo vem na cor normal, a plataforma
apagada logo depois, entre parênteses, e o campo mais apagado
(`ownerNameParts` em `search-hit.tsx`). A linha é uma só e corta pelo fim, então
a plataforma e o campo somem antes do rótulo. Um dono que não é conta, uma
conta de plataforma "other" ou vazia, ou uma conta cujo rótulo já cita a
plataforma sai só com o rótulo; um acerto sem dono diz "Sem dono". Teste em
`src/components/domain/search-hit.test.ts`, que compara o nome com o de
`entityName`.

## 2. Arquitetura de informação

### 2.1 Layout do shell

Status: implementado (`src/app/shell/AppShell.tsx`).

```
+------------+--------------------------------+--------------------+
| Sidebar    | Tela principal                 | Painel direito     |
| 224px      | mínimo 420px                   | 360px (300px a     |
| (48px      |                                | 55%); abas         |
| recolhida) |                                | Detalhes | Agente  |
+------------+--------------------------------+--------------------+
```

- Painéis com `react-resizable-panels`; o layout fica em `localStorage`, sob
  o id `pontes.shell` do `useDefaultLayout` (a biblioteca monta a chave a
  partir dele). A sidebar fica fora do grupo redimensionável.
- O estado de interface persistido (chave `pontes.ui`) guarda investigação
  ativa, painel direito, sidebar recolhida e tema. A seleção não é persistida.
- Rotas com hash router e carregamento sob demanda (`src/app/router.tsx`).
  Erro numa rota mostra "Algo deu errado nesta tela" sem derrubar o shell.

### 2.2 Sidebar

Status: implementado (navegação). As telas de destino seguem a tabela.

Topo: nome do app, seletor de investigação e botão de busca ("Buscar…" com a
dica do atalho, abre a paleta).

**Seletor de investigação** (`InvestigationSwitcher`). A base de conhecimento é
global; investigações são áreas de trabalho sobre ela. O seletor mostra "Base
global" e as investigações com status `active` ou `paused`. Escolher uma define
`investigationId` no store e navega para ela; "Base global" limpa o valor sem
navegar. "Nova investigação" leva a `/investigations?new=1`.

| Rota | Rótulo | Atalho | Tela hoje | Marco |
|---|---|---|---|---|
| `/investigations` | Investigações | `g i` | implementado | M2 |
| `/people` | Pessoas | `g p` | implementado | M1 |
| `/entities` | Entidades | `g e` | implementado | M1 |
| `/evidence` | Evidências | `g v` | implementado | M4 |
| `/canvas` | Canvas | `g c` | canvases da investigação ativa; `/canvas/:id` abre um | M3 |
| `/tools` | Ferramentas | `g f` | implementado | M6 |
| `/reports` | Relatórios | `g r` | implementado | M8 |
| `/review` | Revisão | `g q` | implementado, com selo | M5 e M7 |
| `/search` | Busca (rodapé) | `g b` | implementado | M5 |
| `/settings` | Configurações (rodapé) | `g s` | implementado | M0 |

O selo da Revisão é uma pílula sólida em tinta, limitada a "99+", com
`reviewBadgeCount` (`src/features/review/approvals.ts`): as propostas de
`pendingCounts().total` (entidades, atributos, relações e notas com
`review_state = 'pending'`) mais os pedidos do agente à espera
(`pendingApprovalCount`, os mesmos da aba Aprovações, inclusive de
investigações encerradas). O leitor de tela lê o item como "Revisão, 3
pendentes" (`navName`, `src/app/shell/nav.ts`), e a pílula fica fora da
leitura. Status: implementado.

Rodapé: alternar tema (sol e lua) e botão do agente com `aria-pressed`.
Recolhida, a sidebar mostra só ícones, com tooltip que inclui o atalho.

### 2.3 Painel direito

Status: implementado. O agente tem lacunas, listadas abaixo.

Abas segmentadas "Detalhes" e "Agente", mais o botão de fechar
(`RightPanel.tsx`).

**Detalhes (Inspector).** `useUi.select({kind, id})` registra a seleção e abre
o inspector quando nenhum painel está aberto. Os tipos de seleção são
`entity`, `evidence`, `note`, `relation`, `attribute` e `investigation`.

| Seleção | O que mostra | Ações |
|---|---|---|
| Entidade (`EntityDetails`) | ícone, nome, tipo, origem e revisão; atributos, relações e investigações, com contagem; número de evidências citadas | Aceitar e Rejeitar numa proposta; "Abrir perfil"; Restaurar quando excluída |
| Atributo (`AttributeDetails`) | dono, propriedade, valor e "Valor preferido" ou "Valor contestado"; status, confiança, credibilidade, validade, escopo, origem, criação, alteração e justificativa; evidências | Aceitar e Rejeitar; "Promover a fato" quando aceito; Retratar com motivo; Restaurar quando retratado; Citar |
| Relação (`RelationDetails`) | as duas pontas, o tipo e o rótulo; as mesmas linhas do atributo | as mesmas do atributo |
| Nota (`NoteDetails`) | tipo, origem, revisão, título e conteúdo; investigação, criação e alteração; etiquetas; evidências | Aceitar e Rejeitar; Citar; "Abrir no lugar"; Restaurar quando excluída |
| Evidência (`EvidenceDetails`) | arquivo, formato, SHA-256, URL, fonte, coleta, publicação e ferramenta; entidades ligadas; "Onde é usada" | "Abrir evidência" |
| Investigação (`InvestigationDetails`) | membros por papel; contagem de entidades, pessoas, evidências e notas; criação e alteração | "Abrir investigação" |
| Nada selecionado | "Nada selecionado" e o que selecionar | nenhuma |

Um registro que não existe mais mostra "… não encontrada" (ou "não
encontrado") e lembra que o histórico guarda o que foi feito com ele. Um erro
de leitura mostra "Não foi possível ler este registro". Aceitar, Rejeitar e
Promover seguem as regras da seção 3.4: só uma pessoa decide.

**Agente.** Status: implementado em `src/features/agent/` (especificação em
[`agente.md`](agente.md)); visto no navegador, na prévia com os dados de
exemplo, e ainda não no WebView2. As
sessões são da investigação ativa, ou sem investigação quando não há uma. O painel
carrega o runtime sob demanda. O que está aberto, digitado ou sendo escrito continua
quando ele fecha (`panel-store.ts`).

- **Lista.** Sessões com data, modelo e, se a última execução não foi concluída, a
  situação dela. Uma execução que parou porque a investigação foi encerrada,
  arquivada ou excluída mostra "Parada", em contorno, e não "Falhou". Vazia, a
  lista explica o que guarda e oferece "Nova sessão".
- **Nova sessão.** Tarefa com a lista fixa de ferramentas (com uma
  investigação aberta, começa em "Trabalhar na investigação"; fora dela, em
  "Pesquisar username"); provedor (os que têm chave, mais o Ollama, que não
  usa chave) e modelo; "Só provedor local nesta investigação"; a opção de rede
  depois do taint; os limites; e "O que sai da máquina", com destino, conteúdo
  de cada pedido, instruções e ferramentas como o modelo as recebe. Sem chave
  nenhuma, um estado vazio leva a Configurações ou ao Ollama.
- **Alvo da tarefa** (`target.ts`). "Organizar canvas" e "Sugerir no relatório"
  trabalham sobre um alvo: um campo Canvas ou Relatório lista os canvases da
  investigação ativa ou os seus relatórios em rascunho (um final não recebe
  sugestão). Com uma opção só, ela já vem escolhida; sem nenhuma, o campo diz
  por quê. Essas tarefas, "Trabalhar na investigação" e "Resolver
  identidades" só começam com uma investigação aberta: "Esta tarefa trabalha
  dentro de uma investigação. Abra uma para começar." Se a investigação fechou
  com o formulário aberto, o runtime recusa a sessão nova e o formulário mostra
  o motivo, por exemplo "A investigação está encerrada. Reabra-a para começar
  uma sessão."
- **Conversa.** Plano fixo no topo, editável (até 12 passos). Mensagens em texto
  puro com parágrafos, listas e código; o resumo do raciocínio fica atrás de uma
  linha que abre. Cada chamada de ferramenta é uma linha com a situação por forma, o
  nome, o resumo e a marca de conteúdo de fora; abre a classe de permissão, a entrada
  e o resultado que foi ao modelo. O pedido pendente aparece logo abaixo, no cartão de
  aprovação, que escreve como `[U+202E]` os caracteres que ninguém veria. Uma
  execução que parou porque a investigação fechou termina com um aviso calmo,
  na cor de alerta e não na de erro: "A investigação foi encerrada. A execução
  parou; reabra-a para continuar." (`src/agent/closed-case.ts`).
- **Rodapé.** Aviso de taint, pedidos à espera, orçamento em texto, "Parar",
  "Retomar" ou "Estender e continuar". Compositor com Ctrl/⌘+Enter e o destino
  escrito ao lado; bloqueado, diz por quê.
- **Investigação que não está aberta.** O painel lista só as sessões da
  investigação ativa, que precisa estar aberta. Mas uma investigação pode
  fechar com a sessão na tela, e a aba Aprovações abre sessões pelo id. Nesse
  caso "Retomar", "Estender e continuar" e o compositor ficam desligados, e o
  compositor diz por quê: "A investigação desta sessão está encerrada.
  Reabra-a para continuar." No cartão de aprovação, "Aprovar" fica desligado,
  com o motivo ao lado ("… Reabra-a para aprovar o pedido, ou rejeite-o.");
  "Rejeitar" continua. O runtime recusa com as mesmas frases (`goOnBlock` e
  `approveBlock` em `session.ts`).
- **Registro da sessão.** Diálogo com passos, tokens, custo estimado quando o modelo
  tem preço, chamadas, pedidos e o corpo exato de cada saída. Os pedidos de uma
  busca de nome de usuário ficam num grupo que se abre (`egress-log.ts`). A
  linha do grupo começa por "Nome de usuário" e diz quantos pedidos, quantos
  sites, quantos responderam, como terminaram (por exemplo "HTTP 404" ou "sem
  resposta", com a contagem de cada), os bytes enviados e recebidos e a data.
  Um pedido sem resposta registrada diz "aguardando resposta" só enquanto a
  execução está rodando. Em qualquer outro status, inclusive esperando
  aprovação, diz "resposta não registrada": a linha ficou de uma queda ou de
  um encerramento forçado, e nada mais vai chegar (`egressStatus` em
  `src/features/agent/format.ts`).
- **Links** do modelo mostram o domínio completo e só abrem por clique.

Restaurar um backup (Configurações) espera o agente. Com uma execução rodando ou um
pedido do agente em andamento, o Rust recusa: "O agente está trabalhando. Pare a
execução no painel do agente, ou espere que termine, antes de restaurar um backup."
Um run que espera aprovação não impede, porque nada faz até a decisão
(`ready_for_restore`, `src-tauri/src/egress.rs`).

No preview do navegador as telas abrem; o cofre e o envio respondem "Disponível apenas
no app desktop.". Não feito: excluir sessão, detectar o Ollama, confirmar cada envio e
mostrar a retenção de cada provedor.

O provedor de LLM é um terceiro. O Rust grava o corpo exato de cada requisição antes
de enviar (`agente.md`, seção 9). Regra do escopo:

> "O acesso dos agentes aos dados deve ser limitado às ações necessárias.
> Pesquisas externas não devem enviar automaticamente o conteúdo integral de
> uma investigação a terceiros."

### 2.4 Paleta de comandos

Status: implementado (`src/app/palette.tsx`).

- Diálogo do Base UI com `cmdk`. O filtro é nosso (`shouldFilter={false}`,
  `normalizeText`), para ignorar acentos e caixa.
- Placeholder: "Buscar pessoas, contas, evidências… ou digite um comando".
- Grupos:
  - **Resultados:** busca ao vivo `search(db, q, { limit: 20 })` a partir de 2
    caracteres. Quando há resultado, o grupo termina com "Ver todos os
    resultados para “q”", que abre a página de busca (`/search?q=`, seção
    3.6).
  - **Ações:** "Nova investigação", "Nova pessoa", "Nova entidade" (rotas com
    `?new=1`), "Abrir ou fechar o agente", "Abrir ou fechar os detalhes" e
    "Usar tema claro" ou "Usar tema escuro".
  - **Ir para:** as rotas da sidebar, com o atalho ao lado.
- Ações e rotas são filtradas pelo texto digitado. Sem consulta, todas
  aparecem. Se nada corresponder, a lista mostra "Digite para buscar." com
  menos de 2 caracteres e "Nada encontrado." a partir de 2.

Planejado: comandos contextuais da tela atual (por exemplo, no canvas,
"Layout radial a partir da seleção") e itens recentes. Status: planejado (M3
para os do canvas, M5 para recentes).

### 2.5 Atalhos

Status: implementado (`src/app/shell/shortcuts.ts`).

| Atalho | Ação |
|---|---|
| Ctrl/⌘+K | Abrir ou fechar a paleta |
| Ctrl/⌘+B | Recolher ou expandir a sidebar |
| Ctrl/⌘+J | Abrir ou fechar o painel do agente |
| Ctrl/⌘+I | Abrir ou fechar o painel Detalhes |
| `g`, depois a tecla da rota (até 1,2 s) | Ir para a rota (tabela 2.2) |

Regras do código:

- O ouvinte fica em `window` (`keydown`).
- Os chords com `g` são ignorados quando o foco está em `INPUT`, `TEXTAREA`,
  `SELECT` ou elemento `contentEditable`, com Ctrl, ⌘ ou Alt pressionado e com
  a paleta aberta.
- Os quatro atalhos com Ctrl/⌘ só valem sem Shift e sem Alt, disparam mesmo
  durante a digitação em campos comuns e chamam `preventDefault`.
- Dentro de editores de texto (`contentEditable`) e do canvas (`.react-flow`), só
  Ctrl/⌘+J dispara: Ctrl+K, Ctrl+B, Ctrl+I e os chords ficam para a tela. A regra
  é a função pura `mayFire`, com teste em `src/app/shell/shortcuts.test.ts`.

Consequências para as telas novas:

- Nenhuma tela pode usar `g` como atalho de tecla única.
- Num editor de texto formatado, Ctrl+B é negrito, Ctrl+I é itálico e Ctrl+K é
  link; a paleta continua acessível pelo botão da sidebar. O editor de
  relatórios usa os três (seção 3.8). Num campo comum, como `TEXTAREA`, os
  atalhos seguem com o shell.
- Fora de campos de texto, editores e canvas, `g` seguido da tecla de uma rota
  navega em qualquer tela. Os atalhos do canvas estão em
  [`canvas.md`](canvas.md), seção 12.

### 2.6 Links e parâmetros de URL

Status: implementado (`src/app/links.ts`, `src/app/router.tsx`).

| Destino | Forma |
|---|---|
| Entidade | `/entity/:id` (`entityHref`) |
| Investigação | `/investigations/:id` (`investigationHref`) |
| Evidência | `/evidence?id=` (`evidenceHref`) |
| Canvas | `/canvas/:id` (`canvasHref`) |
| Relatório | `/reports/:id` (`reportHref`) |
| Nota | `/investigations/:id?tab=notes&note=<id>` (só em `hitHref`) |
| Criar | `?new=1` em investigações, pessoas e entidades |
| Busca | `/search?q=` |

`hitHref` leva um resultado de busca ao lugar certo: atributo e relação abrem
a entidade dona; nota sem investigação e atributo ou relação sem dono caem em
`/search?q=`. As telas leem `?new=1` (investigações, pessoas e entidades),
`?id=` (evidências) e `?tab=` (investigação, perfil e Revisão).

**Links externos** (`src/lib/open-link.ts`). Um link de fora abre no navegador
do sistema, só depois de um clique. `openableUrl` aceita apenas `http` e
`https`, sem usuário nem senha antes do domínio (que deixam um site se passar
por outro) e com até 8000 caracteres. Qualquer outro é recusado com o aviso
"Este link não abre". No preview do navegador, o aviso diz "Disponível apenas
no app desktop.".

## 3. Fluxos principais

### 3.1 Criar investigação e trabalhar nela

Status: implementado (M2) em `src/features/investigations/`; ainda não
conferido no navegador nem no app.

Criar:

1. "Nova investigação" na paleta (Ctrl+K), no seletor da sidebar ou na lista
   de Investigações. Todos levam a `/investigations?new=1`, que abre o
   diálogo.
2. O diálogo pede Título (obrigatório; o schema recusa título vazio),
   Propósito ("Por que esta investigação existe e qual é a sua base legal ou
   ética.") e Resumo. Ctrl/⌘+Enter cria.
3. `createInvestigation` grava a investigação e, no mesmo commit, um canvas
   chamado "Canvas principal" (teste "creates an investigation with a canvas
   and counts members", `src/repo/repo.test.ts`). A investigação nova vira a
   ativa e a página dela abre.

Lista (`InvestigationsPage.tsx`):

- Filtro por texto ("Filtrar por título, propósito ou resumo") e por status:
  "Ativas e pausadas" (padrão), Ativas, Pausadas, Encerradas, Arquivadas e
  Excluídas. Na vista Excluídas, cada linha tem Restaurar.
- Colunas Título, Status, Membros, Evidências, Notas e Atualizada. Abaixo de
  600px, só Título, Status e Atualizada. Enter ou duplo clique abre.
- Vazia: "Nenhuma investigação ainda", com "Nova investigação" e a dica
  Ctrl K. Sem abertas: "Nenhuma investigação aberta", que lembra que as outras
  aparecem ao mudar o filtro de status. Com filtro: "Nada neste filtro".
  Erro: "Não foi possível ler as investigações".

Página (`InvestigationPage.tsx`, `/investigations/:id`), com as abas em
`?tab=`:

- **Cabeçalho.** Título, status num seletor, "Em uso na barra lateral" ou o
  botão "Tornar ativa", e o lápis "Editar investigação". Uma investigação
  que deixa de estar ativa ou pausada deixa de ser a ativa.
- **Mais ações.** "Exportar pasta…" grava `investigacao.json`, os arquivos e
  `SHA256SUMS` numa pasta escolhida no diálogo nativo
  (`src-tauri/src/export.rs`); o aviso diz quantos arquivos ficaram de fora,
  quando não estão no cofre ou mudaram desde a coleta. Arquivar ou
  Desarquivar. Excluir confirma e lembra: "Você pode restaurá-la depois. As
  entidades continuam na base global."
- **Visão geral.** Propósito ("Sem propósito registrado."), Resumo, membros
  por papel (até 24 por papel, depois "Mais N"), as 8 últimas atividades,
  etiquetas, "Aguardando revisão" com a contagem por tipo e "Abrir a
  revisão", os canvases (nós e data) e o registro (criada, atualizada).
- **Membros.** Filtro por texto e tipo, "Nova entidade" e "Adicionar". Cada
  linha tem o papel editável. Em lote: "Mudar papel" e "Remover da
  investigação", que confirma: "As entidades e as afirmações continuam na base
  global." Vazia: "Nenhum membro ainda".
- **Adicionar** (`AddMembersDialog.tsx`). Busca na base global, aceita várias
  entidades e um papel, e chama `addToInvestigation`; a entidade não é
  copiada. Ctrl/⌘+Enter confirma.
- **Notas.** As notas da investigação (`src/features/notes/`): criar por tipo,
  editar, estado da hipótese e o filtro Excluídas. Um link com `?note=` rola
  até a nota e a destaca.
- **Evidências.** As ligadas à investigação. "Ligar existente" acrescenta
  evidências que já estão na base; Importar abre o diálogo da seção 3.3;
  "Tirar da investigação" desfaz a ligação.
- **Atividade.** O histórico do `audit_log`.

Estados: carregando; "Investigação não encontrada" ("O endereço não
corresponde a nenhuma investigação deste banco."); "Não foi possível ler a
investigação", com "Nada foi alterado."; os dois com "Ver investigações".
Excluída: "Investigação excluída", com a data, a frase "Membros, notas e
evidências foram mantidos e voltam com ela." e os botões Restaurar e Ver
investigações.

Status da investigação: `active`, `paused`, `closed`, `archived`. O seletor da
sidebar só lista as duas primeiras. Papéis: Alvo (`subject`), Relacionado
(`related`) e Referência (`reference`).

### 3.2 Adicionar pessoa e identidades

Status: implementado (M1) em `src/features/entities/`; ainda não conferido no
navegador nem no app.

Listas (`PeoplePage.tsx`, `EntitiesPage.tsx`, `list-screen.tsx`):

- Pessoas mostra os perfis de pessoas. Entidades mostra contas, e-mails,
  domínios, organizações e os demais tipos.
- Filtros na URL (`list-filters.ts`): texto ("Filtrar por nome, handle,
  e-mail…"), tipo (só quando há mais de um), investigação (`ScopeSelect`, com
  "Base global"; o padrão é a ativa), revisão (Aguardando revisão, Aceitas,
  Rejeitadas), tag e o botão Excluídas. "Limpar filtros" mantém a
  investigação.
- Colunas conforme a largura: Nome, Tipo, Identificação, Tags, Origem,
  Investigações, Papel e Atualizado.
- Clicar mostra a entidade no painel Detalhes; Enter ou duplo clique abre o
  perfil.
- Em lote: Excluir (confirma; desfaz pelo filtro Excluídas), Restaurar,
  adicionar à investigação (com papel; quem já é membro mantém o papel atual)
  e etiquetar.
- A lista traz até 500 registros. Acima disso, o rodapé diz "Só as 500 …
  mais recentes. Refine os filtros para ver as demais."
- Vazia: "Nenhuma pessoa" ou "Nenhuma entidade" (mais " nesta investigação"
  quando filtrada por uma), com o botão de criar e a dica Ctrl K. Com
  filtros: "Nada com esses filtros". Erro: "Não foi possível ler a lista".

Criar (`NewEntityDialog.tsx`):

1. "Nova pessoa" ou "Nova entidade" na paleta, no botão da lista ou com
   `?new=1`.
2. "Nome ou identificador" aceita nome, @handle, e-mail, URL, telefone ou
   domínio, e o Tipo vem sugerido pelo texto. Cada tipo mostra os seus campos:
   numa conta, a plataforma, e com "Outra", o nome do site. Documento e imagem
   pedem a evidência. Resumo, investigação ("Nenhuma (base global)") e papel
   são opcionais.
   Numa conta, o endereço de um perfil preenche plataforma e handle, ou o ID
   quando o endereço é o do ID (`x.com/i/user/<n>`,
   `facebook.com/profile.php?id=<n>`, `youtube.com/channel/UC…`,
   `steamcommunity.com/profiles/<n>`, `discord.com/users/<n>`,
   `bsky.app/profile/did:…`; `accountFromUrl` em `new-entity-draft.ts`). A
   conta pede handle, ID ou nome de exibição ("Informe o handle, o ID ou o
   nome de exibição."); só com o ID, o nome dela é `#<id>`. "Tipo de ID"
   (`id_scheme`) aparece quando há ID e é opcional: vazio, o tipo é deduzido
   do ID. Um tipo inválido mostra "Use um tipo como id, node_id ou
   local@servidor.".
3. Se o seletor já existe (qualquer das chaves dele tem dono, achado por
   `findExisting` em `dedupe_key` ou em `entity_key`; por exemplo
   `account:github:anadev` ou `account:github#12345`), o diálogo mostra "Este registro já existe." (ou
   "…, entre os excluídos.") e o botão vira "Usar o registro existente" ou
   "Restaurar e usar". O que foi preenchido não altera o registro existente.
4. Pessoas nunca têm `dedupe_key`, porque duas pessoas podem ter o mesmo
   nome. Com nome igual, o diálogo avisa: "Nomes iguais não provam que é a
   mesma pessoa.", e oferece Abrir ou Usar cada uma.

Perfil (`EntityPage.tsx`, `/entity/:id`, `src/features/entities/profile/`):

- **Cabeçalho.** Nome, tipo, origem, revisão e as investigações. Uma proposta
  mostra "Este registro é uma proposta e aguarda a sua decisão." (ou
  "Proposta rejeitada. Você ainda pode aceitá-la.").
- **Menus.** Adicionar: Atributo, Relação e, em pessoa e organização, Conta.
  Registro: editar, investigação, "Comparar identidade…" (abre a aba
  Duplicatas com o par, seção 3.5) e Excluir, que pode ser desfeito.
- **Abas** (`sections.ts`): Resumo, Identidades, Redes, Interesses, Linha do
  tempo, Relações, Notas, Hipóteses, Evidências e Histórico. Identidades e
  Interesses aparecem em pessoa, organização e conta; Redes também em evento.
- **Identidades** agrupa nomes e apelidos, contas, titulares, e-mails,
  telefones e domínios, identificadores de plataforma, nascimento, criação e
  situação.
- **Dados** (Resumo) mostra os campos da conta. Sob "ID na plataforma", uma
  nota (`idNote`): "Tipo de ID não reconhecido: este ID não é comparado com o
  de outras contas." quando o esquema não se sabe, ou, no Discord e no X, a
  data que o próprio ID dá ("Pelo ID, criado por volta de …").

"Adicionar conta" (`AccountForm.tsx`), em duas etapas:

1. "URL ou handle", com os campos da afirmação: status (padrão Alegação),
   confiança, credibilidade, contexto (base global ou investigação),
   validade, evidências que apoiam e justificativa. A descrição lembra: "Nome
   de usuário igual não prova que é a mesma pessoa. A ligação é uma alegação
   até você verificar com evidência."
2. "Continuar" abre o diálogo de nova entidade com o texto, para confirmar a
   plataforma ou usar a conta que já existe.
3. A ligação cria a relação `owns_account` ("possui a conta"), ou
   `uses_email`, `uses_phone` ou `owns_domain` quando o texto era outro
   seletor. Uma ligação que já existe é recusada.
4. Registrar como fato pede confirmação com as evidências a favor e contra.

Afirmações (`StatementSection.tsx`, `StatementMenu.tsx`):

- Cada linha mostra o valor, o status, a confiança, a fonte e as evidências.
  ↑ e ↓ andam entre as linhas.
- Menu da linha: Aceitar, Rejeitar, Editar, "Promover a fato" (só numa
  afirmação aceita que ainda não é fato), "Retratar…" e "Excluir…". Uma
  retratada tem Restaurar.
- Promover pede confirmação no diálogo nativo (`factReminder` em
  `statement.ts`). O lembrete vem primeiro: "Um fato é verificado por você
  com evidência. A decisão fica no histórico." Depois, numa linha em branco,
  a afirmação entre aspas ("Afirmação: “…”"), as evidências contra e por
  fim as evidências a favor. Cada linha diz quantas são e cita até cinco
  títulos entre aspas, cada um cortado em 150 caracteres, com "e mais N"
  para o resto, ou diz "nenhuma". Assim uma afirmação ou um título longo
  não tira do diálogo as evidências contra. Só o usuário promove; o audit
  grava `promote`. O pedido `request_fact` do agente abre o diálogo nativo
  com o mesmo texto, lido na hora da decisão, e depois o antes e depois;
  numa relação, a afirmação nomeia as duas pontas. O agente só pede isso de
  uma afirmação aceita ([agente.md](agente.md),
  seção 6).
- Retratar exige motivo: "Informe o motivo. Ele fica no histórico."
- Nos formulários, Ctrl/⌘+Enter salva (`FormBody.tsx`).
- O histórico vem do `audit_log` (`entityHistory`).

Erros: "Registro não encontrado" ("O endereço não corresponde a nenhum
registro deste banco.") e "Não foi possível ler o registro", com "Ver
entidades".

Regra: um nome de usuário igual em dois sites nunca prova que as contas são da
mesma pessoa. A ligação de uma conta a uma pessoa é sempre uma decisão do
usuário, com evidência a favor e contra visível (ver 3.5).

### 3.3 Registrar evidência e citar

Status: implementado (M4) em `src/features/evidence/`, com o cofre em
`src-tauri/src/vault.rs`; ainda não conferido no navegador nem no app. Soltar
arquivos e salvar pelo diálogo nativo ainda não foram usados no app aberto.

Base:

- Cofre por SHA-256: `vault_import_files` (seletor nativo),
  `vault_import_dropped` (arquivos soltos na janela), `vault_put_text`,
  `vault_read` (confere o hash) e `vault_export`. O webview nunca vê o
  caminho de um arquivo: o Rust abre os diálogos, e de um arquivo solto o
  webview só sabe quantos chegaram (`drop_watch`).
- `createEvidence` cria a fonte automaticamente pelo domínio, com
  confiabilidade `F` (não é possível avaliar) até o usuário mudar.
- `cite` liga a evidência a um atributo, relação, nota, entidade ou match, com
  stance `supports`, `contradicts` ou `context`, localizador e trecho.
- Os triggers tornam `sha256` e `collected_at` imutáveis.

Tela Evidências (`EvidencePage.tsx`, `/evidence`):

- Filtros: texto ("Título, URL, fonte ou hash"), tipo, investigação
  (`?scope=`) e Excluídas.
- Colunas conforme a largura: Título, Tipo, Fonte, Tamanho, Coleta,
  Publicação, SHA-256 e Citações. A ordem padrão é a coleta mais recente.
- A tela traz até 1000: "Só as 1.000 coletas mais recentes. Filtre por tipo ou
  investigação para ver as outras."
- Clicar abre o painel "Detalhes da evidência" ao lado (embaixo, numa janela
  estreita) e mostra a evidência no inspector, se ele está aberto. `?id=`
  abre a mesma; Enter leva o foco ao painel.
- Em lote: "Ligar a entidade", Investigação, Etiquetar, Excluir e Restaurar.
- Soltar arquivos na tela importa. Uma pasta não entra: "Nada foi importado.
  Solte arquivos, não pastas."
- Vazia: "Nenhuma evidência ainda", com "Solte arquivos nesta tela ou use
  Importar." Com filtro: "Nenhuma evidência neste filtro", com "Limpar
  filtros". Erro: "Não foi possível ler as evidências".

Importar (`ImportDialog.tsx`):

1. Três modos: Arquivos, Texto e Só metadados. "Escolher arquivos" abre o
   seletor nativo. Cada arquivo mostra nome, tipo, tamanho e o SHA-256, que
   se copia.
2. Se o conteúdo já está no cofre, o diálogo diz "Este conteúdo já está
   registrado como …", com Abrir e "Registrar mesmo assim".
3. Campos: Título, Tipo (`webpage`, `screenshot`, `document`, `image`,
   `tool_output`, `api_response`, `text`, `other`), Publicado em, URL,
   Ferramenta, Investigação, Entidades ligadas e Notas. A data de coleta é
   gravada uma vez.
4. Em Texto, o conteúdo é colado como apareceu na fonte e vai para o cofre.
5. "Registrar" grava um arquivo por vez e lista o que entrou, com Abrir.
   Ctrl/⌘+Enter confirma.

Ver e citar:

- O painel de detalhe (`EvidenceDetail.tsx`) tem as abas Detalhes, "Citada em
  N" e Histórico. Detalhes traz o visualizador, a edição (Título, Tipo,
  Publicado em, Notas), a proveniência (URL final, fonte com a
  confiabilidade, coleta, publicação, ferramenta, origem, arquivo, formato e
  SHA-256) e as entidades ligadas, com "Desligar".
- "Verificar e exportar" confere o hash e salva uma cópia: "Arquivo exportado.
  O hash confere." O diálogo sugere o nome do arquivo, ou o título mais a
  extensão do tipo (`exportName` em `view.ts`). Página, XML, SVG, página
  salva e e-mail saem como `.txt`, para abrir como texto: uma página com
  título `perfil.html` é oferecida como `perfil.html.txt`. O arquivo que a
  pessoa importou mantém o nome com que entrou. No Windows, o arquivo cujos
  bytes vieram de fora (capturado pelo agente ou por uma ferramenta) ganha a
  marca de origem, como um download do navegador; o Office o abre no Modo
  de Exibição Protegido. A tela não mostra a marca, e uma falha ao gravá-la
  não impede a exportação ([decisoes.md](decisoes.md), ADR-015).
- O visualizador (`EvidenceViewer.tsx`) mostra imagem por `blobUrl` e texto ou
  marcação como texto puro. Outro tipo diz que não abre aqui e pede para
  exportar.
- "Citar" (`CitationList.tsx`), num atributo, relação ou nota, abre "Citar
  evidência": Evidência, Posição (Apoia, Contradiz, Contexto), Trecho
  ("Copie como está na fonte") e Onde aparece ("Página, linha, minuto ou
  seção"). As citações aparecem agrupadas pela posição; "Remover citação"
  confirma.
- Nas abas Evidências da investigação e do perfil, "Ligar existente"
  acrescenta evidências que já estão na base. Ligar à entidade não afirma
  nada.

Regra de exibição: texto e imagem, nunca HTML executável vindo de fora.
Imagens abrem por `blobUrl` (a CSP permite `img-src blob:`).

### 3.4 Revisar propostas do agente e das ferramentas

Status: implementado (M5 e M7) em `src/features/review/`, com testes da lógica
pura; ainda não conferido no navegador nem no app. A página `/review` tem três
abas, em `?tab=`: Pendentes (`pending`, a padrão), Aprovações (`approvals`) e
Duplicatas (`duplicates`, seção 3.5). Cada aba mostra a contagem ao lado do
nome.

Base:

- `pendingCounts` dá a contagem de Pendentes; o selo da sidebar soma a ela os
  pedidos do agente à espera (`reviewBadgeCount`, seção 2.2).
- `listPending(db)` lista entidades, atributos, relações e notas pendentes,
  agrupados por execução (`src/repo/review.ts`).
- `reviewEntity`, `reviewAttribute`, `reviewRelation` e `reviewNote` recusam
  ator de máquina (`PermissionError` "Revisão é uma decisão humana").
- Entidades, atributos, relações e notas gravados pelo agente ou por uma
  ferramenta nascem com `review_state = 'pending'` (`defaultReviewState`).
  Evidência não tem `review_state`.

**Pendentes** (`PendingTab.tsx`):

1. O selo mostra as propostas e os pedidos à espera; `g q` abre a Revisão.
2. A fila agrupa por origem: cada run do agente (`agent:<run>`) ou da
   ferramenta (`tool:<run>`) vira uma tabela com origem, título da sessão ou da
   busca, data e quantidade. A execução mais recente vem primeiro.
3. Cada linha mostra a proposta em linguagem natural ("Ana possui a conta
   @anadev (Mastodon)"), status, confiança, `OriginBadge`, as citações, a
   justificativa do agente como texto simples e um aviso quando um registro
   ligado a ela também aguarda revisão ou foi rejeitado. Uma conta sai com a
   plataforma (`entityName`), na frase e no aviso, porque o mesmo handle em
   duas redes são dois registros.
4. Ações por linha: Aceitar (`A`), Rejeitar com motivo opcional (`R`) e Editar e
   aceitar (`Enter`; numa entidade, Editar abre o perfil). Aceitar e Rejeitar
   também em lote, na seleção (ver seção 4).
5. Aceitar não muda o status: uma alegação aceita continua `claim`. Promover a
   fato é outra ação, só do usuário.
6. Decidida uma linha, o foco vai para a seguinte. Um `Enter` segurado e um
   clique duplo não agem sobre a linha que tomou o lugar da decidida. Uma nota
   com rascunho não salvo pede confirmação antes de ser aceita como foi
   proposta. Vazia, a aba explica o que guarda e leva a Ferramentas.

**Aprovações** (`ApprovalsTab.tsx`, `approvals.ts`). Status: implementado
(M7). Lista os pedidos `pending` da tabela `approval` (`pendingApprovals`):
pedidos do agente para `promote_fact`, `merge`, `delete`, `external_scan` e
similares ([agente.md](agente.md), seção 7).

1. Um bloco por sessão do agente, na ordem do pedido mais antigo, com título da
   sessão, investigação (ou "Sem investigação"), data e quantidade.
2. Cada pedido aparece no mesmo cartão do painel do agente
   (`src/features/agent/ApprovalCard.tsx`): título do app, ferramenta,
   entrada, antes e depois, o que sai e para quem, motivo; aprovar, rejeitar
   com nota, editar os campos seguros. Aprovar executa a operação com o usuário
   como ator, e os pedidos críticos abrem também o diálogo nativo. O run segue
   de onde parou, como quando se decide no painel.
3. "Abrir no painel" abre a sessão no painel do agente. O painel mostra as
   sessões da investigação ativa; para uma sessão de outra investigação, o
   botão torna ativa a investigação dela (ou a base global, se a sessão não tem
   investigação), e a dica diz isso. Só uma investigação aberta pode ser a
   ativa: para uma sessão de investigação encerrada, arquivada ou excluída, o
   bloco diz isso no lugar do botão, e o pedido só pode ser rejeitado ali.
   Como a fila pode ser mais velha que uma mudança feita em outra tela, o
   botão relê a investigação antes de abrir. Se ela já não está aberta, ou
   não existe mais, nada muda (nem a investigação ativa, nem o painel) e um
   aviso diz "A sessão não abriu no painel", com a mesma nota do bloco
   (por exemplo "Investigação encerrada: reabra-a para aprovar, ou rejeite o
   pedido aqui."). Se a leitura falha, o aviso é "Não foi possível abrir a
   sessão". O
   cartão mostra a mesma nota ao lado de um Aprovar desligado e esconde
   Editar: a nota diz reabrir a investigação (ou restaurá-la, se foi
   excluída) para aprovar. Desligado, o Aprovar continua na ordem de
   tabulação (`aria-disabled`, não `disabled`; `focusableWhenDisabled` do
   `Button`) e não faz nada ao clique nem ao teclado; o leitor de tela chega
   a ele e lê a nota como descrição do botão (`aria-describedby`). O app recusa
   aprovar nesses casos (`closedCaseOfRun`), então a nota aparece exatamente
   onde aprovar falharia. Se a investigação nem existe mais, a nota só diz
   para rejeitar.
4. Uma decisão por pedido, somando o painel e esta aba: o mesmo pedido pode
   estar aberto nos dois. Repetir a mesma decisão, com a mesma nota e a mesma
   edição, enquanto ela corre (clique duplo, Enter, o mesmo botão na outra
   tela) se junta à que está em curso, sem um segundo diálogo nativo; uma
   decisão diferente, ou a mesma com outra nota ou outra edição, é recusada
   com "Este pedido já está sendo decidido.".
5. Teclado e foco: os botões dos cartões seguem a ordem de tabulação, sem
   atalhos de uma tecla, porque aprovar pode enviar dados para fora da
   máquina. Decidido um pedido aqui, o foco vai para o cartão seguinte (o
   cartão, não o botão Aprovar), e uma linha de status diz se foi aprovado,
   rejeitado ou expirou. Um pedido decidido no painel não move o foco. O
   segundo clique de um clique duplo não age sobre o cartão que tomou o lugar
   do decidido. Quem recebe o foco é o próprio cartão (`article`, fora da
   ordem de tabulação), que tem nome: o leitor de tela anuncia "Pedido do
   agente: …", uma vez. O item da lista não tem nome próprio.
6. Vazia, a aba explica quando um pedido aparece e oferece "Abrir o agente".
7. Os pedidos à espera entram no selo da sidebar (seção 2.2).

Regra do escopo, citada como está:

> "O agente nunca deverá transformar automaticamente uma hipótese em fato.
> Mudanças destrutivas, consolidação de identidades e operações externas
> sensíveis deverão exigir aprovação."

Confirmações destrutivas usam o diálogo nativo do sistema (`ipc.confirm`,
comando `native_confirm`), que o conteúdo do webview não consegue imitar.
O valor que veio de fora (nome de entidade, título de evidência ou de
investigação, texto de uma afirmação) entra entre aspas curvas e passa por
`quote` (`src/lib/confirm.ts`): numa linha só, com o que ninguém vê escrito
como `[U+202E]` e cortado em 400 caracteres com "…", sem partir um marcador.
A frase diz o que vai acontecer antes do valor, e o aviso vem depois:

- "Excluir “Ana Souza”? O registro sai das listas e da busca, e você pode
  restaurá-lo depois." (entidade);
- "Excluir “…”? A exclusão apaga a afirmação e não pode ser desfeita. Para
  corrigir e manter o registro, retrate." (afirmação);
- "Remover a citação de “…”? A evidência continua guardada e a remoção fica
  no histórico.";
- "A evidência “…” sai das listas e da busca. … O arquivo fica no cofre e a
  exclusão pode ser desfeita.";
- "Excluir “…”? Você pode restaurá-la depois. As entidades continuam na base
  global." (investigação).

O diálogo nativo ainda corta o texto inteiro em 4.000 caracteres, guardando o
começo e o fim (ver [arquitetura.md](arquitetura.md), seção 3).

### 3.5 Decidir duplicata e merge

Status: implementado (M5 e M7) em `src/repo/matches.ts` e na aba Duplicatas
da Revisão (`DuplicatesTab.tsx`, `PairCompare.tsx`, `DecisionDialog.tsx`,
`SignalDialog.tsx`); ainda não conferido no navegador nem no app.

Base:

- `findDuplicateCandidates(db)` agrupa candidatos por `same_label` (pessoas e
  organizações sem `dedupe_key`) e por `same_attribute` (nome completo,
  username, alias, ID de plataforma, hash de avatar, site, nome de exibição).
  O comentário do código: nomes ou usernames iguais nunca provam que dois
  registros são a mesma pessoa.
- `match_judgement` (julgamento `pending`, `positive`, `negative`, `unsure`;
  nível `verified`, `probable`, `possible`; `score`; `proposed_by`;
  `decided_by`; exclusão lógica) e `match_signal` (sinal, direção `for` ou
  `against`, peso em bits, evidência).
- `entity.canonical_id` guarda a raiz do grupo resolvido.
- `matches.ts` lista os pares candidatos e os decididos, compara os dois
  registros (`computeSignals`), guarda sinais (`addSignal`), propõe
  (`proposeMatch`), decide (`decideMatch`) e desfaz (`undoDecision`).

A aba:

1. Duas vistas: "A decidir" e "Decididos". Cada par a decidir traz o motivo
   ("Mesmo nome: …", "Mesmo valor em nome de usuário: …", "Proposto por:
   …"). Um par já separado, ou já unido por outro caminho, não volta à lista.
   Cada lado do par é nomeado como nas outras telas (`endLabel`, que usa
   `entityName`): uma conta diz a plataforma, "@ana (GitHub)" e "@ana
   (GitLab)", porque contas de mesmo handle são o caso comum de duplicata;
   um registro excluído leva "(excluído)" depois.
2. A comparação abre ao lado: atributos, contas, relações e evidências de cada
   registro, com os valores iguais na mesma linha (`align.ts`). O cabeçalho
   de cada coluna e as contas e relações em comum nomeiam a conta do outro
   lado com a plataforma. A linha "Nome do registro" compara os rótulos como
   estão gravados. O diálogo de decisão nomeia do mesmo jeito os dois
   registros e os que entram junto no grupo ao unir.
3. Sinais, cada um com direção (a favor ou contra), peso e evidência citada.
   "Acrescentar sinal" registra um sinal manual com direção, força, descrição
   e evidência opcional.
4. Níveis, com a regra escrita na tela (`TIER_RULE`, `identity.ts`):

   | Nível | Rótulo | Critério (de `docs/pesquisa/data-model.md`) |
   |---|---|---|
   | `verified` | verificado | ao menos um sinal forte verificado (link nos dois sentidos, mesmo ID de plataforma) e confirmação do usuário |
   | `probable` | provável | probabilidade a posteriori de 0,9 ou mais, sem evidência forte contra |
   | `possible` | possível | entre 0,5 e 0,9, ou só sinais fracos |

5. Decisão do usuário: "Mesma pessoa" (`positive`, com nível e justificativa),
   "Pessoas diferentes" (`negative`, que persiste e impede nova sugestão do
   par) ou "Não sei" (`unsure`). Para registros que não são pessoas, "Mesmo
   registro" e "Registros diferentes".
6. O merge só recalcula `canonical_id`; nenhuma linha é reescrita. "Desfazer"
   marca o julgamento como excluído e recalcula, sem perder afirmações. As
   afirmações de cada registro continuam com sua procedência.

Regras: o agente pode propor um par (`propose_match`, `proposed_by =
'agent:<run>'`) e pedir a união (`request_merge`, que espera aprovação), mas
quem decide `positive` ou `negative` é sempre uma pessoa (`decided_by`). Um
username idêntico sozinho nunca passa de "possível": um sinal de username
conta sempre como fraco (`signalStrength`).

### 3.6 Buscar

Status: implementado (M5): a paleta (seção 2.4) e a página `/search`
(`src/features/search/`); a página ainda não foi conferida no navegador nem no
app.

Base:

- A busca usa FTS5 com `unicode61 remove_diacritics 2` e um índice trigram
  para trechos dentro de palavras, como parte de um hash ou de um handle
  (`search_fts`, `search_tri`, `src/repo/search.ts`).
- `search()` filtra por tipo de item (`kinds`), investigação e status. O
  status vale só para atributos e relações. Sem `includeInactive`, itens
  rejeitados e afirmações retratadas ficam de fora.
- Os destaques chegam como marcadores `\u0002`/`\u0003` e viram elementos
  React (`snippetParts`, `snippet.tsx`); o trecho nunca é tratado como HTML.

Página (`SearchPage.tsx`, `/search?q=`):

1. Campo "Nome, handle, URL, hash ou trecho", com a consulta da URL e foco ao
   abrir. ↓ ou Enter leva ao primeiro resultado.
2. Filtros: investigação (`ScopeSelect`; o padrão é a ativa, com a opção
   "Base global"), status (com a nota "Só atributos e relações têm status.")
   e "Incluir rejeitados e retratados".
3. Abas por tipo, com a contagem: Tudo, Entidades, Atributos, Relações,
   Evidências, Notas e Investigações.
4. Resultados agrupados por tipo, com o trecho destacado (`ResultList.tsx`).
   Um atributo ou uma relação diz o dono e o campo, "@ana (GitHub) · Nome de
   usuário" (seção 1.9). Setas, Home, End, PageUp e PageDown andam entre os
   grupos; ↑ no primeiro volta ao campo. Foco ou clique mostra o item no
   painel Detalhes; Enter ou duplo clique abre o lugar dele (`hitHref`,
   seção 2.6).
5. A busca para nos 300 primeiros e diz: "Escreva mais para refinar." Termos
   com menos de 3 caracteres só encontram o início das palavras, e a tela
   avisa.
6. Sem consulta: "Busque em tudo o que a base guarda", com "Escrever a busca".
   Sem resultado: "Nada encontrado para “q”", com a saída que cabe: limpar os
   filtros, incluir rejeitados e retratados ou mudar a busca. Erro: "Não foi
   possível buscar".

### 3.7 Rodar uma ferramenta OSINT e triar os achados

Status: implementado (M6) em `src/features/tools/`, e pelo agente (M7) com a
ferramenta `username_scan` (`src/agent/tools/network.ts`). Ainda não foi
conferido em navegador nem com uma busca real. Os detalhes do checador estão em
[`ferramentas-osint.md`](ferramentas-osint.md).

1. Ferramentas, "Nova busca". O usuário informa o nome, escolhe categorias,
   decide se inclui sites adultos (fora por padrão) e, se há investigação
   ativa, se guarda a busca nela.
2. "Continuar" mostra o alcance antes de qualquer pedido: até quantos sites
   recebem o nome, o que fica fora e por quê e o user-agent. A atribuição do
   dataset fica em Configurações, Sobre. Só "Buscar em até N sites" começa. O foco cai no resumo, não
   no botão, para um Enter ainda pressionado não confirmar.
3. O checador roda em Rust com user-agent fixo e honesto, limites por host e
   sem contornar bloqueio. Regra do escopo:

   > "As consultas devem respeitar as permissões das fontes, evitar contornar
   > autenticação ou bloqueios e limitar a coleta a informações públicas
   > legitimamente acessíveis."

4. A busca vive fora da página (`scan-store.ts`): sair da tela não a perde.
   Uma faixa mostra o progresso e "Cancelar"; as linhas aparecem conforme os
   sites respondem. Fechar ou recarregar a janela perde os resultados: na
   próxima abertura da página a execução fica `failed`.
5. A execução (`/tools?run=<id>`) lista um site por linha, com filtros por
   resultado: Encontrados, Incertos (`conflicting` e `partial`), Não
   encontrados, Bloqueados ou limitados, Erros, Não consultados e Todos. Uma
   linha diz o que cada filtro prova e não prova. Incerto nunca conta como
   encontrado; `blocked` e `rate_limited` são neutros.
6. O manifesto da execução vira evidência `tool_output` no cofre, com hash. O
   corpo de cada `found`, `conflicting` ou `partial` vira evidência `webpage`
   ou `api_response`; dos demais sites fica só o hash, em
   `tool_result.body_sha256`.
7. Cada `found` vira proposta pendente com ator `tool:<run>`: uma entidade
   `account` com `review_state = 'pending'` (ou a conta que já existe) e uma
   alegação `claim` que cita a evidência do corpo. Ligar a conta a uma pessoa
   é outra decisão do usuário (3.2 e 3.5), e a tela diz isso junto da triagem.
8. Triar por linha ou em lote: aceitar ou descartar. A coluna Triagem mostra
   `tool_result.triage` e a coluna Conta mostra o estado de revisão da conta,
   que outra tela pode mudar. Um resultado aceito só se muda na conta. Clicar
   na linha abre a conta (ou a evidência) no painel Detalhes; o botão de
   documento abre a evidência; Enter abre a página.

O histórico mostra as 100 buscas mais recentes. Na prévia do navegador não há
comandos nativos: a página diz isso em uma linha, desliga "Nova busca" e mostra
o histórico. Em painel estreito as tabelas trocam colunas por marcas sob o
nome.

As contas que uma busca propõe também aparecem em Revisão, Pendentes (seção
3.4), agrupadas pela execução.

Pelo agente (M7): `username_scan` sempre espera aprovação (`external_scan`,
crítica, com o diálogo nativo), porque cada pedido revela o nome a um
terceiro. O cartão diz que o nome vai aos "Sites consultados pela busca de
nome de usuário". Aprovada, a busca abre a execução como a tela, com o mesmo
registro, e devolve ao modelo as contagens e os perfis encontrados, marcados
como conteúdo de fora. Parar a sessão cancela a busca. Cada pedido a um site
grava uma linha `username` em `agent_egress` antes de sair; se o registro
recusa, o pedido não sai. A resposta (status e bytes) entra na mesma linha
depois, uma vez só. A busca inteira conta como uma chamada de rede da sessão,
e o Registro da sessão junta os pedidos num grupo (seção 2.3). Uma busca
aberta nesta tela não grava nada em `agent_egress`; o registro dela é a
execução.

As duas formas gravam ao abrir a execução o SHA-256 da lista de sites que o
app nunca consulta (`wmn-overrides.json`). Se a lista do app mudou antes de a
busca começar, o Rust recusa: "A lista de sites que a busca nunca consulta
mudou desde que esta busca foi aberta. Abra uma nova busca." Detalhes em
[`ferramentas-osint.md`](ferramentas-osint.md), seção 3.

### 3.8 Gerar relatório

Status: parcial (M8). As telas existem (`src/features/reports/`), sem
conferência em navegador nem no app aberto. A imagem do grafo vem do canvas
(item 9) e o agente escreve sugestões (`report_suggest`, tarefa "Sugerir no
relatório"). Falta o botão na página da investigação. Detalhes em
[`relatorios.md`](relatorios.md).

1. Relatórios lista os da investigação ativa, todos ou os excluídos. "Novo
   relatório" pede investigação e título e abre o rascunho já preenchido com o
   que a investigação tem. Excluir mostra "Desfazer".
2. O editor abre com as seções do modelo, que não podem ser apagadas. À esquerda
   fica o sumário das seções; à direita, Verificação e Versões. Numa janela
   estreita eles viram botões da barra.
3. A barra formata e insere citação, cartão de entidade, linha do tempo, tabela
   de evidências, julgamento-chave e imagem do grafo (um PNG que já está entre
   as evidências). Ctrl+Shift+E insere citação, Ctrl+K link, Ctrl+Enter edita o
   bloco selecionado e Alt com seta o move.
4. A citação escolhe uma evidência da investigação e, se houver, a afirmação que
   ela sustenta. No texto ela mostra o número e, quando reproduz uma afirmação,
   o status pela mesma forma da interface.
5. O rascunho é salvo sozinho e o cabeçalho diz o estado. Se o relatório mudou em
   outro lugar, uma faixa oferece recarregar ou manter o da tela.
6. Uma sugestão do agente aparece tracejada, com a execução de origem, a marca de
   conteúdo externo e "pendente". O usuário edita o texto e aceita ou rejeita o
   bloco inteiro.
7. Exportar em Markdown, HTML ou PDF. Uma citação quebrada ou retratada bloqueia
   a exportação; o menu explica e leva ao trecho.
8. Finalizar confirma, aceita uma nota e grava uma `report_version` com hash. O
   relatório final mostra essa versão, sem editor. "Nova revisão" volta ao
   rascunho, e as versões ficam.
9. No canvas, o botão Exportar abre um menu com "Exportar arquivo…" (PNG, SVG
   ou JSON) e "Inserir em relatório…". Este põe uma imagem do canvas no fim da
   seção Grafo de um rascunho da mesma investigação, com uma legenda que vira
   o texto alternativo (`ReportDialog.tsx`). A imagem sai da vista Canvas, e
   um canvas vazio não tem imagem. Nesses casos o diálogo diz o motivo numa
   linha neutra ("O canvas está vazio: não há imagem para inserir." ou "A
   imagem sai da vista Canvas. Troque a vista para inserir no relatório.") e
   desliga Inserir. Sem rascunho, ele diz como conseguir um (Novo relatório,
   ou Nova revisão de um final) e oferece "Ir para Relatórios". O botão fecha
   o diálogo e abre os relatórios da investigação do canvas, que vira a ativa
   (`src/app/open-reports.ts`). Uma investigação que não está aberta não pode
   ser a ativa; então a tela lista todos os relatórios. Se a inserção falha,
   o erro aparece num alerta à parte, em vermelho: "Não foi possível inserir
   a imagem." e o detalhe. Se o diálogo já fechou, o erro chega como aviso:
   "Não foi possível inserir a imagem no relatório". Se um pedido de imagem
   chega fora da vista Canvas, a rotina recusa: "Abra a vista Canvas para
   gerar a imagem."

## 4. Padrões de tabela

Status: implementado, menos virtualização e retratar em lote. `DataTable`
tem seleção múltipla e `BatchBar`, usados em Pessoas e Entidades, Membros,
Evidências, Revisão (Pendentes) e nos resultados de Ferramentas.

Implementado em `src/components/domain/data-table.tsx`:

- Cabeçalho fixo de 32px, em caixa alta, 11px, cor `--faint-foreground`.
  Linhas de 36px; a primeira coluna tem recuo de 24px.
- Ordenação por coluna em ciclo crescente, decrescente, nenhuma, com
  `aria-sort` e comparação `localeCompare` em pt-BR com números naturais.
- Seleção de uma linha por clique (`aria-selected`), foco itinerante (um
  `tabIndex` por vez); ↑/↓, Home/End e PageUp/PageDown movem, Enter ou duplo
  clique abre.
- Seleção múltipla (`selection` e `onSelectionChange`): Ctrl+clique alterna,
  Shift+clique seleciona o intervalo, Ctrl+seta move sem selecionar, Espaço
  alterna, Ctrl+A seleciona tudo, Esc limpa.
- `BatchBar` aparece com duas linhas ou mais e anuncia a contagem por
  `aria-live`.
- Tamanhos de arquivo (`formatBytes` em `src/lib/utils.ts`), nesta e nas
  outras telas, usam a vírgula decimal: "2,0 KB", "10 KB", "1023 KB". Abaixo
  de 10 levam uma casa decimal, e não há separador de milhar.
- Sem virtualização: as listas vêm limitadas do repositório
  (`listEntities` limita a 500 por padrão; Evidências mostra até 1000).
- Ações em lote existentes: Aceitar e Rejeitar (Revisão); Excluir,
  Restaurar, adicionar à investigação e etiquetar (Pessoas, Entidades e
  Evidências); "Ligar a entidade" (Evidências); "Mudar papel" e "Remover da
  investigação" (Membros); triagem (Ferramentas).

Planejado:

| Recurso | Comportamento |
|---|---|
| Retratar em lote | um motivo para todas as afirmações selecionadas |
| Colunas | status com `StatusMark` mais rótulo; números tabulares alinhados à direita; IDs, hashes e handles em mono; texto longo truncado com o valor completo no tooltip |
| Virtualização | quando uma lista passar de cerca de 500 linhas visíveis (número a medir) |

Ações em lote que mudam o estado epistêmico seguem as mesmas regras da ação
individual: só uma pessoa aceita, rejeita ou promove, e retratar exige motivo.

## 5. Estados vazios, de carga e de erro

Status: implementado. Os componentes abaixo e as mensagens de cada tela,
descritas nas seções 3.1 a 3.8.

Componentes existentes (`src/components/ui/misc.tsx`, `toast.tsx`,
`input.tsx`):

| Situação | Componente | Texto atual |
|---|---|---|
| Tela sem conteúdo | `EmptyState` (ícone em caixa hachurada) | o que a tela guarda e a próxima ação |
| Nada selecionado | Inspector | "Nada selecionado" |
| Paleta | cmdk | "Digite para buscar.", "Nada encontrado." |
| Carregando | `Spinner` | `aria-label` "Carregando" |
| Erro de leitura | `ReadError` (um `EmptyState`) | o título, "Nada foi alterado." e a mensagem; aceita uma ação opcional (`action`), como "Ver relatórios" quando um relatório não abre |
| Erro de ação | `toast.error` | mensagem com ponto vermelho, some após 8 s |
| Erro de campo | `Input` ou `Textarea` com `aria-invalid`, dentro de `Field` com `error` | contorno interno em `--destructive`; o `Field` mostra o texto de erro |
| Erro de rota | `RouteError` | "Algo deu errado nesta tela" |

Regras para as telas novas:

- O estado vazio diz o que a tela guarda e oferece uma única próxima ação
  ("Nenhuma pessoa ainda" com o botão "Nova pessoa" e a dica Ctrl+K).
- Durante uma nova consulta, a tela mantém os dados anteriores visíveis
  (`keepPrevious` em `useDb`, `src/app/query.ts`). O spinner só aparece
  depois de 300 ms (`--animate-spinner`, `src/styles/globals.css`).
- Erros dizem o que falhou e o que continua intacto. Os erros dos triggers
  (por exemplo `machine cannot assert facts`, `evidence hash is immutable`)
  chegam em português (`humanizeDbError`, `src/repo/core.ts`).
- Resultado de ferramenta `blocked` ou `rate_limited` não é erro do app.

## 6. Acessibilidade

Status: parcial. A base existe; falta medir contraste e cobrir as telas novas.

Implementado:

- Foco visível: `:focus-visible` com contorno de 2px em `--ring` e
  deslocamento de 1px.
- Status nunca só por cor: forma (`StatusMark`) mais rótulo ou `aria-label`
  "Status: …". Categorias de entidade usam ícone (`ENTITY_ICON`) além da cor.
- `ConfidenceMeter` com `aria-label` "Confiança N%", `Spinner` com
  `aria-label`, `aria-sort` e `aria-selected` na tabela, `aria-pressed` no
  botão do agente.
- Diálogos, menus, abas e tooltips usam Base UI, que cuida do foco e dos
  papéis ARIA.
- `prefers-reduced-motion` desliga animações.
- Atalhos têm caminho alternativo pela paleta e pelos botões.
- `Field` liga rótulo, dica e erro ao controle (`aria-describedby`,
  `aria-invalid`).
- O seletor de entidade (`entity-picker.tsx`), com uma entidade escolhida e
  um rótulo (de `Field` ou `aria-label`), junta os dois no nome do botão
  (`aria-labelledby`): o leitor de tela lê "Outra entidade @ana GitHub". Sem
  escolha, o nome é só o rótulo; sem rótulo, o que o botão mostra.

Planejado:

- Medir o contraste dos pares de tokens nos dois temas (texto normal,
  `--muted-foreground` e `--faint-foreground` sobre `--background`,
  `--card` e `--sunken`) e ajustar o que ficar abaixo de WCAG AA. Ainda não
  medido.
- Canvas: conferir com leitor de tela a navegação por teclado, os rótulos dos nós e
  a vista Lista, que já existem (ver [`canvas.md`](canvas.md), seção 13).
- Anunciar por `aria-live` o resultado de ações em lote e de runs de
  ferramenta. Status: parcial. A busca por nome de usuário anuncia a fase, o
  fim e a triagem em lote (M6); as outras ações em lote são do M5.

## 7. Temas claro e escuro

Status: implementado.

- O escuro é o padrão; o claro usa os mesmos nomes de token em `:root`, e
  `.dark` os redefine (`@custom-variant dark` no Tailwind v4).
- `applyTheme` alterna a classe `.dark` e define `color-scheme`, para que
  barras de rolagem e controles nativos acompanhem.
- Alternar em três lugares: rodapé da sidebar (`aria-label` "Alternar tema"),
  paleta ("Usar tema claro" ou "Usar tema escuro") e Configurações (controle
  segmentado "Escuro" e "Claro").
- O tema fica salvo em `pontes.ui`.
- Não existe opção "seguir o sistema". Se for adicionada, entra como terceiro
  valor no controle de Configurações.
- As cores de categoria e de aviso têm variante para cada tema. Componentes
  novos usam apenas tokens, nunca valores fixos, para funcionar nos dois.
