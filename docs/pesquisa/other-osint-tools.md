# OSINT Tool Integration Research (checked 2026-12-02)

Method: I took commit and release dates from the GitHub API (`gh api`), versions from PyPI, crates.io and npm, and read READMEs directly. "Last code commit" leaves out README-only edits.

## 1. Core tools

### SpiderFoot ([smicallef/spiderfoot](https://github.com/smicallef/spiderfoot))
- **Maintenance: abandoned upstream.** The last release is v4.0 (2022-04-07) and the last commit is 2023-11-05. There are 376 open issues, and the newest ones (Nov 2026) are spam. Open Hub shows 0 commits from Sep 2024 to Sep 2025 ([openhub](https://openhub.net/p/spiderfoot)).
- **Forks:** [poppopjmp/spiderfoot](https://github.com/poppopjmp/spiderfoot) is at v6.1.0 (2026-06-02, MIT). [spiderfoot-ng](https://pypi.org/project/spiderfoot-ng/) is at 4.4.10 (2026-06-03). I have not assessed the quality of either.
- **License:** MIT. Python 3.7+. It ships about 230 module files.
- **Dependency pins are from 2022** (`lxml<5`, `cryptography<4`, `pyOpenSSL<22`). These will probably fail to install on Python 3.12+ (UNVERIFIED, I did not test an install).
- **Interfaces:**
  - CLI: `sf.py -s TARGET -u passive|footprint|investigate|all -m mods -t types -o json -q`, plus `-x` strict mode.
  - The CherryPy web UI has about 21 JSON endpoints that `sfcli.py` uses, such as `/startscan`, `/scanstatus`, `/scaneventresults` and `/scanexportjsonmulti`. They are undocumented. The "fully RESTful API" belongs to the commercial HX product only.
- **Weight:** heavy. It is a full framework with its own SQLite store and event model that overlaps with ours.
- **Risk:** medium. Some modules are active, such as port scanning and spidering.

### theHarvester ([laramies/theHarvester](https://github.com/laramies/theHarvester))
- **Maintenance: active.** 4.11.1 (2026-06-03), last commit 2026-11-21, 4 open issues.
- **License:** GPL-2.0-only. Needs Python 3.14 through `uv`.
- **Sources:** the README lists 62 passive sources.
  - 23 need no key: crtsh, certspotter, commoncrawl, waybackarchive, urlscan, otx, rapiddns, hudsonrock, and others.
  - 3 take an optional key: hackertarget, mojeek, windvane.
  - 36 need a key: censys, shodan-type sources, hunter, intelx, dehashed, securityTrails, virustotal, github-code, tomba, rocketreach, and others. Keys go in `api-keys.yaml`.
- **Output:** `-f NAME` writes NAME.json, NAME.xml and NAME.jsonl. JSONL is the primary format. Results also go to a local SQLite DB.
- **REST API:** under `/api/v1`, authenticated with an `X-API-Key` header, with Swagger docs.
- **Scope:** domain and organisation recon (emails, hosts, subdomains). It is not person-centric.
- **Risk:** low when passive. These flags send traffic straight to the target and must stay disabled: `-c` (DNS brute force), screenshots, `-a` (API path scan), and vhost tests.

### Holehe ([megadose/holehe](https://github.com/megadose/holehe))
- **Maintenance: stale.** The last PyPI release is 1.61 (2022-07-21) and the last commit is 2024-09-10. There are 73 open issues and 49 PRs. Many of the 121 modules are probably broken (UNVERIFIED).
- **License:** GPL-3.0. Depends on httpx and trio.
- **How it works:** each module calls a live account flow on the third-party site and reads the reply. The README labels the method per module: register, login or password recovery. The tagline is "Retrieves information using the forgotten password function." Some modules also return masked recovery phone numbers or emails.
- **"Does not alert the target":** this rests only on the maintainer's 2020 assurance in [issue #12](https://github.com/megadose/holehe/issues/12). Nobody has verified it independently.
- **Flags:** `--only-used`, `-NP/--no-password-recovery`, `-C` (CSV), `-T` (timeout).
- **Output:** there is no JSON output. The Python API returns dicts with `exists`, `rateLimit`, `emailrecovery` and `phoneNumber`.
- **Ethics: HIGH risk.** This is account enumeration against auth endpoints, which most services ban in their ToS. It can trip lockouts or fraud systems on the target's account. Hammering these endpoints sits close to rate-limit evasion, and our constraints forbid that.
- **Maintained alternative:** [kaifcodec/user-scanner](https://github.com/kaifcodec/user-scanner). MIT, v1.5.2 (2026-09-17), commits up to 2026-11-25. It covers about 210 email sites and 2,510 username sites, exports JSON/CSV/PDF and supports MCP. It belongs to the same ethical class. I did not verify how it detects registrations.

### ExifTool ([exiftool.org](https://exiftool.org/))
- **Maintenance:** 13.64 (2026-11-16). Releases are frequent and the [GitHub mirror](https://github.com/exiftool/exiftool) is current.
- **License:** "same terms as Perl itself" (Artistic or GPL). Running it as a separate process is fine.
- **Windows:** `exiftool-13.64_64.zip` contains `exiftool(-k).exe` plus an `exiftool_files/` folder with Perl bundled. The folder must travel with the exe. Rename the exe to `exiftool.exe` for CLI use.
- **Invocation:** `-json -G1 -a -s -n -struct -ee`. For batch use, keep one process alive with `-stay_open True -@ -`.
- **Metadata that matters for OSINT evidence:**
  - Location: `Composite:GPSPosition`, `GPSDateTime`, GPS altitude.
  - Time: `DateTimeOriginal`, `CreateDate`, `ModifyDate`, `OffsetTime*`, QuickTime `CreateDate` (UTC).
  - Device: `Make`, `Model`, `SerialNumber`, `BodySerialNumber`, `LensSerialNumber`.
  - Authorship: `Software`, `Artist`, `Copyright`, `XPAuthor`, IPTC `By-line` and `City`.
  - Edit history: XMP `DocumentID`, `OriginalDocumentID`, `History`.
  - Embedded `ThumbnailImage` or `PreviewImage`. If it differs from the main image, that shows an edit.
  - Documents: PDF `Author`, `Creator`, `Producer`; Office `LastModifiedBy`, `Company`, `Template`.
  - Most social platforms strip EXIF on upload, so original files are where the value is.
- **Risk:** low.

## 2. Web preservation (open-source alternatives to Hunchly)

| Tool | Version / date | License | Runtime | Output | Notes |
|---|---|---|---|---|---|
| [SingleFile CLI](https://github.com/gildas-lormeau/single-file-cli) | v2.31.0, 2026-12-02 | AGPL-3.0 | Standalone `single-file.exe` (Deno-compiled). Needs Chrome/Chromium installed or `--browser-executable-path` | One self-contained HTML file | `--manifest` records what was observed. `--add-proof` writes an OpenTimestamps `.ots` and sends only a salted SHA-256. Also `--dump-content`, crawl options. **Best fit for a readable capture.** |
| [Monolith](https://github.com/Y2Z/monolith) | v2.12.0, 2026-11-02 | 0BSD per the LICENSE file (crates.io metadata says CC0-1.0); permissive either way | Rust. `monolith-cli.exe`, also a crate | HTML, or **WARC with `-F WARC`** | No JS unless you use `-B` (browser render). Can take HTML from our own Playwright on stdin. Can be embedded in-process. |
| [ArchiveBox](https://github.com/ArchiveBox/ArchiveBox) | v0.9.77, 2026-10-27 | MIT | Python ≥3.13, Django, Docker-first. Windows only unofficially (Docker/WSL2) | Many formats | Too heavy to embed. |
| [Browsertrix Crawler](https://github.com/webrecorder/browsertrix-crawler) | v1.15.4, 2026-11-11 | AGPL-3.0 | Docker container with Brave | WARC/WACZ | Highest fidelity. Use as an optional "deep capture" mode. |
| [pywb](https://github.com/webrecorder/pywb) | 2.11.1, 2026-11-14 | GPL-3.0 | Python | Recording proxy and replay | |
| [warcio](https://github.com/webrecorder/warcio) | 1.8.2, 2026-10-28 | Apache-2.0 | Python | Reads and writes WARC | Rust alternative: [`warc` crate](https://crates.io/crates/warc) 0.4.0 (MIT, 2024-11). [py-wacz](https://pypi.org/project/wacz/) 0.6.0 (2026-09) packages WACZ. |
| [ArchiveWeb.page](https://github.com/webrecorder/archiveweb.page) | v0.17.3, 2026-11-28 | AGPL-3.0 | Chrome extension or Electron `.exe` | Signed WACZ | Closest to Hunchly's "record as you browse". Manual only. |
| [Bellingcat auto-archiver](https://github.com/bellingcat/auto-archiver) | v1.4.0, 2026-11-27 | MIT | Python/Docker | Various | A reference pipeline design. Its modules include `hash_enricher`, `timestamping_enricher` (RFC 3161), `opentimestamps_enricher`, `wacz_extractor_enricher`, `pdq_hash_enricher` and `ssl_enricher`. Exclude `antibot_extractor_enricher` and the login-based extractors (telethon, instagram_tbot). |

The [WACZ signing spec](https://specs.webrecorder.net/wacz-auth/0.1.0/) is a working draft. It signs the hash of `datapackage.json` in one of two ways:
- an anonymous ECDSA key, or
- a domain TLS certificate plus an RFC 3161 timestamp.

## 3. Other tools

- **GHunt** ([mxrch/GHunt](https://github.com/mxrch/GHunt))
  - Maintenance: last commit 2026-04-10. PyPI 2.3.4 (2026-03-16); the last GitHub release is v2.2.0 (2024-06).
  - License AGPL-3.0, Python ≥3.10, `--json <file>`.
  - **Needs the cookies of a logged-in Google account** and calls internal Google APIs. That is a ToS problem and a HIGH risk. It does not bypass the target's authentication.
- **Recon-ng** ([lanmaster53/recon-ng](https://github.com/lanmaster53/recon-ng))
  - GPL-3.0, v5.1.2. The last code commit is 2024-11-01; there was only a README edit in 2026.
  - It is a framework that overlaps with ours. Skip.
- **Photon** ([s0md3v/Photon](https://github.com/s0md3v/Photon))
  - GPL-3.0, v1.3.0 (2019). There have been no code commits since 2019, only sponsor edits to the README.
  - Abandoned. Skip.
- **Public media metadata:**
  - [yt-dlp](https://github.com/yt-dlp/yt-dlp): Unlicense, 2026.11.23. Use `--dump-json --skip-download`. Low risk.
  - [gallery-dl](https://github.com/mikf/gallery-dl): GPL-2.0, v1.32.21 (2026-11-21). Use `-j`.
  - [Instaloader](https://github.com/instaloader/instaloader): MIT, v4.16.1 (2026-11-29). Use anonymous mode only; Instagram rate-limits it heavily.
  - [snscrape](https://github.com/JustAnotherArchivist/snscrape): last commit 2023-06. Dead.
- **Perceptual hashing:**
  - Rust [`image_hasher`](https://github.com/qarmin/img_hash): 3.1.1 (2026-02-21), MIT or Apache-2.0, about 628k recent downloads. Supports aHash, dHash, DCT/pHash and **Blockhash**. Downside: the maintainer is asking for co-maintainers.
  - Python [imagehash](https://github.com/JohannesBuchner/imagehash): 4.3.2 (2025-02), BSD-2. Active.
  - JS [imghash](https://www.npmjs.com/package/imghash): 2.0.0 (2026-11), MIT. It wraps `blockhash-core`, which dates from 2019.
  - PDQ (Meta; Bellingcat uses it): the Rust [`pdqhash`](https://crates.io/crates/pdqhash) crate is stale (0.1.1, 2022). Quality UNVERIFIED.

## 4. GPL/AGPL when invoked as a separate process

The FSF says that pipes, sockets and command-line arguments are "communication mechanisms normally used between two separate programs". A tool driven that way is mere aggregation, not a combined work ([GPL FAQ #MereAggregation](https://www.gnu.org/licenses/gpl-faq.html#MereAggregation)). The FAQ page rate-limited my requests, so the wording is from known FAQ text; re-check it.

- **Private use:** the GPL places no obligations on private use at all. AGPL §13 applies only when you modify the software *and* let users interact with it over a network. A local desktop app does neither.
- **If the app is ever distributed:**
  - Bundled GPL/AGPL binaries need their license text and a source offer. Our own code keeps its own license.
  - Avoid **importing** GPL Python packages (holehe, gallery-dl) into a non-GPL helper process. Run each one in its own subprocess instead.
  - Avoid embedding AGPL JS (ReplayWeb.page/wabac.js) inside our own React bundle.

## Recommendation for this project

**Adapter contract (Rust core):**
- Each adapter declares `{id, tool_version, license, risk: low|med|high, passive|active, network_hosts, requires_keys, rate_limit, timeout}`.
- Run tools only as `tokio::process` children with an argument allowlist. Do not use shell strings.
- Store raw stdout/stderr in the evidence vault with SHA-256, exact argv, tool version and `collected_at`.
- Parse output into normalised observations with status `claim` and a per-adapter base confidence.
- All tool output is untrusted data. Bios, page titles and HTML go to LLM agents only as quoted data, never as instructions.
- High-risk adapters need explicit per-run approval and are off by default.

**Integration order after the username-checker MVP:**
1. **ExifTool**
   - Ship it as a Tauri sidecar, with `exiftool_files/` placed as a resource next to the exe. Whether the sidecar's target-triple renaming keeps the folder lookup working is UNVERIFIED; test it first.
   - Keep one `-stay_open` process running with `-json -G1 -a -s -n -struct -ee`.
   - Hash files before and after reading, and never pass write flags.
   - Effort: about 1 day. Risk: low.
2. **Web capture** for the evidence vault. Build our own pipeline, Hunchly-style:
   - Playwright screenshot and PDF.
   - **SingleFile CLI** (`--manifest --add-proof`, pointed at Playwright's Chromium) for readable HTML.
   - **Monolith `-F WARC`**, or `warcio` in the Python helper, for a WARC.
   - SHA-256 of every artifact, plus an optional RFC 3161 timestamp.
   - Effort: 3–5 days. Risk: low.
3. **Perceptual hashing in-process with `image_hasher`** for avatar matching. This feeds the MVP's identity resolution directly.
   - Store dHash and pHash (64-bit) and Blockhash (256-bit), plus SHA-256.
   - Keep a blocklist cluster of default and placeholder avatars.
   - A hash match counts as evidence *for* a link and is never enough on its own. Hamming thresholds need calibration, as a rough start ≤8/64 strong and 9–14 weak (UNVERIFIED heuristic).
   - Effort: 2 days.
4. **theHarvester**
   - Run it as a local REST service, or call the CLI with `-f` and parse the JSONL.
   - Allowlist passive sources only and block `-c`, `-a`, screenshots and vhost tests.
   - Keys come from the OS keychain, written to a temporary `api-keys.yaml`.
   - Effort: 2 days. Risk: low.
5. **Public media metadata:** yt-dlp `--dump-json --skip-download`, then gallery-dl `-j`. Never pass cookies or log in.
6. **Email registration checks** (Holehe, or user-scanner since it is maintained). Opt-in, approval-gated, risk HIGH.
   - Default to `-NP` (no password-recovery modules).
   - Rate-limit each service and stop on any 429.
   - Results are a `claim` with confidence ≤0.6.
7. **Deep capture (optional):** Browsertrix Crawler when Docker is present, plus import of WACZ files made with ArchiveWeb.page, with their signatures verified.

**Do not integrate:**
- SpiderFoot upstream (dead). Revisit the poppopjmp fork later only as an optional external engine run with `-u passive -o json`.
- Recon-ng, Photon and snscrape.
- GHunt. If it is ever added, make it manual and opt-in behind a ToS warning.
- Any adapter that logs in, solves CAPTCHAs or uses "antibot" evasion.