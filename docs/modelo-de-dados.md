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
  `src/repo/core.ts`). A exceção é `search_doc`, que precisa de `rowid`
  inteiro estável para o FTS5.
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
| `created_by` | `citation` | ator que criou a citação |
| `collector` | `evidence` | ator que coletou |
| `added_by` | `investigation_entity` | ator que adicionou o membro |
| `audit_log.actor` | todas as escritas via repositório | histórico completo |

O ator é sempre definido pelo nosso código TypeScript, nunca escolhido pelo
modelo de linguagem (ver `Ctx` em `src/repo/core.ts`).

O comentário da coluna `origin_ref` no schema diz `tool_run.id /
agent_tool_call.id`. O código grava o id do run (`agent_run.id`), porque o ator
planejado é `agent:<run>`. Se o M7 precisar ligar uma linha à chamada de
ferramenta exata, o ator ou a coluna precisam mudar.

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
avalia cada descritor isoladamente). Status: planejado (M8): relatórios
traduzem confiança para os termos do ICD 203 e nunca juntam confiança e
probabilidade na mesma frase.

### review_state

`entity`, `attribute`, `relation` e `note` têm `review_state` (`pending`,
`accepted`, `rejected`, padrão `accepted` no schema). O repositório grava
`pending` quando o ator é máquina (`defaultReviewState()`), e só uma pessoa
aceita ou rejeita (`reviewEntity`, `reviewAttribute`, `reviewRelation`,
`reviewNote`). `pendingCounts()` em `src/repo/review.ts` alimenta o contador
da barra lateral; `pendingReview()` em `src/repo/statements.ts` lista atributos
e relações pendentes. A tela da fila de revisão é Status: planejado (M5).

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
| `investigation` | espaço de trabalho | `src/repo/investigations.ts` | implementado (telas: M2) |
| `investigation_entity` | membros da investigação, com papel | `investigations.ts`, `entities.ts` | implementado |
| `investigation_evidence` | evidências da investigação | `investigations.ts`, `evidence.ts` | implementado |
| `entity` | pessoas, contas, organizações, seletores | `src/repo/entities.ts` | implementado (telas: M1) |
| `attribute` | afirmação "entidade tem prop = valor" | `src/repo/statements.ts` | implementado |
| `relation` | afirmação "A tipo B" | `src/repo/statements.ts` | implementado |
| `source` | origem e confiabilidade | `src/repo/evidence.ts` | implementado |
| `evidence` | metadados de cada artefato coletado | `src/repo/evidence.ts` | implementado (telas: M4) |
| `evidence_entity` | evidência menciona entidade | `src/repo/evidence.ts` | implementado |
| `citation` | afirmação ou nota apoiada por evidência | `evidence.ts`, `statements.ts` | implementado |
| `note`, `note_entity` | notas, observações, hipóteses, conclusões | `src/repo/notes.ts` | implementado (telas: M4) |
| `match_judgement`, `match_signal` | resolução de identidade | nenhum | planejado (M5), tabelas já criadas |
| `canvas` | um ou mais canvas por investigação | só o insert em `createInvestigation` | parcial (M3) |
| `canvas_node`, `canvas_hidden_relation`, `canvas_annotation` | nós, arestas ocultas e ligações desenhadas | nenhum | planejado (M3), tabelas já criadas |
| `tool_run`, `tool_result` | execuções de integrações OSINT | `src/repo/tools.ts` | implementado (WhatsMyName), sem tela |
| `agent_session`, `agent_message`, `agent_run`, `agent_step`, `agent_tool_call`, `agent_egress`, `approval` | agente, registro de saída e aprovações | nenhum | planejado (M7), tabelas já criadas |
| `report`, `report_version`, `report_citation`, `report_export` | relatórios, versões congeladas, citações e exportações | nenhum | planejado (M8), tabelas já criadas |
| `tag`, `tagging` | etiquetas | `src/repo/tags.ts` | implementado (repositório); a edição no perfil chega no M1 |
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

Status: implementado (repositório). Telas: planejado (M2).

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

Status: implementado (repositório). Telas: planejado (M1).

| Coluna | Tipo / regra | Uso |
|---|---|---|
| `id` | ULID | |
| `type` | `CHECK` com os 12 tipos abaixo | |
| `label` | `NOT NULL`, não vazio | nome exibido |
| `dedupe_key` | `UNIQUE`, pode ser `NULL` | só seletores têm |
| `summary` | texto | |
| `data` | JSON válido, padrão `'{}'` | campos identificadores do tipo |
| `origin`, `origin_ref`, `review_state`, `updated_by` | ver seção 2 | |
| `canonical_id` | texto | cache da raiz do cluster de identidade; ainda não usado |
| `created_at`, `updated_at`, `deleted_at` | ISO-8601 | exclusão lógica |

Índices: `entity_type` (parcial, `WHERE deleted_at IS NULL`) e
`entity_canonical`. O índice único de `dedupe_key` não é parcial: inclui linhas
excluídas.

**Tipos e chave de deduplicação** (`dedupeKey()` em `src/domain/normalize.ts`):

| `type` | Rótulo | Campos em `data` (`EntityData` em `src/domain/model.ts`) | `dedupe_key` |
|---|---|---|---|
| `person` | Pessoa | livre | nunca |
| `account` | Conta | `platform`, `handle`, `url`, `platform_id`, `display_name`, `status` | `account:<platform>#<platform_id>` se houver id; senão `account:<platform>:<handle>`; sem `platform`, nenhuma |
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

`data` guarda só o núcleo identificador do tipo. Todo o resto sobre a entidade
é atributo, com status e citação. O banco só exige JSON válido; `EntityData`
aceita chaves extras.

Como os repositórios usam:

- `createEntity()`: rótulo informado ou `defaultLabel()` (conta vira
  `@handle`). Se a chave já existe, devolve a linha existente com
  `created: false` (e só cria o vínculo com a investigação, se pedido). Isso
  vale mesmo se a linha existente estiver excluída; restaurar fica com quem
  chamou.
- `updateEntity()`: recalcula `dedupe_key` e recusa a mudança se colidir com
  outra entidade ("Já existe uma entidade com esse identificador").
- `deleteEntity()` (só usuário), `restoreEntity()`, `reviewEntity()` (só
  usuário).
- Pessoas e organizações nunca deduplicam: dois "Ana Souza" viram duas linhas
  (teste "never dedupes persons with the same name" em `src/repo/repo.test.ts`).
  Igualdade aparece só como candidata a duplicata (seção 10).

Limitações conhecidas da chave: a mesma conta criada uma vez pelo handle e
outra pelo `platform_id` gera duas chaves diferentes; uma troca de handle gera
outra chave; telefones com e sem código do país não coincidem.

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
`review_state`; base prevista das arestas do canvas),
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

Status: implementado (repositório e cofre). Telas: planejado (M4).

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
limpeza; hoje nenhum repositório apaga entidade fisicamente nem usa `match`.

Funções: `cite` e `uncite` (auditadas), `citationsFor` (citações de um conjunto
de alvos, com título, tipo e data da evidência e confiabilidade da fonte),
`citationsOfEvidence` (o que uma evidência apoia ou contradiz).

A mesma informação vinda de duas evidências gera duas citações. Status:
planejado (pós-MVP, sem marco): contar corroboração por fontes independentes, seguindo
`evidence.derived_from` para não contar duas vezes espelhos e agregadores
(recomendação da pesquisa).

### 5.9 note e note_entity (notas e hipóteses)

Status: implementado (repositório). Telas: planejado (M4).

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

### 5.10 canvas, canvas_node, canvas_hidden_relation

Status: parcial (M3). O schema existe; o único uso atual é o insert do "Canvas
principal" em `createInvestigation()`. Não há `src/repo/canvas.ts`.

| Tabela | Colunas principais | Regras |
|---|---|---|
| `canvas` | `investigation_id` (`NOT NULL`, cascata), `name`, `description`, `settings` (JSON), `viewport_x`, `viewport_y`, `zoom`, `version`, `deleted_at` | `version` só avança de um em um (trigger `canvas_version_guard`): concorrência otimista entre interface e agente |
| `canvas_node` | `canvas_id`, `kind` (`entity`, `evidence`, `note`, `group`, `text`), `ref_id`, `parent_id`, `label`, `x`, `y`, `w`, `h`, `z`, `pinned`, `collapsed`, `style` (JSON), `added_by` | `CHECK ((kind IN ('group','text')) = (ref_id IS NULL))`; índice único `canvas_node_ref` (`canvas_id`, `kind`, `ref_id`): cada item aparece no máximo uma vez por canvas |
| `canvas_hidden_relation` | `canvas_id`, `relation_id` (FK, cascata) | PK composta |
| `canvas_annotation` | `canvas_id`, `from_node`, `to_node`, `label`, `style`, `created_by` | ligação desenhada, sem valor de afirmação; as pontas são diferentes |

Decisões já tomadas no schema: arestas não são linhas soltas, são vistas sobre
`relation`; uma aresta aparece sempre que as duas pontas estão no canvas.
Esconder é por canvas (`canvas_hidden_relation`); retratar a relação é ação da
base. Rótulos de entidade vêm da base, não de `canvas_node.label` (que é só
para `group` e `text`). `ref_id` não tem FK, porque aponta para três tabelas.

O que o M3 vai acrescentar (Status: planejado (M3)):

- repositório do canvas com escrita ao soltar o arraste, ao redimensionar e ao
  mover a vista (com atraso), checando `version`;
- desenhar uma aresta abre "nova relação" e cria uma `relation` com status
  `hypothesis` e evidências opcionais (proposta da pesquisa de canvas);
- "mostrar N relações ocultas" quando as duas pontas estão presentes;
- comandos do agente sobre o canvas validados antes de aplicar.

A decidir no M3: estilo por aresta, e se mudanças de layout entram no
`audit_log`. Detalhes em [pesquisa/graph-canvas.md](pesquisa/graph-canvas.md).

### 5.11 Tabelas reservadas para marcos futuros

Já estão nas migrações, sem repositório. Descritas aqui só para não serem
redesenhadas sem motivo.

| Tabela | Marco | Pontos do schema |
|---|---|---|
| `tool_run` | M6 | `tool`, `tool_version`, `dataset_sha` (versão do conjunto de dados, como o do WhatsMyName), `input` JSON, `status` (`queued`, `running`, `completed`, `failed`, `cancelled`), `initiated_by`, `stats` JSON |
| `tool_result` | M6 | `site`, `category`, `url`, `outcome` (`found`, `not_found`, `conflicting`, `partial`, `blocked`, `rate_limited`, `error`, `skipped`), `http_status`, `body_sha256`, `evidence_id`, `triage` (`new`, `accepted`, `dismissed`), `entity_id` |
| `agent_session` | M7 | `investigation_id`, `provider`, `model`, `canvas_id` e `report_id` (o alvo que a pessoa escolheu; FK sem ação no `DELETE`, gravados só com a sessão; migração `0010`) |
| `agent_message` | M7 | `seq` único por sessão, `role` (`user`, `assistant`, `tool`), `content` JSON em blocos neutros de provedor |
| `agent_run` | M7 | `status` (inclui `waiting_approval` e `limit_reached`; no máximo uma execução aberta por sessão, índice `agent_run_one_open`), `steps`, `input_tokens`, `output_tokens`, `tainted` (conteúdo não confiável entrou no contexto; herdado da sessão e permanente), `task`, `plan`, `budget`, `network_calls`, `cost_micro_usd` |
| `agent_step` | M7 | um pedido ao provedor por linha: `stop_reason`, tokens, custo, `egress_id` |
| `agent_egress` | M7 | tudo o que sai da máquina, com o SHA-256 do corpo; só o Rust escreve |
| `agent_tool_call` | M7 | `permission` (`read`, `write`, `destructive`, `network`, `sensitive`), `status` (inclui `denied`, `awaiting_approval`), `tainted`, `approval_id` |
| `approval` | M7 | `kind` livre (`promote_fact`, `merge`, `delete`, `external_scan`...), `payload` JSON, `status` (`pending`, `approved`, `rejected`, `expired`), `decided_by`, `decision_note`, `edited_payload` |
| `report` | M8 | `status` (`draft`, `final`), `doc` JSON |
| `report_version` | M8 | `version` único por relatório, `doc` congelado, `sha256` |
| `report_citation`, `report_export` | M8 | evidências citadas por versão (0 = rascunho) e arquivos exportados |
| `tag`, `tagging` | M1 | `tag.name` único sem diferenciar maiúsculas; `tagging.item_type` em `entity`, `evidence`, `note`, `investigation` |

## 6. Quem pode escrever o quê

Status: implementado, conforme o código atual dos repositórios.

Regras do spec que este modelo atende:

> O agente nunca deverá transformar automaticamente uma hipótese em fato.
> Mudanças destrutivas, consolidação de identidades e operações externas
> sensíveis deverão exigir aprovação.

> O acesso dos agentes aos dados deve ser limitado às ações necessárias.
> Pesquisas externas não devem enviar automaticamente o conteúdo integral de
> uma investigação a terceiros.

O provedor de LLM também é terceiro: o contexto enviado a ele deve ser mínimo,
montado sob demanda e visível ao usuário (Status: planejado (M7)). Nenhuma
tabela atual registra o que saiu; `agent_message` e `agent_tool_call` são o
lugar previsto.

São três barreiras. A primeira será o conjunto de ferramentas do agente
(Status: planejado (M7)): o modelo só age por funções que montam `Ctx` com ator
`agent:<run>`. A segunda são os repositórios. A terceira é o banco, que cobre
só o essencial (fato e hash).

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
| `create` | entidade, atributo, relação, evidência, fonte, citação, nota, investigação, canvas, configuração |
| `update` | entidade, atributo, relação, evidência, nota, investigação, papel do membro, confiabilidade da fonte, configuração |
| `promote` | atributo e relação passando a `fact` |
| `retract` | atributo, relação |
| `restore` | entidade, atributo, relação, evidência, nota, investigação |
| `delete` | entidade, evidência, nota, investigação (lógico); atributo, relação, citação (físico, com a linha inteira em `before`) |
| `review` | entidade, atributo, relação, nota |
| `link`, `unlink` | membros e evidências da investigação, entidades da evidência e da nota; só quando algo muda |
| `merge`, `unmerge` | declaradas, ainda sem uso (Status: planejado (M5)) |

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

Status: implementado (busca FTS e paleta). Página de busca: planejado (M5).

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

Status: parcial.

- Seletores deduplicam por `dedupe_key` (seção 5.3). Pessoas nunca.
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
- `match_judgement`, `match_signal` e `entity.canonical_id` existem no schema,
  sem repositório. Os candidatos ainda não consultam julgamentos negativos.

### Tabelas já criadas

| Tabela | Colunas principais | Regras |
|---|---|---|
| `match_judgement` | `a_id`, `b_id`, `judgement` (`pending`, `positive`, `negative`, `unsure`), `tier` (`verified`, `probable`, `possible`), `score` (0 a 1), `rationale`, `investigation_id`, `proposed_by`, `decided_by`, `decided_at`, `deleted_at` | `CHECK (a_id < b_id)`: um par tem uma só ordem; índice único parcial `match_live` (`a_id`, `b_id`) `WHERE deleted_at IS NULL` |
| `match_signal` | `judgement_id`, `signal`, `direction` (`for`, `against`), `weight` (bits, log2 da razão de verossimilhança), `detail`, `evidence_id` | |

Comentário do schema: "Merges are judgements (reversible), never row
rewrites."

### Plano

Status: planejado (M5 para a fila de duplicatas e o merge manual reversível;
pesos e score automáticos entram na correlação avançada, pós-MVP). Decisão
registrada no ADR-012 de [decisoes.md](decisoes.md).

- **Merge só pelo usuário.** O agente ou um motor pode propor
  (`proposed_by = 'agent:<run>'` ou `engine`); `positive` e `negative` sempre
  têm `decided_by = 'user'` (trigger da `0003`). Proposta do agente
  passa por `approval` com `kind = 'merge'`.
- **Reversível.** Um merge é uma linha `positive` em `match_judgement`. O
  cluster é calculado por union-find sobre os julgamentos positivos vivos, com
  os negativos como veto, e o resultado só atualiza o cache
  `entity.canonical_id`. Nenhum atributo, relação ou citação é reescrito; cada
  um mantém seu `entity_id` e sua proveniência. Desfazer é preencher
  `deleted_at` e recalcular. A pesquisa sugere rodar o union-find no Rust;
  como os repositórios são TypeScript, onde ele roda fica para a
  implementação. Auditoria com as ações `merge` e `unmerge`.
- **Negativos persistem** e impedem que o par seja sugerido de novo.
- **Cadeias.** Antes de aplicar um merge transitivo, checar a coerência do
  cluster, para que A=B e B=C não juntem A e C sem ninguém ver.
- **Evidência a favor e contra.** Cada sinal é uma linha de `match_signal` com
  direção, peso em bits e evidência; a interface mostra todos. Pela fórmula de
  Fellegi-Sunter, o peso total é o log-odds a priori mais a soma dos pesos, e a
  probabilidade é 2^M / (1 + 2^M), gravada em `score`.
- **Níveis.** `verified`: ao menos um sinal forte verificado e confirmação do
  usuário. `probable`: probabilidade de 0,9 ou mais, sem evidência forte
  contra. `possible`: entre 0,5 e 0,9, ou só sinais fracos. Rejeitado é um
  julgamento `negative`. No M5 o usuário escolhe o nível; o cálculo vem depois.

Sinais (síntese da pesquisa, [pesquisa/data-model.md](pesquisa/data-model.md)):

| Força | Sinal | Armadilha |
|---|---|---|
| Forte | vínculo verificado nos dois sentidos (Mastodon `rel="me"`, handle Bluesky por DNS `_atproto`, links mútuos nas bios) | link de um sentido só pode ser forjado |
| Forte | mesmo id numérico da plataforma ou URL única compartilhada (domínio pessoal) | |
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
  `0001_init` a `0010_agent_session_rules`.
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
4. **Criptografia (SQLCipher)** é Status: planejado (M9). Hoje o `rusqlite`
   usa a feature `bundled`, sem cifra, e o banco fica em texto puro no disco.
   O relatório `pesquisa/desktop-stack.md` recomendava ligar a criptografia
   desde o primeiro dia, porque migrar depois é trabalhoso. A decisão foi
   adiar para o M9 (ADR-006 em [decisoes.md](decisoes.md)). Muda o arquivo,
   não o schema. O plano é converter um banco existente em texto puro para um
   arquivo novo cifrado com `sqlcipher_export`, uma vez por instalação, no
   Rust e fora do bridge (que nega `ATTACH`); esse caminho ainda não foi
   testado. Custo de build citado na pesquisa: no Windows, o OpenSSL embutido
   (`bundled-sqlcipher-vendored-openssl`) exige Perl (Strawberry Perl) e o
   `nmake` do MSVC; NASM é opcional. O cofre (`vault/`) continua em texto
   claro mesmo com SQLCipher, e os drivers de teste e de preview seguem sem
   cifra.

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
| `canonical_id` | `NOT NULL` | anulável, ainda não usado | Só passa a importar com o merge (M5) |
| Cache de propriedades | `props_cache` e `caption` em `entity` | `label`, `summary`, `data` | Se o canvas (M3) ficar lento montando nós a partir de atributos, um cache entra por migração |
| Campos de afirmação | `original_value`, `lang`, `first_seen`, `last_seen` | ausentes; há `valid_from` e `valid_to` | Entram por migração se a correlação avançada precisar |
| Hipóteses (ACH) | tabelas `hypothesis` e `hypothesis_statement(stance)` | `note.kind = 'hypothesis'` com `hypothesis_state` e citações com `stance` | Cobre hipóteses com evidência a favor e contra. Ligar hipótese a afirmações específicas pede tabela nova no futuro |
| Escopo | fatos globais; hipóteses e inferências presas à investigação até a promoção | `investigation_id` livre, sem regra | A regra pode entrar no repositório sem mudar o schema |
| Canvas | `canvas_edge`, `canvas_annotation`, coluna `z` | `canvas_hidden_relation`, nó `text`, sem `z` | Guardar só as arestas ocultas basta, porque a aresta é derivada da relação. O resto fica para o M3 decidir |

Duas decisões deste modelo contrariam `pesquisa/desktop-stack.md`: o bridge de
SQL vigiado no lugar de comandos tipados (seção 1) e o SQLCipher adiado para o
M9 (seção 11). As decisões gerais do projeto, inclusive onde contrariam outros
relatórios, estão em [decisoes.md](decisoes.md).
