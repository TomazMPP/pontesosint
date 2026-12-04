# Pontes OSINT

[Português](README.md) · English

A local, personal desktop app for OSINT. It gathers what is public about
people, accounts, companies, emails, phone numbers, domains, places and events
into profiles, a relationship canvas and reports with citations. Each item
says where it came from, when, with what confidence, and whether it is a
fact, claim, inference or hypothesis.

The app's interface and documentation are in Brazilian Portuguese.

<a href="docs/media/pontes-osint.mp4?raw=true"><img src="docs/media/pontes-osint-preview.webp" width="880" alt="Animated preview of Pontes OSINT with an example case and fictional data"></a>

[Download the video (MP4)](docs/media/pontes-osint.mp4?raw=true)

It is for people who do OSINT on their own (verifying an identity,
checking a contact, building an open-source dossier) and need to show
where every finding came from.

It runs on your machine, for a single user. It is not a SaaS: there is no
account to create and nothing to pay. The database and the evidence vault
live in the app's data directory, and nothing leaves the machine without
you knowing. It is a product in its own right, not a front end for other
tools.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshots/hero-escuro.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/screenshots/hero-claro.webp">
  <img src="docs/media/screenshots/hero-escuro.webp" width="880" alt="Canvas of an example case with the fictional person Ana Exemplo at the center, linked to accounts, a company, a domain, a city and three evidence items, and the Details panel open on the right">
</picture>

*Main canvas of an example case: Ana Exemplo at the center, the Accounts and
contact ("Contas e contato") group, Bruno Exemplo, Empresa Exemplo,
example.org, Cidade Fictícia and three evidence items; in the Details
("Detalhes") panel, the date of birth and one account still show Awaiting
review ("Aguardando revisão").*

## Principles

- **Epistemic status on everything.** Every attribute and every relationship
  is a fact, claim, inference or hypothesis, with a source and a date and,
  if provided, a confidence score (0 to 100) and Admiralty grades for the
  source (A to F) and the information (1 to 6). On screen, the status is
  shown by the marker's shape, not by color.
- **Nothing becomes a fact on its own.** The agent and the tools save items
  as pending, and the database rejects any fact written by a machine. Only
  you can record a fact or promote an item to fact, with the evidence for
  and against in view. Accepting a proposal does not change the status: an
  accepted claim is still a claim.
- **The same name is not the same person.** A repeated username counts as a
  weak signal. Merging two identities is always your decision, and the merge
  can be undone.
- **Nothing leaves without you knowing.** The app window does not open
  connections to the internet: every request is made by the Rust core.
  API keys stay in the system keychain. What the agent sends out is logged,
  with the exact body, before it leaves.
- **Local-first.** SQLite and a file vault on your disk, with no server,
  account or cloud. Backups and restores use a manifest with a SHA-256 hash
  for each file; API keys are never backed up.
- **Retract, don't delete.** A mistake is retracted with a reason, and the
  history records who retracted it, the values before and after, and why.

## Tour

### Profiles

A profile has tabs for the summary, identities, networks, interests,
timeline, relationships, notes, hypotheses, evidence and history. Each
statement shows its status, confidence, source and evidence, and you can
edit or promote it, or retract it with a reason.

<img src="docs/media/screenshots/perfil.webp" width="880" alt="Profile of the fictional person Ana Exemplo on the Summary tab, with five attributes and eight relationships, each row with status, confidence bar, source, evidence, author and date">

*Ana Exemplo's profile on the Summary ("Resumo") tab: each attribute and
relationship shows status, confidence, source with its reliability grade,
evidence count, author ("Você" for you, "Agente" for the agent), date and
investigation.*

### Relationship canvas

In the style of Maltego and Obsidian, the canvas is where the case takes
shape. Every relationship in the database appears as an edge whose stroke
shows its status: solid for fact, hollow for claim, dashed for inference
and dotted for hypothesis. Thin unlabeled lines link evidence and notes, and
annotations are marked as such. Drawing a link creates a relationship in the
database (a hypothesis by default, never a fact) or an annotation. The
canvas has automatic layout, groups, filters, undo and redo, and exports to
PNG, SVG and JSON; an investigation can have several canvases. The agent
can also edit the canvas through proposals, which you keep or undo in a
single step.

<img src="docs/media/screenshots/canvas.webp" width="880" alt="Full-width canvas with nodes for people, accounts, a company, a domain and a city, edges labeled with relationship and status, a collapsible group and three evidence cards">

*Main canvas: edges labeled with the relationship and a status of Fact
("Fato"), Claim ("Alegação") or Inference ("Inferência"); the collapsible
Accounts and contact ("Contas e contato") group; evidence cards with type,
source, collection date and the start of the hash; and the minimap.*

### Evidence

Each file is stored in a vault under its SHA-256 hash, which the app verifies
on every read and before exporting. The hash and the collection date do not
change once saved. You can import files, paste text or record only the
metadata (URL, source, tool, dates). A piece of evidence can be cited by an
attribute, relationship, note or entity as support, contradiction or
context, with an excerpt and a locator. Images are shown as images;
everything else is shown as plain text and never rendered as HTML.

<img src="docs/media/screenshots/evidencias.webp" width="880" alt="Table of eight evidence items of five types and, on the right, the details of a fictional CV with provenance and the full SHA-256">

*The case's evidence, with type, source and grade, collection and
publication dates, and number of citations; on the right, the provenance of
a CV, the full SHA-256 and the Verify and export ("Verificar e exportar")
button.*

### Username search

The app has its own checker, written in Rust, which queries a list of sites
pinned by SHA-256 (see Credits). Before searching, it shows the reach: the
maximum number of sites that will receive the name and see your IP
address. The app identifies itself with a fixed user agent, limits requests
per site, does not follow redirects and does not bypass blocks: "blocked"
and "rate-limited" are recorded as results. Adult sites are included only
if you ask. The result is saved as hashed evidence in the vault, and each
account found is added as a pending claim, not linked to any person.

<img src="docs/media/screenshots/ferramentas.webp" width="880" alt="Result of an example search for the name ana_exemplo on ten fictional sites, with tabs per result, HTTP response and accounts awaiting review">

*Example search for "ana_exemplo" on fictional sites: Found ("Encontrado"),
Partial ("Parcial"), Contradictory ("Contraditório"), Rate-limited
("Limitado", HTTP 429), Blocked ("Bloqueado", HTTP 403) and Not queried
("Não consultado", requires captcha) show up as results, and the accounts
found stay Awaiting review ("Aguardando revisão").*

### Review and duplicates

The Review screen lists everything waiting for a decision, grouped by
origin: proposals from the agent and the tools, approval requests from the
agent, and records that may be duplicates. You can accept or reject them
one at a time or in bulk. In Duplicates, two records appear side by side,
with the signals for and against a match and a match level (verified,
probable or possible); only you can merge them, and a merge can be undone.

<img src="docs/media/screenshots/revisao.webp" width="880" alt="Review queue with nine pending items grouped by origin: a summary from the agent, account proposals from a username search and hypotheses from the agent">

*Review queue grouped by origin: a summary proposed by the agent, the
accounts and account statuses proposed by the username search, and the
hypotheses from an agent run that looked for other accounts, each with
accept, reject and edit actions.*

### Reports

A report follows a fixed template: cover, scope and method, ten sections
(from the executive summary to the unconfirmed points) and a source
appendix. Probability is expressed in the fixed terms of ICD 203, and
confidence is stated in a separate sentence. Every citation points to
evidence that exists; a broken or retracted citation blocks finalizing and
exporting, and a paragraph without a citation shows up as a warning on the
Verification tab. The agent can suggest blocks, which you accept or reject.
Reports export to Markdown, HTML and PDF (rendered with Typst inside the
Rust core). Finalizing saves a hashed version; starting a new revision
returns the report to draft, and earlier versions are kept. If the report
uses username search results, the attribution for that data is added
automatically.

<img src="docs/media/screenshots/relatorio.webp" width="880" alt="Editor for a draft report with the section outline on the left, an entity card and the Identities and Networks sections with citations in the center, and the Verification tab with four warnings on the right">

*Draft report: in section 2. Profile ("2. Perfil"), the entity card shows
field, value, status, confidence, date, origin and sources [E-n]; below,
Identities ("Identidades") and Networks ("Redes") cite the evidence with the
status of each item. On the right, the Verification ("Verificação") tab
lists 4 warnings, such as paragraphs that cite no evidence.*

### Investigations, search and keyboard

A person, account or company exists once in the global database and can be
part of several investigations, with a role in each one (target, related or
reference). Search matches partial hashes, handles and evidence excerpts,
and the command palette (Ctrl+K) searches as you type. You can drive the app
from the keyboard: `g` followed by a letter opens a screen (`g i`
investigations, `g p` people, `g c` canvas, `g q` review), Ctrl+J opens the
agent and Ctrl+I opens the details panel.

<img src="docs/media/screenshots/investigacao.webp" width="880" alt="Overview of an example investigation with purpose, summary, members, recent activity and, on the right, tags, items awaiting review and the main canvas">

*Case overview: purpose, summary, members with their roles, recent activity,
items awaiting review and the Main canvas ("Canvas principal").*

<img src="docs/media/screenshots/paleta.webp" width="880" alt="Command palette open with the search ana_exemplo and results for accounts, two people with the same name, attributes and evidence">

*Palette (Ctrl+K) searching for "ana_exemplo": accounts, the two people with
the same name, attributes and evidence in one place.*

## The agent and its guardrails

The AI agent works inside an investigation. It searches and summarizes what
is already in the database; proposes entities, notes and identity pairs;
proposes attributes and relationships, always citing evidence; runs public
queries (web search, page reads, username search); arranges the canvas; and
suggests report passages. Providers: Anthropic, OpenAI, OpenRouter,
abliteration.ai and local Ollama. Web search uses Brave, Tavily or Exa.

- **Keys outside the interface.** API keys stay in the system keychain. The
  Rust core adds them to each request, and they are never sent back to the
  interface.
- **Pending by default.** Everything the agent writes is saved as pending.
  It cannot assert or promote a fact: the repository layer and the database
  triggers reject it.
- **Approval for what matters.** Promoting to fact, changing status,
  retracting, deleting, merging identities and searching for a username each
  require an approval request that shows the before and after or, for a
  search, what will be sent and to whom. Critical actions also open a native
  system confirmation dialog, and the decision is recorded under your name.
- **Outside content is data, not instructions.** Pages and tool outputs are
  marked as external, fetched HTML is never rendered, and by default, once
  external content has come in, searches and page reads require approval.
- **Only the task's tools.** Each task (work on the investigation, research
  a username, summarize evidence, draft a section, arrange the canvas,
  suggest report passages, resolve identities) gives the model only that
  task's tools. There is no code or shell tool, and none for logging in,
  posting or contacting anyone.
- **Minimal context.** The model receives the rules and the investigation
  title and fetches the rest item by item; the investigation is never sent
  whole. Before the first request goes out, the session shows the
  destination, instructions and tools.
- **Everything logged.** The Rust core records the exact body of each
  outgoing request before it leaves, and the session log shows steps,
  tokens, estimated cost (when the model's pricing is known) and each
  request.
- **Budget per run.** By default, 25 steps, 40 network calls and 15 minutes,
  with optional caps on tokens and cost. You can raise the budget and
  continue.
- **Local provider only.** An investigation can require Ollama: the Rust
  core then refuses cloud providers for its runs. However, a cloud-provider
  session in another investigation can still read this investigation's
  items through database search.

<img src="docs/media/screenshots/agente.webp" width="880" alt="Ana Exemplo's profile with the agent panel open on the right, showing a pending request to promote the occupation from claim to fact, with the Approve and Reject buttons">

*Example agent session: the Promote to fact ("Promover a fato") request shows
the before and after, Occupation ("Ocupação") from Claim ("Alegação") to
Fact ("Fato"), and waits for Approve ("Aprovar") or Reject ("Rejeitar");
below, the external content warning, steps, tokens and estimated cost. This
is a fictional session from the preview: no real provider was called.*

Details in [`docs/agente.md`](docs/agente.md).

## Collection rules and responsible use

- Only public and legitimately accessible information.
- The app does not bypass logins, captchas, WAFs or blocks: a block is a
  result, not an obstacle.
- It does not rotate IPs or user agents, does not imitate a browser, and does
  not use Tor or proxies for evasion. It uses a single user agent that
  identifies the app: `Mozilla/5.0 (compatible; PontesOSINT/<version>)`.
- It does not collect data via cookies, sessions or logged-in accounts, and
  it does not use sign-up, login or password recovery pages to find out
  whether an account exists.
- A matching username does not prove two accounts belong to the same
  person: tool results are saved as pending claims, and you decide.
- Every query reveals the target to whoever receives it: the sites, the
  search API, the LLM provider. The app shows the reach beforehand and logs
  what went out.

The app provides the guardrails; how you use it is your responsibility.
Respect the law and the terms of each source, and do not use Pontes OSINT to
stalk, expose or harass anyone. The full rules are in
[`docs/ferramentas-osint.md`](docs/ferramentas-osint.md).

## Status and limits

Status as of 2026-12-03. MVP milestones M0 to M9 have code, screens and
tests in Vitest and Rust. The release build opens in WebView2 with the real
database, and `pnpm tauri build` produces the installers in Portuguese.

| Milestone | Delivers | Status | Acceptance |
|---|---|---|---|
| M0 | Desktop app + SQLite | done | covered by a test |
| M1 | People and identities | done | pending in-app check |
| M2 | Investigations | done | covered by a test |
| M3 | Canvas | done, with gaps | 300-node performance not measured |
| M4 | Notes and evidence | done | pending in-app check |
| M5 | Search, review and duplicates | done | covered by a test |
| M6 | First OSINT integration | done, except "Verify dataset" | fake sites only |
| M7 | AI agent | done | fake provider only |
| M8 | Initial reports | partial | covered by a test; no PDF preview |
| M9 | Hardening and packaging | done; SQLCipher deferred, not scheduled | covered by a test |

"Covered by a test" means an automated test exercises what the acceptance
criterion requires. "Pending in-app check" means acceptance depends on
using the screen by hand, and that has not been done yet.

Key limitations:

- **No built-in encryption.** The database, the vault, the backups and the
  exports are stored unencrypted; SQLCipher was deferred. Use full-disk
  encryption such as BitLocker, FileVault or LUKS.
- **No external service has been called yet.** No real LLM provider, search
  API or site has been contacted; the tests use fakes.
- **Screens not yet checked.** The M1 and M4 acceptance checks depend on
  using the screens and have not been done yet. Drag-and-drop file import
  and the native save dialogs have not been tried in the running app.
- **Canvas.** Still missing: importing JSON, moving nodes between groups,
  renaming groups and text, deleting annotations, and the investigation
  field when drawing a link. No image has been exported in the running
  app, and smoothness with 300 nodes has not been measured.
- **Reports.** No PDF preview in the app and no report button on the
  investigation page.
- **Username site list.** The project that maintained it was archived, and
  the list is going stale. "Verify dataset", which would measure each site's
  reliability, does not exist yet.
- **Agent.** Still missing: deleting a session, detecting Ollama, confirming
  each request to the provider and showing each provider's retention policy.
  The app never deletes the outgoing-request log, so it only grows.
- **Tested on Windows only.** Only the Windows installers are documented,
  and the keychain has been tested only on Windows.

The full list, with risks and mitigations, is in
[`docs/roadmap.md`](docs/roadmap.md).

## Download

The Windows x64 installers are in
[Releases](https://github.com/TomazMPP/pontesosint/releases/latest): an MSI
and an NSIS setup; use only one of them. They are unsigned, so Windows
SmartScreen warns on first run. The release lists the SHA-256 of each file and
the commit it was built from.

## Run

Requirements: Node 22.12+, pnpm 10+, stable Rust (edition 2024) and, on
Windows, the MSVC build tools and WebView2.

```sh
pnpm install
pnpm tauri dev      # desktop app with the real database
pnpm dev            # interface only, in a regular browser
```

`pnpm dev` in a regular browser runs the real migrations and repositories
against an in-memory SQLite database (WASM), with fictional data. Use
`http://localhost:1420/?empty` to start with an empty database. Native
commands, such as the vault, the keychain and the username search, only
work in the desktop app. None of this goes into the production build.

The database and the vault live in the app's data directory (on Windows,
`%APPDATA%\com.pontes.osint`).

## Check

```sh
pnpm check                      # tsc + vitest
pnpm build                      # tsc + Vite build
cd src-tauri && cargo test && cargo clippy --all-targets
```

## Installers

```sh
pnpm tauri build
```

This produces the release build and the Windows installers in Portuguese:
MSI (WiX, `pt-BR`) and NSIS (`PortugueseBR`), in
`src-tauri/target/release/bundle/`.

## Documentation

The documents are in Portuguese.

| Document | Contents |
|---|---|
| [Architecture](docs/arquitetura.md) | Stack, process boundaries, folders, data flow, trust model |
| [Decisions](docs/decisoes.md) | ADRs, with the alternatives considered |
| [Data model](docs/modelo-de-dados.md) | Schema, provenance, epistemic status, search, identity resolution |
| [Interface](docs/interface.md) | Visual principles, navigation, flows, shortcuts |
| [Canvas](docs/canvas.md) | Specification of the relationship canvas |
| [Agent](docs/agente.md) | Loop, providers, permissions, approval, prompt injection, data minimization |
| [Reports](docs/relatorios.md) | Structure, citations, editor, export |
| [OSINT tools](docs/ferramentas-osint.md) | Assessment of the tools, collection rules, adapter layer |
| [Roadmap](docs/roadmap.md) | Status of milestones M0 to M9, what is missing, risks and limits |
| [Research](docs/pesquisa/README.md) | Research reports that informed the decisions |

## Stack

| Layer | Technology |
|---|---|
| Desktop | Tauri 2, Rust core (edition 2024) |
| Interface | React 19, Vite, TypeScript, Tailwind CSS v4, Base UI |
| Data | SQLite (rusqlite) with FTS5, protection triggers and custom migrations; SHA-256-addressed vault |
| Canvas | `@xyflow/react` and elkjs in a Web Worker |
| Reports | Tiptap 3 in the editor; Typst in Rust for the PDF |
| Network | reqwest with rustls, Rust only |
| Agent | custom loop in TypeScript; `@anthropic-ai/sdk` and an OpenAI-compatible adapter |
| Tests | Vitest with better-sqlite3, `cargo test`; browser preview with SQLite WASM |

## License

The Pontes OSINT code is licensed under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md): you may use, study,
modify and redistribute it for noncommercial purposes (personal, research,
educational, nonprofit and government use). Commercial use requires a
separate license; contact me. It is not an OSI-approved open source
license. Third-party data and fonts listed in Credits keep their own
licenses.

## Credits

- **WhatsMyName.** The username checker uses the final dataset from
  [WhatsMyName](https://github.com/WebBreacher/WhatsMyName) (commit
  `abcb19d`), unmodified, under the
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) license.
  The list of sites the app does not query (`wmn-overrides.json`) is derived
  from it and has the same license. The full attribution is in
  [`src-tauri/resources/wmn/README.md`](src-tauri/resources/wmn/README.md),
  in Settings > About ("Configurações > Sobre") and in the reports that use
  these results.
- **Fonts.** The interface uses the variable versions of Inter and
  JetBrains Mono from the Fontsource packages. Report PDFs use Source Serif 4
  and Inter, embedded in `src-tauri/resources/fonts/` with their license
  texts. All are under the SIL Open Font License 1.1.

The cases shown in the images and the video (people, accounts, companies,
domains and data) are fictional and come from the demo data of the
in-browser preview (`src/lib/db/demo-seed.ts`).
