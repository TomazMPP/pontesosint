# Pontes OSINT

Plataforma desktop, local e pessoal, de OSINT e inteligência pessoal. Junta
informação pública espalhada em perfis estruturados, relações visuais e
relatórios. Cada item guarda a fonte, a data, a confiança e o status:
fato, alegação, inferência ou hipótese. Nada sai da máquina sem que o usuário
saiba.

É um produto próprio, não uma interface sobre outras ferramentas. Não tem
SaaS, contas nem pagamento.

## Estado

O M0 está feito: o app desktop, o SQLite com migrações, a ponte SQL protegida,
o cofre de evidências, as chaves no keychain do sistema, o shell e os tokens de
design. Os repositórios de pessoas, identidades, investigações, evidências,
notas e busca existem e têm testes. As telas deles ainda são placeholders. O
plano completo está em [`docs/roadmap.md`](docs/roadmap.md).

## Rodar

Requisitos: Node 22+, pnpm 10+, Rust estável (edition 2024) e, no Windows, as
ferramentas de build do MSVC e o WebView2.

```sh
pnpm install
pnpm tauri dev      # app desktop com o banco real
pnpm dev            # só a interface, num navegador comum
```

`pnpm dev` num navegador comum roda as migrações e os repositórios reais num
SQLite em memória (WASM), com dados fictícios. Use `http://localhost:1420/?empty`
para começar vazio. Comandos nativos, como o cofre e o keychain, só funcionam
no app desktop. Nada disso entra no build de produção.

O banco e o cofre ficam no diretório de dados do app (no Windows,
`%APPDATA%\com.pontes.osint`).

## Verificar

```sh
pnpm check                      # tsc + vitest
pnpm build                      # tsc + build do Vite
cd src-tauri && cargo test && cargo clippy --all-targets
```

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
| [Roadmap](docs/roadmap.md) | Marcos M0 a M9 com critérios de aceite, e riscos |
| [Pesquisa](docs/pesquisa/README.md) | Relatórios de pesquisa que embasaram as decisões |

## Regras de coleta

Só informação pública e legitimamente acessível. O app não contorna login,
captcha nem bloqueio e não rotaciona IP ou user-agent. Nome de usuário igual não
prova que é a mesma pessoa: resultado de ferramenta entra como alegação
pendente, e quem decide é o usuário.
