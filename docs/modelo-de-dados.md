# Modelo de dados

O banco é um único arquivo SQLite local (`pontesosint.db`, na pasta de dados do
app). A fonte da verdade do schema são os arquivos em `src-tauri/migrations/`. Toda
regra de negócio que escreve no banco está nos repositórios TypeScript em
`src/repo/`. Este documento descreve o schema como ele está construído hoje e
como os repositórios o usam. O que ainda é plano está marcado como tal.

Legenda: **Status: implementado** (existe e tem teste ou uso), **Status:
parcial** (existe só em parte, por exemplo tabela sem repositório) e **Status:
planejado (Mx)** (marco em que entra).

## Resumo

- Uma base de conhecimento **global**. Investigações são espaços de trabalho
  sobre ela: agrupam entidades, evidências e notas, mas não são donas dos fatos.
- Cada informação sobre uma entidade é **uma linha própria** (`attribute` ou
  `relation`) com status epistêmico, confiança, origem e citações de evidência.
- Por convenção, toda escrita passa pelos repositórios. Cada função monta a
  mudança e a linha de `audit_log` (`auditStmt`) num mesmo lote, e `commit()`
  em `src/repo/core.ts` executa esse lote numa **única transação**. O bridge
  aceita qualquer SQL de linhas permitido pelo authorizer, então a regra é do
  código, não do banco, e há escritas sem auditoria própria (seção 8).
- As invariantes que não podem depender da interface também estão **no banco**
  (triggers) e **no bridge** (authorizer em `src-tauri/src/db.rs`).
- Correção é **retratação com motivo**, não edição silenciosa nem exclusão.
  Merge de identidades é **julgamento reversível**, nunca reescrita de linhas.

## 1. Acesso ao banco

Status: implementado.

| Ambiente | Driver | Como aplica as migrações |
|---|---|---|
| App desktop | `src/lib/db/tauri-driver.ts` chama `db_select`, `db_execute`, `db_batch` | `Db::migrate()` em `src-tauri/src/db.rs`, com SQL embutido por `include_str!` |
| Testes (vitest) | `MemoryDriver` em `src/lib/db/testing.ts` (better-sqlite3 em memória) | lê `src-tauri/migrations/*.sql` em ordem |
| Preview no navegador (só dev) | `src/lib/db/browser-driver.ts` (SQLite WASM) | `import.meta.glob` dos mesmos arquivos |

Os três implementam a interface `SqlDriver` de `src/lib/db/driver.ts`:
`select` (só aceita comando somente leitura), `execute` e `batch` (tudo ou
nada). Parâmetros são convertidos igual nos dois lados: booleano vira 0/1,
objeto e array viram texto JSON, BLOB volta como hex.

No app, a conexão abre com `journal_mode = WAL`, `synchronous = NORMAL`,
`foreign_keys = ON`, `busy_timeout = 5000` e `trusted_schema = OFF`. Comandos
vindos do webview passam por `authorize_bridge`:

- leitura e escrita de linhas são permitidas;
- `INSERT`, `UPDATE` e `DELETE` em `_migrations`, `sqlite_master`,
  `sqlite_schema` e `agent_egress` são negados, e `UPDATE` e `DELETE` em
  `audit_log` também;
- todo `PRAGMA` é negado, exceto cinco leituras sem valor que o FTS5 faz
  internamente (`data_version`, `page_size`, `page_count`, `freelist_count`,
  `schema_version`);
- DDL, `ATTACH`/`DETACH`, controle de transação e savepoints, `VACUUM`,
  `load_extension` e qualquer ação desconhecida são negados.

`db_select` só aceita comando somente leitura e recusa resultados com mais de
50.000 linhas (`MAX_ROWS`).

Decisão: um bridge de SQL cru, porém vigiado, mais repositórios TypeScript, e
não comandos Rust tipados. O relatório `pesquisa/desktop-stack.md` recomendava
comandos tipados e nenhum bridge de SQL. Escolhemos o bridge para que uma
única camada de repositórios rode no Rust, no better-sqlite3 dos testes e no
WASM do preview, com authorizer e triggers garantindo as invariantes que não
podem depender da interface. O custo: o webview precisa continuar sendo código
confiável, porque quem roda código nele escreve qualquer linha permitida e
declara qualquer ator. Registro da decisão: ADR-002 em
[decisoes.md](decisoes.md).

Convenções do schema:

- IDs são ULIDs gerados no TypeScript (`newId = monotonicFactory()` em
  `src/repo/core.ts`). As exceções são `search_doc`, que precisa de `rowid`
  inteiro estável para o FTS5, e `entity_key`, cuja chave primária é a
  própria chave de deduplicação.
- Datas são texto ISO-8601 UTC (`nowIso()` em `src/lib/utils.ts`, que usa
  `new Date().toISOString()`).
- Colunas JSON (`data`, `qualifiers`, `style`, `input`, `stats`, `content`,
  `payload`, `doc`, `value`) têm `CHECK (json_valid(...))`.

## 2. Princípios

Status: implementado, com os limites listados na seção 7.

### Base global e investigações

Entidades, atributos, relações e evidências existem uma vez só. Uma pessoa que
aparece em duas investigações é a mesma linha de `entity`, ligada às duas por
`investigation_entity`. `entityInvestigations()` em `src/repo/entities.ts`
lista essas ocorrências cruzadas.

Atributos e relações têm `investigation_id`: `NULL` significa que a afirmação é
global; preenchido, ela vale só naquela investigação. `listAttributes()` com
filtro de investigação devolve as globais mais as daquela investigação. Hoje
nada obriga o escopo; a pesquisa recomenda que hipóteses e inferências fiquem
presas à investigação até serem promovidas.

### Proveniência em tudo

| Coluna | Onde | Significado |
|---|---|---|
| `origin` | `entity`, `attribute`, `relation`, `evidence`, `note` | `user`, `agent`, `tool` ou `import`, derivado do ator por `originOf()` |
| `origin_ref` | mesmas tabelas | o que vem depois de `:` no ator, por `originRef()`. Para `agent:<run>` é o id do run |
| `updated_by` | tabelas editáveis | ator da última escrita (`user`, `agent:<run>`, `tool:<run>`, `system`) |
| `created_by` | `citation`, `canvas_annotation` | ator que criou a citação ou a ligação desenhada |
| `collector` | `evidence` | ator que coletou |
| `added_by` | `investigation_entity`, `canvas_node` | ator que adicionou o membro ou o nó |
| `audit_log.actor` | todas as escritas via repositório | histórico completo |

O ator é sempre definido pelo nosso código TypeScript, nunca escolhido pelo
modelo de linguagem (ver `Ctx` em `src/repo/core.ts`).

O comentário da coluna `origin_ref` no schema diz `tool_run.id /
agent_tool_call.id`. O código grava o id do run: `tool_run.id` para
`tool:<run>` (`src/repo/tools.ts`) e `agent_run.id` para `agent:<run>` (o ator
é montado em `src/agent/drive.ts`). Uma linha escrita pelo agente aponta para a
execução, não para a chamada de ferramenta exata.

### Status epistêmico

Toda afirmação (`attribute`, `relation`) tem `status`, com `CHECK` no banco.

| Valor | Rótulo (`STATUS_LABEL`) | Dica na interface (`STATUS_HINT`) | Forma na interface |
|---|---|---|---|
| `fact` | Fato | Verificado por você com evidência | sólida |
| `claim` | Alegação | Afirmado por uma fonte, não verificado | contorno |
| `inference` | Inferência | Deduzido de outros dados | tracejada |
| `hypothesis` | Hipótese | Suposição a confirmar | hachurada |

A forma (e não a cor) distingue o status, em `src/components/domain/status.tsx`.

O padrão ao criar é `claim` (`addAttribute`, `addRelation`). Só uma pessoa
registra ou promove `fact`. A promoção feita pelo usuário fica no histórico
como ação `promote`, separada de `update`. Regra do spec: "O agente nunca
deverá transformar automaticamente uma hipótese em fato."

### Confiança: quatro eixos separados

| Eixo | Coluna | Escala | Avalia |
|---|---|---|---|
| Confiabilidade da fonte | `source.reliability` | Admiralty A a F (padrão `F`) | quem publicou |
| Credibilidade da informação | `attribute.credibility`, `relation.credibility` | Admiralty 1 a 6 | aquela informação |
| Status | `status` | fato, alegação, inferência, hipótese | o tipo de afirmação |
| Confiança | `confidence` em `attribute`, `relation`, `note` | inteiro 0 a 100 | ordenação e filtro |

Os repositórios arredondam e limitam os valores (`clampConfidence`,
`clampCredibility` em `src/repo/statements.ts`). A separação segue a pesquisa
(OpenCTI põe confiabilidade no autor e confiança no objeto; o código Admiralty
avalia cada descritor isoladamente).

Nos relatórios (M8), a probabilidade usa os sete termos do ICD 203
(`LIKELIHOOD` em `src/domain/report/doc.ts`), e a confiança da análise (alta,
moderada ou baixa) vai numa frase separada. Quem escreve escolhe os dois numa
lista; nada é derivado da coluna `confidence`. Ver
[relatorios.md](relatorios.md).

### review_state

`entity`, `attribute`, `relation` e `note` têm `review_state` (`pending`,
`accepted`, `rejected`, padrão `accepted` no schema). O repositório grava
`pending` quando o ator é máquina (`defaultReviewState()`), e só uma pessoa
aceita ou rejeita (`reviewEntity`, `reviewAttribute`, `reviewRelation`,
`reviewNote`; em lote, `reviewMany` em `src/repo/review.ts`).

A tela Revisão (`src/features/review/`) tem três abas: Pendentes, Aprovações e
Duplicatas. `listPending()` monta a fila de Pendentes. O selo da barra lateral
soma `pendingCounts()` (entidades, atributos, relações e notas pendentes, sem
as excluídas) e os pedidos do agente à espera (`reviewBadgeCount` em
`src/features/review/approvals.ts`). Acima de 99 o selo mostra "99+". O leitor
de tela ouve o nome com o número, por exemplo "Revisão, 3 pendentes" (`navName`
em `src/app/shell/nav.ts`). `pendingReview()` em `src/repo/statements.ts` lista
atributos e relações pendentes para a leitura do agente.

`evidence` e `citation` não têm `review_state`.

### Retratar em vez de apagar

Atributos e relações não são editados para "consertar" um erro: são retratados
com motivo obrigatório (`retractAttribute`, `retractRelation` gravam
`retracted_at` e `retraction_reason`, e o motivo vai para `audit_log.reason`).
Linhas retratadas saem das listas e da busca e podem voltar com
`restoreAttribute` / `restoreRelation`. Entidades, evidências, notas e
investigações usam exclusão lógica (`deleted_at`) e voltam com `restoreEntity`,
`restoreEvidence`, `restoreNote` e `restoreInvestigation`. Exclusão física só
existe para atributo, relação e citação. Retratar, restaurar e excluir são
exclusivos do usuário.

### Histórico

As escritas via repositório gravam em `audit_log` o ator, a ação, a tabela, o
id, o antes, o depois e o motivo, na mesma transação. Detalhes na seção 8.

## 3. Mapa das tabelas

| Tabela | Propósito | Repositório | Status |
|---|---|---|---|
| `investigation` | espaço de trabalho | `src/repo/investigations.ts` | implementado |
| `investigation_entity` | membros da investigação, com papel | `investigations.ts`, `entities.ts` | implementado |
| `investigation_evidence` | evidências da investigação | `investigations.ts`, `evidence.ts` | implementado |
| `entity` | pessoas, contas, organizações, seletores | `src/repo/entities.ts` | implementado |
| `entity_key` | toda chave de deduplicação de cada registro, com um dono por chave | `src/repo/entities.ts` | implementado (`0011`) |
| `attribute` | afirmação "entidade tem prop = valor" | `src/repo/statements.ts` | implementado |
| `relation` | afirmação "A tipo B" | `src/repo/statements.ts` | implementado |
| `source` | origem e confiabilidade | `src/repo/evidence.ts` | implementado |
| `evidence` | metadados de cada artefato coletado | `src/repo/evidence.ts` | implementado |
| `evidence_entity` | evidência menciona entidade | `src/repo/evidence.ts` | implementado |
| `citation` | afirmação ou nota apoiada por evidência | `evidence.ts`, `statements.ts` | implementado |
| `note`, `note_entity` | notas, observações, hipóteses, conclusões | `src/repo/notes.ts` | implementado |
| `match_judgement`, `match_signal` | resolução de identidade | `src/repo/matches.ts` | implementado (M5) |
| `canvas` | um ou mais canvas por investigação | `src/repo/canvas.ts` | implementado (M3) |
| `canvas_node`, `canvas_hidden_relation`, `canvas_annotation` | nós, arestas ocultas e ligações desenhadas | `canvas.ts`, `canvas-steps.ts`, `canvas-commands.ts` | implementado (M3) |
| `tool_run`, `tool_result` | execuções de integrações OSINT | `src/repo/tools.ts` | implementado (WhatsMyName); tela em `src/features/tools/` |
| `agent_session`, `agent_message`, `agent_run`, `agent_step`, `agent_tool_call`, `agent_egress`, `approval` | agente, registro de saída e aprovações | `src/repo/agent.ts`, `approvals.ts`; `agent_egress` só pelo Rust (`src-tauri/src/egress.rs`) | implementado (M7) |
| `report`, `report_version`, `report_citation`, `report_export` | relatórios, versões congeladas, citações e exportações | `src/repo/reports.ts` e `report-*.ts` | implementado (M8) |
| `tag`, `tagging` | etiquetas | `src/repo/tags.ts` | implementado; edição no perfil, no painel Detalhes, nas evidências, nas notas e na visão geral da investigação |
| `setting` | preferências chave/valor JSON | `getSetting`, `setSetting` em `src/repo/audit.ts` | implementado |
| `audit_log` | histórico append-only | `auditStmt` em `core.ts`, leitura em `audit.ts` | implementado |
| `search_doc`, `search_fts`, `search_tri` | busca global | triggers + `src/repo/search.ts` | implementado |
| `_migrations` | controle de migrações | `src-tauri/src/db.rs` | implementado |

## 4. Diagrama ER

Tabelas principais. Linhas tracejadas são referências polimórficas
(`citation.target_type` + `target_id`), sem chave estrangeira.

```mermaid
erDiagram
  investigation ||--o{ investigation_entity : "membros"
  entity ||--o{ investigation_entity : "participa"
  entity ||--o{ entity_key : "chaves"
  investigation ||--o{ investigation_evidence : "inclui"
  evidence ||--o{ investigation_evidence : "participa"
  investigation |o--o{ note : "investigation_id"
  investigation |o--o{ attribute : "escopo"
  investigation |o--o{ relation : "escopo"
  investigation ||--o{ canvas : "tem"
  entity ||--o{ attribute : "entity_id"
  entity ||--o{ relation : "source_id"
  entity ||--o{ relation : "target_id"
  source |o--o{ evidence : "source_id"
  evidence |o--o{ evidence : "derived_from"
  evidence ||--o{ evidence_entity : "menciona"
  entity ||--o{ evidence_entity : "aparece em"
  evidence ||--o{ citation : "evidence_id"
  attribute ||..o{ citation : "alvo"
  relation ||..o{ citation : "alvo"
  note ||..o{ citation : "alvo"
  note ||--o{ note_entity : "cita"
  entity ||--o{ note_entity : "aparece em"
  entity ||--o{ match_judgement : "a_id, b_id"
  match_judgement ||--o{ match_signal : "sinais"
  canvas ||--o{ canvas_node : "nós"
  canvas ||--o{ canvas_hidden_relation : "oculta"
  relation ||--o{ canvas_hidden_relation : "aresta"
```

`audit_log` e `search_doc` não aparecem: referenciam qualquer tabela por
`tbl`/`row_id` e `ref_id`, sem chave estrangeira.

## 5. Tabelas em detalhe

### 5.1 investigation

Status: implementado. Telas em `src/features/investigations/`.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `id` | ULID | |
| `title` | `NOT NULL`, `CHECK (length(trim(title)) > 0)` | |
| `purpose` | texto | por que a investigação existe (base legal ou ética) |
| `summary` | texto | |
| `status` | `active`, `paused`, `closed`, `archived` (padrão `active`) | `listInvestigations` ordena nessa ordem |
| `created_at`, `updated_at`, `deleted_at` | ISO-8601 | exclusão lógica |

`createInvestigation()` cria junto, na mesma transação, um `canvas` chamado
"Canvas principal". `listInvestigations()` devolve contagens de entidades,
pessoas, evidências e notas ignorando linhas excluídas. Excluir é lógico e só o
usuário pode (`deleteInvestigation`). Uma exclusão física, que o repositório não
oferece, apagaria em cascata canvas, notas, relatórios, sessões do agente,
membros e afirmações com escopo nela; `tool_run` e `match_judgement` ficariam
com `investigation_id = NULL`.

### 5.2 investigation_entity e investigation_evidence

Status: implementado.

| Tabela | Colunas | Regras |
|---|---|---|
| `investigation_entity` | `investigation_id`, `entity_id`, `role`, `added_at`, `added_by` | PK (`investigation_id`, `entity_id`); `role` em `subject`, `related`, `reference` (padrão `related`); índice por `entity_id` |
| `investigation_evidence` | `investigation_id`, `evidence_id`, `added_at` | PK composta; sem `added_by` |

Funções: `addToInvestigation`, `setMemberRole`, `removeFromInvestigation`,
`memberRoles`, `addEvidenceToInvestigation`, `removeEvidenceFromInvestigation`.
`createEntity` e `createEvidence` aceitam `investigationId` e criam o vínculo
na mesma transação.

### 5.3 entity

Status: implementado. Telas em `src/features/entities/`.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `id` | ULID | |
| `type` | `CHECK` com os 12 tipos abaixo | |
| `label` | `NOT NULL`, não vazio | nome exibido |
| `dedupe_key` | `UNIQUE`, pode ser `NULL` | só seletores têm |
| `summary` | texto | |
| `data` | JSON válido, padrão `'{}'` | campos identificadores do tipo |
| `origin`, `origin_ref`, `review_state`, `updated_by` | ver seção 2 | |
| `canonical_id` | texto | raiz do grupo de identidade: o registro mais antigo do grupo; `NULL` fora de um grupo (seção 10) |
| `created_at`, `updated_at`, `deleted_at` | ISO-8601 | exclusão lógica |

Índices: `entity_type` (parcial, `WHERE deleted_at IS NULL`) e
`entity_canonical`. O índice único de `dedupe_key` não é parcial: inclui linhas
excluídas.

**Tipos e chave de deduplicação** (`dedupeKeys()` em `src/domain/normalize.ts`;
`dedupeKey()` dá a primeira, a principal, que fica em `dedupe_key`):

| `type` | Rótulo | Campos em `data` (`EntityData` em `src/domain/model.ts`) | `dedupe_key` |
|---|---|---|---|
| `person` | Pessoa | livre | nunca |
| `account` | Conta | `platform`, `handle`, `url`, `platform_id`, `id_scheme`, `display_name`, `status` | a do id, `account:<platform>#<id>` se o id estiver no esquema principal da plataforma ou `account:<platform>#<esquema>:<id>` se estiver em outro; depois a do handle, `account:<platform>:<handle>`; sem `platform`, nenhuma |
| `organization` | Organização | livre | nunca |
| `email` | E-mail | `address` | `email:<endereço em minúsculas>` |
| `phone` | Telefone | `number` | `phone:<dígitos>`, com `+` na frente só se a entrada tinha; exige ao menos 5 dígitos |
| `domain` | Domínio | `name` | `domain:<host sem esquema, porta, caminho e www.>` |
| `url` | URL | `url` | `url:<normalizeUrl(...)>` |
| `location` | Local | `lat`, `lon` | nunca |
| `event` | Evento | `date` | nunca |
| `document`, `image`, `other` | Documento, Imagem, Outro | livre (`EntityData` também declara `evidence_id`) | nunca |

Regras de normalização usadas na chave: `normalizeHandle` tira todos os `@`
iniciais e põe em minúsculas; `normalizePlatform` põe em minúsculas e troca `twitter` por
`x`; `normalizeUrl` põe host em minúsculas, tira `www.`, fragmento, porta
padrão e barra final, e acrescenta `https://` quando falta esquema;
`normalizePhone` mantém só os dígitos, com `+` na frente quando a entrada
começava com `+`. Para e-mail, telefone, domínio
e URL, se `data` não tem o campo, a chave usa o rótulo; conta nunca usa o
rótulo.

**ID na plataforma** (`src/domain/platform-id.ts`). Um id só significa algo
dentro do seu esquema: o GitHub dá à mesma conta um número e um `node_id`, um
id local do Mastodon só é único no servidor dele, e o Steam escreve a mesma
conta de três jeitos. `id_scheme` guarda o esquema como `tipo` ou
`tipo@servidor` (`local@fosstodon.org`); vazio, `resolvePlatformId()` deduz o
esquema pela forma do id, e um esquema que precisa de servidor nunca é
deduzido. Cada id vai para uma grafia canônica: Steam ID2 e ID3 viram ID64,
o número de 13 dígitos do Telegram (`-100N`, ou seja −(10¹² + N)) vira o
canal `N`, enquanto um negativo de até 12 dígitos é grupo, mesmo começando
por 100; Reddit perde o `t2_`, a URI de ator do
Mastodon passa por `normalizeUrl`. Plataformas fora da tabela `RULES` têm um
esquema só, `id`, que aceita qualquer valor. Um id cujo esquema não se sabe
(número solto no Mastodon, texto num campo numérico do GitHub) não forma chave
nem entra na comparação de registros. O esquema principal de cada plataforma é
escrito sem prefixo na chave, então as chaves gravadas antes dos esquemas
continuam valendo. Uma afirmação `platform_id` leva o esquema em
`qualifiers.scheme`; sem ele, vale a dedução pela forma do id
(`compareProfiles`, `src/repo/matches.ts`).

**De onde vem o id.** De quem digita ("ID na plataforma" e "Tipo de ID"), do
endereço de um perfil que traz o id (`accountFromUrl`, em
`src/features/entities/new-entity-draft.ts`: `x.com/i/user/<n>`,
`facebook.com/profile.php?id=<n>`, `youtube.com/channel/UC…`,
`steamcommunity.com/profiles/<n>`, `discord.com/users/<n>`,
`bsky.app/profile/did:…`), do agente (`propose_entity`, que cria uma
proposta pendente) e da busca de nome de usuário
(`docs/ferramentas-osint.md`, seção 3.8). Nenhuma dessas origens muda um
registro que já existe: `createEntity()` devolve o existente sem tocar em
`data`. A busca deixa o id também como afirmação `platform_id` pendente,
para uma pessoa revisar.

**Chaves de um registro** (`entity_key`, migração `0011`). Uma conta com id
tem duas chaves: a do id, que é a principal, e a do handle. `entity_key`
guarda todas, cada uma com um só dono (`key` é a chave primária;
`entity_id` com `ON DELETE CASCADE` e o índice `entity_key_entity`). Assim a
conta cadastrada pelo handle continua a mesma quando o id aparece, e o
handle digitado de novo acha o registro que já tem id. Quem grava as linhas
é `createEntity()` e `updateEntity()`, na mesma transação do registro; elas
não entram no histórico, como `search_doc`. Registros excluídos mantêm as
chaves, como mantêm `dedupe_key`. A `0011` deu a cada registro a sua
`dedupe_key` e a cada conta com id o handle, escrito em SQL como
`normalize.ts` escreve; handle fora do ASCII imprimível ganha a chave na
próxima vez que o registro for salvo, e de dois registros com o mesmo
handle o mais antigo fica com ela. `entity_key` não vai na exportação
(`export.rs`): é derivada de `data`. Testes em `src/repo/entities.test.ts`
("keys of a record") e `src/repo/migration-0011.test.ts`.

`data` guarda só o núcleo identificador do tipo. Todo o resto sobre a entidade
é atributo, com status e citação. O banco só exige JSON válido; `EntityData`
aceita chaves extras.

Como os repositórios usam:

- `createEntity()`: rótulo informado ou `defaultLabel()` (conta vira
  `@handle`). Procura as chaves em ordem (`findExisting()`, que o diálogo de
  criação também usa); se outro registro tem uma delas, devolve esse registro
  sem mudá-lo, com `created: false` (e só cria o vínculo com a investigação,
  se pedido). Isso vale mesmo se a linha existente estiver excluída;
  restaurar fica com quem chamou. Uma conta achada pelo handle mas com outro
  id no mesmo esquema (`idsDiffer()`) é outra conta: handles trocam de dono,
  ids não. A nova é criada sem a chave do handle, que fica com quem a tinha.
- `updateEntity()`: recalcula as chaves e recusa a mudança se a principal for
  de outra entidade ("Já existe uma entidade com esse identificador"). Uma
  chave secundária que outro registro tem fica com ele, sem erro. As chaves
  são regravadas também quando nada mais mudou, o que conserta as que
  faltam.
- `deleteEntity()` (só usuário), `restoreEntity()`, `reviewEntity()` (só
  usuário).
- Pessoas e organizações nunca deduplicam: dois "Ana Souza" viram duas linhas
  (teste "never dedupes persons with the same name" em `src/repo/repo.test.ts`).
  Igualdade aparece só como candidata a duplicata (seção 10).

Limitações conhecidas da chave: uma conta só com handle e outra só com id
continuam dois registros até alguém ligar os dois (nada consolida sozinho);
o handle antigo deixa de achar o registro depois de uma troca de handle;
chaves gravadas antes da `0011` com um id em grafia não canônica (Steam ID3,
Telegram `-100…`) só mudam quando o registro é salvo; telefones com e sem
código do país não coincidem. Um registro gravado antes da `0011` pode achar
a sua chave principal já tomada por outro (o mesmo id, gravado depois em
grafia canônica). Ele continua editável: salvar só é recusado quando a
edição muda a chave principal para uma que outro registro tem. Nesse caso o
registro fica com as chaves que ninguém tem (a primeira vira o
`dedupe_key`, ou nenhum, se todas estão tomadas) até alguém ligar os dois.

### 5.4 attribute

Status: implementado.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `entity_id` | FK `entity`, `ON DELETE CASCADE` | |
| `prop` | texto livre | vocabulário em `ATTRIBUTE_PROPS` (`full_name`, `alias`, `birth_date`, `username`, `platform_id`, `avatar_hash`...) |
| `value` | `NOT NULL` | valor como digitado ou coletado |
| `value_norm` | texto | `normalizeText(value)`: NFKD sem marcas, NFKC, minúsculas, espaços colapsados |
| `qualifiers` | JSON, padrão `'{}'` | qualificadores no estilo Wikidata |
| `status` | `fact`, `claim`, `inference`, `hypothesis` | obrigatório |
| `confidence` | 0 a 100 | |
| `credibility` | 1 a 6 | Admiralty |
| `rank` | `preferred`, `normal`, `deprecated` (padrão `normal`) | `deprecated` mantém o valor contestado visível |
| `valid_from`, `valid_to` | ISO-8601 | período em que o valor vale |
| `investigation_id` | FK, `NULL` = global | escopo |
| `origin`, `origin_ref`, `review_state`, `updated_by` | ver seção 2 | |
| `retracted_at`, `retraction_reason` | | retratação |

Índices: `attribute_entity` (`entity_id`, `prop`), `attribute_norm` (`prop`,
`value_norm`, parcial sem retratadas, usado para casar valores) e
`attribute_pending` (parcial, `review_state = 'pending'`).

Funções: `addAttribute` (aceita `evidenceIds` e cria as citações na mesma
transação, sempre com `stance = 'supports'`), `listAttributes` (ordena por
`prop`, depois `rank`, depois data), `updateAttribute`, `retractAttribute`,
`restoreAttribute`, `deleteAttribute` (só usuário), `reviewAttribute` (só
usuário).

Vários valores para a mesma `prop` convivem (dois nomes, duas cidades), cada um
com sua evidência. O valor preferido é o de `rank = 'preferred'`.

### 5.5 relation

Status: implementado.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `source_id`, `target_id` | FK `entity`, `ON DELETE CASCADE`; `CHECK (source_id <> target_id)` | direção A para B |
| `type` | texto livre | vocabulário em `RELATION_TYPES` (`owns_account`, `uses_email`, `knows`, `works_at`, `lives_in`...) com rótulo inverso |
| `label` | texto | |
| `qualifiers`, `status`, `confidence`, `credibility`, `valid_from`, `valid_to`, `investigation_id` | como em `attribute` | sem `rank` |
| `origin`, `origin_ref`, `review_state`, `updated_by`, `retracted_at`, `retraction_reason` | como em `attribute` | |

Índices: `relation_source`, `relation_target`.

Funções: `addRelation`, `listRelations` (vista a partir de uma entidade, nas
duas direções; omite relações cuja outra ponta foi excluída), `relationsAmong`
(relações não retratadas entre um conjunto de entidades, sem filtrar
`review_state`; lida pelo agente; o canvas usa `linksAmong` em
`src/repo/canvas.ts`),
`updateRelation`, `retractRelation`, `restoreRelation`, `deleteRelation` (só
usuário), `reviewRelation` (só usuário). Os campos `from`/`to` de
`RELATION_TYPES` são sugestões de interface: nem o repositório nem o banco os
validam.

### 5.6 source

Status: implementado.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `name` | `NOT NULL` | |
| `kind` | `website`, `platform`, `tool`, `api`, `document`, `person`, `other` (padrão `website`) | |
| `domain` | índice único parcial `source_domain` | uma fonte por domínio |
| `reliability` | `A` a `F` (padrão `F`, "não é possível avaliar") | |
| `notes`, `created_at`, `updated_at` | | sem `updated_by` |

`createEvidence()` encontra ou cria a fonte pelo domínio de `final_url` (ou
`url`), com `reliability = 'F'`. `setSourceReliability()` muda a nota e audita.
`listSources()` devolve a contagem de evidências por fonte.

### 5.7 evidence

Status: implementado (repositório e cofre). Telas em `src/features/evidence/`.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `kind` | `webpage`, `screenshot`, `document`, `image`, `tool_output`, `api_response`, `text`, `other` | |
| `title` | `NOT NULL` | |
| `url`, `final_url` | texto | URL pedida e URL final após redirecionamentos |
| `source_id` | FK `source` | |
| `collected_at` | `NOT NULL`, imutável (trigger) | |
| `published_at` | texto | data de publicação, distinta da coleta |
| `collector`, `tool`, `tool_version` | | quem e com o que coletou |
| `sha256` | `NULL` ou 64 caracteres; imutável depois de definido (trigger) | liga ao cofre |
| `mime`, `size`, `filename` | | |
| `content_text` | texto | texto extraído; não confiável, nunca renderizado como HTML |
| `description` | texto | |
| `origin`, `origin_ref`, `updated_by` | | |
| `derived_from` | FK `evidence` | cadeia de derivação (recorte, OCR, conversão) |
| `created_at`, `updated_at`, `deleted_at` | | exclusão lógica |

Índices: `evidence_sha`, `evidence_url`.

Os bytes ficam no cofre endereçado por conteúdo (`src-tauri/src/vault.rs`), em
`vault/ab/cd/<sha256>` dentro da pasta de dados. O banco guarda só metadados;
a ligação é o `sha256`, sem coluna de caminho. `sha256` pode ser nulo para
evidência só textual ou só URL, e pode ser preenchido uma vez depois.

Funções: `createEvidence` (valida o hash como hex minúsculo, cria fonte,
vínculos com entidades e com a investigação; a linha de auditoria omite
`content_text`), `listEvidence` (sem `content_text`), `getEvidence`,
`updateEvidence` (só `title`, `description`, `published_at`, `kind`),
`deleteEvidence` (só usuário), `restoreEvidence`, `linkEvidenceEntity`,
`unlinkEvidenceEntity`, `evidenceEntities`.

Nome de um arquivo exportado do cofre (`vault_export`). O nome vem de
`filename` ou, sem ele, de `title`, que pode ser texto de fora (título de
página, URL, nome de usuário). Por isso a extensão segue `mime`, não o título:

- `exportName` (`src/features/evidence/view.ts`) sugere `filename` como
  está, ou `title` mais a extensão de `exportExtension`: a do `mime`
  (`extensionFor`; `bin` quando nenhuma serve), mas `txt` para conteúdo
  ativo (`isActive`): `text/html`, `application/xml`, `text/xml`, todo tipo
  terminado em `+xml` (XHTML, SVG, RSS), `multipart/related` (MHTML) e
  `message/rfc822` (EML). Assim uma página abre como texto e não roda nada.
- O Rust confere de novo, com as mesmas regras (`save::active` e
  `save::export_extension`). `save::stored` lê `mime`, `filename` e `origin`
  de todas as linhas de `evidence` com aquele `sha256`, inclusive as
  removidas. Se a extensão do nome não combina com nenhum `mime`, ou se é
  uma que o Windows executa (lista `EXECUTABLE` em `src-tauri/src/save.rs`),
  o Rust acrescenta a extensão que cabe (`save::fitting_extension`) ou
  `.bin`: uma página HTML com título `fatura.hta` sai como `fatura.hta.txt`,
  e uma com título `perfil.html` como `perfil.html.txt`.
- Sem `mime`, ou com `application/octet-stream`, só `.bin` combina:
  `acesso.rdp` sai como `acesso.rdp.bin`.
- Exceção: uma linha com `origin = 'user'` e o mesmo `filename` (o arquivo que
  a pessoa importou) mantém o nome, mesmo executável ou de conteúdo ativo
  (`pagina.html`), desde que o `mime` não diga outra coisa. O `mime` dela
  veio do próprio nome.
- Marca de origem: no Windows, o arquivo exportado ganha o fluxo
  `Zone.Identifier` com `ZoneId=3`, sem URL, quando alguma linha com aquele
  `sha256` tem `origin` diferente de `user` (`agent`, `tool` ou `import`),
  ou quando nenhuma linha fala dele (`save::from_outside`). Linhas removidas
  e de outras investigações contam. O arquivo da própria pessoa, sem linha
  de fora, sai sem marca.

A exportação da investigação (`src-tauri/src/export.rs`) segue a mesma regra
de outro jeito: cada evidência sai como `arquivos/<sha256>.<ext>`, com
`fitting_extension` sobre o `mime` de todas as linhas, sem olhar `filename`.
Uma página que a pessoa importou sai ali como `.txt`. A marca de origem vale
para as evidências. Um relatório exportado ou uma imagem de relatório só a
ganha quando uma linha de evidência com o mesmo `sha256` veio de fora (um
PNG capturado que o relatório mostra), mesmo removida ou de outra
investigação. A imagem do canvas, `investigacao.json` e `SHA256SUMS` saem
sem marca. Decisão no ADR-015 de [decisoes.md](decisoes.md).

Antes disso, `safe_name` limpa o nome: tira separadores de caminho,
caracteres de controle, reservados e invisíveis, junta cada sequência de
espaços num espaço só (U+2800 e U+1D159 contam como espaço) e tira pontos e
espaços das pontas. Detalhes em [arquitetura.md](arquitetura.md), seção 3.
Testes em `src-tauri/src/save.rs` e `src/features/evidence/view.test.ts`.

### 5.8 citation

Status: implementado.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `evidence_id` | FK `evidence`, `ON DELETE RESTRICT` | evidência citada não pode ser apagada fisicamente |
| `target_type` | `attribute`, `relation`, `note`, `entity`, `match` | |
| `target_id` | texto, sem FK | id do alvo |
| `stance` | `supports`, `contradicts`, `context` (padrão `supports`) | a favor, contra ou contexto |
| `locator` | texto | onde na evidência (seletor, página, minuto) |
| `quote` | texto | trecho; não confiável |
| `created_at`, `created_by` | | |

Índices: `citation_target` (`target_type`, `target_id`) e `citation_evidence`.
Triggers `attribute_cleanup_citations`, `relation_cleanup_citations` e
`note_cleanup_citations` apagam as citações quando o alvo é apagado
fisicamente, inclusive por cascata. Alvos `entity` e `match` não têm trigger de
limpeza. Nenhum repositório apaga entidade fisicamente, e nada grava citação
com alvo `match`: os sinais de identidade citam a evidência por
`match_signal.evidence_id` (seção 10).

Funções: `cite` e `uncite` (auditadas), `citationsFor` (citações de um conjunto
de alvos, com título, tipo e data da evidência e confiabilidade da fonte),
`citationsOfEvidence` (o que uma evidência apoia ou contradiz).

A mesma informação vinda de duas evidências gera duas citações. Status:
planejado (pós-MVP, sem marco): contar corroboração por fontes independentes, seguindo
`evidence.derived_from` para não contar duas vezes espelhos e agregadores
(recomendação da pesquisa).

### 5.9 note e note_entity (notas e hipóteses)

Status: implementado. Telas em `src/features/notes/`.

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `investigation_id` | FK, `NULL` = nota global | |
| `kind` | `note`, `observation`, `hypothesis`, `conclusion` (padrão `note`) | |
| `title`, `body` | `body NOT NULL DEFAULT ''` | |
| `hypothesis_state` | `NULL` ou `open`, `supported`, `refuted`, `inconclusive` | só hipóteses |
| `confidence` | 0 a 100 | |
| `origin`, `origin_ref`, `review_state`, `updated_by`, `deleted_at` | | |

`note_entity` (`note_id`, `entity_id`) liga a nota às entidades citadas.
Índices: `note_investigation`, `note_entity_entity`.

O `CHECK` do banco não obriga `hypothesis_state` a ser nulo fora de hipóteses;
quem garante é o repositório. `createNote()` começa hipóteses em `open`;
`updateNote()` mantém o estado enquanto o tipo for `hypothesis` e zera ao mudar
de tipo. Evidência a favor ou contra uma hipótese entra por `citation` com
`target_type = 'note'` e o `stance` adequado. Uma conclusão escrita pelo agente
fica `pending` até alguém aceitar.

Não confundir os dois sentidos de "hipótese": `status = 'hypothesis'` marca uma
afirmação isolada (atributo ou relação); `note.kind = 'hypothesis'` é uma
hipótese de trabalho da investigação, com estado próprio. Nenhum caminho
transforma uma nota de hipótese em fato.

### 5.10 canvas, canvas_node, canvas_hidden_relation, canvas_annotation

Status: implementado (M3). Repositório em `src/repo/canvas.ts`, com os passos
em `canvas-steps.ts`, os comandos em `canvas-commands.ts` e o caminho do
agente em `canvas-agent.ts`. Tela e regras em [canvas.md](canvas.md).

| Tabela | Colunas principais | Regras |
|---|---|---|
| `canvas` | `investigation_id` (`NOT NULL`, cascata), `name`, `description`, `settings` (JSON), `viewport_x`, `viewport_y`, `zoom`, `version`, `deleted_at` | `version` só avança de um em um (trigger `canvas_version_guard`): concorrência otimista entre interface e agente |
| `canvas_node` | `canvas_id`, `kind` (`entity`, `evidence`, `note`, `group`, `text`), `ref_id`, `parent_id`, `label`, `x`, `y`, `w`, `h`, `z`, `pinned`, `collapsed`, `style` (JSON), `added_by` | `CHECK ((kind IN ('group','text')) = (ref_id IS NULL))`; índice único `canvas_node_ref` (`canvas_id`, `kind`, `ref_id`): cada item aparece no máximo uma vez por canvas |
| `canvas_hidden_relation` | `canvas_id`, `relation_id` (FK, cascata) | PK composta |
| `canvas_annotation` | `canvas_id`, `from_node`, `to_node`, `label`, `style`, `created_by` | ligação desenhada, sem valor de afirmação; as pontas são diferentes |

Decisões do schema: arestas não são linhas soltas, são vistas sobre
`relation`; uma aresta aparece sempre que as duas pontas estão no canvas.
Esconder é por canvas (`canvas_hidden_relation`); retratar a relação é ação da
base. Rótulos de entidade vêm da base, não de `canvas_node.label` (que é só
para `group` e `text`). `ref_id` não tem FK, porque aponta para três tabelas.

Como o M3 usa as tabelas:

- Mudanças de estrutura (pôr e tirar nós, desenhar ligações, agrupar, esconder
  e mostrar arestas, ligar evidência a entidade) passam por um lote de
  comandos (`runBatch`). O lote confere `version`, grava tudo numa transação,
  audita cada passo e avança `version` em um.
- Posição, tamanho, estilo, fixar e recolher nós, a vista e os filtros são
  salvos sem auditoria e sem versão (`saveNodes`, `saveViewport`,
  `saveFilters`). Vale a última escrita.
- Desenhar uma aresta (`connect`) cria uma `relation`. O status padrão é
  hipótese, e só hipótese, inferência ou alegação são aceitas
  (`DRAFT_STATUSES` em `src/domain/canvas.ts`). Fato nunca nasce no canvas.
- Arestas escondidas aparecem como "N relações escondidas", com "Mostrar
  todas".
- O agente usa os mesmos comandos, com menos operações e limites (`AGENT_OPS`
  e `AGENT_LIMITS`). O que ele afirma fica pendente. O canvas e o ator vêm da
  sessão, não do modelo.
- Criar, renomear, duplicar, excluir e restaurar um canvas, e desfazer ou
  refazer, são ações de uma pessoa.
- Não há estilo por aresta: a forma da aresta segue o status da relação
  ([canvas.md](canvas.md), seção 4).

Pesquisa de base: [pesquisa/graph-canvas.md](pesquisa/graph-canvas.md).

### 5.11 Ferramentas, agente, relatórios e etiquetas

Status: implementado. Os fluxos estão em
[ferramentas-osint.md](ferramentas-osint.md), [agente.md](agente.md) e
[relatorios.md](relatorios.md). Aqui ficam os pontos do schema.

| Tabela | Marco | Pontos do schema |
|---|---|---|
| `tool_run` | M6 | `tool`, `tool_version`, `dataset_sha` (versão do conjunto de dados, como o do WhatsMyName), `input` JSON, `status` (`queued`, `running`, `completed`, `failed`, `cancelled`), `initiated_by`, `stats` JSON. No WhatsMyName, `input.overridesSha` guarda o SHA-256 do `wmn-overrides.json` que `wmn_info` deu quando a busca abriu; `wmn_scan` recusa a busca se a lista do app mudou desde então (`src-tauri/src/tools/wmn.rs`). Uma busca que abriu sem o hash pode recebê-lo ao fechar (`src/repo/tools.ts`); sem ele, o Rust não confere a lista |
| `tool_result` | M6 | `site`, `category`, `url`, `outcome` (`found`, `not_found`, `conflicting`, `partial`, `blocked`, `rate_limited`, `error`, `skipped`), `http_status`, `body_sha256`, `evidence_id`, `triage` (`new`, `accepted`, `dismissed`), `entity_id` |
| `agent_session` | M7 | `investigation_id`, `provider`, `model`, `canvas_id` e `report_id` (o alvo que a pessoa escolheu; FK sem ação no `DELETE`, gravados só com a sessão; migração `0010`, que trouxe para cá o alvo que ficava em `setting`, seção 11) |
| `agent_message` | M7 | `seq` único por sessão, `role` (`user`, `assistant`, `tool`), `content` JSON em blocos neutros de provedor |
| `agent_run` | M7 | `status` (inclui `waiting_approval` e `limit_reached`; no máximo uma execução aberta por sessão, índice `agent_run_one_open`), `steps`, `input_tokens`, `output_tokens`, `tainted` (conteúdo não confiável entrou no contexto; herdado da sessão e permanente), `task`, `plan`, `budget`, `network_calls`, `cost_micro_usd` |
| `agent_step` | M7 | um pedido ao provedor por linha: `stop_reason`, tokens, custo, `egress_id` |
| `agent_egress` | M7 | tudo o que sai da máquina: `kind` (`llm`, `search`, `fetch`, `username`), host, método, caminho e o SHA-256 do corpo, que fica no cofre. Só o Rust escreve, antes de enviar (`src-tauri/src/egress.rs`); `http_status` e `bytes_in` são preenchidos uma vez, depois (trigger `agent_egress_append_only`). As linhas `username` vêm abaixo |
| `agent_tool_call` | M7 | `permission` (`read`, `write`, `destructive`, `network`, `sensitive`), `status` (inclui `denied`, `awaiting_approval`), `tainted`, `approval_id` |
| `approval` | M7 | `kind` livre (`promote_fact`, `merge`, `delete`, `external_scan`...; a lista usada está em `src/agent/types.ts`), `payload` JSON, `status` (`pending`, `approved`, `rejected`, `expired`), `decided_by`, `decision_note`, `edited_payload` |
| `report` | M8 | `status` (`draft`, `final`), `doc` JSON |
| `report_version` | M8 | `version` único por relatório, `doc` congelado, `sha256` |
| `report_citation`, `report_export` | M8 | evidências citadas por versão (0 = rascunho) e arquivos exportados |
| `tag`, `tagging` | M1 | `tag.name` único sem diferenciar maiúsculas; `tagging.item_type` em `entity`, `evidence`, `note`, `investigation` |

Linhas `username` de `agent_egress` (`src-tauri/src/tools/wmn.rs`). Uma busca
de nome de usuário que o agente pediu (`username_scan`) grava uma linha por
pedido, com o `tool_call_id` da chamada:

- `Egress::record` confere a execução e a chamada e insere a linha na mesma
  transação, antes de o pedido sair. Se a conferência falha, o pedido não sai.
- A resposta entra uma vez: `http_status` e `bytes_in`. Um pedido que a busca
  larga ao parar também é preenchido, com o que chegou até ali. Se o site não
  respondeu, `http_status` fica nulo e `bytes_in = 0` ("sem resposta" no
  registro da sessão). Com `bytes_in` ainda nulo, a tela diz "aguardando
  resposta" só enquanto a execução está `running`. Em qualquer outro status,
  inclusive esperando aprovação, diz "resposta não registrada": o Rust só
  grava um pedido com a execução em andamento, e uma linha assim ficou de
  uma queda ou de um encerramento forçado (`egressStatus` em
  `src/features/agent/format.ts`, a mesma regra para todo `kind`).
- No orçamento, a busca inteira conta como uma chamada de rede, por mais sites
  que consulte. `network_calls` sobe só no primeiro pedido da chamada, e a
  conta do limite soma cada `search` e `fetch` mais as chamadas distintas de
  `username`.
- Uma busca que a pessoa abre em Ferramentas não grava nada aqui: o registro
  dela é o `tool_run`.

Testes: `a_request_the_scan_drops_is_logged_as_unanswered` e
`a_request_the_log_refuses_never_leaves` em `src-tauri/src/tools/wmn.rs`, e
`a_username_scan_is_one_network_call` em `src-tauri/src/egress.rs`.

## 6. Quem pode escrever o quê

Status: implementado, conforme o código atual dos repositórios.

Regras do spec que este modelo atende:

> O agente nunca deverá transformar automaticamente uma hipótese em fato.
> Mudanças destrutivas, consolidação de identidades e operações externas
> sensíveis deverão exigir aprovação.

> O acesso dos agentes aos dados deve ser limitado às ações necessárias.
> Pesquisas externas não devem enviar automaticamente o conteúdo integral de
> uma investigação a terceiros.

O provedor de LLM também é terceiro. O contexto enviado a ele é montado sob
demanda, e o que sai fica visível. Antes de começar, a sessão mostra o que vai
para o provedor e para quem (`EgressPreview.tsx`). Cada pedido que sai da
máquina vira uma linha de `agent_egress`, gravada pelo Rust antes do envio
(`src-tauri/src/egress.rs`), e o registro da execução lista essas linhas
(`RunLog.tsx`; os dois em `src/features/agent/`). Os pedidos de uma busca de
nome de usuário ficam juntos, num grupo que se abre (`egress-log.ts`).

São três barreiras. A primeira é o conjunto de ferramentas do agente
(`src/agent/tools/`): o modelo só age por funções que montam `Ctx` com ator
`agent:<run>`, e cada ferramenta tem uma classe (`src/agent/types.ts`). R0 lê
a base local, R1 lê a rede, W1 grava linhas pendentes e W2 só pede: uma pessoa
decide, e a ação roda como `user`. A segunda são os repositórios. A terceira é
o banco, que cobre o essencial (seção 7).

"Máquina" é `agent:*` ou `tool:*` (`isMachine()` em `src/repo/core.ts`). O ator
`system` não é máquina: grava com origem `import`, revisão `accepted` e passa
nas mesmas checagens que `user`.

| Ação | Funções | `user` | `agent:*` / `tool:*` |
|---|---|---|---|
| Criar entidade, atributo, relação, nota | `createEntity`, `addAttribute`, `addRelation`, `createNote` | sim, `accepted` | sim, `pending` |
| Criar evidência, citação | `createEvidence`, `cite` | sim | sim |
| Criar investigação | `createInvestigation` | sim | sim |
| Editar investigação | `updateInvestigation` | sim | não |
| Registrar ou promover `fact` | `addAttribute`, `addRelation`, `updateAttribute`, `updateRelation` | sim | não (`PermissionError`) |
| Editar campos | `updateEntity`, `updateAttribute`, `updateRelation`, `updateNote`, `setNoteEntities`, `updateEvidence` | sim | só linha da própria execução e ainda `pending` (`assertEditable`) |
| Retratar e restaurar | `retract*`, `restore*` | sim, motivo obrigatório na retratação | não |
| Revisar (aceitar ou rejeitar) | `review*` | sim | não |
| Excluir (lógico) entidade, evidência, nota, investigação | `delete*` | sim | não |
| Excluir (físico) atributo, relação | `deleteAttribute`, `deleteRelation` | sim | não |
| Remover citação | `uncite` | sim | não |
| Vincular | `addToInvestigation`, `addEvidenceToInvestigation`, `linkEvidenceEntity` | sim | sim |
| Desvincular, mudar papel | `removeFromInvestigation`, `removeEvidenceFromInvestigation`, `unlinkEvidenceEntity`, `setMemberRole` | sim | não |
| Confiabilidade da fonte, configurações | `setSourceReliability`, `setSetting` | sim | não |
| Etiquetar, remover etiqueta | `addTag`, `removeTag` | sim | não |
| Propor par de identidade, registrar sinal | `proposeMatch`, `addSignal` | sim | sim, `pending`; sinal no máximo médio, e só na própria proposta ainda aberta |
| Decidir ou desfazer identidade | `decideMatch`, `undoDecision` | sim | não |
| Criar, renomear, duplicar, excluir e restaurar canvas; desfazer e refazer | `createCanvas`, `renameCanvas`, `duplicateCanvas`, `deleteCanvas`, `restoreCanvas`, `runSteps` | sim | não |
| Mudar o canvas por comandos | `runBatch`, `applyAgentCanvas` | sim | sim, com menos operações e limites (seção 5.10) |
| Posição, vista e filtros do canvas | `saveNodes`, `saveViewport`, `saveFilters` | sim | não; só por comandos |
| Criar, finalizar, reabrir, excluir, restaurar e exportar relatório | `createReport`, `finalizeReport`, `reopenReport`, `deleteReport`, `restoreReport`, `recordExport` | sim | não |
| Editar rascunho de relatório | `saveDraft` | sim | só acrescentar sugestões do próprio run, sem imagem do grafo |
| Decidir pedido do agente | `decideApproval` | sim | não |
| Começar, continuar e cancelar execução do agente | `createSession`, `createRun`, `reopenRun`, `cancelRun`, `closeOpenCalls` | sim | não |
| Triagem de resultados de ferramenta | `triageResults` | sim | não |

`evidence` não tem `review_state`; uma máquina edita a evidência que a própria
execução criou.

## 7. Triggers de proteção e o que eles não cobrem

Status: implementado. A `0002` trocou os triggers `*_agent_no_fact_*` da
`0001`, que não olhavam `tool`.

| Trigger | Tabela | Bloqueia |
|---|---|---|
| `attribute_machine_no_fact_ins`, `relation_machine_no_fact_ins` | `attribute`, `relation` | `INSERT` com `status = 'fact'` quando `origin` é `agent` ou `tool`, ou `updated_by` começa com `agent` ou `tool` |
| `attribute_machine_no_fact_upd`, `relation_machine_no_fact_upd` | `attribute`, `relation` | `UPDATE OF status` para `fact` (vindo de outro status) quando `new.updated_by` começa com `agent` ou `tool` |
| `evidence_hash_immutable` | `evidence` | trocar `sha256` depois de definido (de nulo para um valor é permitido uma vez) |
| `evidence_collected_immutable` | `evidence` | qualquer mudança em `collected_at` |
| `audit_log_append_only` | `audit_log` | qualquer `UPDATE` |
| `match_judgement_human_ins`, `_upd` | `match_judgement` | `positive` ou `negative` sem `decided_by = 'user'` |
| `approval_starts_pending`, `approval_human`, `approval_request_immutable`, `approval_decided_once` | `approval` | nascer decidido, ser decidido por máquina, mudar o pedido, decidir duas vezes |
| `canvas_version_guard` | `canvas` | `version` que não seja a anterior mais um |
| `report_version_immutable`, `report_final_frozen`, `report_machine_no_status_ins`, `_upd` | `report_version`, `report` | mudar versão salva ou conteúdo final; máquina finalizar ou reabrir |
| `agent_egress_append_only` | `agent_egress` | mudar o que foi enviado; preencher a resposta mais de uma vez |
| `agent_run_one_open` (índice único parcial, `0009`) | `agent_run` | uma segunda execução `running` ou `waiting_approval` na mesma sessão |
| `agent_run_taint_stays` (`0009`) | `agent_run` | mudar `tainted`, exceto de 0 para 1 |
| `agent_run_taint_inherited` (`0010`) | `agent_run` | `INSERT` com `tainted` diferente de 1 quando a sessão já tem uma execução marcada |
| `agent_session_target_immutable` (`0010`) | `agent_session` | mudar `canvas_id` ou `report_id` depois do `INSERT` |

Cobertura de testes:

- fato por agente ou ferramenta (insert e promoção):
  `machines_cannot_assert_facts_and_evidence_is_immutable` em
  `src-tauri/src/db.rs`, "blocks the agent from asserting or promoting facts"
  em `src/repo/repo.test.ts` e "assert facts as a tool, below the app layer
  too" em `src/repo/guards.test.ts`;
- troca de `sha256`: o mesmo teste do Rust e "stores evidence with source,
  links and citations" em `repo.test.ts`;
- `collected_at` e `audit_log_append_only`: "keeps the log and the collection
  time immutable" em `guards.test.ts` (o primeiro também no teste do Rust);
- decisões de identidade, aprovações, versão do canvas, relatórios, registro de
  saída e `tool_result`: `src/repo/schema-guards.test.ts`; a recusa do bridge em
  `agent_egress` está em `src-tauri/src/db.rs`;
- regras do agente: `src/repo/migration-0009.test.ts`,
  `src/repo/migration-0010.test.ts` e `src/repo/agent.test.ts` (as duas da
  `0009` também em `src-tauri/src/db.rs`).

O que fica fora do banco (verificado):

- **`DELETE` em `audit_log`**: não há trigger. O authorizer do bridge nega
  para o webview; código Rust interno, o driver de testes e o preview no
  navegador não têm essa barreira.
- **`review_state`**: um `UPDATE` direto com ator de agente pode marcar
  `accepted`. Revisão humana é regra do repositório.
- **Edição de afirmações aceitas**: quem barra é `assertEditable` no
  repositório; um `UPDATE` direto no banco passa.
- **Confiança em `updated_by`**: os triggers confiam no ator gravado pelo
  repositório. Isso é coerente com o modelo de confiança (o webview é código
  nosso), mas código arbitrário no webview contornaria a regra.

## 8. Histórico: audit_log

Status: implementado.

| Coluna | Uso |
|---|---|
| `id` | `INTEGER PRIMARY KEY`; a ordem de `id` é a ordem das escritas |
| `ts` | ISO-8601 |
| `actor` | `user`, `agent:<run>`, `tool:<run>`, `system` |
| `action` | ver tabela abaixo |
| `tbl`, `row_id` | tabela e id afetados; vínculos usam `<investigation_id>:<entity_id>`, `<investigation_id>:<evidence_id>`, `<evidence_id>:<entity_id>` e `<note_id>:<entity_id>` |
| `before`, `after` | JSON |
| `reason` | `Ctx.reason`; obrigatório em retratação |

Índice `audit_row` (`tbl`, `row_id`). Inserir é permitido pelo bridge; alterar
é bloqueado pelo trigger e pelo authorizer; apagar é bloqueado só pelo
authorizer.

Ações (`AuditAction` em `src/repo/core.ts`) e onde aparecem hoje:

| Ação | Gravada por |
|---|---|
| `create` | entidade, atributo, relação, evidência, fonte, citação, nota, investigação, canvas, nó e ligação desenhada do canvas, etiqueta, julgamento de identidade (com os sinais), sessão e execução do agente, pedido do agente, relatório, exportação de relatório, execução de ferramenta, configuração |
| `update` | entidade (inclusive `canonical_id`), atributo, relação, evidência, nota, investigação, papel do membro, confiabilidade da fonte, canvas, julgamento de identidade (sinal novo), execução do agente, pedido do agente que expirou, relatório, execução de ferramenta, configuração; e a sessão do agente cujo alvo a `0010` moveu |
| `promote` | atributo e relação passando a `fact` |
| `retract` | atributo, relação (também pelo canvas) |
| `restore` | entidade, atributo, relação, evidência, nota, investigação, canvas, relatório; e a base inteira (`tbl = 'database'`), gravada pelo Rust ao restaurar um backup (`src-tauri/src/backup.rs`) |
| `delete` | entidade, evidência, nota, investigação, canvas, relatório, julgamento de identidade desfeito (lógico); atributo, relação, citação, nó e ligação desenhada do canvas (físico, com a linha inteira em `before`); e as linhas `agent.session.*` de `setting` que a `0010` apagou |
| `review` | entidade, atributo, relação, nota, pedido do agente, triagem de resultado de ferramenta, julgamento de identidade decidido sem união ou de volta a `pending` |
| `link`, `unlink` | membros e evidências da investigação, entidades da evidência e da nota, etiquetas, arestas escondidas e grupos do canvas; só quando algo muda |
| `merge`, `unmerge` | julgamento de identidade: unir e desfazer uma união (seção 10) |
| `export` | investigação exportada numa pasta, gravada pelo Rust (`src-tauri/src/export.rs`) |

As tabelas de registro do agente (`agent_message`, `agent_step`,
`agent_tool_call`, `agent_egress`) e as linhas de `tool_result` não têm linha
própria em `audit_log`.

Formato do conteúdo: em `create`, `after` é a linha inteira (para evidência,
sem `content_text`). Em `update` e `promote`, `changed()` grava só as colunas
que mudaram. Para colunas JSON, `before` guarda o texto cru da coluna e
`after` guarda o objeto. Em `review`, `before` traz o `review_state` anterior.

Leitura: `rowHistory(db, tbl, rowId)`, `entityHistory(db, entityId)` (a
entidade, seus atributos, relações em que é origem ou destino, vínculos com
investigação e evidência) e `recentAudit(db, filtro)` (por prefixo de ator,
tabela e paginação por `id`). `auditPayload()` faz o parse do JSON.

Reconstruir o estado de uma linha num instante T: partir do `after` do
`create` e aplicar, em ordem de `id`, os `after` das ações seguintes até T.

A pesquisa recomendava triggers genéricos `AFTER INSERT/UPDATE/DELETE`
escrevendo snapshots. Escolhemos auditar no repositório porque só ele conhece
o ator e o motivo. O custo é que escrita fora dos repositórios não é auditada.

## 9. Busca

Status: implementado: busca FTS, paleta e página de busca
(`src/features/search/`, [interface.md](interface.md), seção 3.6).

Um documento pesquisável por item em `search_doc`, mantido por triggers em cada
tabela. `search_doc.rowid` é `INTEGER PRIMARY KEY`, portanto estável mesmo
após `VACUUM`, e os dois índices FTS5 usam essa tabela como conteúdo externo.

| Coluna | Conteúdo |
|---|---|
| `kind` | `entity:<type>`, `attribute`, `relation`, `evidence`, `note`, `investigation` |
| `ref_id` | id do item (único) |
| `parent_id` | entidade dona (atributo, relação pela origem) ou investigação (nota) |
| `title` | texto curto, realçado no resultado |
| `body` | texto legível, de onde sai o trecho |
| `keys` | valores de máquina: casam na busca, nunca aparecem no trecho |

O que cada tabela indexa:

| Origem | `title` | `body` | `keys` |
|---|---|---|---|
| `entity` | `label` | `summary` | `dedupe_key` + valores de primeiro nível de `data` |
| `attribute` | `prop` | `value` | `value_norm` |
| `relation` | `type` | `label` | vazio |
| `evidence` | `title` | `url`, `description`, `content_text` | `sha256` |
| `note` | `title` | `body` | vazio |
| `investigation` | `title` | `summary`, `purpose` | vazio |

Os triggers `*_search_ai`, `*_search_au` e `*_search_ad` reindexam a cada
escrita e tiram do índice linhas excluídas (`deleted_at`) ou retratadas
(`retracted_at`). Linhas `pending` e `rejected` continuam indexadas.

Dois índices sobre os mesmos documentos:

- `search_fts`, tokenizador `unicode61 remove_diacritics 2`: palavras, com
  prefixo. `ftsQuery()` põe cada termo entre aspas (sintaxe FTS digitada vira
  texto) e acrescenta `*`.
- `search_tri`, tokenizador `trigram remove_diacritics 1`: substrings dentro de
  nomes de usuário, URLs, hashes e ids. `trigramQuery()` descarta termos com
  menos de 3 caracteres e liga o resto com `AND`.

`search()` roda os dois em paralelo, ordena cada um por
`bm25(tabela, 4.0, 1.0, 2.0)` (peso 4 para `title`, 1 para `body`, 2 para
`keys`), junta primeiro os acertos por palavra e depois os por substring, sem
repetir `ref_id`, e corta em 50 por padrão. Erro em um índice vira lista vazia
daquele índice. Acertos de atributo ou relação cuja entidade dona foi excluída
são descartados. Filtros: tipo (`kinds`) e investigação (entidade por membro,
atributo e relação pela entidade dona, evidência por `investigation_evidence`,
nota por `parent_id`, e a própria investigação pelo `ref_id`). Para contas, o resultado traz `platform`, para que o
mesmo handle em sites diferentes não pareça o mesmo item.

Por que `keys` fica fora dos trechos: `snippet()` usa só a coluna 1 (`body`) e
`highlight()` só a coluna 0 (`title`). Chaves de dedupe, hashes e JSON cru não
são texto para leitura; mostrar isso como trecho poluiria o resultado e
repetiria o título. Mesmo assim eles precisam casar: colar um hash ou um
`account:github:...` encontra o item. Os marcadores de realce são `\u0002` e
`\u0003`, que não ocorrem em texto digitado, e `snippetParts()` divide o trecho
em partes simples e realçadas para renderizar sem HTML.

## 10. Resolução de identidade e merges

### O que existe hoje

Status: implementado (M5; o pedido do agente, M7).

- Seletores deduplicam pelas suas chaves (`dedupe_key` e `entity_key`, seção 5.3). Pessoas nunca.
- `findDuplicateCandidates()` em `src/repo/search.ts` sugere grupos para revisão
  humana, de dois jeitos:
  - `same_label`: pessoas e organizações (sem `dedupe_key`) com o mesmo
    `lower(trim(label))` e mesmo tipo. `lower()` do SQLite só converte letras
    ASCII e não tira acentos: "JOSÉ" e "José" não caem no mesmo grupo, nem
    "José" e "Jose";
  - `same_attribute`: entidades diferentes com o mesmo `value_norm` em uma das
    props identificadoras (`full_name`, `username`, `alias`, `platform_id`,
    `avatar_hash`, `website`, `display_name`), ignorando retratados.
- O comentário da função é a regra: são sugestões; nome ou username igual
  nunca prova que dois registros são a mesma pessoa.
- `listCandidatePairs()` em `src/repo/matches.ts` junta esses grupos e as
  propostas abertas em pares, que a aba Duplicatas da Revisão mostra. Saem os
  pares decididos como diferentes e os registros que já estão no mesmo grupo.
  Dos grupos, saem também pares de tipos diferentes e contas de plataformas
  diferentes.

### Tabelas

| Tabela | Colunas principais | Regras |
|---|---|---|
| `match_judgement` | `a_id`, `b_id`, `judgement` (`pending`, `positive`, `negative`, `unsure`), `tier` (`verified`, `probable`, `possible`), `score` (0 a 1), `rationale`, `investigation_id`, `proposed_by`, `decided_by`, `decided_at`, `deleted_at` | `CHECK (a_id < b_id)`: um par tem uma só ordem; índice único parcial `match_live` (`a_id`, `b_id`) `WHERE deleted_at IS NULL` |
| `match_signal` | `judgement_id`, `signal`, `direction` (`for`, `against`), `weight` (bits, log2 da razão de verossimilhança), `detail`, `evidence_id` | |

Comentário do schema: "Merges are judgements (reversible), never row
rewrites."

Quem registrou cada sinal não é coluna: sai do histórico (`create` e `update`
de `match_judgement` em `audit_log`). Um leitor só faz essa leitura:
`signalReporters` em `src/repo/matches.ts`, que recebe os ids dos julgamentos.
A Revisão e o relatório inicial (`src/repo/report-initial.ts`) usam o mesmo.
O nome do sinal também tem um lugar só: `signalName` em
`src/domain/signals.ts`. O sinal de uma máquina aparece como relatado, sem
verificação. Um tipo que só a comparação calcula (por exemplo
`same_username` ou `location_conflict`), quando relatado, é gravado como
`manual` (`signalFrom` em `src/repo/matches.ts`), e o sinal `manual` de uma
máquina se chama "Relatado pelo agente" ou "Relatado por uma ferramenta".
Um tipo fora dessa lista levaria o nome antes ("other city, relatado por
uma ferramenta"), mas nenhuma máquina relata um hoje: o agente só manda
`same_username` ou um sinal sem tipo. Testes: "names who wrote each signal
down, from the audit" em `src/repo/matches.test.ts` e
`src/domain/signals.test.ts`. O bloco "signal kinds", no mesmo
`matches.test.ts`, confere que as chaves de `SIGNAL_LABEL` menos `manual` são
exatamente os tipos calculados (`COMPUTED_SIGNALS`, exportado só para
leitura), relata cada um pelo agente, por uma ferramenta e por uma pessoa, e
confere que todos ficam `manual`. Também confere que um tipo calculado só fica
gravado quando sai da comparação guardada pela decisão de uma pessoa.

### Como funciona

Decisão registrada no ADR-012 de [decisoes.md](decisoes.md). Tela em
[interface.md](interface.md), seção 3.5.

- **Só uma pessoa decide.** `decideMatch` e `undoDecision` recusam máquina, e
  o banco exige `decided_by = 'user'` em `positive` e `negative` (trigger da
  `0003`). Uma máquina só propõe (`proposeMatch`, que deixa o par `pending`)
  e acrescenta sinais à própria proposta aberta (`addSignal`). O agente propõe
  com `propose_match` e pede uma união com `request_merge`
  (`src/agent/tools/identity.ts`), só nos níveis `possible` ou `probable`. O
  pedido vira um `approval` com `kind = 'merge'`; aprovado, a decisão roda
  como `user`. Se o registro mudou depois do pedido, nada é feito.
- **Reversível.** Uma união é uma linha `positive` em `match_judgement`. O
  grupo é o conjunto ligado por julgamentos positivos vivos (`connected`
  percorre essas ligações; não há union-find). A raiz é o registro mais antigo do grupo, gravada em
  `entity.canonical_id`; fora de um grupo, `NULL`. Cada mudança de
  `canonical_id` fica no histórico como `update` da entidade. Nenhum
  atributo, relação ou citação é reescrito; cada um mantém seu `entity_id` e
  sua proveniência.
- **Desfazer** pede um motivo na tela. Desfazer uma união grava `unmerge`. Um
  par que uma máquina propôs e alguém decidiu volta a `pending`, com a
  justificativa de quem propôs; os outros são excluídos logicamente
  (`deleted_at`). Os grupos e
  `canonical_id` voltam ao que eram.
- **Coerência.** Uma união que juntaria registros já decididos como
  diferentes é recusada, e a mensagem nomeia o par. Separar dois registros
  que outra decisão mantém no mesmo grupo também é recusado.
- **Negativos persistem** e tiram o par da lista de candidatos.
- **Evidência a favor e contra.** Cada sinal é uma linha de `match_signal`
  com direção, peso em bits, descrição obrigatória e evidência opcional; a
  tela mostra todos. O peso tem teto pela força: forte 8 bits, médio 4,
  fraco 1, e username é sempre fraco. Uma máquina nunca registra sinal forte.
  Numa forma simples de Fellegi-Sunter, a soma dos pesos (M) parte de 0
  (chances iguais) e a probabilidade é 2^M / (1 + 2^M). Ela vai para `score` na decisão, e os
  sinais calculados ficam congelados ali.
- **Níveis** (`assess`). `verified`: ao menos um sinal forte a favor e a
  confirmação da pessoa. `probable`: probabilidade de 0,9 ou mais, algum
  sinal médio ou forte a favor e nenhum sinal forte contra. `possible`:
  sempre aberto. A pessoa escolhe entre os níveis permitidos e escreve a
  justificativa; a tela sugere um. Rejeitar o par é um julgamento `negative`.

Testes em `src/repo/matches.test.ts`, entre eles "machines never decide,
undo, or record a strong signal", "makes the oldest record the root and
rewrites no statement", "undoing puts what a machine proposed back up for
decision" e "holds the written rule of the tiers".

Sinais (síntese da pesquisa, [pesquisa/data-model.md](pesquisa/data-model.md)).
Os que a comparação calcula sozinha estão em `compareProfiles`
(`src/repo/matches.ts`):

| Força | Sinal | Armadilha |
|---|---|---|
| Forte | vínculo verificado nos dois sentidos (Mastodon `rel="me"`, handle Bluesky por DNS `_atproto`, links mútuos nas bios) | link de um sentido só pode ser forjado |
| Forte | mesmo id da plataforma, no mesmo esquema e servidor, ou URL única compartilhada (domínio pessoal) | id de outro esquema (número e `node_id` do GitHub) ou de outro servidor (Mastodon) não compara: nem a favor nem contra |
| Forte | mesmo e-mail ou telefone exibido publicamente nos dois perfis | contato de família ou empresa |
| Médio | username exato e raro | usernames comuns ("john123") |
| Médio | avatar idêntico não padrão (hash perceptual) | foto de banco, avatar padrão, foto roubada |
| Médio | link de bio em um sentido só | |
| Fraco | username ou nome de exibição parecido, local, seguidores em comum | precisa ajustar pela frequência do nome |
| Fraco | estilo de escrita, fuso de atividade | só corrobora, nunca decide |
| Contra | ano de nascimento, país ou idioma contraditórios; atividade simultânea incompatível; declaração explícita de "não sou eu" | |

Cautelas da literatura citadas na pesquisa: casar perfis em redes inteiras gera
muitos falsos positivos (Goga et al., KDD 2015: 19% de revocação a 95% de
precisão), e o valor de um username depende de quão raro ele é (Perito et al.,
PETS 2011).

## 11. Migrações

Status: implementado.

- `MIGRATIONS` em `src-tauri/src/db.rs` é a lista ordenada de pares (nome,
  SQL), com o SQL embutido no binário por `include_str!`. Hoje vai de
  `0001_init` a `0011_entity_keys`.
- `Db::migrate()` cria `_migrations` (`name` PK, `applied_at`) e aplica cada
  migração pendente em uma transação própria, gravando o nome. Roda na
  inicialização (`src-tauri/src/lib.rs`). O teste `migrations_apply_once`
  garante que a segunda execução não faz nada.
- Testes e preview leem os mesmos arquivos `.sql` em ordem alfabética. O
  `MemoryDriver` não cria `_migrations`; o preview cria.
- O webview não roda DDL (authorizer), nem escreve em `_migrations`.

Política:

1. **Migração aplicada não é editada.** `migrate()` decide pelo nome, sem
   conferir o conteúdo: um banco que já aplicou a `0001` não receberia a
   edição. O comentário em `db.rs` diz o mesmo: "Never edit a migration that
   has shipped; append a new file instead."
2. **Toda mudança é um arquivo novo**, acrescentado ao fim de `MIGRATIONS`.
3. **Mudar um `CHECK` exige reconstruir a tabela.** O SQLite não altera
   restrições com `ALTER TABLE`. Acrescentar um tipo de entidade, um `kind` de
   evidência ou um `stance` depois do release significa criar a tabela nova,
   copiar, trocar e recriar índices e triggers (inclusive os de busca). Por
   isso `attribute.prop` e `relation.type` são texto livre, com vocabulário em
   `src/domain/model.ts`: props e tipos de relação novos não pedem migração.
   As listas fixas (`ENTITY_TYPES`, `STATUSES`, `EVIDENCE_KINDS`,
   `NOTE_KINDS`) estão duplicadas entre o schema e `model.ts` e precisam mudar
   juntas.
4. **Criptografia (SQLCipher)** não existe e foi adiada, sem marco (ADR-006
   em [decisoes.md](decisoes.md); ver [roadmap.md](roadmap.md)). O
   `rusqlite` usa a feature `bundled`, sem cifra, e o banco fica em texto
   puro no disco; o cofre (`vault/`), os backups e as exportações também. A
   proteção é a criptografia do disco (BitLocker, FileVault ou LUKS). O
   relatório `pesquisa/desktop-stack.md` recomendava ligar a criptografia
   desde o primeiro dia, porque migrar depois é trabalhoso. Se o SQLCipher
   vier, muda o arquivo, não o schema. O caminho previsto é converter o banco
   existente para um arquivo novo cifrado com `sqlcipher_export`, uma vez por
   instalação, no Rust e fora do bridge (que nega `ATTACH`); ele não foi
   testado. Custo de build citado na pesquisa: no Windows, o OpenSSL embutido
   (`bundled-sqlcipher-vendored-openssl`) exige Perl (Strawberry Perl) e o
   `nmake` do MSVC; NASM é opcional. O cofre continuaria em texto claro mesmo
   com SQLCipher, e os drivers de teste e de preview seguem sem cifra.
5. **Dado movido por migração fica no histórico.** A `0010` levou o alvo das
   sessões do agente da chave `agent.session.<id>` de `setting` para
   `agent_session.canvas_id` e `report_id`. Só passou o id de um canvas ou
   relatório que existe e é da investigação da sessão; o resto saiu com a
   linha. Cada sessão movida e cada linha apagada ganhou uma linha em
   `audit_log`, com ator `system` e o motivo "Migração 0010: o alvo da sessão
   passou para a própria sessão". Testes em
   `src/repo/migration-0010.test.ts`.

## 12. Onde o schema difere da pesquisa

A pesquisa ([pesquisa/data-model.md](pesquisa/data-model.md)) recomendava um
armazém de afirmações no estilo FollowTheMoney, resolver no estilo
nomenklatura, campos Admiralty e STIX, atividades no estilo PROV e auditoria
append-only. A estrutura geral foi seguida. As diferenças:

| Tema | Pesquisa | Construído | Por que serve para o MVP |
|---|---|---|---|
| IDs | ULID, e UUIDv5 determinístico para seletores; `pk` inteiro em `entity` | ULID em tudo; seletores deduplicam por `dedupe_key UNIQUE` | Mesmo efeito de deduplicação. Melhorar a normalização muda a chave, não o id, e nenhuma referência quebra |
| Afirmações | uma tabela `statement`; arestas como entidades | `attribute` e `relation` separadas | Relação com FK nas duas pontas, consultas simples e arestas do canvas apontando direto para `relation`. O custo, dois caminhos de código, fica pequeno com os auxiliares comuns em `statements.ts` |
| Pendente de aprovação | `pending INTEGER` | `review_state` com `pending`, `accepted`, `rejected` | Guarda também a rejeição |
| Atividade (PROV) | tabela `activity` genérica; `audit_log.activity_id` | `origin`, `origin_ref`, `updated_by` e tabelas específicas (`tool_run`, `agent_run`, `agent_tool_call`, `approval`) | O ator já carrega o id do run; tabelas específicas têm colunas úteis (tokens, `tainted`, `outcome`) |
| Captura | `capture` com `sha256 NOT NULL` e `blob_path` | `evidence` com `sha256` opcional, sem caminho (deriva do hash), mais `content_text` | Permite evidência só textual ou só URL |
| Auditoria | triggers genéricos com snapshot | repositório grava na mesma transação | Só o repositório sabe ator e motivo. Custo: escrita fora dele não é auditada |
| Busca | `statement_fts` e `handle_fts` | `search_doc` para todos os tipos, com `search_fts` e `search_tri` | Um índice para tudo, com `rowid` inteiro estável e a coluna `keys` |
| Resolver | `judgement` com `no_judgement`; `citation_id` no sinal | `pending` no lugar de `no_judgement`; `rationale`, `proposed_by`, `decided_by`; `evidence_id` no sinal | Registra quem propôs e quem decidiu, o que a regra de aprovação exige |
| `canonical_id` | `NOT NULL` | anulável: raiz do grupo de identidade, `NULL` fora de um grupo | Um registro sem união não precisa apontar para si mesmo; a coluna só muda quando um grupo muda (seção 10) |
| Cache de propriedades | `props_cache` e `caption` em `entity` | `label`, `summary`, `data` | O canvas (M3) foi feito sem cache. Se ficar lento montando nós a partir de atributos, um cache entra por migração |
| Campos de afirmação | `original_value`, `lang`, `first_seen`, `last_seen` | ausentes; há `valid_from` e `valid_to` | Entram por migração se a correlação avançada precisar |
| Hipóteses (ACH) | tabelas `hypothesis` e `hypothesis_statement(stance)` | `note.kind = 'hypothesis'` com `hypothesis_state` e citações com `stance` | Cobre hipóteses com evidência a favor e contra. Ligar hipótese a afirmações específicas pede tabela nova no futuro |
| Escopo | fatos globais; hipóteses e inferências presas à investigação até a promoção | `investigation_id` livre, sem regra | A regra pode entrar no repositório sem mudar o schema |
| Canvas | `canvas_edge`, `canvas_annotation`, coluna `z` | `canvas_hidden_relation` e nó `text`; a `0004` acrescentou `z` e `canvas_annotation`; sem `canvas_edge` | Guardar só as arestas ocultas basta, porque a aresta é derivada da relação |

Duas decisões deste modelo contrariam `pesquisa/desktop-stack.md`: o bridge de
SQL vigiado no lugar de comandos tipados (seção 1) e o SQLCipher adiado
(seção 11). As decisões gerais do projeto, inclusive onde contrariam outros
relatórios, estão em [decisoes.md](decisoes.md).
