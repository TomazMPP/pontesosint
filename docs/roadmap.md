# Roadmap

Os marcos seguem a ordem do MVP pedida no escopo. Cada um entrega algo que
abre, funciona e tem teste. Um marco só fecha quando todos os critérios de
aceite passam e `pnpm check`, `pnpm build`, `cargo test` e `cargo clippy`
ficam limpos.

Estado em 2026-12-02: M0 feito; os repositórios de M1, M2, M4 e M5 existem e
têm testes, mas as telas ainda são placeholders.

| Marco | Entrega | Estado |
|---|---|---|
| M0 | App desktop + SQLite | feito |
| M1 | Pessoas e identidades | parcial: repositórios |
| M2 | Investigações | parcial: repositório |
| M3 | Canvas | pendente |
| M4 | Notas e evidências | parcial: repositórios e cofre |
| M5 | Busca global | parcial: busca FTS e paleta |
| M6 | Primeira integração OSINT | pendente |
| M7 | Agente de IA com ferramentas permissionadas | pendente |
| M8 | Relatórios iniciais | pendente |
| M9 | Endurecimento e empacotamento | pendente |

## M0. App desktop + SQLite

Feito.

- O app abre com Tauri 2 e cria `pontesosint.db` e `vault/` no diretório de
  dados do app; as migrações rodam uma vez (`_migrations`).
- A ponte SQL recusa `ATTACH`, mudança de schema, escrita de `PRAGMA` e escrita
  em tabelas protegidas (`src-tauri/src/db.rs`, testes
  `bridge_cannot_escape_its_sandbox` e `select_rejects_writes_and_batch_is_atomic`).
- Os triggers impedem que um ator de máquina afirme ou promova fato e tornam o
  hash da evidência imutável (`agent_cannot_assert_facts_and_hashes_are_immutable`).
- O cofre grava por SHA-256, confere o hash na leitura e recusa path traversal
  (`src-tauri/src/vault.rs`).
- As chaves de API ficam no keychain do sistema; Configurações mostra se cada
  chave existe, sem revelar o valor.
- O shell tem sidebar, paleta (Ctrl/⌘+K), painéis redimensionáveis e tema
  claro e escuro.
- `pnpm dev` num navegador comum abre a interface com SQLite em WASM e dados
  fictícios (`?empty` começa vazio); nada disso entra no build de produção.

## M1. Pessoas e identidades

Repositórios feitos (`src/repo/entities.ts`, `src/repo/statements.ts`). Falta:

- Fechar as lacunas dos repositórios antes das telas: restauração, remoção de
  vínculo e edição de item aceito são só humanas; toda escrita de dado tem
  auditoria; os triggers de "sem fato" cobrem também `tool`.
- Lista de pessoas e de entidades com tabela densa: ordenação, filtro por tipo,
  status e investigação, seleção múltipla e navegação por teclado.
- Diálogo de criação que detecta o tipo do seletor (e-mail, URL, telefone,
  domínio) e avisa quando o seletor já existe, em vez de duplicar.
- Perfil da pessoa em abas: resumo, identidades (contas, nomes, IDs de
  plataforma, datas de criação, status), redes, interesses, linha do tempo,
  relações, notas, hipóteses e tags.
- Cada atributo e relação mostra fonte, data, confiança e status epistêmico
  (forma, não só cor), e pode ser editado, promovido pelo usuário ou retratado
  com motivo.
- Histórico da entidade a partir do `audit_log`.
- Tags: repositório e edição no perfil.
- `Field` liga rótulo, dica e erro ao campo (`aria-describedby`,
  `aria-invalid`).

Aceite: criar uma pessoa, ligar duas contas com evidência, retratar um atributo
com motivo e ver as três ações no histórico, tudo sem tocar no mouse depois de
abrir a paleta.

## M2. Investigações

Repositório feito (`src/repo/investigations.ts`). Falta:

- Lista e página da investigação: propósito, membros com papel (alvo,
  relacionado), contagens, notas e atividade recente.
- Criar investigação pela paleta e por `?new=1`.
- Adicionar uma entidade da base global a uma investigação sem copiá-la.

Aceite: a mesma pessoa aparece em duas investigações com papéis diferentes, e
uma afirmação feita no contexto de uma investigação mostra de onde veio.

## M3. Canvas

Especificação em [`canvas.md`](canvas.md).

- `@xyflow/react` com nós de entidade, evidência, nota e grupo; arestas são
  visões de relações reais, com o estilo do status epistêmico.
- Layout automático com elkjs num Web Worker, só para nós não fixados.
- Vários canvases por investigação, autosave com debounce, filtros, expandir
  nó a partir do banco, grupos e cores, exportar PNG, SVG e JSON.
- Ligar dois nós cria uma relação `hypothesis`, que o usuário confirma ou
  descarta.
- Os atalhos globais (Ctrl+B, Ctrl+I, `g` e letra) não disparam dentro de
  editores nem do canvas.

Aceite: 300 nós continuam fluidos; fechar e reabrir o app restaura posições e
viewport; apagar um nó do canvas não apaga a entidade.

## M4. Notas e evidências

Repositórios e cofre feitos (`src/repo/evidence.ts`, `src/repo/notes.ts`,
`src-tauri/src/vault.rs`). Falta:

- Importar arquivos e texto para o cofre, com hash, URL, data, ferramenta e
  entidades ligadas.
- Visualizar a evidência com segurança: texto e imagem, nunca HTML executável.
- Citar trechos de uma evidência em atributos e relações, com stance (apoia,
  contradiz, contexto).
- Notas por tipo (nota, observação, hipótese) e estado de hipótese, com
  restauração de nota excluída.
- Inspector lateral com evidências e citações do item selecionado.

Aceite: uma afirmação mostra a evidência que a apoia e a que a contradiz; o hash
exibido bate com o arquivo exportado.

## M5. Busca global

Busca FTS (`src/repo/search.ts`) e paleta feitas. Falta:

- Página de busca com filtros por tipo, investigação e status.
- Fila de revisão das propostas pendentes (do agente e das ferramentas), com
  aceitar e rejeitar em lote.
- Duplicatas: candidatos por seletor e por nome, comparação lado a lado com
  evidência a favor e contra, níveis verificado, provável e possível, e merge
  reversível feito só pelo usuário.

Aceite: buscar parte de um hash, de um handle ou de um trecho de evidência
encontra o item certo; um merge desfeito volta ao estado anterior sem perder
afirmações.

## M6. Primeira integração OSINT

Especificação em [`ferramentas-osint.md`](ferramentas-osint.md).

- Checador de nome de usuário nativo em Rust sobre o dataset final do
  WhatsMyName, com snapshot fixado por hash e atribuição CC BY-SA 4.0.
- User-agent fixo e honesto, limites por host, sem contornar bloqueios.
- O resultado vira evidência `tool_output` no cofre e contas `claim` pendentes;
  nunca liga a conta à pessoa automaticamente.

Aceite: uma busca de handle registra a evidência bruta com hash, cria propostas
pendentes e mostra `blocked` ou `rate_limited` honestamente quando o site
recusa.

## M7. Agente de IA

Especificação em [`agente.md`](agente.md).

- Loop próprio em TypeScript, SDK oficial da Anthropic com chave injetada pelo
  Rust a partir do keychain, modelo padrão `claude-opus-5-5`; adaptador
  compatível com OpenAI para outros provedores e modelos locais.
- Ferramentas com classes de permissão, fila de aprovação, orçamentos, logs e
  taint após conteúdo externo.
- Tudo o que o agente escreve entra como pendente; nunca afirma nem promove
  fato; merge, exclusão e envio externo pedem aprovação.

Aceite: um run que lê uma página com instrução injetada não consegue disparar
uma ferramenta privilegiada sem aprovação; o log mostra exatamente o que foi
enviado ao provedor.

## M8. Relatórios iniciais

Especificação em [`relatorios.md`](relatorios.md).

- Editor com as seções pedidas e citações ligadas a evidências reais.
- O agente propõe rascunho como sugestão; o usuário edita e aceita.
- Exportar Markdown, HTML e PDF; uma citação quebrada ou retratada bloqueia a
  exportação.

Aceite: o PDF exportado lista as fontes na ordem de citação e traz a atribuição
do WhatsMyName quando há resultados dele.

## M9. Endurecimento e empacotamento

- Backup e restauração (banco + cofre) com verificação de hash.
- Exportação de uma investigação em formato aberto.
- Criptografia opcional do banco com SQLCipher, com a chave no keychain e
  migração do banco em claro via `sqlcipher_export`.
- Comandos IPC restritos por capability (`AppManifest::commands`).
- Ícone do app a partir de `public/icon.svg` (`pnpm tauri icon`) e instalador.

Aceite: restaurar um backup numa máquina limpa reproduz as investigações e as
evidências com os mesmos hashes.

## Depois do MVP

- Correlação avançada: hashing perceptual de avatares, similaridade de nomes,
  sinais de escrita e de fuso.
- Mais integrações: ExifTool, captura web (screenshot, SingleFile, WARC),
  Maigret ou Sherlock como processos opcionais.
- Explorador global de grafo com Sigma e graphology.
- Multiagente e relatórios avançados.

## Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| O webview declara o ator das escritas; um XSS teria acesso total ao banco | Alto | CSP restrita, React escapando texto, nunca renderizar HTML buscado; o modelo nunca escolhe o ator; rede só pelo Rust (M6, M7) |
| Prompt injection em páginas e saídas de ferramentas | Alto | Conteúdo externo como dado marcado, taint do run, aprovação para ferramentas privilegiadas, nada vira fato sem o usuário (M7) |
| Dados da investigação vazarem para o provedor de LLM ou para buscas externas | Alto | Contexto mínimo sob demanda, prévia e registro do que sai, provedor local por investigação (M7) |
| Falsos positivos de nome de usuário tratados como identidade | Alto | Resultado é sempre `claim` pendente; nome igual não prova pessoa; evidência a favor e contra (M5, M6) |
| Dataset do WhatsMyName arquivado fica desatualizado | Médio | Tratar como pista; mostrar a data do snapshot; outras fontes depois do MVP |
| Banco em claro no disco até M9 | Médio | Criptografia de disco do sistema enquanto isso; SQLCipher opcional em M9 |
| Coleta que fere termos de uso das fontes | Médio | Só dados públicos, sem contornar login, captcha ou bloqueio, sem rotação de IP ou user-agent |
| `0001_init.sql` ainda é editado no lugar | Baixo | Permitido só até o primeiro release; depois, apenas migrações novas |
