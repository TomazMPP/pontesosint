# Data-model research: a local SQLite knowledge base for an OSINT investigation tool

Checked 2026-12-02. Versions and dates were confirmed against GitHub's API, the project pages and the spec documents. Anything I could not confirm is marked UNVERIFIED.

## 1. Reference models and what to borrow

### FollowTheMoney (FtM)
- **Status:** v4.11.3, published 2026-11-07, MIT licence. Last push was 2026-12-02. https://github.com/opensanctions/followthemoney
- **Type hierarchy:** `Thing` → `LegalEntity` → `Person` / `Organization`. https://followthemoney.tech/explorer/schemata/Person/
  - `email` and `phone` on Person are **property types, not schemata**. There is no `Phone` schema.
  - FtM's `Email` schema is an **e-mail message** (subject, from, to, headers), not an address. https://followthemoney.tech/explorer/schemata/Email/
  - Implication: Maltego-style pivotable "selector" nodes (an email address, a phone number, a username) need your own extension.
- **`UserAccount`** is matchable. Its properties are `owner`, `username`, `email`, `phone`, `service` and `ipAddress`. https://followthemoney.tech/explorer/schemata/UserAccount/
- **Relationship types** (`Ownership`, `Membership`, `Directorship` and others) are entities with edge semantics. `Ownership` uses `owner` → `asset`. Every one inherits `Interval` properties: `startDate`, `endDate`, `date`, `recordId`, `sourceUrl`, `proof` (a Document), `publisher` and `retrievedAt`. https://followthemoney.tech/explorer/schemata/Ownership/
- **Statement model:** every property value is one row. https://followthemoney.tech/docs/statements/
  - Columns: `entity_id`, `canonical_id`, `prop`, `prop_type`, `schema`, `value`, `original_value`, `lang`, `dataset`, `origin`, `first_seen`, `last_seen`, `external`.
  - The ID is `sha1("{dataset}.{entity_id}.{prop}.{value}[@lang][.ext]")`. `first_seen` / `last_seen` and `canonical_id` are not part of the key. Source: `followthemoney/statement/statement.py`.
  - `external` marks suggestions that are waiting for human approval.
  - Merging works by giving two IDs the same `canonical_id`. Each statement keeps its own provenance.

### nomenklatura resolver (dedupe for FtM)
- MIT licence, last push 2026-11-24.
- Table `resolver` has the columns `id`, `target`, `source`, `judgement`, `score`, `user`, `created_at` and `deleted_at`. A unique index on (source, target) covers only rows `WHERE deleted_at IS NULL`.
- Judgements are `positive`, `negative`, `unsure` and `no_judgement`. Positive combined with negative gives negative.
- Undo is a **soft delete**. `explode()` dissolves a whole cluster.
- Canonical IDs are `NK-<shortuuid>`. A Wikidata QID outranks an NK- ID, which outranks a source ID.
- Source: https://raw.githubusercontent.com/opensanctions/nomenklatura/main/nomenklatura/resolver/resolver.py
- This is the best published pattern for **reversible merges**.

### STIX 2.1 (OASIS Standard, 2021-06-10)
- `confidence` must be 0–100. If it is absent, confidence is unspecified. https://docs.oasis-open.org/cti/stix/v2.1/os/stix-v2.1-os.html
- Observable IDs are UUIDv5 over "ID-contributing properties", serialised as canonical JSON (RFC 8785).
- The `Note` and `Opinion` objects are useful models for analyst annotations and stance. I only confirmed the opinion value "strongly-disagree"; the full five-point list is UNVERIFIED.
- `identity_class` values: individual, group, system, organization, class, unknown.
- Confidence mappings in the reference library (`stix2/confidence/scales.py`):
  - None/Low/Med/High → 0 / 15 / 50 / 85.
  - Admiralty credibility 1–5 → 90 / 70 / 50 / 30 / 10. Credibility 6 has no mapping.
  - The DNI likelihood scale → 5 / 15 / 30 / 50 / 70 / 85 / 95.

### Wikidata
- A claim is property + value + qualifiers. A statement is a claim plus references.
- Ranks are preferred, normal and deprecated. Deprecated means disputed or known to be wrong, but kept.
- "No value" and "unknown value" are first-class values.
- "A claim without references is not necessarily wrong, nor is a claim with references true."
- https://www.mediawiki.org/wiki/Wikibase/DataModel/Primer

### Admiralty / NATO code
- Source reliability runs from A (completely reliable) to F (cannot be judged).
- Information credibility runs from 1 (confirmed by other sources) to 6 (cannot be judged).
- "Each descriptor is considered in isolation." https://en.wikipedia.org/wiki/Admiralty_code

### OpenCTI
- Applies this split directly: **reliability** is set on authors or organisations, and **confidence** (0–100) is set on objects. https://docs.opencti.io/latest/usage/reliability-confidence/

### ICD 203
- Signed 2015-01-02, with technical amendments in 2022. It is now hosted at archive.dni.gov.
- Likelihood terms and ranges:

| Term | Range |
|---|---|
| almost no chance / remote | 1–5% |
| very unlikely | 5–20% |
| unlikely | 20–45% |
| roughly even chance | 45–55% |
| likely | 55–80% |
| very likely | 80–95% |
| almost certain | 95–99% |

- A product must **not combine a confidence level and a likelihood in the same sentence**.
- Products must separate underlying information from the analyst's judgements and must assess alternative hypotheses. https://archive.dni.gov/files/documents/ICD/ICD-203.pdf

### W3C PROV (Recommendations, 2013-04-30)
- Three core types: Entity, Activity, Agent. Key relations: `wasGeneratedBy`, `used`, `wasAttributedTo`, `wasAssociatedWith`, `wasDerivedFrom`. https://www.w3.org/TR/prov-primer/
- Mapping for this project:
  - capture or evidence = Entity
  - connector run or LLM tool call = Activity
  - user, model or connector = Agent

## 2. Identity resolution

### Fellegi-Sunter
- Per signal: `m` = P(agreement | same person) and `u` = P(agreement | different people). Match weight is log2(m/u).
- Total weight is the prior log-odds plus the sum of the signal weights. Match probability is 2^M / (1 + 2^M).
- Source: https://moj-analytical-services.github.io/splink/topic_guides/theory/fellegi_sunter.html. Splink v5.0.0 was released 18 Sep; the year was not shown and is UNVERIFIED (probably 2026).
- Weights in bits are a natural way to show evidence for and against a match in the UI.

### Cautions from the literature
- Goga et al. (KDD 2015): matching across whole real-world networks gives many false matches, and impersonation sets a hard limit. They report 19% recall at 95% precision. https://arxiv.org/pdf/1506.02289
- Perito et al. (PETS 2011): how much a username proves depends on its surprisal. Low-entropy usernames are reused by many different people. https://arxiv.org/abs/1101.5578

### Signal strength (my synthesis)

| Strength | Signal | Pitfall |
|---|---|---|
| **Strong** | Verified two-way link: Mastodon `rel="me"`, Bluesky `_atproto` DNS handle, or mutual bio links | One-way links can be forged |
| Strong | The same platform-native numeric ID or a shared unique URL (personal domain, Linktree) | — |
| Strong | The same email or phone number shown publicly on both profiles | Shared family or business contacts |
| **Medium** | Exact match on a rare, high-surprisal username | Common handles such as "john123" |
| Medium | Identical non-default avatar (perceptual hash, small Hamming distance) | Stock photos, default avatars, stolen photos used for impersonation |
| Medium | One-way bio link | — |
| **Weak** | Username similarity (Jaro-Winkler, Levenshtein) | Must be adjusted for how common the name is |
| Weak | Display-name similarity, location, shared followers | — |
| Weak | Writing style, time-zone activity patterns | Corroboration only; never decisive |
| **Against** | Contradicting birth year, country or language | — |
| Against | Simultaneous activity that conflicts | — |
| Against | An explicit "not affiliated" statement | — |

### Tiers and presentation (opinionated)
- **Verified:** at least one strong verified signal plus confirmation by the user.
- **Probable:** posterior ≥ 0.9 with no strong evidence against.
- **Possible:** posterior between 0.5 and 0.9, or weak signals only.
- **Rejected:** a negative judgement. It is kept and blocks the pair from being suggested again.
- The UI shows each signal with its direction, weight and citation.
- Maigret (MIT) can extract IDs and cross-links from profile pages via `socid_extractor`, which is a good source of strong signals. https://github.com/soxoj/maigret

## 3. Open-source tools: scope, merges, audit
- **Aleph / OpenAleph:**
  - OCCRP announced Aleph Pro on 2025-04-04; it is not open source. https://occrp.org/en/announcement/occrp-announces-a-new-chapter-for-its-investigative-data-platform-aleph-pro
  - DARC's fork, OpenAleph, is MIT-licensed and active (last push 2026-12-02).
  - The model is shared "datasets" plus "investigations" as workspaces. Cross-reference matches are confirmed or rejected, and "matches are suggestive, not definitive".
  - **Take:** a global knowledge base plus investigation workspaces.
- **OpenCTI** (7.261127.0, 2026-11-27; Community Edition is Apache-2.0, Enterprise Edition has its own licence):
  - Uses deterministic IDs and confidence-gated upserts. Users with lower confidence cannot overwrite higher-confidence data.
  - **Merges are irreversible**, limited to 4 entities, and drop the descriptions of the non-main entities. https://docs.opencti.io/latest/administration/merging/
  - **Avoid:** the irreversible merge design.
- **SpiderFoot** (v4.0, 2022-04-07; last push 2026-04-13; 425 open issues): effectively stagnant.
  - Its `tbl_scan_results` table (`hash`, `type`, `module`, `data`, `confidence`, `false_positive`, `source_event_hash`) is a simple chain of derivations worth copying for connector output.
- **Constellation** (Apache-2.0) is an open-source graph-analysis alternative to Maltego CE.

## Recommendation for this project

**Overall approach:** an FtM-style statement store, a nomenklatura-style resolver, Admiralty and STIX confidence fields, PROV-style activities, and an append-only audit log.

```sql
PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
CREATE TABLE entity(pk INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,   -- ULID | UUIDv5 for selectors
  schema TEXT NOT NULL,            -- FtM names + Selector types (EmailAddr, Phone, Handle)
  canonical_id TEXT NOT NULL,      -- cache derived from resolver
  caption TEXT, props_cache TEXT, created_at TEXT, deleted_at TEXT);
CREATE TABLE edge(entity_id TEXT PRIMARY KEY REFERENCES entity(id),    -- edge-schema entities
  source_id TEXT NOT NULL, target_id TEXT NOT NULL, start TEXT, "end" TEXT);
CREATE TABLE source(id TEXT PRIMARY KEY, kind TEXT, name TEXT, url TEXT,
  reliability TEXT CHECK(reliability IN('A','B','C','D','E','F')));
CREATE TABLE activity(id TEXT PRIMARY KEY, kind TEXT, agent TEXT,      -- user|model:x|connector:y
  params TEXT, approval_id TEXT, started_at TEXT, ended_at TEXT);
CREATE TABLE capture(id TEXT PRIMARY KEY, source_id TEXT REFERENCES source(id), url TEXT,
  final_url TEXT, collected_at TEXT NOT NULL, sha256 TEXT NOT NULL, mime TEXT, blob_path TEXT,
  activity_id TEXT REFERENCES activity(id), derived_from TEXT REFERENCES capture(id));
CREATE TABLE statement(pk INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entity(id),   -- original id; never rewritten on merge
  prop TEXT NOT NULL, value TEXT NOT NULL, value_norm TEXT, original_value TEXT, lang TEXT,
  qualifiers TEXT,                                 -- JSON, Wikidata-style
  status TEXT NOT NULL CHECK(status IN('fact','claim','inference','hypothesis')),
  rank TEXT NOT NULL DEFAULT 'normal' CHECK(rank IN('preferred','normal','deprecated')),
  credibility INTEGER CHECK(credibility BETWEEN 1 AND 6),
  confidence INTEGER CHECK(confidence BETWEEN 0 AND 100),
  valid_from TEXT, valid_to TEXT, first_seen TEXT, last_seen TEXT,
  investigation_id TEXT,                           -- NULL = global KB
  pending INTEGER NOT NULL DEFAULT 0,              -- FtM 'external': awaiting approval
  activity_id TEXT REFERENCES activity(id), retracted_at TEXT);
CREATE TABLE citation(id TEXT PRIMARY KEY, statement_id TEXT NOT NULL REFERENCES statement(id),
  capture_id TEXT NOT NULL REFERENCES capture(id),
  stance TEXT NOT NULL CHECK(stance IN('supports','contradicts','context')), locator TEXT, quote TEXT);
CREATE TABLE investigation_entity(investigation_id TEXT, entity_id TEXT, role TEXT,
  PRIMARY KEY(investigation_id, entity_id));
CREATE TABLE resolver(id INTEGER PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL,  -- a < b
  judgement TEXT CHECK(judgement IN('positive','negative','unsure','no_judgement')),
  tier TEXT CHECK(tier IN('verified','probable','possible')), score REAL,
  actor TEXT, created_at TEXT, deleted_at TEXT);
CREATE UNIQUE INDEX resolver_live ON resolver(a,b) WHERE deleted_at IS NULL;
CREATE TABLE match_signal(resolver_id INTEGER REFERENCES resolver(id), signal TEXT,
  direction TEXT CHECK(direction IN('for','against')), weight_bits REAL, citation_id TEXT);
CREATE TABLE audit_log(id INTEGER PRIMARY KEY, ts TEXT, actor TEXT, activity_id TEXT,
  tbl TEXT, row_id TEXT, op TEXT, before TEXT, after TEXT);
CREATE VIRTUAL TABLE statement_fts USING fts5(value, content='statement', content_rowid='pk',
  tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE handle_fts USING fts5(value, tokenize='trigram');  -- substring search on usernames
```

**Key decisions:**
1. **Provenance lives on each statement, not on the entity.** The same value from two captures produces two citations. Count corroboration by distinct *independent* sources, following `capture.derived_from` so that mirrors and aggregators are not double-counted.
2. **Keep three axes separate:**
   - `source.reliability` (A–F)
   - `statement.credibility` (1–6)
   - `status` (fact / claim / inference / hypothesis)

   Store `confidence` 0–100 using the STIX mappings for sorting only. Reports render ICD 203 terms and never put confidence and likelihood in one sentence.
3. **Scope:** facts live in the global knowledge base. Hypotheses and inferences carry an `investigation_id` until the user promotes them. Add `hypothesis` and `hypothesis_statement(stance)` tables for analysis of competing hypotheses (ACH).
4. **Merges are never destructive.**
   - Rust runs union-find over live positive resolver rows, with negatives acting as vetoes, and rewrites only the cached `entity.canonical_id`.
   - Unmerge means setting `deleted_at` and recomputing.
   - Negative judgements persist and stop the pair being suggested again.
5. **Selectors are first-class nodes** (EmailAddr, Phone, Handle, Domain, URL). Their IDs are deterministic UUIDv5 over normalised values, for example `(platform, user_id)`, so they dedupe automatically without a merge. Persons never get deterministic IDs.
6. **LLM and agent output:**
   - It goes in as `pending=1` with status `claim` or `inference`, linked to an `activity` row that records the tool call and its approval.
   - Text captured from the web goes only into `capture` and `citation.quote`, never into instructions.
7. **The evidence vault is content-addressed** (`vault/ab/cd/<sha256>`).
   - `BEFORE UPDATE` triggers on `capture.sha256` and on `audit_log` call `RAISE(ABORT)`.
   - Generic `AFTER INSERT/UPDATE/DELETE` triggers write `json_object(...)` snapshots of the old and new row into `audit_log`.
8. **FTS5 sync:** use the external-content trigger pattern from the docs. Update and delete must issue the `'delete'` command with the *old* values. Use `'rebuild'` after bulk imports and drop the triggers during imports. https://www.sqlite.org/fts5.html
   - Use `secure-delete=1` if deleted text must be truly gone.
   - The latest SQLite is 3.54.1 (2026-10-16).

**Pitfalls:**
- **FTS rowids can change:** a table without an `INTEGER PRIMARY KEY` can have its rowids changed by VACUUM, which breaks FTS `content_rowid`. That is why `pk` is explicit above.
- **EAV pivots are slow:** keep `props_cache` and `caption` up to date in Rust after each write, so the canvas never has to pivot statements to render.
- **Normalisation:** store `value_norm` (NFKC, casefold, diacritics stripped) for matching, alongside the original value.
- **Dates:** store ISO-8601 UTC text. Keep `collected_at`, publish dates and validity periods distinct.
- **Avatar hashes:** maintain a blocklist of default-avatar hashes and down-weight stock photos.
- **Chained merges:** require a cluster coherence check before applying a transitive merge, so a chain A=B, B=C cannot silently merge A and C.
- **Libraries:** `image_hasher` 3.1.1 (2026-02-21, MIT or Apache-2.0) for perceptual hashes and `strsim` 0.11.1 (2024-04-02, MIT) for Jaro-Winkler.

**UNVERIFIED:**
- The STIX `user-account` ID-contributing properties. I believe they are `account_type`, `user_id` and `account_login`.
- The full list of STIX opinion values.
- The year of the Splink v5.0.0 release.
- The SQLite version that introduced the trigram tokenizer.