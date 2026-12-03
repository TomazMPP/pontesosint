# Pontes OSINT

App desktop, local e pessoal, de OSINT. Reúne o que é público sobre pessoas,
contas, empresas, e-mails, telefones, domínios, lugares e eventos em perfis,
num canvas de relações e em relatórios com citações. Cada item diz de onde
veio, quando, com que confiança e se é fato, alegação, inferência ou hipótese.

[In English](#in-english)

<a href="docs/media/pontes-osint.mp4?raw=true"><img src="docs/media/pontes-osint-preview.webp" width="880" alt="Prévia animada do Pontes OSINT com um caso de exemplo e dados fictícios"></a>

[Baixar o vídeo (MP4)](docs/media/pontes-osint.mp4?raw=true)

Serve a quem faz OSINT por conta própria e precisa mostrar a fonte de cada
coisa: verificar uma identidade, checar um contato, montar um dossiê de fontes
abertas.

Roda na sua máquina, para um usuário só. Não tem SaaS, contas nem pagamento.
O banco e o cofre de evidências ficam no diretório de dados do app, e nada sai
da máquina sem que você saiba. É um produto próprio, não uma interface sobre
outras ferramentas.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshots/hero-escuro.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/screenshots/hero-claro.webp">
  <img src="docs/media/screenshots/hero-escuro.webp" width="880" alt="Canvas de um caso de exemplo com a pessoa fictícia Ana Exemplo ao centro, ligada a contas, uma empresa, um domínio, uma cidade e três evidências, e o painel Detalhes aberto à direita">
</picture>

*Canvas principal de um caso de exemplo: Ana Exemplo ao centro, o grupo
"Contas e contato", Bruno Exemplo, Empresa Exemplo, example.org, Cidade
Fictícia e três evidências; no painel Detalhes, a data de nascimento e uma
conta ainda aparecem "Aguardando revisão".*

## Princípios

- **Status epistêmico em tudo.** Cada atributo e cada relação é fato,
  alegação, inferência ou hipótese, com fonte e data e, quando informadas,
  confiança (0 a 100) e as notas de Admiralty da fonte (A a F) e da
  informação (1 a 6). Na tela, o status aparece pela forma do marcador, não
  pela cor.
- **Nada vira fato sozinho.** O agente e as ferramentas gravam como pendente,
  e o banco recusa um fato vindo de máquina. Só você registra ou promove a
  fato, vendo as evidências a favor e contra. Aceitar uma proposta não muda o
  status: uma alegação aceita continua alegação.
- **Nome igual não é a mesma pessoa.** Um nome de usuário repetido conta como
  sinal fraco. Unir duas identidades é sempre decisão sua, e a união pode ser
  desfeita.
- **Nada sai sem você saber.** A janela do app não abre conexões com a
  internet: toda requisição sai do núcleo Rust. As chaves de API ficam no
  keychain do sistema. O que o agente manda para fora fica registrado, com o
  corpo exato, antes de sair.
- **Local primeiro.** SQLite e um cofre de arquivos no seu disco, sem
  servidor, conta ou nuvem. Backup e restauração com manifesto e SHA-256 de
  cada arquivo; as chaves nunca entram no backup.
- **Retratar, não apagar.** Um erro se retrata com motivo, e o histórico
  guarda quem fez, o antes, o depois e por quê.

## Tour

### Perfis

O perfil reúne, em abas, resumo, identidades, redes, interesses, linha do
tempo, relações, notas, hipóteses, evidências e histórico. Cada afirmação
mostra status, confiança, fonte e evidências, e você a edita, promove ou
retrata com motivo.

<img src="docs/media/screenshots/perfil.webp" width="880" alt="Perfil da pessoa fictícia Ana Exemplo na aba Resumo, com cinco atributos e oito relações, cada linha com status, barra de confiança, fonte, evidências, autor e data">

*Perfil de Ana Exemplo na aba Resumo: cada atributo e relação traz status,
confiança, fonte com a nota de confiabilidade, contagem de evidências, autor
(Você ou Agente), data e investigação.*

### Canvas de relações

No estilo Maltego e Obsidian, o canvas é onde o caso se desenha. Cada relação
da base aparece como aresta com o traço do status: sólido para fato, vazado
para alegação, tracejado para inferência e pontilhado para hipótese; linhas
finas sem rótulo ligam evidências e notas, e anotações aparecem marcadas como
tal. Desenhar uma ligação cria uma relação na base, hipótese por padrão e
nunca fato, ou uma anotação. Tem layout automático, grupos, filtros, vários
canvases por investigação, desfazer e refazer, e exporta PNG, SVG e JSON. O
agente também opera o canvas, por propostas que você mantém ou desfaz de uma
vez.

<img src="docs/media/screenshots/canvas.webp" width="880" alt="Canvas em largura total com nós de pessoas, contas, empresa, domínio e cidade, arestas rotuladas com relação e status, um grupo recolhível e três cartões de evidência">

*Canvas principal: arestas rotuladas com a relação e o status (Fato,
Alegação, Inferência), o grupo recolhível "Contas e contato", cartões de
evidência com tipo, fonte, data de coleta e início do hash, e o minimapa.*

### Evidências

Cada arquivo entra num cofre endereçado pelo SHA-256, que o app confere em
toda leitura e antes de exportar. O hash e a data de coleta não mudam depois
de gravados. Dá para importar arquivos, colar texto ou registrar só os
metadados (URL, fonte, ferramenta, datas). Uma evidência é citada em
atributo, relação, nota ou entidade como apoio, contradição ou contexto, com
trecho e localizador. Imagens aparecem como imagem; o resto, como texto puro,
nunca como HTML que executa.

<img src="docs/media/screenshots/evidencias.webp" width="880" alt="Tabela de oito evidências de cinco tipos e, à direita, o detalhe de um currículo fictício com proveniência e o SHA-256 completo">

*Evidências do caso, com tipo, fonte e nota, datas de coleta e publicação e
número de citações; à direita, a proveniência de um currículo, o SHA-256
completo e o botão "Verificar e exportar".*

### Busca de nome de usuário

O verificador é próprio, em Rust, e consulta uma lista de sites fixada por
SHA-256 (veja Créditos). Antes de buscar, mostra o alcance: até quantos sites
recebem o nome e veem o seu endereço de rede. O app se identifica com um
user-agent fixo, limita os pedidos por site, não segue redirecionamentos e não
contorna bloqueio: bloqueado e limitado são resultados. Sites adultos só
entram se você pedir. O resultado vira evidência no cofre, com hash, e cada
conta encontrada entra como alegação pendente, sem ligação com pessoa nenhuma.

<img src="docs/media/screenshots/ferramentas.webp" width="880" alt="Resultado de uma busca de exemplo pelo nome ana_exemplo em dez sites fictícios, com abas por resultado, resposta HTTP e contas aguardando revisão">

*Busca de exemplo por "ana_exemplo" em sites fictícios: encontrado, parcial,
contraditório, limitado (HTTP 429), bloqueado (HTTP 403) e não consultado
(exige captcha) aparecem como resultados, e as contas encontradas ficam
"Aguardando revisão".*

### Revisão e duplicatas

A Revisão junta, por origem, o que espera uma decisão: propostas do agente e
das ferramentas, pedidos de aprovação do agente e registros que podem ser um
só. Você aceita ou rejeita um a um ou em lote. Em Duplicatas, dois registros
aparecem lado a lado, com os sinais a favor e contra e um nível (verificado,
provável ou possível); a união só acontece por você e pode ser desfeita.

<img src="docs/media/screenshots/revisao.webp" width="880" alt="Fila de Revisão com nove itens pendentes agrupados por origem: um resumo do agente, propostas de contas de uma busca de nome de usuário e hipóteses do agente">

*Fila de Revisão agrupada por origem: um resumo proposto pelo agente, as
contas e situações propostas pela busca de nome de usuário e as hipóteses de
uma execução do agente que procurou outras contas, cada item com aceitar,
rejeitar e editar.*

### Relatórios

O relatório segue um modelo fixo: capa, escopo e método, dez seções (do
sumário executivo aos pontos não confirmados) e um apêndice de fontes. A
probabilidade usa os termos fixos do ICD 203, e a confiança vai numa frase
separada. Toda citação aponta para uma evidência que existe; uma citação
quebrada ou retratada bloqueia finalizar e exportar, e um parágrafo sem
citação aparece como aviso na aba Verificação. O agente pode sugerir blocos,
que você aceita ou rejeita. Exporta em Markdown, HTML e PDF (Typst, dentro do
Rust). Finalizar grava uma versão com hash; uma nova revisão volta ao
rascunho, e as versões ficam. Se o relatório usa resultados da busca de nome
de usuário, a atribuição dos dados entra sozinha.

<img src="docs/media/screenshots/relatorio.webp" width="880" alt="Editor de um rascunho de relatório com o sumário de seções à esquerda, um cartão de entidade e as seções Identidades e Redes com citações ao centro, e a aba Verificação com quatro avisos à direita">

*Rascunho de relatório: na seção 2. Perfil, o cartão de entidade traz campo,
valor, status, confiança, data, origem e fontes [E-n]; abaixo, Identidades e
Redes citam as evidências com o status de cada uma. À direita, a aba
Verificação lista 4 avisos, como parágrafos que não citam evidência.*

### Investigações, busca e teclado

Uma pessoa, conta ou empresa existe uma vez na base global e entra em várias
investigações, com um papel em cada uma (alvo, relacionado ou referência). A
busca acha parte de um hash, de um handle ou de um trecho de evidência, e a
paleta (Ctrl+K) busca ao vivo. O app se usa pelo teclado: `g` e uma letra
levam a cada tela (`g i` investigações, `g p` pessoas, `g c` canvas, `g q`
revisão), Ctrl+J abre o agente e Ctrl+I, os detalhes.

<img src="docs/media/screenshots/investigacao.webp" width="880" alt="Visão geral de uma investigação de exemplo com propósito, resumo, membros, atividade recente e, à direita, etiquetas, itens aguardando revisão e o canvas principal">

*Visão geral do caso: propósito, resumo, membros com papel, atividade
recente, itens aguardando revisão e o Canvas principal.*

<img src="docs/media/screenshots/paleta.webp" width="880" alt="Paleta de comandos aberta com a busca ana_exemplo e resultados de contas, duas pessoas homônimas, atributos e evidências">

*Paleta (Ctrl+K) buscando "ana_exemplo": contas, as duas pessoas homônimas,
atributos e evidências no mesmo lugar.*

## O agente e suas travas

O agente de IA trabalha dentro de uma investigação: busca e resume o que já
está na base; propõe entidades, notas e pares de identidade, e propõe
atributos e relações sempre citando evidência; roda consultas públicas (busca
na web, leitura de página, nome de usuário), organiza o canvas e sugere
trechos de relatório. Provedores: Anthropic, OpenAI, OpenRouter e Ollama
local. A busca na web usa Brave, Tavily ou Exa.

- **Chaves fora da interface.** As chaves de API ficam no keychain do
  sistema. O Rust as põe no pedido, e elas nunca voltam para a interface.
- **Pendente por padrão.** Tudo o que o agente escreve entra pendente. Ele
  nunca afirma nem promove fato: o repositório e os triggers do banco recusam.
- **Aprovação para o que pesa.** Promover a fato, mudar status, retratar,
  excluir, unir identidades e buscar nome de usuário viram um pedido que
  mostra o antes e depois ou, na busca, o que sai e para quem. Os críticos
  abrem também a confirmação nativa do sistema, e a decisão fica no seu nome.
- **Conteúdo de fora é dado, não instrução.** Páginas e saídas de
  ferramentas entram marcadas, HTML buscado nunca é renderizado, e depois que
  entra conteúdo externo, buscas e leituras de página passam a pedir
  aprovação (por padrão).
- **Só as ferramentas da tarefa.** Cada tarefa (pesquisar username, resumir
  evidências, rascunhar seção, organizar canvas, sugerir no relatório,
  resolver identidades) entrega ao modelo só as ferramentas dela. Não existe
  ferramenta de código ou shell, nem de login, postagem ou contato.
- **Contexto mínimo.** O modelo recebe as regras e o título da investigação e
  busca o resto item a item; a investigação nunca vai inteira. Antes do
  primeiro envio, a sessão mostra destino, instruções e ferramentas.
- **Tudo registrado.** O Rust grava o corpo exato de cada envio antes de ele
  sair, e o registro da sessão mostra passos, tokens, custo estimado (quando
  o modelo tem preço) e cada pedido.
- **Orçamento por execução.** Por padrão, 25 passos, 40 chamadas de rede e 15
  minutos, com tetos opcionais de tokens e custo. Dá para estender e
  continuar.
- **Só provedor local.** Uma investigação pode exigir o Ollama: o Rust recusa
  provedores de nuvem para as execuções dela. Uma sessão de outra
  investigação, com provedor de nuvem, ainda consegue ler itens desta pela
  busca na base.

<img src="docs/media/screenshots/agente.webp" width="880" alt="Perfil de Ana Exemplo com o painel do agente aberto à direita, mostrando um pedido pendente para promover a ocupação de alegação a fato, com os botões Aprovar e Rejeitar">

*Sessão de exemplo do agente: o pedido "Promover a fato" mostra o antes e
depois (Ocupação, de Alegação para Fato) e espera Aprovar ou Rejeitar; abaixo,
o aviso de conteúdo externo, passos, tokens e custo estimado. É uma sessão
fictícia da pré-visualização: nenhum provedor real foi chamado.*

Detalhes em [`docs/agente.md`](docs/agente.md).

## Regras de coleta e uso responsável

- Só informação pública e legitimamente acessível.
- O app não contorna login, captcha, WAF nem bloqueio: um bloqueio é um
  resultado, não um obstáculo.
- Não rotaciona IP nem user-agent, não imita navegador e não usa Tor ou
  proxies para evasão. O user-agent é um só e diz quem é:
  `Mozilla/5.0 (compatible; PontesOSINT/<versão>)`.
- Não coleta com cookies, sessões ou contas logadas, e não usa telas de
  cadastro, login ou recuperação de senha para descobrir se uma conta existe.
- Nome de usuário igual não prova que é a mesma pessoa: resultado de
  ferramenta entra como alegação pendente, e quem decide é você.
- Toda consulta revela o alvo a quem a recebe: os sites, a API de busca, o
  provedor de LLM. O app mostra o alcance antes e registra o que saiu.

As travas são do app; o uso é seu. Respeite a lei e os termos de cada fonte, e
não use o Pontes OSINT para perseguir, expor ou assediar ninguém. As regras
completas estão em [`docs/ferramentas-osint.md`](docs/ferramentas-osint.md).

## Estado e limites

Estado em 2026-12-03. Os marcos M0 a M9 do MVP têm código, telas e testes no
Vitest e no Rust. O build de release abre no WebView2 com o banco real, e
`pnpm tauri build` gera os instaladores em português.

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

Limites que importam:

- **Sem criptografia própria.** O banco, o cofre, os backups e as exportações
  ficam em texto puro; o SQLCipher foi adiado. Ligue o BitLocker (ou
  FileVault, ou LUKS).
- **Nada externo foi chamado ainda.** Nenhum provedor de LLM, API de busca ou
  site de verdade. Os testes usam falsos.
- **Telas a conferir.** Os aceites de M1 e M4 dependem de usar as telas e
  ainda não foram feitos. Soltar arquivos e os diálogos nativos de salvar não
  foram usados no app aberto.
- **Canvas.** Faltam importar JSON, mover nós entre grupos, renomear grupo e
  texto, apagar anotação e o campo de investigação ao desenhar uma ligação.
  Nenhuma imagem foi exportada no app aberto, e a fluidez com 300 nós não foi
  medida.
- **Relatórios.** Sem prévia do PDF no app e sem o botão de relatório na
  página da investigação.
- **Lista de sites da busca.** O projeto que a mantinha foi arquivado, e a
  lista envelhece. "Verificar dataset", que mediria a confiabilidade de cada
  site, ainda não existe.
- **Agente.** Faltam excluir sessão, detectar o Ollama, confirmar cada envio
  ao provedor e mostrar a política de retenção de cada provedor. O app nunca
  apaga o registro de saída: ele só cresce.
- **Só Windows conferido.** Os instaladores documentados são os do Windows, e
  o keychain foi testado só nele.

A lista completa, com riscos e mitigações, está em
[`docs/roadmap.md`](docs/roadmap.md).

## Rodar

Requisitos: Node 22.12+, pnpm 10+, Rust estável (edition 2024) e, no Windows,
as ferramentas de build do MSVC e o WebView2.

```sh
pnpm install
pnpm tauri dev      # app desktop com o banco real
pnpm dev            # só a interface, num navegador comum
```

`pnpm dev` num navegador comum roda as migrações e os repositórios reais num
SQLite em memória (WASM), com dados fictícios. Use `http://localhost:1420/?empty`
para começar vazio. Comandos nativos, como o cofre, o keychain e a busca de
nome de usuário, só funcionam no app desktop. Nada disso entra no build de
produção.

O banco e o cofre ficam no diretório de dados do app (no Windows,
`%APPDATA%\com.pontes.osint`).

## Verificar

```sh
pnpm check                      # tsc + vitest
pnpm build                      # tsc + build do Vite
cd src-tauri && cargo test && cargo clippy --all-targets
```

## Instaladores

```sh
pnpm tauri build
```

Gera o build de release e os instaladores do Windows em português: MSI (WiX,
`pt-BR`) e NSIS (`PortugueseBR`), em `src-tauri/target/release/bundle/`.

## Documentação

| Documento | Conteúdo |
|---|---|
| [Arquitetura](docs/arquitetura.md) | Stack, fronteiras de processo, pastas, fluxo de dados, modelo de confiança |
| [Decisões](docs/decisoes.md) | ADRs, com as alternativas consideradas |
| [Modelo de dados](docs/modelo-de-dados.md) | Schema, proveniência, status epistêmico, busca, resolução de identidade |
| [Interface](docs/interface.md) | Princípios visuais, navegação, fluxos, atalhos |
| [Canvas](docs/canvas.md) | Especificação do canvas de relações |
| [Agente](docs/agente.md) | Loop, provedores, permissões, aprovação, prompt injection, minimização de dados |
| [Relatórios](docs/relatorios.md) | Estrutura, citações, editor, exportação |
| [Ferramentas OSINT](docs/ferramentas-osint.md) | Avaliação das ferramentas, regras de coleta, camada de adaptadores |
| [Roadmap](docs/roadmap.md) | Estado dos marcos M0 a M9, o que falta, riscos e limites |
| [Pesquisa](docs/pesquisa/README.md) | Relatórios de pesquisa que embasaram as decisões |

## Stack

| Camada | Tecnologia |
|---|---|
| Desktop | Tauri 2, núcleo em Rust (edition 2024) |
| Interface | React 19, Vite, TypeScript, Tailwind CSS v4, Base UI |
| Dados | SQLite (rusqlite) com FTS5, triggers de proteção e migrações próprias; cofre endereçado por SHA-256 |
| Canvas | `@xyflow/react` e elkjs num Web Worker |
| Relatórios | Tiptap 3 no editor; Typst no Rust para o PDF |
| Rede | reqwest com rustls, só no Rust |
| Agente | loop próprio em TypeScript; `@anthropic-ai/sdk` e um adaptador compatível com OpenAI |
| Testes | Vitest com better-sqlite3, `cargo test`; prévia no navegador com SQLite WASM |

## Licença

O código do Pontes OSINT está sob a
[PolyForm Noncommercial 1.0.0](LICENSE.md): pode usar, estudar, modificar e
redistribuir para fins não comerciais (uso pessoal, pesquisa, ensino,
organizações sem fins lucrativos e órgãos públicos). Uso comercial precisa de
uma licença à parte; fale comigo. Não é uma licença open source no sentido da
OSI. Os dados e as fontes de terceiros listados em Créditos mantêm as
próprias licenças.

## Créditos

- **WhatsMyName.** O verificador de nomes de usuário usa o dataset final do
  [WhatsMyName](https://github.com/WebBreacher/WhatsMyName) (commit
  `abcb19d`), sem alterações, sob a licença
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). A lista de
  sites que o app não consulta (`wmn-overrides.json`) deriva dele e tem a
  mesma licença. A atribuição completa está em
  [`src-tauri/resources/wmn/README.md`](src-tauri/resources/wmn/README.md), em
  Configurações > Sobre e nos relatórios que usam esses resultados.
- **Fontes.** Na interface, Inter e JetBrains Mono, nas versões variáveis dos
  pacotes Fontsource. No PDF dos relatórios, Source Serif 4 e Inter,
  embutidas em `src-tauri/resources/fonts/` com o texto da licença. Todas sob
  a SIL Open Font License 1.1.

Os casos mostrados nas imagens e no vídeo (pessoas, contas, empresas,
domínios e dados) são fictícios e vêm dos dados de demonstração da
pré-visualização no navegador (`src/lib/db/demo-seed.ts`).

## In English

Pontes OSINT is a local-first desktop app for personal, ethical OSINT. It turns
scattered public information into structured profiles, a relationship canvas
and cited reports; every item keeps its source, date, confidence and epistemic
status (fact, claim, inference or hypothesis). Nothing becomes a fact on its
own: the AI agent (Anthropic, OpenAI, OpenRouter or local Ollama) and the
WhatsMyName-based username checker only propose pending items, and you decide.
No SaaS and no accounts: the database and evidence vault stay on your machine,
unencrypted for now (use full-disk encryption), and nothing leaves it without
you knowing; the app shows a search's reach before it runs and logs what the
agent sends out. The UI and docs are in Brazilian Portuguese, and no real LLM
provider, search API or site has been called yet.

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md):
free for personal, research, educational, nonprofit and government use;
commercial use requires a separate license. Third-party data and fonts keep
their own licenses (see Créditos).
