# Ferramentas OSINT e integrações

Este documento define como o Pontes OSINT vai coletar dados de fontes externas: as regras de coleta, quais ferramentas de terceiros entram e quais ficam de fora, a especificação do checador de nomes de usuário (M6) e o contrato de adaptadores para as integrações seguintes.

**Status geral: parcial (M6).** O checador de nomes de usuário existe: motor e comandos em Rust, gravação e triagem em `src/repo/tools.ts`, tela em `src/features/tools/`. A tela tem testes da lógica pura; falta conferi-la em navegador e com uma busca real. "Verificar dataset" (3.9) não existe. Não há processo filho nem adaptador externo.

Fontes: `docs/pesquisa/username-tools.md` e `docs/pesquisa/other-osint-tools.md`, verificadas em 2026-12-02. Datas, versões e licenças de terceiros vêm dessas pesquisas. Itens marcados **UNVERIFIED** não foram confirmados na pesquisa e continuam assim. Os números do dataset do WhatsMyName foram reconferidos contra o arquivo fixado em 2026-12-02 (seção 3.2).

## Decisões

1. **Primeira integração (M6): checador nativo em Rust sobre o dataset final do WhatsMyName**, fixado por SHA-256. Sem Python, sem processo externo.
2. **Nenhuma evasão.** Sem rotação de user-agent ou IP, sem imitar navegador ou fingerprint TLS, sem navegador headless como fallback, sem Tor, sem resolver captcha, sem login, sem endpoints de recuperação de senha ou cadastro.
3. **Todo resultado é evidência com hash no cofre** e vira, no máximo, uma afirmação `claim` pendente de revisão. Nunca `fact`, nunca vínculo automático entre conta e pessoa.
4. **Integrações seguintes passam por um contrato de adaptador em Rust.** Ferramentas externas rodam como processos filhos sem shell, com allow-list de argumentos. Adaptadores de alto risco ficam desligados por padrão e exigem aprovação por execução.
5. **Holehe e similares: não integrar.** A pesquisa sugeria integrar como opcional de alto risco; divergimos (seção 6).
6. **Maigret: só se for possível fixar o user-agent.** A pesquisa o recomendava como opcional; o padrão dele sorteia user-agent por requisição, o que viola a regra 2 (seção 2.1).

## 0. Base existente e lacunas

Status: implementado, menos o que as lacunas abaixo listam.

| Peça | Onde | Status |
|---|---|---|
| Tabelas `tool_run` e `tool_result` | `src-tauri/migrations/0001_init.sql`, `0005_tool_outcomes.sql`; `src/repo/tools.ts` | implementado, com testes |
| Evidência `kind = 'tool_output'`, colunas `tool`, `tool_version`, `sha256`, `collector`, `derived_from` | `0001_init.sql`, tabela `evidence` | implementado |
| Triggers `evidence_hash_immutable` e `evidence_collected_immutable` | `0001_init.sql` | implementado |
| Cofre endereçado por conteúdo (`Vault::put`, `Vault::read` com verificação de hash, teto de 200 MB) | `src-tauri/src/vault.rs` | implementado |
| Chaves de API no keychain do SO, nunca devolvidas ao webview | `src-tauri/src/secrets.rs` | implementado |
| Diálogo nativo de confirmação (`native_confirm`) | `src-tauri/src/commands.rs` | implementado |
| Atores de máquina (`tool:<run>`, `agent:<run>`) entram como `review_state = 'pending'` e não podem afirmar `fact`, excluir nem revisar | `src/repo/core.ts`, `src/repo/statements.ts`, `src/repo/entities.ts` | implementado |
| `createEvidence`, `createEntity`, `addAttribute`, `cite` | `src/repo/evidence.ts`, `src/repo/entities.ts`, `src/repo/statements.ts` | implementado |
| Tabelas `approval` (o comentário de `kind` já lista `external_scan`), `agent_tool_call.permission` (`read`, `write`, `destructive`, `network`, `sensitive`), `agent_run.tainted` | `0001_init.sql` | implementado e em uso pelo agente (M7) |
| `reqwest` 0.13.5 (features `rustls`, `json`, `stream`, `http2`, `gzip`, `charset`), `tokio`, `futures-util`, `url`, `encoding_rs` | `src-tauri/Cargo.toml` | em uso pelo checador (`tokio` com `process` ainda sem uso) |
| Checador WMN e comandos `wmn_info`, `wmn_scan`, `wmn_cancel` | `src-tauri/src/tools/wmn.rs`, `src-tauri/src/commands.rs` | implementado, com testes |
| Dataset fixado e overrides | `src-tauri/resources/wmn/` | implementado |
| CSP com `connect-src` restrito a `ipc: http://ipc.localhost`; capability do webview só com `core:default` e `opener:default` | `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json` | implementado |
| Página Ferramentas | `src/features/tools/` | implementado, com testes da lógica pura |

Lacunas que o M6 precisa fechar:

1. **`tool_result.outcome` não aceita `partial`.** Fechada: a migração `0005_tool_outcomes.sql` recria a tabela com `partial`.
2. **Triggers de "sem fato" para ferramentas.** Fechada: a migração `0002_machine_no_fact.sql` cobre `origin = 'tool'` e `updated_by LIKE 'tool%'`.
3. **Repositório de `tool_run` e `tool_result`.** Fechada: `src/repo/tools.ts`, com testes em `src/repo/tools.test.ts`.
4. **JSON Schema.** Fechada sem crate novo: o arquivo só carrega com o SHA-256 fixado, e o parse tipado (`deny_unknown_fields`) recusa campo desconhecido, ausente ou de outro tipo. Validar o mesmo arquivo contra um schema não acrescentaria nada.
5. **A seção "Sobre"** de `src/features/settings/SettingsPage.tsx` mostra versão, SQLite e pasta de dados. Fechada: agora mostra também a atribuição (`src/features/tools/WmnAttribution.tsx`).
6. **`secrets::ALLOWED`** só tem `anthropic`, `openai`, `openrouter`, `abliteration`, `brave`, `tavily`, `exa`. Chaves de ferramentas OSINT exigem estender essa lista e o tipo `SecretName` em `src/lib/ipc.ts`.

## 1. Regras de coleta

Status: aplicadas no checador WMN (`src-tauri/src/tools/wmn.rs`). Os adaptadores externos ainda não existem; para eles, são regras de projeto.

Regras da especificação:

> "As consultas devem respeitar as permissões das fontes, evitar contornar autenticação ou bloqueios e limitar a coleta a informações públicas legitimamente acessíveis."

> "O acesso dos agentes aos dados deve ser limitado às ações necessárias. Pesquisas externas não devem enviar automaticamente o conteúdo integral de uma investigação a terceiros."

> "As credenciais de APIs devem ser protegidas usando mecanismos seguros do sistema operacional."

### O que nunca fazemos

- **Contornar login, captcha, WAF ou qualquer bloqueio.** Um bloqueio é um resultado (`blocked`), não um obstáculo.
- **Rotacionar user-agent ou IP**, imitar fingerprint TLS ou de navegador (curl_cffi, `--impersonate`), ou cair para navegador headless quando bloqueado.
- **Usar Tor, I2P ou proxies para evasão.** Única exceção: um proxy de saída fixo, escolhido pelo usuário para segurança operacional, nunca rotacionado.
- **Usar endpoints de recuperação de senha, cadastro ou login para descobrir se uma conta existe** (seção 6).
- **Coletar com cookies, sessões ou contas logadas**, nossas ou de terceiros (GHunt, `--cookies` do socid_extractor, Instaloader logado).
- **Desligar a verificação de certificado TLS.**
- **Deixar a ferramenta mandar conteúdo coletado a serviços de IA de terceiros** (`--ai-fallback` do socid_extractor envia a página para a OpenAI; o destino do `--ai` do Blackbird é UNVERIFIED).

### O que fazemos

- Toda requisição de rede sai do Rust, nunca do webview. A CSP já impede o webview de abrir conexões fora do IPC.
- Um user-agent único e honesto, que identifica o app.
- Concorrência limitada por host, timeouts e teto de corpo.
- Proveniência de toda execução: `tool_run`, `tool_result` e evidência com hash.
- Coleta mínima. A pergunta é "esta conta existe?", não "baixe tudo".
- Consciência de exposição. Uma varredura completa do WMN manda cerca de 690 requisições que revelam o nome de usuário investigado a terceiros. Por isso, varredura iniciada pelo agente exige aprovação (seção 4.6), e cada requisição dela fica registrada em `agent_egress` (seção 3.10). O provedor de LLM também é um terceiro: o que vai para o contexto dele é mínimo e visível.

### Flags e comportamentos proibidos por ferramenta

| Ferramenta | Proibido |
|---|---|
| Checker arquivado do WMN | Não portar a rotação de user-agent nem o fallback com Playwright headless |
| Maigret | `--cloudflare-bypass`, `--tor-proxy`, `--i2p-proxy`; no padrão, UA aleatório por requisição e fingerprint TLS do Chrome nos 114 sites marcados `tls_fingerprint` |
| socid_extractor | `--cookies`, `--cookie-jar`, `--activation`, `--ai-fallback` |
| Sherlock | `--local` (desliga a lista de exclusão de falsos positivos; usar `--json <arquivo fixado>`); `--proxy` só com o proxy fixo do usuário |
| Naminter | `--impersonate`, `--akamai`, `--extra-fp` |
| theHarvester | `-c` (força bruta de DNS), `-a` (varredura de caminhos de API), screenshots, testes de vhost |
| Holehe, user-scanner | Todo uso |
| Instaloader, yt-dlp, gallery-dl | Login e cookies |
| ExifTool | Qualquer flag de escrita |
| Bellingcat auto-archiver (referência) | `antibot_extractor_enricher` e extratores com login (telethon, instagram_tbot) |

## 2. Comparativo de ferramentas

Status: WMN implementado (M6); o resto depois do MVP. Comparativo da pesquisa de 2026-12-02. As decisões são planos; das integrações, só o checador WMN existe. O roadmap põe ExifTool, captura web, hash perceptual e Maigret ou Sherlock em "Depois do MVP"; "pós-MVP" abaixo quer dizer isso.

Legenda da decisão:

- **Integrar:** parte do produto, roda sem o usuário instalar nada (nativo em Rust, crate, ou binário empacotado).
- **Opcional:** processo externo que o usuário instala e ativa; o app funciona sem ele.
- **Não integrar:** fora do produto, com o motivo.

### 2.1 Enumeração de nomes de usuário

| Ferramenta | Manutenção | Licença | Runtime | Cobertura | Saída legível por máquina | Risco ético/legal | Decisão |
|---|---|---|---|---|---|---|---|
| WhatsMyName (só dados) | Arquivado em 2026-11-09, commit final `abcb19d`; sem releases; sem sucessor mantido no GitHub (fora dele: UNVERIFIED) | CC BY-SA 4.0 | Arquivo JSON | 691 sites (1 com `valid: false`) | n/a: dados declarativos | Baixo com as regras da seção 3 (nossa avaliação; a pesquisa não dá nota). Os dados envelhecem: "Treat results as leads to verify, not as facts." | **Integrar (M6):** checador nativo em Rust |
| Sherlock | v0.16.2 (2026-09-08); último commit 2026-11-01; 454 issues e PRs abertos | MIT | Python ≥3.9 (PyPI `sherlock-project`) | 481 no manifesto, menos a lista de exclusão remota | CSV, XLSX, TXT; sem JSON | Baixo pela pesquisa: UA fixo, até 20 workers, devolve `WAF` sem contornar; sem flags de Tor na v0.16.2. Mas o UA fixo é uma string de Firefox, o que a seção 3.4 trata como imitar navegador | **Integrar os dados (pós-MVP):** importar o `data.json` no motor nativo. CLI: opcional, pouco ganho depois da importação, e só se der para trocar o UA (a pesquisa não diz se dá) |
| Maigret | v0.6.7 (2026-11-21); último commit 2026-12-01; 85 issues e PRs | MIT | Python ≥3.10 (aiohttp, curl_cffi) | 16.668 entradas no banco (869 desligadas, 13.084 geradas de templates de fórum); o padrão checa as 500 do topo | `-J simple` ou `-J ndjson`, `-C` CSV, HTML, PDF, MD, XMind, grafo, Neo4j | Médio a alto no padrão: UA aleatório por requisição, imita TLS do Chrome, flags de bypass e Tor | **Opcional, condicionado.** A pesquisa recomendava usar com banco filtrado (`--db`, `--no-autoupdate --no-recursion --print-errors -J ndjson -C`). Mas o UA aleatório continua e não há switch de CLI para ele (API da biblioteca: UNVERIFIED). Só entra se der para fixar o UA; até lá, fica fora |
| socid_extractor | v0.1.2 (2026-11-20); 4 issues e PRs | MIT | Python ≥3.10 | "250+ schemes" (README) | `--json` | Baixo em modo `--file` (não faz rede) | **Opcional, prioridade 1 no helper Python:** só `--file` sobre páginas que já capturamos; IDs e links viram evidência a favor ou contra identidade |
| Blackbird | Sem releases; último commit 2026-11-03 (o repositório mudou de dono); 16 issues e PRs | CC BY-NC-SA 4.0 | Python | Dados do WMN direto do `main`, mais 16 checagens de e-mail | `--json`, `--csv`, `--pdf` | Alto: UA aleatório de `useragents.txt`, desliga verificação TLS (`verify=False`), licença não comercial; destino do `--ai` UNVERIFIED | **Não integrar** |
| Social-Analyzer | PyPI 0.45 (2022-05-24), npm 1.0.0 (2021); último merge 2026-11-08; 27 issues e PRs | AGPL-3.0 | Node.js e Python | 999 | `--output json` | Alto: `--mode special` usa recuperação de conta do Facebook e cadastro/login do Google em navegador headless. Comando exato de execução: UNVERIFIED | **Não integrar** |
| Naminter (referência) | v1.0.9 (2026-08-13) | MIT | Python ≥3.11 | Dados do WMN | `--json`, `--csv`, `--html`, `--pdf` | Alto no padrão: `--impersonate chrome`; `--akamai` e `--extra-fp` falsificam fingerprint | **Não integrar.** Aproveitamos só a ideia das categorias de resultado |

### 2.2 Frameworks, recon e e-mail

| Ferramenta | Manutenção | Licença | Runtime | Saída legível por máquina | Risco ético/legal | Decisão |
|---|---|---|---|---|---|---|
| SpiderFoot | Upstream abandonado: v4.0 (2022-04-07), último commit 2023-11-05, 376 issues. Forks: poppopjmp v6.1.0 (2026-06-02, MIT) e spiderfoot-ng 4.4.10 (2026-06-03), qualidade não avaliada | MIT | Python 3.7+; pins de 2022 provavelmente falham no Python 3.12+ (UNVERIFIED) | `-o json`; ~21 endpoints JSON não documentados da UI CherryPy | Médio: módulos ativos (port scan, spidering). Framework com banco e modelo de eventos próprios que sobrepõem os nossos | **Não integrar** o upstream. Reavaliar o fork poppopjmp depois, só como motor externo opcional com `-u passive -o json` |
| theHarvester | 4.11.1 (2026-06-03); último commit 2026-11-21; 4 issues | GPL-2.0-only | Python 3.14 via `uv` | `-f NAME` gera JSON, XML e JSONL (principal); API REST em `/api/v1` com `X-API-Key` | Baixo se passivo. Foco em domínio e organização, não em pessoa. 62 fontes: 23 sem chave, 3 com chave opcional, 36 exigem chave | **Opcional (pós-MVP, passo 4):** só fontes passivas em allow-list |
| Holehe | Parado: PyPI 1.61 (2022-07-21), último commit 2024-09-10, 73 issues e 49 PRs; muitos dos 121 módulos provavelmente quebrados (UNVERIFIED) | GPL-3.0 | Python (httpx, trio) | Sem JSON; a API Python devolve dicts (`exists`, `rateLimit`, `emailrecovery`, `phoneNumber`) | Alto: usa fluxos de cadastro, login e recuperação de senha de terceiros | **Não integrar** (seção 6) |
| user-scanner | v1.5.2 (2026-09-17); commits até 2026-11-25 | MIT | Python | JSON, CSV, PDF; suporta MCP | Alto: mesma classe do Holehe; como detecta cadastros não foi verificado | **Não integrar** |
| GHunt | Último commit 2026-04-10; PyPI 2.3.4 (2026-03-16); último release no GitHub v2.2.0 (2024-06) | AGPL-3.0 | Python ≥3.10 | `--json <arquivo>` | Alto: exige cookies de uma conta Google logada e chama APIs internas do Google (problema de ToS). Não contorna a autenticação do alvo | **Não integrar.** A pesquisa admitia um modo manual com aviso de ToS; a regra de não coletar com conta logada exclui isso |
| Recon-ng | v5.1.2; último commit de código 2024-11-01 (em 2026, só README) | GPL-3.0 | Python | Não avaliada na pesquisa | Framework que sobrepõe o nosso | **Não integrar** |
| Photon | v1.3.0 (2019); sem commit de código desde 2019 | GPL-3.0 | Python | Não avaliada | Abandonado | **Não integrar** |

### 2.3 Metadados de arquivos e mídia pública

| Ferramenta | Manutenção | Licença | Runtime | Saída legível por máquina | Risco ético/legal | Decisão |
|---|---|---|---|---|---|---|
| ExifTool | 13.64 (2026-11-16); releases frequentes; espelho no GitHub em dia | "same terms as Perl itself" (Artistic ou GPL) | Perl. No Windows, `exiftool-13.64_64.zip` traz `exiftool(-k).exe` e a pasta `exiftool_files/` com Perl embutido, que precisa ficar ao lado do exe | `-json -G1 -a -s -n -struct -ee`; lote com um processo `-stay_open True -@ -` | Baixo: arquivos locais, sem rede | **Integrar (pós-MVP, passo 1)** como sidecar |
| yt-dlp | 2026.11.23 | Unlicense | Python | `--dump-json --skip-download` | Baixo | **Opcional (passo 5)**, sem cookies e sem login |
| gallery-dl | v1.32.21 (2026-11-21) | GPL-2.0 | Python | `-j` | Não avaliado na pesquisa | **Opcional (passo 5)**, sem cookies e sem login, em subprocesso próprio |
| Instaloader | v4.16.1 (2026-11-29) | MIT | Python | Não avaliada | Só modo anônimo; o Instagram limita bastante | **Opcional, não priorizado**, só anônimo |
| snscrape | Último commit 2023-06 | Não avaliada | Python | n/a | Morto | **Não integrar** |

Metadados que importam como evidência (ExifTool): localização (`Composite:GPSPosition`, `GPSDateTime`), tempo (`DateTimeOriginal`, `CreateDate`, `ModifyDate`, `OffsetTime*`), dispositivo (`Make`, `Model`, `SerialNumber`, `BodySerialNumber`, `LensSerialNumber`), autoria (`Software`, `Artist`, `Copyright`, `XPAuthor`, IPTC `By-line`), histórico de edição (XMP `DocumentID`, `OriginalDocumentID`, `History`), miniatura embutida diferente da imagem principal (sinal de edição), e em documentos `Author`, `Creator`, `Producer`, `LastModifiedBy`, `Company`, `Template`. A maioria das redes sociais remove EXIF no upload; o valor está nos arquivos originais.

### 2.4 Preservação web (alternativas abertas ao Hunchly)

| Ferramenta | Manutenção | Licença | Runtime | Saída legível por máquina | Risco ético/legal | Decisão |
|---|---|---|---|---|---|---|
| SingleFile CLI | v2.31.0 (2026-12-02) | AGPL-3.0 | `single-file.exe` (Deno compilado); precisa de Chrome/Chromium instalado ou `--browser-executable-path` | Um HTML autocontido; `--manifest` registra o que foi observado; `--add-proof` grava um `.ots` (OpenTimestamps) enviando só um SHA-256 com salt; `--dump-content` | Baixo | **Integrar (pós-MVP, passo 2)** como processo separado. Melhor opção para captura legível. Depende de um Chrome/Chromium (do sistema ou do helper Playwright opcional); sem ele, não há captura HTML |
| Monolith | v2.12.0 (2026-11-02) | 0BSD pelo arquivo LICENSE (crates.io diz CC0-1.0); permissiva nos dois casos | Rust: `monolith-cli.exe` ou crate | HTML, ou WARC com `-F WARC`; JS só com `-B`; aceita HTML por stdin | Baixo | **Integrar (pós-MVP, passo 2)** para WARC; pode rodar no processo como crate |
| ArchiveBox | v0.9.77 (2026-10-27) | MIT | Python ≥3.13, Django, Docker primeiro; Windows só não oficial (Docker/WSL2) | Muitos formatos | Não avaliado na pesquisa | **Não integrar:** pesado demais para embutir |
| Browsertrix Crawler | v1.15.4 (2026-11-11) | AGPL-3.0 | Container Docker com Brave | WARC/WACZ | Não avaliado na pesquisa; maior fidelidade | **Opcional (passo 7):** modo "captura profunda" quando houver Docker |
| pywb | 2.11.1 (2026-11-14) | GPL-3.0 | Python | Proxy de gravação e replay | Não avaliado na pesquisa | **Não integrar.** A pesquisa não fez recomendação; o replay exigiria renderizar HTML capturado, o que a regra do webview proíbe (seção 4.5) |
| warcio | 1.8.2 (2026-10-28) | Apache-2.0 | Python | Lê e escreve WARC | Baixo | **Opcional** no helper Python, como alternativa ao Monolith `-F WARC`. Alternativa Rust: crate `warc` 0.4.0 (MIT, 2024-11). `py-wacz` 0.6.0 (2026-09) empacota WACZ |
| ArchiveWeb.page | v0.17.3 (2026-11-28) | AGPL-3.0 | Extensão do Chrome ou `.exe` Electron | WACZ assinado | Não avaliado na pesquisa; só manual. É o mais próximo do "gravar enquanto navega" do Hunchly | **Opcional (passo 7):** importar WACZ feito pelo usuário e verificar a assinatura. Nunca embutir ReplayWeb.page/wabac.js no bundle |
| Bellingcat auto-archiver | v1.4.0 (2026-11-27) | MIT | Python/Docker | Vários | n/a | **Referência de desenho, não integrar.** Módulos úteis como modelo: `hash_enricher`, `timestamping_enricher` (RFC 3161), `opentimestamps_enricher`, `wacz_extractor_enricher`, `pdq_hash_enricher`, `ssl_enricher` |

A especificação de assinatura de WACZ é um working draft. Ela assina o hash do `datapackage.json` com uma chave ECDSA anônima ou com certificado TLS de domínio mais carimbo RFC 3161.

### 2.5 Hash perceptual

| Biblioteca | Manutenção | Licença | Runtime | Algoritmos | Risco | Decisão |
|---|---|---|---|---|---|---|
| `image_hasher` (Rust) | 3.1.1 (2026-02-21); ~628 mil downloads recentes; o mantenedor pede co-mantenedores | MIT ou Apache-2.0 | Crate, no processo | aHash, dHash, DCT/pHash, Blockhash | Local, sem rede (a pesquisa não dá nota) | **Integrar (pós-MVP, passo 3)** |
| `imagehash` (Python) | 4.3.2 (2025-02); ativo | BSD-2 | Python | Vários | Local, sem rede (sem nota) | Não necessário; só se o helper Python precisar |
| `imghash` (JS) | 2.0.0 (2026-11) | MIT | npm; embrulha `blockhash-core`, de 2019 | Blockhash | Local, sem rede (sem nota) | **Não integrar:** o hash roda em Rust, não no webview |
| `pdqhash` (Rust) | 0.1.1 (2022), parado; qualidade UNVERIFIED | Não verificada | Crate | PDQ (Meta; a Bellingcat usa) | Local, sem rede (sem nota) | **Não integrar por ora** |

## 3. M6: checador nativo sobre o WhatsMyName

Status: parcial. O motor em Rust está pronto (seções 3.2 a 3.6 e os comandos de 3.10). A migração também. O repositório (3.7 e 3.8) também. A tela (3.10), a ferramenta `username_scan` do agente (3.10) e a atribuição no app e nos relatórios (3.11) também. Falta "Verificar dataset" (3.9). O relatório resume os overrides que cada execução citada usou (3.11).

### 3.1 Decisão e motivo

O primeiro adaptador é um checador nativo em Rust que lê o dataset final do WhatsMyName (WMN). Motivos, da pesquisa:

- O dado é um arquivo declarativo de cerca de 250 KB e o algoritmo é pequeno.
- O projeto foi arquivado em 2026-11-09. O dataset está congelado e não muda debaixo de nós.
- Em Rust controlamos redirect, user-agent, limites e captura de evidência, sem exigir Python na primeira execução.
- As requisições não podem sair do webview: a CSP bloqueia, e o CORS atrapalharia de qualquer forma.

O preço do arquivamento: ninguém mais corrige os dados. Os resultados pioram com o tempo, e as correções passam a ser nossas (`wmn-overrides.json`, seção 3.9).

### 3.2 Dataset fixado

- **Origem fixa:** `https://raw.githubusercontent.com/WebBreacher/WhatsMyName/abcb19d6809f0e963e353819c571133b45b6a106/wmn-data.json`, mais `wmn-data-schema.json` do mesmo commit.
- **SHA-256:** `a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324`, 250.787 bytes. Confere com a pesquisa; reconferido em 2026-12-02 baixando o arquivo do commit fixado.
- **Empacotamento:** `src-tauri/resources/wmn/`, embutido com `include_bytes!`. O SHA-256 é verificado ao carregar e por um teste. Hash diferente: o checador não roda. `.gitattributes` desliga a conversão de fim de linha nesses arquivos.
- **Sem atualização pela rede.** Não há upstream para atualizar.
- **Validação em dois passos:** hash, depois parse tipado com serde (`deny_unknown_fields`).
- **Overrides em arquivo separado** (`wmn-overrides.json`, CC BY-SA 4.0), nunca editando o original. Isso mantém o "o que mudamos" exigido pela licença (seção 3.11).

Conteúdo do arquivo fixado (contado em 2026-12-02):

| Medida | Valor | Consequência |
|---|---|---|
| Sites | 691, todos com `known` preenchido | `known` alimenta o job "Verificar dataset" |
| `valid: false` | 1 | Vira `skipped` |
| NSFW (`cat = "xx NSFW xx"`) | 39 | Só com opt-in |
| POST (`post_body`) | 23 | `post_body` exige `headers` |
| Com `headers` | 37 | 12 definem o próprio `User-Agent`; ver seção 3.4 |
| Com `uri_pretty` | 229 | URL de perfil legível quando `uri_check` é uma API |
| Com `protection` | 65: cloudflare 33, other 17, cloudfront 6, user-agent 4, ddos-guard 3, anubis 1, captcha 1 | Esperar `blocked`, não contornar |
| `e_code == m_code` | 169 | Só as strings decidem |
| `m_string` vazio | 31 | O status decide sozinho o "não existe" |
| `e_string` vazio | 2 | O status decide sozinho o "existe": confiança menor |
| 3xx em `m_code` / `e_code` | 64 / 3 (67 entradas) | Proibido seguir redirect |
| `uri_check` com `http://` | 6 | O nome de usuário trafegaria sem TLS |

**Entradas desligadas.** `wmn-overrides.json` e a política do motor deixam 46 das 691 entradas fora de qualquer execução. As outras 645 podem ser consultadas, 36 delas NSFW. Um teste confere que todo nome em overrides existe no dataset.

| Motivo (`tool_result.detail`) | Entradas | O que é |
|---|---|---|
| `account_flow` | 31 | A entrada pergunta a um endpoint de cadastro, login ou nome disponível. A seção 1 proíbe |
| `third_party_key` | 2 | Disqus e Imgur: a URL leva a chave de API de outra pessoa |
| `breach_lookup` | 1 | HudsonRock: consulta dados de computadores infectados; não é fonte pública nem indica conta |
| `no_tls` | 6 | `http://` |
| `header_not_reviewed` | 4 | Cabeçalho fora da allow-list (seção 3.4) |
| `captcha` | 1 | `protection: captcha` |
| `invalid_entry` | 1 | `valid: false` |

A pesquisa fala em "67 `m_code` values and 3 `e_code` values" com 3xx. A contagem correta é 64 em `m_code` e 3 em `e_code`, 67 entradas no total.

### 3.3 Algoritmo

Segue o README do WMN:

1. **Validar a entrada** antes de tudo: até 64 caracteres, só letras e dígitos (Unicode), ponto, hífen, sublinhado e `@`, com ao menos uma letra ou dígito. A substituição do passo 3 é textual, então outros caracteres alterariam a URL ou quebrariam o JSON do `post_body`. Quando o nome entra no host (21 entradas), só vale um rótulo de DNS em ASCII; senão a entrada vira `skipped` com `invalid_for_site`. Depois da troca, a URL precisa ser `https`, com host e sem usuário ou senha.
2. Remover do nome cada caractere de `strip_bad_char`, um a um.
3. Trocar `{account}` por substituição simples de string em `uri_check` e `post_body`. Não usar motor de template: muitos `post_body` são JSON.
4. Com `post_body`, enviar POST com o corpo e os `headers` filtrados (seção 3.4). Sem `post_body`, enviar GET, ainda com os `headers` filtrados.
5. Classificar a resposta (seção 3.5).

### 3.4 Regras de requisição

| Regra | Valor | Motivo |
|---|---|---|
| Redirect | `reqwest::redirect::Policy::none()`; gravar o `Location` em `tool_result.detail` | 67 entradas usam 3xx como código de "existe" ou "não existe". O checker arquivado seguia redirects, o que não serve para essas entradas |
| User-agent | Um só, fixo e honesto: `Mozilla/5.0 (compatible; PontesOSINT/<versão>)` | Sem rotação e sem imitar navegador. Aceitamos que os 4 sites marcados `protection: user-agent` voltem muitas vezes sem resposta útil |
| `User-Agent` da entrada | Substituído pelo nosso | 12 entradas trazem UA próprio (11 strings de Firefox e 1 de curl). Mandar esses valores seria imitar um navegador |
| Outros cabeçalhos da entrada | Allow-list: `content-type`, `accept`, `accept-language`. Os demais (`host`, `origin`, `referer`, `te`, `cache-control`, `cookie`, `x-tool`, `x-vt-anti-abuse-header`) fazem a entrada virar `skipped` (`header_not_reviewed`) | A entrada do VirusTotal manda `x-vt-anti-abuse-header`, um token anti-abuso da interface web deles: imitá-lo é evasão. A do Showup.tv manda `cookie: accept_rules=true` (consentimento, site NSFW) |
| `http://` | As 6 entradas sem TLS ficam desligadas (`no_tls`) | O nome investigado trafegaria em claro |
| TLS | rustls com verificação sempre ligada; sem imitar fingerprint | O Blackbird desliga a verificação; Maigret e Naminter imitam o Chrome |
| Concorrência | 12 requisições simultâneas no total, 1 por host, com 500 ms entre duas do mesmo host | Dentro da faixa da pesquisa |
| Timeout | 20 s por requisição, 10 s para conectar | Dentro da faixa da pesquisa |
| Orçamento da execução | Uma requisição por site selecionado, mais no máximo uma repetição após `Retry-After`. Teto de 15 minutos; o que sobrar vira `skipped` com `run_timeout`. Uma execução por vez. Imposto no Rust | A rede passa só pelo Rust, com allow-lists, orçamentos e log de proveniência. Uma varredura completa, sem NSFW, pergunta a até 609 sites |
| Corpo | Teto de 2 MB, lido por stream (feature `stream`). O teto vale para o corpo descomprimido, porque `gzip` está habilitado no `reqwest`. Acima do teto: `error` | Evita bombas de compressão e respostas enormes |
| 429, 503 ou marcador de desafio | `rate_limited` ou `blocked`. `Retry-After` é respeitado no máximo uma vez, e só até 10 s | Nunca trocar de IP |
| Proxy | Nenhum por enquanto: o cliente ignora também o proxy do sistema. Depois, um proxy fixo configurado pelo usuário, para segurança operacional, nunca rotacionado | Exceção única da regra de proxies |
| Fallback | Nenhum: sem navegador headless, sem captcha | O checker arquivado reabria sites bloqueados num Playwright headless: isso é evasão |

Marcadores de bloqueio reaproveitados do checker arquivado (só a detecção, não a evasão):

- títulos de página: "just a moment", "attention required", "access denied", "ddos-guard";
- marcadores no corpo: `cf-turnstile`, `g-recaptcha`, `datadome`, `perimeterx`, `incapsula incident id`;
- cabeçalho `cf-mitigated: challenge`.

### 3.5 Categorias de resultado

Oito categorias, inspiradas nas do Naminter. Notação: "condição de existe" = status igual a `e_code` **e** corpo contém `e_string`; "condição de não existe" = status igual a `m_code` **e** corpo contém `m_string`.

| Categoria | Regra | O que gera |
|---|---|---|
| `found` | Condição de existe vale; condição de não existe não vale | `tool_result`, evidência do corpo, conta pendente com `claim` (seção 3.8) |
| `not_found` | Condição de não existe vale; condição de existe não vale. Com `m_string` vazio (31 entradas), o status decide sozinho | Só `tool_result` |
| `conflicting` | As duas condições valem ao mesmo tempo (possível nas 169 entradas com `e_code == m_code`). Com códigos iguais e uma das strings vazia, a vazia só vale quando a outra falta | `tool_result` e evidência do corpo, para triagem manual |
| `partial` | Só metade de uma condição: o status bate mas a string falta, ou o contrário. `detail` registra o lado (`partial_found`, `partial_missing` ou `partial_both`) | `tool_result` e evidência do corpo, para triagem manual |
| `blocked` | `cf-mitigated` ou título de desafio, sempre. Marcador no corpo, com 401, 403, 429 ou 503, ou quando nenhuma condição vale. 401, 403 ou 451 sem marcador, quando a entrada não usa esse status | Só `tool_result`; nenhuma tentativa por outro caminho |
| `rate_limited` | 429, ou 503 com `Retry-After`, depois de no máximo uma nova tentativa | Só `tool_result` |
| `error` | Falha de rede, DNS, TLS, timeout, corpo acima do teto. Também a resposta que não bate com nada (o "Unknown" do WMN), com `detail = 'unexpected_response'` | Só `tool_result` |
| `skipped` | `valid: false`, NSFW sem opt-in, categoria fora do filtro, entrada desligada (seção 3.2), nome que não serve para o site, cancelamento, teto de tempo | `tool_result` com o motivo em `detail` |

O conjunto de categorias é fixo; não há categoria `unknown`.

### 3.6 NSFW e filtros

- **NSFW desligado por padrão.** As 39 entradas `xx NSFW xx` só entram com opt-in explícito na execução, registrado em `tool_run.input`.
- O filtro por categoria usa as 21 categorias do arquivo (`archived`, `art`, `blog`, `business`, `coding`, `dating`, `finance`, `gaming`, `health`, `hobby`, `images`, `misc`, `music`, `news`, `political`, `search`, `shopping`, `social`, `tech`, `video`, `xx NSFW xx`).
- O filtro escolhido também vai para `tool_run.input`, para que a execução seja reproduzível.

### 3.7 Proveniência: o resultado vira evidência

Toda escrita da execução usa o ator `tool:<tool_run.id>`. O tipo `Actor` em `src/repo/core.ts` já aceita `` `tool:${string}` ``: `originOf` devolve `'tool'`, `defaultReviewState` devolve `'pending'`, e os repositórios usam `isMachine` para recusar `fact`, exclusão e revisão. A string do ator é montada pelo nosso código TypeScript, nunca escolhida pelo LLM.

| O quê | Onde (schema atual) |
|---|---|
| A execução | `tool_run`: `tool = 'wmn'`, `tool_version` (versão do app), `dataset_sha` (SHA-256 do dataset), `input` (nome, categorias, NSFW e `overridesSha`, o SHA-256 dos overrides que `wmn_info` informou ao abrir a busca), `initiated_by` (`'user'` ou `'agent:<run>'`), `status`, `stats` (contagem por categoria), `started_at`, `finished_at` |
| Cada site | `tool_result`: `site`, `category`, `url`, `outcome`, `http_status`, `detail`, `body_sha256`, `evidence_id`, `triage = 'new'`, `entity_id` |
| Manifesto da execução | Blob JSON no cofre com versão do motor, SHA do dataset e dos overrides, UA usado, proxy (sim ou não) e, por site, método, URL, status, `Location`, SHA do corpo e tempo. Vira evidência `kind = 'tool_output'`, `tool = 'wmn'`, `tool_version`, `sha256`, `collector = 'tool:<run>'`. O WMN nativo não tem argv; nos adaptadores externos, o argv vai neste manifesto (seção 4.3) |
| Corpo de `found`, `conflicting` e `partial` | Blob no cofre, evidência `kind = 'webpage'` (ou `'api_response'` quando há `uri_pretty`, sinal de que `uri_check` é uma API), `url = uri_check`, `derived_from` = evidência do manifesto, `collected_at` da resposta |
| Corpo dos demais | Só `body_sha256` em `tool_result`; o corpo não é guardado (minimização) |
| Fonte | `createEvidence` já cria um `source` por domínio com `reliability = 'F'` (`sourceForUrl` em `src/repo/evidence.ts`) |

Os triggers `evidence_hash_immutable` e `evidence_collected_immutable` já impedem alterar `sha256` e `collected_at` depois de gravados.

Fluxo, mantendo uma única camada de repositórios:

1. TypeScript cria o `tool_run` (`status = 'running'`) e obtém o `run_id`.
2. Um comando Rust executa o checador com esse `run_id`, grava no cofre os corpos de `found`, `conflicting` e `partial` e transmite as observações por `tauri::ipc::Channel`. O manifesto sai mesmo quando a execução é cancelada. A resposta do comando pode chegar antes das últimas observações: `ipc.wmnScan` espera uma observação por site contado no resumo, por até 10 segundos, e depois falha com "A busca terminou, mas o app não recebeu a resposta de todos os sites." Vale para a busca da tela e para a do agente.
3. TypeScript grava evidências, `tool_result`, contas, afirmações e citações pelos repositórios, com auditoria, e fecha o `tool_run` com `stats`.

Decisões da implementação:

- A gravação acontece quando a busca termina, não site a site. Se a janela for
  recarregada no meio, os resultados daquela busca se perdem e a execução fica
  `failed` (`failOrphanRuns`). Os corpos já gravados no cofre ficam.
- `failOrphanRuns` não toca a busca de uma execução do agente que ainda está
  `running`: ela pertence ao runtime do agente, que a fecha. Enquanto essa
  busca corre, a tela também não chama `wmn_cancel`, que pararia qualquer
  busca do slot único do Rust.
- Buscas do agente que ficaram abertas quando a janela fechou são fechadas na
  abertura do app (`failAgentOrphanRuns`), depois que a recuperação do agente
  marca as execuções interrompidas (`src/app/agent-recovery.ts`).
- O `overridesSha` entra em `input` quando a execução é aberta
  (`startWmnRun`), com o valor que `wmn_info` deu. O Rust aceita o campo e
  confere: se a lista do build for outra, `wmn_scan` recusa com "A lista de
  sites que a busca nunca consulta mudou desde que esta busca foi aberta.
  Abra uma nova busca." Vale para a tela e para o agente. Uma execução aberta
  sem o SHA recebe o valor ao fechar, com sucesso ou falha; se a limpeza de
  órfãs a fechar, fica sem ele.
- Contas e evidências de corpo só entram na investigação da execução quando uma
  pessoa aceita o resultado. O manifesto entra sempre.
- Achar de novo uma conta que já tem a afirmação acrescenta uma citação a ela,
  sem criar outra.
- Corpo que não coube no cofre: o resultado cita o manifesto.
- Uma conta que alguém excluiu continua excluída até alguém aceitar o resultado.
- Dispensar um resultado rejeita só o que a execução propôs, e só quando nenhum
  outro resultado dela aponta para a mesma conta.

### 3.8 Contas: `claim` pendente, nunca `fact`, nunca vínculo automático

Para cada `found`:

- `createEntity` com `type = 'account'` e `data = { platform, handle, url }`, mais o id quando o site o deu (abaixo), ator `tool:<run>`. A entidade entra com `review_state = 'pending'`. A chave de deduplicação é `account:<platform>:<handle>` (`dedupeKey` em `src/domain/normalize.ts`), ou a do id quando há id, com a do handle como segunda chave (`docs/modelo-de-dados.md`, seção 5.3). Se a conta já existir por qualquer das chaves, a função devolve a existente sem mudar nada nela, e ela é reaproveitada.
- `platform` é o id de `PLATFORMS` (`src/domain/model.ts`) quando houver correspondência, senão um slug do `name` da entrada (`wmnAccount` em `src/domain/wmn.ts`). Exemplo: "GitHub (User)" vira `github`. Em servidores Mastodon o handle leva o host: o mesmo nome em dois servidores são duas contas. Entradas que acham buscas, cópias ou menções, e não um perfil, não viram conta.
- Uma afirmação `claim` sobre a conta, via `addAttribute`, com citação `supports` para a evidência do corpo. `prop = 'account_status'`, `value = 'active'`, `qualifiers` com o site WMN, o id do `tool_result` e o SHA do dataset.
- `tool_result.entity_id` aponta para a conta.

**O id da conta, quando a resposta o traz.** Algumas entradas perguntam a uma API que devolve o perfil com o id (`src-tauri/src/tools/wmn/ids.rs`). O Rust lê o id só do corpo de um `found` que já baixou: nenhuma requisição a mais, nada enviado a terceiros. Ele só fica com o id quando o nome que a resposta traz é o nome pedido (sem diferenciar maiúsculas) e o valor é um inteiro ou um texto curto e imprimível (até 200 caracteres, sem espaços; nunca uma fração). A observação leva `platformId` e `idScheme`; `conflicting` e `partial` nunca levam.

| Entradas | Id na resposta | Esquema |
|---|---|---|
| GitHub (User) | `id` | `id` |
| GitLab e servidores GitLab do dataset (`/api/v4/users?username=`) | `id` do primeiro item | `id` |
| Bluesky | `did` | `did` |
| Chess.com | `player_id` | `id` |
| Codeberg, Gitea | `id` | `id` |
| DEV | `id` | `id` |
| Keybase | `them[0].id` | `id` |
| Servidores Mastodon do dataset e derivados (`/api/v1/accounts/lookup`) | `id` | `local@<servidor>` |

As regras ficam no código, não em `wmn-overrides.json`: o SHA dos overrides vai nos relatórios e é conferido ao retomar uma busca, e o id não muda o que a busca consulta. Um teste confere que cada regra casa com o dataset fixado (31 entradas hoje) e que nenhuma casa com o que não é perfil, como "GitHub (Gists)". Sites cuja resposta não tem forma documentada ficam de fora.

No TypeScript (`recordWmnRun`, `src/repo/tools.ts`):

- O id passa por `resolvePlatformId()`. Um id que não se compara (esquema inválido, id local sem servidor) é descartado.
- Os resultados com id são gravados primeiro: a conta nova é chaveada pelo id qualquer que seja a ordem das respostas, por exemplo "GitHub (Gists)" antes de "GitHub (User)". Uma resposta sem id sobre o mesmo nome vai para a conta da resposta com id, mesmo quando um registro mais antigo ainda tem esse handle com outro id (o nome mudou de dono).
- Uma conta nova recebe o id em `data`, com `id_scheme` só quando o id sozinho não indica o esquema. Assim a próxima busca acha a mesma conta mesmo depois de uma troca de nome.
- Na conta para onde o resultado aponta, nova ou existente, o id vira uma afirmação `claim` pendente: `prop = 'platform_id'`, `qualifiers` com `scheme`, o site, o `tool_result` e o SHA do dataset, citando o corpo. Achar o mesmo id de novo cita a afirmação que já existe; o mesmo valor em outro esquema é outra afirmação.
- Uma conta que já existe, criada por uma pessoa ou por uma busca anterior, nunca recebe o id em `data`. Quem decide é a pessoa que revisa a afirmação.
- A afirmação do id é só do resultado que o leu (`qualifiers.tool_result`). Dispensar esse resultado rejeita o id mesmo quando outro resultado da execução sustenta a conta, por exemplo "GitHub (Gists)". Aceitar o resultado aceita o id só enquanto ele está pendente: um id rejeitado, por uma pessoa ou por uma dispensa anterior, continua rejeitado até alguém aceitá-lo na própria afirmação. Aceitar outro resultado da mesma conta não mexe no id.
- Numa conta nova, o id também está em `data`, onde é a chave. Rejeitar a afirmação não o tira de lá; quem discordar edita a conta.
- Um id achado para uma conta que alguém excluiu não é guardado: a conta continua excluída, sem afirmação, e `tool_result` não leva o id. Aceitar o resultado depois restaura a conta, mas não recupera o id; uma nova busca o lê de novo.

`conflicting` e `partial` não criam entidade sozinhos. Ficam em `tool_result` com `triage = 'new'` até o usuário decidir. Aceitar cria a conta e a afirmação, que continua `claim`.

O que a ferramenta nunca faz:

- **Não grava `fact`.** O TypeScript e os triggers do banco bloqueiam. Promover para `fact` é ação humana via `updateAttribute`, auditada como `promote`.
- **Não cria relação `owns_account`** entre pessoa e conta.
- **Não cria `match_judgement` positivo.** Nome de usuário idêntico nunca significa mesma pessoa. A ferramenta não propõe par nenhum. A comparação de um par (`compareProfiles` em `src/repo/matches.ts`) calcula o sinal `same_username` ("Mesmo nome de usuário"), a favor e sempre fraco: `signalStrength` limita a fraco qualquer sinal de nome de usuário, e o código não mede quão raro é o nome. Enquanto o par está aberto, esse sinal não fica gravado: é calculado de novo a partir da base, e só é gravado quando uma pessoa decide o par. A lista de pares candidatos (`listCandidatePairs`) só mostra pares à pessoa e não grava julgamento. O agente pode propor um par pendente (`propose_match`, que grava `judgement = 'pending'`). O sinal de nome de usuário que ele manda vai como fraco e é gravado como `manual` (`signalFrom`), com o nome "Relatado pelo agente". Os níveis verificado, provável e possível são `match_judgement.tier` (`verified`, `probable`, `possible`). `decided_by` é sempre `user` quando o julgamento é `positive` ou `negative` (triggers da `0003_human_decisions.sql`). Proposta de merge do agente passa por `approval` com `kind = 'merge'`, e o merge é reversível (`deleted_at`), conforme `docs/modelo-de-dados.md`.

**Confiança base** (`attribute.confidence`, inteiro de 0 a 100): vem da confiabilidade medida de cada site no job "Verificar dataset" (seção 3.9). Ela cai para entradas com `e_string` vazio (2), com `protection` (65), e com o envelhecimento do dataset. A pesquisa não dá números para o WMN; os valores ficam a definir depois do primeiro job.

### 3.9 Verificar dataset

Status: planejado (M6).

- Porta o teste do checker arquivado: cada site é consultado com um nome de `known` (deve dar `found`) e um nome aleatório (deve dar `not_found`). São cerca de duas requisições por site, com as mesmas regras da seção 3.4.
- Produz a confiabilidade medida por site, que alimenta a confiança base. Onde guardar ainda não está definido: o schema atual não tem tabela para isso.
- Execução manual, pelo usuário.
- Correções e sites novos vão para `wmn-overrides.json` (CC BY-SA 4.0), separado do original.

### 3.10 Interface

Status: comandos, repositório, tela e ferramenta do agente implementados. A tela ainda não foi conferida em navegador nem com uma busca real.

- **Comandos Tauri** (implementados): `wmn_scan` recebe o `run_id` (e, numa busca do agente, o id da chamada `username_scan`) e transmite observações por `Channel`. O nome e as opções vêm de `tool_run.input`, e a linha precisa estar `running`: assim o registro e as requisições não divergem. `wmn_cancel` para a execução em andamento. `wmn_info` devolve escopo, regras e atribuição.
- **Tela** (implementada, `src/features/tools/`): formulário em dois passos, com o alcance antes de confirmar; progresso fora da página (`scan-store.ts`); histórico; resultados filtrados por resultado, com a categoria numa coluna; triagem por linha e em lote. Detalhes em `interface.md`, seção 3.7.
- **Prévia no navegador:** sem comandos nativos. `src/lib/ipc.ts` rejeita com "Disponível apenas no app desktop."; `wmnScan` rejeita antes de criar o `Channel`, que não existe fora do app. A varredura só existe no app desktop. A página explica e mostra o histórico; os dados fictícios trazem uma execução de exemplo (`src/lib/db/demo-seed.ts`).
- **Agente (M7, implementado):** ferramenta `username_scan` (`src/agent/tools/network.ts`) com `agent_tool_call.permission = 'network'`. Cria uma `approval` com `kind = 'external_scan'`, marcada como crítica: aprovar pede `native_confirm`. A execução usa o ator `agent:<run>` em `initiated_by`. O agente recebe só um resumo (contagens e lista de `found` com URL), nunca corpos.
- **Registro da busca do agente** (implementado): o `ipc.wmnScan` do agente passa o id da chamada. O Rust tira a execução do agente de `initiated_by`, gravado pelo nosso código TS e nunca pelo modelo, e confere que a chamada é a `username_scan` dessa execução. Uma busca da tela não aceita id de chamada, e a do agente não roda sem ele. Antes de começar, `egress.rs` confere que a execução e a chamada estão `running` e que o orçamento tem folga: a busca inteira conta como uma chamada de rede, por mais sites que consulte. Cada requisição, inclusive a nova tentativa que o site pede (429, ou 503 com `Retry-After`), vira uma linha `kind = 'username'` em `agent_egress` antes de sair, com método, URL e o corpo exato no cofre; depois a linha recebe o status e o tamanho da resposta. Se o registro recusar (execução cancelada ou encerrada), a requisição não sai. Se a busca parar com uma requisição no ar (cancelada ou no limite de tempo), a linha recebe o que chegou até ali; sem status, fica como pedido sem resposta. Cancelar a execução do agente para a busca. A busca aberta na tela não grava em `agent_egress`: o registro dela é o `tool_run` e o manifesto (seção 3.7).
- **Lista de sites fixada na abertura:** vale para a tela e para o agente. O SHA-256 dos overrides entra em `tool_run.input` quando a busca é aberta, e `wmn_scan` recusa uma execução aberta com outra lista (seção 3.7, "Decisões da implementação").

### 3.11 Atribuição CC BY-SA

Status: implementado no app ("Sobre") e nos relatórios (`src/domain/report/attribution.ts`). A montagem do relatório (`src/repo/report-resolve.ts`) junta as execuções WMN que ele alcança: a que coletou uma evidência citada ou uma evidência de que ela deriva, a que tem um resultado apontando para ela (as duas em `wmnEvidenceRuns`), e a que escreveu uma linha que o relatório mostra. Lê o `overridesSha` delas (`wmnOverrides`) e monta a linha com `wmnAttribution`. Os valores ficam em `src/domain/wmn-dataset.ts` e, para os overrides, em `WMN_OVERRIDES`; testes os comparam com os arquivos fixados.

**Onde aparece:** (1) na seção "Sobre" das Configurações; (2) em todo relatório (M8) que usar resultados do WMN; (3) no `README.md` que acompanha os arquivos em `src-tauri/resources/wmn/`. A licença pede a atribuição num lugar razoável para o meio (Seção 3(a)(2)), não ao lado de cada resultado. Por isso a página Ferramentas, a confirmação da busca e os títulos em Revisão dizem só "busca de nome de usuário".

**O que a licença exige.** CC BY-SA 4.0, Seção 3(a)(1), ao compartilhar o material (inclusive modificado):

- (a) manter, se fornecidos pelo licenciante: (i) a identificação dos criadores e de outros designados para atribuição; (ii) o aviso de copyright; (iii) um aviso que remeta à licença; (iv) um aviso que remeta à isenção de garantias; (v) um URI ou link para o material, quando razoável;
- (b) indicar se houve modificação e manter a indicação de modificações anteriores;
- (c) indicar que o material está sob esta licença e incluir o texto ou o link dela.

A Seção 3(a)(2) permite cumprir isso de forma razoável conforme o meio, por exemplo com um link para um recurso que tenha as informações. A Seção 3(b) (ShareAlike) vale para material adaptado, como o nosso `wmn-overrides.json`: licença CC BY-SA 4.0 ou posterior (ou compatível), com link, e sem termos adicionais nem medidas técnicas que restrinjam os direitos. A Seção 4 trata de direitos sui generis sobre bases de dados: incluir parte substancial do dataset numa base própria protegida por esse direito torna essa base material adaptado. É mais um motivo para manter o dataset em arquivo separado e não importá-lo para tabelas do SQLite (interpretação, não parecer jurídico).

**O que o dataset fornece** (conferido no arquivo fixado): o array `license` com 5 linhas e o array `authors` com 9 entradas. Os dois são mantidos sem alteração. O array `license` é:

```text
Copyright (C) 2015-2026 Micah Hoffman
This work is licensed under the Creative Commons Attribution-ShareAlike
4.0 International License. To view a copy of this license, visit
http://creativecommons.org/licenses/by-sa/4.0/ or send a letter to
Creative Commons, PO Box 1866, Mountain View, CA 94042, USA.
```

O dataset não traz aviso de isenção de garantias. Incluímos um mesmo assim, por precaução.

Conteúdo de "Sobre" (implementado em `WmnAttribution`; os endereços são texto para selecionar, não links). À vista fica uma frase; o resto abre em "Fonte, autores e licença":

```text
Créditos
A busca de nome de usuário parte da lista de sites do WhatsMyName
(Copyright (C) 2015-2026 Micah Hoffman), usada sob CC BY-SA 4.0, sem
alterações no arquivo e sem garantias.

Fonte: https://github.com/WebBreacher/WhatsMyName
Versão: dataset final, commit abcb19d, SHA-256 a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324
Autores: [array "authors" do dataset, sem alteração]
Modificações: nenhuma no arquivo original. wmn-overrides.json, também sob
CC BY-SA 4.0, lista os 34 sites que este app não consulta e por quê.
Licença: CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/.
Dados fornecidos sem garantias (Seção 5 da licença).

Copyright (C) 2015-2026 Micah Hoffman
This work is licensed under the Creative Commons Attribution-ShareAlike
4.0 International License. To view a copy of this license, visit
http://creativecommons.org/licenses/by-sa/4.0/ or send a letter to
Creative Commons, PO Box 1866, Mountain View, CA 94042, USA.
```

Texto dos relatórios (implementado em `wmnAttribution`; as linhas de `license` vêm do dataset, sem alteração):

```text
Verificação de contas feita com o dataset WhatsMyName (commit abcb19d,
https://github.com/WebBreacher/WhatsMyName).
[array "license" do dataset]
Licença CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/
Modificações: [uma das três formas abaixo]
Os resultados são pistas a verificar, não fatos.
```

A linha de modificações depende do `overridesSha` das execuções que o relatório alcança:

- **Todas usaram a lista deste build:** "nenhuma nos registros do dataset. A lista própria do app, wmn-overrides.json (CC BY-SA 4.0), deixa 34 sites fora da consulta: 31 que perguntam a uma tela de cadastro, login ou disponibilidade se o nome está em uso, 2 que enviam uma chave de API de outra pessoa e 1 que busca em dados tirados de computadores infectados.", seguida do SHA-256 da lista.
- **Outra lista, mais de uma, ou alguma execução sem SHA:** a linha diz que alguns sites ficam fora por uma lista própria do app, lista os SHA-256 registrados e avisa quando alguma busca não registrou a lista.
- **Nenhum SHA registrado:** "nenhuma nos registros do dataset. Alguns sites ficam fora da consulta, por uma lista própria do app." É o texto de relatórios com execuções antigas, abertas antes de o app registrar a lista.

A pesquisa entende que código que só lê o arquivo não é "adaptação", mas marca isso como UNVERIFIED e não é parecer jurídico. Para um app pessoal que não é distribuído, talvez nem haja "compartilhamento" no sentido da licença. Atribuímos assim mesmo: custa pouco, e relatórios podem sair da máquina.

## 4. Camada de adaptadores

Status: planejado (M6). O checador WMN é o primeiro adaptador, nativo e sem processo filho; o contrato abaixo nasce com ele e passa a valer para ExifTool, captura web e o resto.

### 4.1 Contrato em Rust

Cada adaptador declara um manifesto (campos da pesquisa: id, versão, licença, risco, passivo/ativo, hosts, chaves, rate limit, timeout) e implementa três passos: validar, executar, normalizar. Proposta: `src-tauri/src/tools/adapter.rs`, a pasta que `docs/arquitetura.md` e o ADR-008 reservam para o checador.

```rust
use std::path::PathBuf;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::Value as Json;

use crate::error::AppResult;
use crate::vault::Vault;

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Risk { Low, Medium, High }

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Consulta fontes de terceiros ou arquivos locais; não gera tráfego para a infraestrutura do alvo.
    Passive,
    /// Gera tráfego direto para o alvo (força bruta de DNS, port scan, spidering).
    Active,
}

pub struct RateLimit {
    pub max_concurrent: usize,  // total da execução
    pub per_host: usize,        // simultâneas por host
    pub min_interval: Duration, // entre requisições ao mesmo host
}

pub struct AdapterManifest {
    pub id: &'static str,                       // "wmn", "exiftool", "theharvester"
    pub version: String,                        // versão da ferramenta, ou do motor + dataset
    pub license: &'static str,                  // SPDX: "CC-BY-SA-4.0", "GPL-2.0-only"
    pub risk: Risk,
    pub mode: Mode,
    pub network_hosts: Vec<String>,             // hosts que a execução pode contatar; vazio = sem rede
    pub requires_keys: &'static [&'static str], // nomes de secrets::ALLOWED
    pub rate_limit: RateLimit,
    pub timeout: Duration,                      // teto da execução inteira
    pub enabled_by_default: bool,               // sempre false quando risk = High
    pub approval_per_run: bool,                 // sempre true quando risk = High ou mode = Active
}

pub struct RunCtx {
    pub run_id: String,                             // tool_run.id; ator das escritas: tool:<run_id>
    pub work_dir: PathBuf,                          // diretório temporário exclusivo da execução
    pub cancel: tokio::sync::watch::Receiver<bool>, // cancelamento pedido pela UI
}

pub struct RawArtifact {
    pub name: String,   // "stdout", "stderr", "manifest.json", "report.jsonl"
    pub sha256: String, // já gravado no cofre
    pub size: u64,
    pub mime: String,
}

pub struct RawOutput {
    pub argv: Option<Vec<String>>, // None em adaptadores nativos; segredos mascarados
    pub exit_code: Option<i32>,
    pub artifacts: Vec<RawArtifact>,
    pub started_at: String,
    pub finished_at: String,
}

pub trait Adapter: Send + Sync {
    fn manifest(&self) -> &AdapterManifest;

    /// Rejeita entrada fora do formato antes de qualquer rede ou processo.
    fn validate(&self, input: &Json) -> AppResult<()>;

    /// Executa e grava toda saída bruta no cofre.
    fn run<'a>(&'a self, ctx: &'a RunCtx, input: &'a Json, vault: &'a Vault)
        -> BoxFuture<'a, AppResult<RawOutput>>;

    /// Converte a saída bruta em observações. Nunca acessa a rede.
    fn normalize(&self, raw: &RawOutput, vault: &Vault) -> AppResult<Vec<Observation>>;
}
```

`run` devolve `BoxFuture` (de `futures-util`, já em `Cargo.toml`) porque `async fn` em trait não permite `dyn Adapter`, e o registro de adaptadores precisa de objetos dinâmicos. `Observation` é a mesma estrutura do tipo TypeScript da seção 4.4, serializada em camelCase.

### 4.2 Execução como processo filho

- **Só no Rust**, com `tokio::process::Command` (a feature `process` já está em `Cargo.toml`). A capability do webview continua sem `shell:*`. Se `tauri-plugin-shell` entrar para resolver sidecars (`bundle.externalBin`), ele é usado só a partir do Rust.
- **Sem shell.** Programa por caminho absoluto, argumentos como vetor. No Windows, só `.exe`, nunca `.bat` ou `.cmd`: o Windows os executa via `cmd.exe`, e o escape de argumentos nesse caminho já rendeu a CVE-2024-24576 na biblioteca padrão do Rust.
- **Allow-list de argumentos.** Cada adaptador monta o argv a partir de um enum de opções permitidas, com valores validados (nome de usuário pela regra da seção 3.3, domínio normalizado, caminhos só dentro de `work_dir`). Nada chega como string livre do webview ou do LLM. Um valor do usuário nunca pode ocupar a posição de uma flag: valor que começa com `-` é rejeitado, ou vai depois de `--` quando a ferramenta aceita.
- **Isolamento do processo:** stdin fechado (`Stdio::null()`), ambiente mínimo e explícito, `current_dir` igual ao `work_dir` exclusivo, `kill_on_drop(true)`, `tokio::time::timeout` com kill no estouro, teto de bytes para stdout e stderr.
- **Ler arquivos de saída** (JSONL, CSV, JSON), não o stdout. O stdout vai para o cofre como registro.
- **Chaves:** lidas do keychain no Rust (`secrets::get`) e entregues por arquivo temporário no `work_dir` (o theHarvester lê `api-keys.yaml`) ou por variável de ambiente. Apagadas ao fim. Nunca no argv (aparece na lista de processos), nunca em blob do cofre, nunca no webview.
- **Limite honesto de `network_hosts`:** nos adaptadores nativos (`reqwest`), a allow-list é aplicada pelo código. Nos processos externos, é declaração auditada, não isolamento: o app não tem sandbox de rede para processos filhos.

### 4.3 Saída bruta no cofre

- Cada artefato (stdout, stderr, arquivos de saída) vai para o cofre com `Vault::put` (teto de 200 MB por blob, `MAX_BLOB_BYTES` em `src-tauri/src/vault.rs`).
- Um manifesto JSON da execução também vai para o cofre: argv com segredos mascarados, código de saída, versão da ferramenta, `collected_at`, e o SHA-256 de cada artefato.
- O manifesto vira evidência `kind = 'tool_output'` com `tool`, `tool_version`, `sha256` e `collector = 'tool:<run>'`. Os artefatos derivados apontam para ele por `derived_from`.

### 4.4 Normalização e tipo de resultado em TypeScript

A normalização transforma a saída em observações. Toda observação tem `status = 'claim'` e uma confiança base por adaptador. Proposta: `src/lib/tools.ts`.

```ts
export type Outcome =
  | "found"
  | "not_found"
  | "conflicting"
  | "partial"
  | "blocked"
  | "rate_limited"
  | "error"
  | "skipped";

export interface AdapterInfo {
  id: string;
  version: string;
  license: string;
  risk: "low" | "medium" | "high";
  mode: "passive" | "active";
}

export interface RawArtifact {
  name: string;
  sha256: string;
  size: number;
  mime: string;
}

export interface Observation {
  site: string;                 // nome da entrada, ex.: "GitHub (User)"
  category: string | null;      // `cat` do WMN
  url: string | null;           // uri_pretty quando houver, senão uri_check
  outcome: Outcome;
  httpStatus: number | null;
  detail: string | null;        // Location, marcador de bloqueio, motivo do skip; texto não confiável
  bodySha256: string | null;
  account?: { platform: string; handle: string; url: string }; // só em found
  status: "claim";              // tipo literal: um adaptador não consegue produzir outro status
  baseConfidence: number;       // 0 a 100, mesma escala de attribute.confidence
}

export interface ToolRunResult {
  runId: string;                // tool_run.id; as escritas usam o ator `tool:${runId}`
  adapter: AdapterInfo;
  datasetSha: string | null;
  input: Record<string, unknown>;
  argv: string[] | null;        // null em adaptadores nativos
  startedAt: string;
  finishedAt: string;
  artifacts: RawArtifact[];
  observations: Observation[];
  stats: Partial<Record<Outcome, number>>;
}
```

### 4.5 Saída de ferramenta é dado não confiável

- Tudo o que um adaptador devolve (títulos, bios, HTML, strings de EXIF, stderr) é dado não confiável.
- **UI:** texto renderizado pelo React, com escape. HTML coletado nunca é renderizado no webview: a coluna `evidence.content_text` já está documentada no schema como "untrusted, never rendered as HTML", e hoje não há `dangerouslySetInnerHTML`, `iframe` nem `srcDoc` em `src/`. Capturas HTML ou WARC (passo 2 da seção 5) serão mostradas como screenshot ou PDF, ou abertas fora do webview principal (planejado).
- **Agente (M7):** recebe resumos, nunca corpos brutos. Campos de texto entram como dado citado, com delimitador explícito, nunca como instrução. Quando saída de ferramenta entra no contexto, a execução é marcada `tainted` (`agent_run.tainted`, `agent_tool_call.tainted`) e, a partir daí, ferramentas `network` e `sensitive` exigem aprovação.
- **Provedor de LLM:** é terceiro. O que vai para o contexto dele é minimizado e fica visível no painel do agente.

### 4.6 Risco, padrão e aprovação

> "O agente nunca deverá transformar automaticamente uma hipótese em fato. Mudanças destrutivas, consolidação de identidades e operações externas sensíveis deverão exigir aprovação."

| Caso | Padrão | Aprovação |
|---|---|---|
| `risk = High` | Desligado; o usuário liga em Configurações | Por execução, sempre. `agent_tool_call.permission = 'sensitive'` |
| `mode = Active` | Desligado | Por execução |
| Adaptador de rede iniciado pelo agente | n/a | Por execução, `permission = 'network'`, `approval.kind = 'external_scan'` |
| Adaptador iniciado pelo usuário na tela | Ligado se `Low` e `Passive` | O clique é a decisão; a tela mostra o que sai da máquina e para quantos hosts |
| Adaptador local sem rede (ExifTool, hash perceptual) | Ligado | Não precisa |

A aprovação usa `native_confirm`, para que conteúdo renderizado no webview não consiga imitar o diálogo. O texto mostra adaptador, entrada, risco, número de hosts e o que será enviado. Entre as ferramentas avaliadas, as de alto risco estão todas em "não integrar"; o mecanismo existe para não depender de lembrar disso no futuro.

## 5. Ordem de integração depois do M6

Status: primeira linha implementada (M6, menos 3.9); o resto planejado, depois do MVP. Esforço e risco vêm da pesquisa. "Não estimado" e "não avaliado" marcam o que ela não deu; "nossa avaliação" marca nota deste documento. As duas pesquisas tinham listas separadas; a junção é deste documento.

| Ordem | Item | Esforço | Risco | Notas |
|---|---|---|---|---|
| M6 | Checador WMN nativo (seção 3) | Não estimado | Baixo com as regras da seção 3 (nossa avaliação) | Primeiro adaptador; define o contrato |
| 1 | ExifTool | ~1 dia | Baixo | Sidecar com `exiftool_files/` como resource ao lado do exe. Se a renomeação por target triple do sidecar mantém a busca da pasta funcionando: UNVERIFIED, testar primeiro. Um processo `-stay_open`; hash do arquivo antes e depois; nunca flags de escrita |
| 2 | Captura web para o cofre | 3 a 5 dias | Baixo | Screenshot e PDF via Playwright (helper opcional, conforme a decisão de stack), SingleFile CLI (`--manifest --add-proof`, apontado para o Chromium do Playwright) para HTML legível, Monolith `-F WARC` (ou `warcio` no helper) para WARC, SHA-256 de cada artefato, carimbo RFC 3161 opcional |
| 3 | Hash perceptual com `image_hasher` | ~2 dias | Não avaliado (local, sem rede) | dHash e pHash (64 bits) e Blockhash (256 bits), mais SHA-256. Lista de bloqueio para avatares padrão. Coincidência é evidência a favor (`match_signal` `same_avatar`), nunca suficiente sozinha. Limiares iniciais ≤8/64 forte e 9 a 14 fraco: heurística UNVERIFIED, calibrar. Alimenta a resolução de identidade |
| 4 | theHarvester | ~2 dias | Baixo | CLI com `-f` e leitura do JSONL, ou serviço REST local. Allow-list de fontes passivas; `-c`, `-a`, screenshots e vhost bloqueados. Chaves do keychain num `api-keys.yaml` temporário |
| 5 | yt-dlp, depois gallery-dl | Não estimado | Baixo (yt-dlp) | `--dump-json --skip-download` e `-j`. Nunca cookies ou login |
| 6 | Checagem de cadastro por e-mail (Holehe, user-scanner) | n/a | Alto | **Não adotado.** A pesquisa colocava aqui, opt-in e com aprovação; ver seção 6 |
| 7 | Captura profunda | Não estimado | Não avaliado | Browsertrix Crawler quando houver Docker; importação de WACZ do ArchiveWeb.page com verificação de assinatura |
| Em paralelo | Fase 2 do checador: importar o `data.json` do Sherlock no mesmo motor | Não estimado | Baixo com as regras da seção 3 (nossa avaliação) | MIT, 481 sites, três tipos de erro: `status_code`, `message`, `response_url`. Sem seguir redirect, `response_url` passa a ler o `Location`. Deduplicar com o WMN por domínio |
| Em paralelo | Helper Python opcional (venv gerenciado por `uv`, versões fixas) | Não estimado | Não avaliado como conjunto | `socid_extractor==0.1.2` primeiro (modo `--file`). `maigret==0.6.7` só se o UA puder ser fixado. Sherlock pela CLI: opcional, e só se o UA de Firefox puder ser trocado pelo nosso. Python não é requisito do MVP |

## 6. Holehe e similares: por que não

Decisão: não adotar. Nada a implementar.

**Decisão: não integrar Holehe, user-scanner, nem qualquer módulo que use fluxos de conta de terceiros.** A pesquisa (`other-osint-tools.md`) recomendava integrar como passo 6: opt-in, com aprovação, `-NP` por padrão, limite por serviço, parada no primeiro 429 e confiança até 0,6 (60 na nossa escala). Divergimos pelos motivos abaixo.

**Como funciona.** Cada módulo do Holehe chama um fluxo de conta ao vivo no site de terceiro (cadastro, login ou recuperação de senha) e lê a resposta para inferir se o e-mail tem conta. O lema do projeto é "Retrieves information using the forgotten password function." Alguns módulos devolvem também telefone ou e-mail de recuperação mascarados.

**Por que não:**

1. **Viola a regra de coleta.** A especificação manda "evitar contornar autenticação ou bloqueios e limitar a coleta a informações públicas legitimamente acessíveis". Um formulário de recuperação de senha não publica informação; é um mecanismo de autenticação usado fora do seu propósito. Telefone e e-mail de recuperação, mesmo mascarados, são dados que o titular não publicou.
2. **`-NP` não resolve.** Ele só tira os módulos de recuperação de senha. Os de cadastro e login continuam batendo em endpoints de autenticação.
3. **Efeito sobre o alvo.** Pode disparar bloqueio de conta, alertas antifraude ou e-mails de recuperação para a pessoa investigada. A promessa de "não alertar o alvo" se apoia só numa garantia do mantenedor de 2020 (issue #12), nunca verificada de forma independente.
4. **Termos de uso.** A maioria dos serviços proíbe enumeração de contas em endpoints de autenticação. Insistir nesses endpoints fica perto de evasão de rate limit, que a regra proíbe.
5. **Manutenção.** O Holehe está parado (1.61 de 2022-07-21, último commit em 2024-09-10) e muitos módulos provavelmente estão quebrados (UNVERIFIED). O user-scanner é mantido, mas pertence à mesma classe, e o método dele não foi verificado.

Pelo mesmo motivo ficam de fora o `--mode special` do Social-Analyzer (recuperação de conta do Facebook, cadastro e login do Google) e o GHunt (cookies de conta Google logada e APIs internas). E-mails entram como seletores e são investigados por caminhos passivos: menções públicas, fontes passivas do theHarvester e evidências que o usuário já tem.

Reverter esta decisão exige mudar este documento e a regra de coleta da seção 1. Não vai existir como opção de configuração.

## 7. Ferramentas GPL e AGPL como processos separados

Status: planejado (pós-MVP). Vale quando o primeiro processo externo for integrado; o checador WMN do M6 não tem processo filho. Conclusão da pesquisa, não parecer jurídico.

- **Processo separado não forma obra combinada.** Segundo o FAQ da FSF, pipes, sockets e argumentos de linha de comando são "communication mechanisms normally used between two separate programs"; uma ferramenta usada assim é agregação, não obra combinada. A pesquisa não conseguiu carregar a página (rate limit) e citou o texto conhecido do FAQ; reconferir.
- **Uso privado:** a GPL não impõe obrigação nenhuma. A seção 13 da AGPL só se aplica quando alguém modifica o programa **e** permite que usuários interajam com ele pela rede. Um app desktop local não faz nenhum dos dois.
- **Se o app for distribuído um dia:**
  - binários GPL ou AGPL empacotados exigem o texto da licença e uma oferta do código-fonte; o nosso código mantém a própria licença;
  - não **importar** pacotes Python GPL (Holehe, gallery-dl) dentro de um helper não-GPL; cada um roda no próprio subprocesso;
  - não embutir JS AGPL (ReplayWeb.page, wabac.js) no bundle React.
- O projeto não declara licença própria hoje: não há `LICENSE` na raiz, e o `package.json` tem `"private": true`.

| Ferramenta | Licença | Como rodaria | Se o app for distribuído |
|---|---|---|---|
| theHarvester | GPL-2.0-only | Processo separado (CLI ou REST local), instalado pelo usuário | Nada a empacotar se o usuário instala; se empacotado, licença e oferta de código |
| SingleFile CLI | AGPL-3.0 | Processo separado | Idem. AGPL §13 não se aplica: sem modificação oferecida pela rede |
| Browsertrix Crawler | AGPL-3.0 | Container Docker do usuário | Nada a empacotar |
| ArchiveWeb.page | AGPL-3.0 | App do usuário; nós só importamos WACZ | Nada a empacotar; não embutir ReplayWeb.page |
| ExifTool | Artistic ou GPL (termos do Perl) | Sidecar empacotado | Incluir a licença |
| gallery-dl | GPL-2.0 | Subprocesso próprio, nunca importado | Licença e oferta de código se empacotado |
| pywb | GPL-3.0 | Não integrado | n/a |
| Holehe, Social-Analyzer, GHunt, Recon-ng | GPL-3.0 / AGPL-3.0 / AGPL-3.0 / GPL-3.0 | Não integrados, por outros motivos (seções 2 e 6) | n/a |
| Blackbird | CC BY-NC-SA 4.0 | Não integrado | Não é GPL: a cláusula não comercial é o problema |

## Itens não verificados

- Sucessor mantido do WMN fora do GitHub (UNVERIFIED na pesquisa).
- Se ler o dataset WMN no código constitui "adaptação" (UNVERIFIED, interpretação).
- Como desligar o UA aleatório do Maigret pela API da biblioteca (UNVERIFIED).
- Comando exato de execução do Social-Analyzer (UNVERIFIED).
- Destino dos dados do `--ai` do Blackbird (UNVERIFIED).
- Instalação do SpiderFoot no Python 3.12+ (UNVERIFIED) e qualidade dos forks (não avaliada).
- Quantos módulos do Holehe ainda funcionam (UNVERIFIED) e como o user-scanner detecta cadastros (não verificado).
- Sidecar do ExifTool com renomeação por target triple encontrando `exiftool_files/` (UNVERIFIED).
- Limiares de distância de Hamming para hash perceptual (heurística UNVERIFIED).
- Qualidade do crate `pdqhash` (UNVERIFIED).
- Texto exato do FAQ da FSF sobre agregação (a pesquisa não conseguiu carregar a página).
