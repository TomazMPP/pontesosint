# Canvas (M3)

Estado em 2026-12-03. Status geral: implementado no código (M3), ainda não
conferido com o app aberto. O núcleo tem testes; as partes puras da tela também.
A superfície com os dados de exemplo, o "Enquadrar tudo", a transição do layout
automático e o enquadramento depois de "Arrumar" foram vistos no Chromium, com o
elk no worker; no WebView do app, ainda não. Nenhuma imagem foi
exportada pelo app e a taxa de quadros não foi medida.
Faltam: importar JSON, o campo de investigação ao desenhar uma ligação, mover itens
para dentro e para fora de grupos, renomear grupo e texto e apagar anotação. Cada
seção diz o que existe. A interface geral está em [`interface.md`](interface.md) e
a pesquisa de bibliotecas em
[`pesquisa/graph-canvas.md`](pesquisa/graph-canvas.md).

**Decisão.** O canvas usa `@xyflow/react` 13 (só o núcleo MIT, sem Pro), faz
layout com elkjs num Web Worker e persiste nas tabelas `canvas`, `canvas_node`
e `canvas_hidden_relation` que já existem, com poucas colunas novas. Toda
mudança passa por um barramento de comandos, que dá undo/redo e é o único
caminho de escrita, tanto do usuário quanto do agente.

**Regra central.** Uma aresta do canvas é uma visão de uma relação real do
domínio. Não existe linha solta: desenhar uma ligação entre duas entidades
cria uma relação `hypothesis` na base, que o usuário confirma ou descarta, ou
uma anotação explicitamente marcada como anotação, que não entra em busca,
revisão nem relatório.

**Por quê.** No estilo Maltego e Obsidian Canvas, o grafo é onde o analista
pensa. Se uma linha desenhada à mão parecesse uma relação confirmada, o canvas
viraria uma fonte de fatos sem evidência. Ligando as arestas ao modelo de
dados, o status epistêmico, as citações e a revisão valem igualmente no
canvas, no perfil e no relatório.

## 0. O que já existe

| Item | Status | Onde |
|---|---|---|
| Tabelas `canvas`, `canvas_node`, `canvas_hidden_relation` | implementado | `src-tauri/migrations/0001_init.sql` |
| Toda investigação nasce com "Canvas principal" | implementado | `createInvestigation` em `src/repo/investigations.ts` |
| Relações entre um conjunto de entidades | implementado | `relationsAmong(db, entityIds)` em `src/repo/statements.ts` |
| Vizinhos de uma entidade | implementado | `listRelations(db, entityId)` |
| Evidências e notas de uma entidade | implementado | `listEvidence(db, { entityId })`, `listNotes(db, { entityId })` |
| Rotas `/canvas` e `/canvas/:id` (carregadas sob demanda), link `canvasHref` | implementado | `src/app/router.tsx`, `CanvasIndexPage.tsx` e `CanvasPage.tsx` em `src/features/canvas/` |
| Tokens de categoria `--cat-*` e formas de status | implementado | `src/styles/globals.css` |
| Atalho `g c` e item "Canvas" na sidebar | implementado | `src/app/shell/nav.ts` |
| Dependências `@xyflow/react`, `elkjs`, `html-to-image` | instaladas | `package.json` |
| Comandos, filtros e limites do agente | implementado | `src/domain/canvas.ts` |
| Layout elk | implementado | `src/domain/canvas-layout.ts` (entrada e resultado, puro) e `src/lib/elk.ts` (Web Worker) |
| Repositório: criar, renomear, duplicar, excluir, carregar, gravar posições, viewport e filtros, vizinhos | implementado | `src/repo/canvas.ts` |
| Execução dos comandos num commit atômico, com inverso | implementado | `src/repo/canvas-commands.ts`, `src/repo/canvas-steps.ts` |
| Barramento com histórico e entrada do agente | implementado | `src/repo/canvas-bus.ts`, `src/repo/canvas-agent.ts` |
| Exportação JSON e comando nativo de salvar | implementado | `src/features/canvas/export.ts`, `src-tauri/src/save.rs` |
| Dados da base para nós e arestas do React Flow (filtros, feixes, grupos recolhidos) | implementado, com teste | `src/features/canvas/view.ts`, `geometry.ts` |
| Tela: superfície, nós, arestas, barra, busca, filtros, menus, diálogos, lista | implementado; no navegador, vistos a superfície com os dados de exemplo, o enquadramento, a transição do layout e o enquadramento depois de "Arrumar" | `src/features/canvas/` |
| Camada de proposta do agente | implementado, resumo com teste; não conferida no navegador | `src/features/canvas/proposal.ts`, `AgentBar.tsx` |
| Exportação PNG e SVG | implementado; não conferida no app | `src/features/canvas/export-image.ts`, `ExportDialog.tsx` |
| Menu Exportar da barra: "Exportar arquivo…" e "Inserir em relatório…" | implementado; não conferido no app | `CanvasToolbar.tsx`, `ExportDialog.tsx`, `ReportDialog.tsx` |
| Enquadramento depois de "Arrumar" e no `focus` do agente | implementado; o de "Arrumar" visto no Chromium; o do `focus` tem teste da espera e não foi visto na tela | `commands.ts`, `framing.ts` em `src/features/canvas/` |
| Importar JSON | planejado (M3) | |

O schema atual, resumido:

- `canvas`: `investigation_id` obrigatório, `name`, `viewport_x`,
  `viewport_y`, `zoom`, `version` (concorrência otimista entre UI e agente),
  `deleted_at`.
- `canvas_node`: `kind` em `entity`, `evidence`, `note`, `group`, `text`;
  `ref_id` aponta para a entidade, evidência ou nota e é nulo só em `group` e
  `text` (CHECK); `parent_id` para grupos; `label` só em grupo e texto (o
  rótulo de entidade vem da base); `x`, `y`, `w`, `h`, `pinned`, `collapsed`,
  `style` em JSON.
- Índice único `(canvas_id, kind, ref_id)`: uma entidade aparece no máximo uma
  vez por canvas.
- `canvas_hidden_relation (canvas_id, relation_id)`: relações escondidas
  neste canvas. O comentário do schema fixa a regra: a aresta aparece sempre
  que as duas pontas estão no canvas; esconder é por canvas; retratar é ação
  da base.

## 1. Arestas como visões do domínio

Status: implementado (`LinkPopover.tsx`, `commands.ts`). Ligar nota a entidade não
tem comando na seção 11.3: a tela chama `setNoteEntities` direto, sem passo de
undo, e avisa isso. O popover ainda não tem o campo de investigação: a relação
nasce sempre na do canvas. Retratar age na base e também não é um passo de undo do
canvas.

| Ação no canvas | Efeito | Onde age |
|---|---|---|
| Duas entidades no canvas com relação não retratada | a aresta aparece | leitura |
| Esconder aresta | insere em `canvas_hidden_relation` | só este canvas |
| Retratar relação | `retractRelation(ctx, id, motivo)` | base global |
| Remover nó (Delete) | apaga a linha de `canvas_node` | só este canvas; a entidade fica |
| Desenhar ligação entre entidades | popover de tipo e status, depois `addRelation` | base |
| Desenhar ligação e escolher "Só anotação" | insere em `canvas_annotation` | só este canvas |
| Ligar evidência a entidade | `linkEvidenceEntity` | base |
| Ligar nota a entidade | `setNoteEntities` com o conjunto atual mais a nova | base |

O popover de ligação:

- Tipos de `RELATION_TYPES` (`src/domain/model.ts`), filtrados pelos campos
  `from` e `to` de cada tipo; o padrão é `associated_with` ("está associado
  a").
- Status `hypothesis` (padrão), `inference` ou `claim`. `fact` não é oferecido
  ao desenhar: promover a fato é feito no inspector, com evidência.
- Campo opcional de evidência (`evidenceIds`) e de investigação (padrão: a do
  canvas).
- "Só anotação" cria a anotação. Esc cancela a ligação sem gravar nada
  (seção 12).

Com o usuário como ator a relação nasce `review_state = 'accepted'`; com o
agente nasce `pending` (`defaultReviewState`).

## 2. Bibliotecas

Status: as três primeiras estão instaladas nas versões da tabela e em uso.

| Pacote | Versão a fixar | Licença | Uso |
|---|---|---|---|
| `@xyflow/react` | 13.0.3 (npm em 2026-12-02; v13 saiu em 2026-11-16) | MIT | canvas, nós e arestas customizados, MiniMap, NodeResizeControl (os botões de zoom e a barra da seleção são nossos) |
| `elkjs` | 0.12.2 (fixar `~0.12.2`; 0.13.0 está marcada como deprecated) | EPL-2.0 OR GPL-3.0-or-later | layout |
| `html-to-image` | 1.11.11, a mesma que o React Flow fixa (a mais nova é 1.11.13; o bug #516 segue aberto) | MIT | exportar PNG e SVG |
| `sigma` 4.0.6, `@react-sigma/core` 6.0.0, `graphology` | só depois do MVP | MIT | explorador grande (seção 10) |

Mudanças da v13 do React Flow que afetam o código (da pesquisa; confirmar ao
instalar):

- `onNodesChange` recebe um `NodeChangeset` aplicado com
  `changes.applyTo(nodes)`; `applyNodeChanges` foi removido.
- Stores separados (`useNodesStore`, `useViewportStore`) e hooks `useNode` e
  `useEdge`, que evitam rerender global ao arrastar.
- `changeParent()` para mover um nó entre grupos.
- `onConnectEnd` informa coordenadas do fluxo; um padding de `fitView` em
  número é lido em pixels. O app usa porcentagem (`FIT_PADDING` e
  `FOCUS_PADDING`, em `framing.ts`).
- Os estilos ficam em `@layer xyflow`. `canvas.css` os importa dentro da camada
  `components` do Tailwind, para as classes utilitárias vencerem. Conferido no CSS
  do build, não na tela.

Recursos do pacote Pro (undo/redo pronto, linhas-guia) são apenas exemplos
pagos e não são usados; undo/redo é nosso (seção 8).

## 3. Tipos de nó

Status: implementado (`src/features/canvas/nodes.tsx`), não conferido na tela. Fora
do app desktop não há miniatura. Grupo e texto não podem ser renomeados depois de
criados, e nada entra ou sai de um grupo arrastando (só agrupar e desagrupar).

| Componente | `kind` | Mostra | Dados vêm de |
|---|---|---|---|
| `EntityNode` | `entity` | ícone (`ENTITY_ICON`), cor `var(--cat-<tipo>)`, nome, tipo (de uma conta, com a plataforma), `ReviewBadge` se pendente, `OriginBadge`, contador de vizinhos fora do canvas | `entity` |
| `EvidenceNode` | `evidence` | título, tipo, domínio, data de coleta, início do SHA-256 em mono, miniatura se for imagem | `evidence` e cofre (`blobUrl`) |
| `NoteNode` | `note` | título e primeiras linhas do corpo em texto simples; hipótese mostra `hypothesis_state` (`open`, `supported`, `refuted`, `inconclusive`) | `note` |
| `GroupNode` | `group` | moldura redimensionável (`NodeResizer`), rótulo, cor; recolhível | `canvas_node` |
| `TextNode` | `text` | rótulo livre, sem vínculo com a base | `canvas_node` |

Regras:

- Rótulos de entidade, evidência e nota são lidos da base e renderizados como
  texto (React escapa). Nada vindo de fora é renderizado como HTML.
- Uma conta aparece com a plataforma entre parênteses, como "@ana (GitHub)",
  porque duas contas costumam ter o mesmo handle em sites diferentes. A regra
  está em `entityName` (`src/domain/model.ts`; ver
  [interface.md](interface.md), seção 1.9). `nodeTitle` e `entityNames`
  (`view.ts`) passam por ela. Assim a Lista, as frases de relação, os
  diálogos e o rótulo para leitor de tela dizem "@ana (GitHub)".
- No cartão, o nome fica sozinho na primeira linha e a plataforma vai para a
  linha de baixo (`nodeTitleParts`). Um nome longo não esconde a plataforma,
  e a plataforma não esconde o nome. O chip mostra "(GitHub)" numa segunda
  linha; o cartão completo junta a plataforma ao tipo: "Conta (GitHub)".
- Entidade com exclusão lógica (`deleted_at`) aparece como "entidade excluída",
  com ação "Remover do canvas" ou "Restaurar" (`restoreEntity`).
- Entidade pendente aparece com o selo "Aguardando revisão".
- Pendente e excluído esmaecem só a moldura: fundo translúcido, faixa de cor
  mais fraca e contorno tracejado. Texto e botões ficam com contraste pleno
  (AA); a opacidade no card inteiro deixava o texto pequeno abaixo de 3:1.
- Grupos são do canvas, não da base: agrupar três pessoas não cria uma
  organização.

## 4. Arestas e estilo por status

Status: implementado (`src/features/canvas/edges.tsx`), não conferido na tela. Uma
anotação não pode ser apagada: não há comando para isso.

Três componentes de aresta:

| Componente | Origem | Aparência |
|---|---|---|
| `RelationEdge` | `relation` | estilo pelo status (tabela abaixo), rótulo `relationLabel(type)`, seta no alvo |
| `LinkEdge` | `evidence_entity`, `note_entity` | linha fina em `--faint-foreground`, sem seta, sem rótulo |
| `AnnotationEdge` | `canvas_annotation` | linha fina em `--faint-foreground`, ponta em círculo, rótulo em itálico com ícone de nota |

O estilo segue as formas da interface, não cores. A pesquisa sugeria `claim`
tracejado e hipótese em âmbar tracejado; isso foi descartado para manter a
tinta como único acento e a mesma forma do `StatusMark`.

| Status | Traço | Equivalente na UI |
|---|---|---|
| `fact` | sólido em tinta | quadrado sólido |
| `claim` | vazado: traço largo em tinta com traço interno na cor do fundo | contorno |
| `inference` | tracejado | contorno tracejado |
| `hypothesis` | pontilhado, rótulo sobre chip hachurado | hachura |

Mais regras:

- Pendente: traço com opacidade reduzida, chip do rótulo translúcido com o
  texto em contraste pleno e selo "Aguardando revisão" (o matiz de aviso,
  `--warning`, já usado pelo `ReviewBadge`).
- Rejeitada: oculta por padrão; retratada nunca aparece.
- Espessura não codifica confiança. A confiança aparece no rótulo quando o
  filtro "mostrar confiança" está ligado e sempre no inspector.
- Tipos simétricos (`label` igual a `inverse`, como `knows`, `family_of`,
  `partner_of`, `associated_with`) não têm seta.
- Várias relações entre o mesmo par viram um feixe com contador. Clicar abre a
  lista num popover ao lado do clique; escolher uma a mostra no inspector, que só
  sabe mostrar um registro por vez.
- A anotação nunca usa as formas de status, para não ser lida como afirmação.

## 5. Layout

Status: implementado (`layoutCanvas` em `src/domain/canvas-layout.ts`, comando
`layout`, menu "Arrumar" e transição em `canvas.css`). A transição e o
enquadramento foram conferidos no navegador (Chromium, com o worker); no WebView
do app, ainda não. "Arrumar novos" vale para o que entrou desde que o canvas foi
aberto.

**Decisão.** elkjs num Web Worker, aplicado só aos nós não fixados ou à
seleção. O resultado entra como um comando, com undo.

| Algoritmo ELK | Quando | Observação |
|---|---|---|
| `stress` | padrão | nós fixados ficam parados (`org.eclipse.elk.stress.fixed`) |
| `radial` | rede ego: a partir do nó selecionado | raiz em `rootNodeId` |
| `layered` | cadeias (conta, e-mail, domínio, organização) | `hierarchyHandling: INCLUDE_CHILDREN` respeita grupos |
| `disco` | componentes desconectados lado a lado | opcional |

- O worker carrega o elkjs (cerca de 1,45 MB) fora da thread da interface. A
  CSP já permite `worker-src 'self' blob:`. `src/lib/elk.ts` importa
  `elk-worker.min.js?url` e cria o worker com `workerFactory`. Conferido no build
  do Vite e no Chromium; ainda não conferido no WebView do app. Nos testes (node)
  o mesmo motor roda na própria thread.
- Nós fixados (`pinned = 1`) nunca são movidos por layout, nem do usuário nem
  do agente. Arrastar um nó o fixa; "Soltar" desfaz.
- No elk, `stress.fixed` só segura um nó quando o grafo é conexo. Por isso cada
  componente com nó fixado roda separado e o resultado é deslocado para o nó
  fixado voltar ao seu lugar exato. Os demais componentes rodam juntos.
- Em `layered`, `radial` e `disco` os nós fixados ficam fora do cálculo (a raiz do
  radial só serve de centro). Nenhum algoritmo desvia o resultado dos nós que
  ficaram parados: pode haver sobreposição.
- Um grupo com filho fixado fica parado inteiro.
- A transição dura 220 ms (`--dur-3`); com `prefers-reduced-motion`, os nós
  pulam direto.
- Depois de arrumar, a vista enquadra o resultado: o canvas inteiro, ou só os
  nós arrumados quando o escopo é uma lista (seleção, "Arrumar novos"), como
  Shift+1 e Shift+2. O enquadramento espera os nós começarem a deslizar, porque
  as posições novas só chegam ao React Flow depois que o canvas é lido de novo, e
  desiste depois de 2 s se nada se moveu.
- Nós novos vindos de "Expandir" entram num anel determinístico em volta do
  nó de origem; "Arrumar novos" roda `stress` só neles, com os demais fixos.

## 6. Persistência

Status: implementado. O debounce é de 400 ms (`src/features/canvas/autosave.ts`, com
teste) e grava também ao sair da tela. Arrastar vira um passo de undo com
`move_nodes` e `pin`; a viewport é gravada à parte e não tem undo.

### 6.1 Adições da migração `0004_canvas.sql`

Status: implementado (só schema), com teste em `src/repo/schema-guards.test.ts`.

- `canvas.description` e `canvas.settings` (JSON): filtros, nível de detalhe e
  layout padrão de cada canvas.
- `canvas_node.z` (empilhamento) e `canvas_node.added_by` (para o selo
  "Agente").
- `canvas_annotation`: ligação visual entre nós (`from_node`, `to_node`,
  `label`, `style`, `created_by`), sem valor de afirmação. Não entra em busca,
  revisão nem relatório.
- Trigger `canvas_version_guard`: toda mudança estrutural grava
  `version = esperada + 1`. Se outro escritor já incrementou, o trigger aborta, o
  lote inteiro volta e o repositório lança `ConflictError`.

Para pedidos do agente que precisam de aprovação, reaproveitar a tabela
`approval` (`kind = 'canvas_ops'`, `payload` com `canvas_id`,
`base_version`, `commands` e `rationale`), sem tabela nova.

### 6.2 Escrita

| Mudança | Quando grava | Incrementa `version` | Auditada |
|---|---|---|---|
| Adicionar ou remover nó, agrupar, desagrupar, anotar, esconder relação | na hora, num batch | sim | sim (`create`, `delete`, `link`, `unlink`) |
| Ligar entidades (relação nova) | na hora, no mesmo batch | sim | sim, pelo repositório de relações |
| Posição e tamanho | debounce depois de soltar o arrasto (cerca de 400 ms, a medir) | não | não |
| Cor, fixar, recolher | debounce | não | não |
| Viewport | debounce | não | não |

- Um comando estrutural envia
  `UPDATE canvas SET version = :esperada + 1, updated_at = ? WHERE id = ?` no
  mesmo batch. O comando `db_batch` (`Db::bridge_batch` em
  `src-tauri/src/db.rs`) roda numa transação e volta tudo em caso de erro; os
  drivers de teste (`src/lib/db/testing.ts`) e de navegador
  (`src/lib/db/browser-driver.ts`) também.
- Em `canvas version conflict`, o comando é reaplicado uma vez sobre a versão lida
  de novo. Se os ids não existirem mais, ou se o conflito se repetir, uma faixa
  sobre o canvas explica e oferece "Recarregar".
- Posições usam "último escritor vence" por nó.
- Cada função de `src/repo/` faz o seu próprio `commit()`. Para compor relação, nó
  e versão num batch atômico, `src/repo/statements.ts` tem `relationStmts`, a
  variante de `addRelation` que devolve as statements. `CanvasDraft`
  (`src/repo/canvas-steps.ts`) junta tudo e faz um `commit()` só.
- Posição, tamanho, cor, fixar e recolher podem ir por dois caminhos:
  `saveNodes` (debounce, sem auditoria, sem undo) ou um comando do barramento
  (`move_nodes`, `resize_node`, `set_style`, `pin`, `collapse`), que grava na
  mesma hora e entra no undo. Nenhum dos dois incrementa `version`. Arrastar deve
  mandar `move_nodes` e `pin` no mesmo lote, e a tela precisa gravar o que está
  no debounce antes de mandar outro comando.
- `move_nodes` recebe as coordenadas como são gravadas: relativas ao grupo quando
  o nó tem `parent_id`.
- As queries do canvas declaram `meta.tables` com `CANVAS_TABLES`
  (`src/repo/canvas.ts`), para que `commit()` invalide só o que mudou.

### 6.3 Leitura das arestas

`relationsAmong` serve para poucos ids, mas monta uma lista `IN` com o dobro
de parâmetros, não exclui relações rejeitadas e não filtra investigação. O
canvas usa uma consulta própria, apoiada nos índices `relation_source` e
`relation_target`:

```sql
SELECT r.*
  FROM canvas_node a
  JOIN relation r    ON r.source_id = a.ref_id
  JOIN canvas_node b ON b.canvas_id = a.canvas_id AND b.kind = 'entity'
                    AND b.ref_id = r.target_id
 WHERE a.canvas_id = ? AND a.kind = 'entity'
   AND r.retracted_at IS NULL
   AND r.review_state <> 'rejected'
   AND (r.investigation_id IS NULL OR r.investigation_id = ?)
   AND NOT EXISTS (SELECT 1 FROM canvas_hidden_relation h
                    WHERE h.canvas_id = a.canvas_id AND h.relation_id = r.id);
```

Os filtros de rejeitadas e de investigação mudam conforme a seção 7.2.

Status: implementado em `loadCanvas`, que devolve as relações visíveis, as
escondidas neste canvas (`hidden`) e as ligações de evidência e nota.

## 7. Comportamento

Status: implementado, não conferido na tela.

### 7.1 Vários canvases por investigação

Status: implementado (`CanvasIndexPage.tsx`, `CanvasPicker.tsx`). Um canvas excluído
pode ser restaurado na própria página e na lista "Excluídos".

- `/canvas` lista os canvases da investigação ativa; `/canvas/:id` abre um.
- Criar, renomear, duplicar e excluir (exclusão lógica por `deleted_at`).
- Todo canvas pertence a uma investigação (`investigation_id NOT NULL`). Para
  explorar a base global inteira, o caminho é o explorador Sigma depois do MVP.

### 7.2 Filtros

Status: implementado (`saveFilters`, `parseFilters`, `filteredOut` e
`FiltersPopover.tsx`). A tela também liga a confiança no rótulo e traz de volta as
relações escondidas neste canvas.

Guardados em `canvas.settings.filters`. Filtro nunca apaga nada.

| Filtro | Padrão |
|---|---|
| Tipo de entidade | todos |
| Status da relação | todos |
| Confiança mínima | 0 |
| Estado de revisão | aceitas e pendentes; rejeitadas ocultas |
| Escopo de investigação | relações globais e da investigação do canvas; opção para incluir as de outras investigações |
| Só membros da investigação | desligado |
| Modo | esmaecer (o alternativo é ocultar) |

### 7.3 Expandir nó a partir do banco

Status: implementado (`canvasNeighbors`, o comando `expand` e `ExpandDialog.tsx`).

- "Expandir" (menu do nó ou tecla E) consulta `canvasNeighbors`: as entidades
  ligadas por relação, as evidências e as notas da entidade que ainda não estão
  no canvas, no mesmo escopo das arestas (6.3). Nada sai para a rede.
- Até 25 vizinhos (valor proposto), entram direto; acima disso, abre um
  seletor agrupado por tipo de relação.
- Uma entidade que ainda não é membro da investigação entra nela como `related`
  no mesmo commit, também com `add_nodes`; o undo desfaz as duas coisas.

### 7.4 Grupos e cores

Status: implementado.

- Ctrl+G agrupa a seleção num `GroupNode`; Ctrl+Shift+G desagrupa. Filhos
  usam `parent_id`.
- Grupo recolhido esconde os filhos e liga as arestas à borda do grupo.
- Cor guardada em `style` como nome de token (`{"color": "cat-person"}` ou
  `{"color": "neutral"}`), nunca hexadecimal, para funcionar nos dois temas.
  As opções são os doze `--cat-*` e o neutro. O padrão do `EntityNode` é a
  categoria do tipo.

### 7.5 Clique, seleção e menu

Status: implementado no canvas. Os detalhes de relação e de nota são do inspector
(`RelationDetails` e `NoteDetails`), fora deste documento.

| Gesto | Efeito |
|---|---|
| Clique em nó | `useUi.select({ kind, id })`, que abre o painel Detalhes se nenhum painel estiver aberto |
| Duplo clique em entidade | abre o perfil (`entityHref`) |
| Duplo clique em evidência | abre `evidenceHref` |
| Clique em aresta | seleção `relation` |
| Clique em nota | seleção `note` |
| Menu de contexto do nó | Abrir perfil, Expandir, Fixar ou Soltar, Recolher grupo, Agrupar, Desagrupar, Remover do canvas |
| Menu de contexto da aresta | Ver detalhes, Esconder do canvas, Retratar relação (pede motivo) |
| Menu de contexto do fundo | Adicionar da base, Criar entidade, Adicionar texto, Selecionar tudo, Arrumar, Enquadrar tudo |

### 7.6 Nível de detalhe por zoom

Status: implementado (`useLod` em `context.ts`). Grupo e texto não mudam de forma.

Limiares iniciais, a ajustar com medição:

| Zoom | Nó | Arestas |
|---|---|---|
| 0,75 ou mais | cartão completo | rótulo visível |
| 0,4 a 0,75 | chip com ícone e rótulo curto | sem rótulo, salvo seleção |
| abaixo de 0,4 | ponto na cor da categoria | sem rótulo |

## 8. Undo e redo

Status: implementado (`CanvasBus` em `src/repo/canvas-bus.ts`, botões Desfazer e
Refazer da barra e atalhos). O botão de desfazer mostra o selo "Agente" quando o
próximo passo é dele. O menu Exportar da barra ("Exportar arquivo…" e "Inserir em
relatório…") não passa pelo barramento e não entra no histórico, porque não muda o
canvas; uma imagem inserida sai do rascunho pelo editor do relatório.

- Barramento de comandos em memória, um por canvas, o mesmo para a tela e para
  o agente (`canvasBus`). O lote é montado em memória, e cada passo calcula o
  seu inverso antes do commit.
- Histórico limitado (100 passos); sobrevive a fechar a tela, não a fechar o
  app.
- Ctrl+Z desfaz; Ctrl+Shift+Z ou Ctrl+Y refaz. Só com o foco no canvas.
- Comandos que mexem na base usam ações da base, todas auditadas:
  - desfazer uma relação criada no canvas chama `retractRelation` com o motivo
    "Desfeito no canvas"; refazer chama `restoreRelation`;
  - desfazer a entrada na investigação chama `removeFromInvestigation`.
- Um lote do agente é um passo só, rotulado "Agente: …".
- Se a relação foi editada em outro lugar depois do comando, o undo recusa e
  explica, em vez de sobrescrever. O passo recusado sai do histórico, para não
  travar os anteriores.
- Só uma pessoa desfaz e refaz.

## 9. Exportação

Status: PNG, SVG, JSON e o diálogo de exportação implementados (`ExportDialog.tsx`,
`export-image.ts`, `export.ts`), e "Inserir em relatório…" no menu Exportar
(`ReportDialog.tsx`, descrito no fim desta seção). Importar JSON é planejado.
Nenhuma imagem foi gerada nem salva com o app aberto. No preview do navegador o
diálogo mostra a mensagem "Disponível apenas no app desktop.".

| Formato | Como | Observação |
|---|---|---|
| PNG | `toBlob` em `.react-flow__viewport`, com `getNodesBounds` e `getViewportForBounds`, `pixelRatio: 2` | formato recomendado |
| SVG | `toSvg` | é SVG com `foreignObject`, não vetor puro; outros programas podem não abrir bem |
| JSON | serialização própria | refaz o canvas num banco que tenha as mesmas entidades (mesmos ids) |

- Salvar usa o comando Rust `export_save` (`src-tauri/src/save.rs`). O mesmo
  código salva os relatórios e os arquivos do cofre (`vault_export`), então nomes
  e gravação seguem uma regra só. No webview é `ipc.exportSave(nome, extensão,
  bytes)`: os bytes vão no corpo e o nome e a extensão no cabeçalho `x-export`.
  Responde `false` se o diálogo for fechado.
- O webview sugere um nome e uma extensão da lista (`png`, `svg`, `json`, `md`,
  `html`, `pdf`); outra é recusada ("Formato de exportação desconhecido"). O
  caminho só vem do diálogo nativo, que tem o título "Exportar: o arquivo contém
  dados da investigação" e o filtro do formato.
- O nome perde barras, dois-pontos, caracteres de controle e os outros que o
  Windows proíbe. Fica com até 120 caracteres, sem pontos nem espaços nas
  pontas; se nada sobra, vira `exportacao`. O arquivo sempre termina na extensão
  pedida: se o caminho escolhido não termina nela, ela é acrescentada. Nesse
  caso, um arquivo que já exista com o nome final não é substituído ("Já existe
  um arquivo com este nome e esta extensão").
- As capabilities da janela só liberam os comandos do app e
  `opener:allow-open-url` para links `http` e `https`
  (`src-tauri/capabilities/default.json`). Não há `core:default` nem plugin de
  arquivo ou de diálogo para o webview.
- **Decisão.** A CSP de produção não deixa o `html-to-image` buscar arquivos com
  `fetch` (`connect-src` sem `'self'`). As fontes vão prontas em `fontEmbedCSS`, como
  `data:`, e a CSP do ADR-014 fica como está. Só o subconjunto latino de Inter e
  JetBrains Mono entra. Pelo mesmo motivo as miniaturas de evidência ficam fora da
  imagem. Fontes e biblioteca pesam cerca de 131 kB num chunk carregado só ao
  exportar. Não testado no app.
- A imagem traz o canvas inteiro com os cartões completos, sem seleção, em qualquer
  zoom. O lado maior vai até 4.000 px (o PNG tem o dobro de pixels); acima disso o
  desenho é reduzido. PNG e SVG saem da vista Canvas; JSON sai também da Lista.
  Na Lista, o diálogo avisa antes e não deixa gerar a imagem; se o pedido
  chegar mesmo assim, `export-image.ts` recusa: "Abra a vista Canvas para gerar
  a imagem.". Cartões escondidos por filtro ou grupo fechado ficam fora. Sem
  nenhum cartão visível não há imagem: o diálogo diz isso, e nada vai ao
  cofre.
- O comportamento no WebKit (macOS e Linux) não foi verificado; no Windows o
  WebView2 é Chromium.
- A exportação contém dados pessoais da investigação; o diálogo avisa e nada
  sai do computador sem o usuário escolher o destino.

Inserir em relatório (`ReportDialog.tsx`; ver [relatorios.md](relatorios.md),
seção 5.1):

- Um PNG menor, com lado maior de até 1.600 px (`REPORT_SIDE` em
  `export-image.ts`), vai ao cofre e ao fim da seção Grafo de um rascunho da
  investigação do canvas.
- Com um rascunho, ele já vem escolhido; com mais de um, a pessoa escolhe em
  "Relatório". A legenda começa com o nome do canvas e vira o texto
  alternativo.
- Sem rascunho, o diálogo diz como conseguir um. Sem relatório: "Esta
  investigação ainda não tem relatório. Em Relatórios, crie um com Novo
  relatório e volte aqui." Com todos finalizados: "Os relatórios desta
  investigação estão finalizados. Em Relatórios, abra um e use Nova revisão,
  ou crie um com Novo relatório."
- "Ir para Relatórios" fecha o diálogo e abre os relatórios da investigação do
  canvas, que vira a ativa (`openReportsOf`, `src/app/open-reports.ts`). Sem
  isso, Relatórios listaria os da investigação ativa, que pode ser outra. Uma
  investigação que não está aberta não pode ser a ativa; então a tela lista
  todos os relatórios.
- Quando não há imagem a inserir, uma linha neutra diz por quê e o botão
  Inserir fica desligado: "O canvas está vazio: não há imagem para inserir."
  ou, na Lista, "A imagem sai da vista Canvas. Troque a vista para inserir no
  relatório.".
- No fim, o aviso "Imagem inserida no relatório" traz o título do relatório.
  Uma falha aparece no diálogo, em outra linha, como alerta: "Não foi possível
  inserir a imagem." seguido do detalhe. Se a pessoa fechou o diálogo antes do
  fim, o erro chega como aviso: "Não foi possível inserir a imagem no
  relatório".

Formato JSON (versão 1):

```json
{
  "format": "pontes.canvas",
  "version": 1,
  "exportedAt": "2026-12-02T12:00:00Z",
  "canvas": {
    "id": "01J...",
    "name": "Canvas principal",
    "investigationId": "01J...",
    "viewport": { "x": 0, "y": 0, "zoom": 1 },
    "settings": {}
  },
  "nodes": [
    {
      "id": "01J...", "kind": "entity", "refId": "01J...",
      "x": 120, "y": 80, "w": null, "h": null, "z": 0,
      "parentId": null, "pinned": true, "collapsed": false,
      "style": { "color": "cat-person" },
      "snapshot": { "type": "person", "label": "..." }
    }
  ],
  "relations": [
    {
      "id": "01J...", "sourceId": "01J...", "targetId": "01J...",
      "type": "owns_account", "status": "claim",
      "confidence": 65, "reviewState": "accepted"
    }
  ],
  "hiddenRelationIds": [],
  "annotations": []
}
```

`snapshot` registra o rótulo no momento da exportação; ao importar, a base
vence. De uma entidade, é o `label` gravado, sem a plataforma que a tela
acrescenta.

## 10. Desempenho

Status: parcial. Nós e arestas são memoizados, `nodeTypes` e `edgeTypes` não mudam, só
o que mudou ganha objeto novo (`mergeNodes`, `mergeEdges`, com teste), há nível de
detalhe por zoom e o layout roda no worker. `onlyRenderVisibleElements` está
desligado, à espera de medição. **A taxa de quadros não foi medida**, então o aceite
de 300 nós continua em aberto. Medido uma vez no node, sem navegador, com 300 nós:
montar a vista 0,7 ms, montar e comparar 1,3 ms, layout `stress` 534 ms.

- Aceite do roadmap: 300 nós continuam fluidos.
- Meta: de centenas até cerca de 1.000 nós, com nós memoizados, stores
  separados da v13, nível de detalhe por zoom, layout no worker e
  `onlyRenderVisibleElements` quando ajudar.
- A pesquisa marca esses números como não verificados: 100 nós triviais,
  1.000 viáveis com as técnicas acima, 10.000 inviáveis no React Flow.
- Acima disso, depois do MVP, um explorador separado com Sigma 4 e graphology
  (WebGL), só leitura, para a base global. O canvas continua sendo a área de
  trabalho editável.

## 11. Controle pelo agente

Status: implementado. O lado do canvas (`applyAgentCanvas` e `readCanvasForAgent`)
fica em `src/repo/canvas-agent.ts`, e o barramento em `src/repo/canvas-bus.ts`, para o
runtime do agente não importar telas; a tela importa os dois de lá, sem reexportação
em `src/features/canvas/`. O `focus` do agente usa o enquadramento de "Arrumar"
(seção 5), que espera as posições novas chegarem ao React Flow: lido o canvas de
novo, enquadra quando cada nó está no store do React Flow, no lugar do canvas que a
base dá e já medido (`placed` em `src/features/canvas/framing.ts`, com teste). O
lugar soma o do grupo: o layout move o grupo, e o que está dentro vai junto sem
mudar a posição própria. Um nó escondido (num grupo recolhido ou pelos filtros)
nunca é medido nem enquadrado, e a espera não conta com ele. Passados 2 s,
enquadra o que houver. Esse enquadramento não foi visto no navegador nem no
WebView. As ferramentas `canvas_read` e `canvas_apply` estão em
`src/agent/tools/canvas.ts`, na tarefa "Organizar canvas" ([`agente.md`](agente.md),
seção 6). A camada de proposta é `AgentBar.tsx`. A proposta vive na memória da tela:
fechar o canvas a descarta, e o que foi gravado continua no histórico de undo e na
Revisão. "Desfazer tudo" só aparece enquanto o lote é o próximo passo de undo.

**Decisão.** O agente controla o canvas com comandos estruturados que passam
pelo mesmo barramento do usuário. Comandos de visão aplicam na hora, com selo
e undo; comandos que criam afirmações geram relações pendentes, que só valem
depois de aceitas por uma pessoa.

### 11.1 Regras

- O ator é definido pelo nosso código (`agent:<runId>`), a partir do run em
  execução. O modelo nunca escolhe o ator; o schema do pedido nem tem esse
  campo.
- Validação com zod em TypeScript, com `.strict()`. A pesquisa sugeria validar
  no Rust; aqui o loop do agente e o barramento são TypeScript (ADR-009), e os
  triggers do banco continuam como última barreira. Eles conferem `origin` e
  `updated_by`, que o próprio TS grava; garantia contra um webview
  comprometido exigiria comandos Rust específicos (ADR-002).
- Ids precisam existir. O agente só adiciona entidades, evidências e notas que já
  são da investigação ou vizinhas de nós que já estão no canvas, e só cita
  evidência dentro do mesmo alcance.
- Limites por chamada: 50 comandos, 100 nós novos, `ttlMs` de `highlight` até 10 s.
  Passar do limite recusa o lote inteiro com o erro `limit`.
- `connect` sempre cria relação pendente, com status `hypothesis`, `inference`
  ou `claim`. Os triggers `relation_machine_no_fact_*` impedem `fact`. Aceitar é
  `reviewRelation`, que recusa ator de máquina.
- O agente não remove nós, não esconde nem retrata relações, não move nós
  fixados e não escreve texto no canvas (sem `annotate` nem `TextNode`). Texto
  do agente aparece só na justificativa, como texto simples.
- `highlight` e `focus` são efêmeros e não são gravados.
- `canvas_read` devolve um resumo mínimo: ids, tipos, rótulos, status,
  confiança e quais nós estão fixados. Nunca devolve conteúdo de evidência nem
  corpo de nota. O rótulo de uma entidade é o nome da tela (`entityName`, em
  `src/repo/canvas-agent.ts`): uma conta chega ao modelo como "@ana (GitHub)".
- O provedor do modelo é um terceiro. O resumo de `canvas_read` sai da
  máquina: entra cortado no histórico, fica em `agent_tool_call` e aparece no
  painel do agente como o resto do contexto ([`agente.md`](agente.md),
  seção 9). Rótulos de entidade podem ser nomes de pessoas.

> "O acesso dos agentes aos dados deve ser limitado às ações necessárias.
> Pesquisas externas não devem enviar automaticamente o conteúdo integral de
> uma investigação a terceiros."

> "O agente nunca deverá transformar automaticamente uma hipótese em fato.
> Mudanças destrutivas, consolidação de identidades e operações externas
> sensíveis deverão exigir aprovação."

### 11.2 Fluxo

1. O agente chama `canvas_read` (permissão `read`).
2. O agente chama `canvas_apply` (permissão `write`) com `rationale` e
   `commands`.
3. O código valida, carimba o ator e executa tudo como um lote atômico sobre a
   versão que o agente leu. Se o canvas mudou desde então, responde
   `version_conflict` com o canvas atual, para o agente tentar de novo.
4. A camada de proposta destaca o que mudou e lista o lote: "Agente adicionou
   5 nós, agrupou 3 e propôs 2 relações", com a justificativa e a marca de
   taint se o run leu conteúdo externo (`agent_run.tainted`).
5. O usuário escolhe "Manter", "Desfazer tudo" (um passo de undo) ou aceita e
   rejeita cada relação proposta. As relações pendentes também aparecem na
   Revisão, com o mesmo estado.
6. Se o canvas não estiver aberto, os comandos persistentes valem e os
   efêmeros são descartados.

### 11.3 Tipos dos comandos

```ts
import type { Actor } from "@/repo/core";
import type { EntityType } from "@/domain/model";

type NodeId = string; // canvas_node.id
type Point = { x: number; y: number };
type ColorToken = "neutral" | `cat-${EntityType}`;
type DraftStatus = "hypothesis" | "inference" | "claim"; // nunca "fact"
type NodeRef =
  | { kind: "entity"; id: string }
  | { kind: "evidence"; id: string }
  | { kind: "note"; id: string };

export type CanvasCommand =
  | { op: "add_nodes"; nodes: { ref: NodeRef; at?: Point; parentId?: NodeId }[] }
  | { op: "remove_nodes"; nodeIds: NodeId[] } // só usuário
  | { op: "move_nodes"; moves: { nodeId: NodeId; x: number; y: number }[] }
  | { op: "resize_node"; nodeId: NodeId; w: number; h: number }
  | {
      op: "connect"; // cria relação na base
      from: NodeId;
      to: NodeId;
      type: string; // RELATION_TYPES[].type
      status?: DraftStatus; // padrão "hypothesis"
      confidence?: number; // 0 a 100
      evidenceIds?: string[];
    }
  | { op: "link_evidence"; evidenceNode: NodeId; entityNode: NodeId }
  | { op: "annotate"; from: NodeId; to: NodeId; label?: string } // só usuário
  | { op: "add_text"; label: string; at: Point } // só usuário
  | { op: "group"; nodeIds: NodeId[]; label: string; color?: ColorToken }
  | { op: "ungroup"; groupId: NodeId }
  | { op: "collapse"; groupId: NodeId; collapsed: boolean }
  | { op: "set_style"; nodeIds: NodeId[]; color: ColorToken }
  | { op: "pin"; nodeIds: NodeId[]; pinned: boolean }
  | { op: "hide_relations"; relationIds: string[]; hidden: boolean } // só usuário
  | {
      op: "layout";
      algorithm: "stress" | "radial" | "layered" | "disco";
      scope: { kind: "unpinned" } | { kind: "nodes"; nodeIds: NodeId[] };
      rootNodeId?: NodeId; // radial
    }
  | { op: "expand"; nodeId: NodeId; relationTypes?: string[]; limit?: number }
  | { op: "highlight"; nodeIds?: NodeId[]; relationIds?: string[]; ttlMs?: number } // efêmero
  | { op: "focus"; nodeIds: NodeId[] }; // efêmero

/** O que o barramento executa. `actor` vem do nosso código. */
export interface CommandBatch {
  canvasId: string;
  baseVersion: number; // canvas.version lido pelo emissor
  actor: Actor;
  label: string; // rótulo do passo de undo
  rationale?: string; // só agente; mostrado como texto simples
  commands: CanvasCommand[];
}

/** O subconjunto que o agente pode pedir. */
export type AgentCanvasOp =
  | "add_nodes" | "connect" | "group" | "layout" | "expand" | "highlight" | "focus";
export type AgentCanvasCommand = Extract<CanvasCommand, { op: AgentCanvasOp }>;

/** Entrada de `canvas_apply`: sem actor, sem canvasId, sem versão. */
export interface AgentCanvasRequest {
  rationale: string;
  commands: AgentCanvasCommand[];
}

export type CommandResult =
  | { ok: true; version: number; nodeIds: NodeId[]; relationIds: string[] }
  | {
      ok: false;
      error: "version_conflict" | "not_found" | "forbidden" | "invalid" | "limit";
      message: string;
    };
```

O `canvasId` do agente vem da sessão (`agent_session`) e da investigação em
foco, não do modelo. `layout` vindo do agente ignora nós fixados mesmo que
apareçam em `nodeIds`.

## 12. Atalhos do canvas

Status: implementado (`src/features/canvas/keyboard.ts`), não conferido na tela. Valem
só com o foco no canvas. O canvas não usa `g`, porque o shell usa `g` como prefixo de
navegação.

Com o foco no canvas (dentro de `.react-flow`), o shell ignora os acordes com
`g`, Ctrl+K, Ctrl+B e Ctrl+I, então `g` seguido de `e` não navega. Status:
implementado (`mayFire` em `src/app/shell/shortcuts.ts`, com teste). A regra olha
o elemento focado: a tela põe o foco no canvas ao abrir, ao clicar no fundo e ao
fechar um diálogo.

| Atalho | Ação |
|---|---|
| Ctrl+Z | Desfazer |
| Ctrl+Shift+Z ou Ctrl+Y | Refazer |
| Ctrl+G / Ctrl+Shift+G | Agrupar / desagrupar |
| Delete ou Backspace | Remover do canvas (a entidade fica); com uma aresta selecionada, esconder a relação neste canvas |
| Ctrl+A | Selecionar tudo |
| Esc | Cancelar ligação em curso ou limpar seleção |
| Setas | Mover nós selecionados (teclado do React Flow) |
| Tab | Percorrer nós |
| Enter | Mostrar o item focado no painel Detalhes; de novo no mesmo item, abrir o perfil |
| E | Expandir o nó focado |
| L | Layout padrão (`stress`) nos nós não fixados |
| P | Fixar ou soltar |
| Shift+1 / Shift+2 | Enquadrar tudo / enquadrar seleção |

Exportar não tem atalho: fica no menu Exportar da barra, com "Exportar arquivo…" e
"Inserir em relatório…".

Dos atalhos globais, só Ctrl+J continua valendo com o foco no canvas.

## 13. Acessibilidade

Status: implementado (rótulos em `view.ts`, vista em `CanvasList.tsx`); não conferido
com leitor de tela. A Lista mostra e filtra, abre o item em Detalhes e o perfil, mas
não agrupa, fixa nem liga: isso se faz na vista Canvas, também só com o teclado
("Ligar os dois" na barra da seleção).

- Navegação por teclado do React Flow (foco em nós e arestas, mover com
  setas).
- Cada nó tem rótulo para leitor de tela, por exemplo "Pessoa: Ana, 3
  relações, aguardando revisão" ou "Conta: @ana (GitHub), 1 relação".
- O status da aresta é forma mais texto: o rótulo e o inspector dizem
  "Hipótese", "Alegação" etc.
- Cor de categoria sempre acompanhada de ícone e do tipo em texto.
- O botão Exportar da barra só tem ícone; o rótulo "Exportar" está no
  `aria-label` e na dica. Ele abre um menu com "Exportar arquivo…" e "Inserir
  em relatório…".
- Vista "Lista" equivalente ao canvas: tabela de nós e relações com os mesmos
  filtros, para quem não usa o grafo.

## 14. Fora do escopo do M3

- Explorador global com Sigma (depois do MVP).
- Edição simultânea em mais de uma janela.
- Exportar o canvas em PDF. A imagem do canvas chega a um PDF pelo relatório:
  "Inserir em relatório…", no menu Exportar da barra.
- Linhas-guia e alinhamento automático.

## 15. Observações sobre o código atual

- `relationsAmong` inclui relações rejeitadas e não filtra investigação; quem
  usar para relatório precisa filtrar (ver 6.3).
- `setNoteEntities` substitui o conjunto inteiro; o comando de ligar nota
  precisa enviar as entidades atuais mais a nova.
