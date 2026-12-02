# Username-enumeration tools: integration research (checked 2026-12-02)

Unless a fact is marked otherwise, I checked it on 2026-12-02 against the GitHub REST API, raw repo files, or PyPI/npm metadata. Items I could not check are marked **UNVERIFIED**.

## 0. The main finding: WhatsMyName is archived

- WhatsMyName (WMN) was **archived on 2026-11-09**. The final commit is `abcb19d`, "Close the WhatsMyName project (#1112)". The repo description now reads "Final dataset of 691 websites… No longer maintained" ([repo](https://github.com/WebBreacher/WhatsMyName)).
- That commit deleted `scripts/` (the checker and validators), `.github/` (CI) and CONTRIBUTING.md. It kept `wmn-data.json` and `wmn-data-schema.json` at the same `main` URLs.
- The README warns that the data "will get less accurate over time. Treat results as leads to verify, not as facts."
- I found no maintained successor fork. Every fork pushed after 2026-11-09 is a zero-star clone. This was checked on GitHub only; a successor hosted elsewhere is **UNVERIFIED**.

## 1. Comparison

| Tool | Release / last commit | License | Runtime | Sites | Machine-readable output |
|---|---|---|---|---|---|
| **WhatsMyName** (data only) | No releases; final commit 2026-11-09; archived | CC BY-SA 4.0 | JSON file | 691 (1 marked `valid:false`) | n/a |
| **[Sherlock](https://github.com/sherlock-project/sherlock)** | v0.16.2 (2026-09-08); last commit 2026-11-01 | MIT | Python (PyPI `sherlock-project`, needs ≥3.9) | 481 in the manifest, minus a remote false-positive exclusion list | CSV, XLSX, TXT. **No JSON** |
| **[Maigret](https://github.com/soxoj/maigret)** | v0.6.7 (2026-11-21); last commit 2026-12-01 | MIT | Python ≥3.10 (aiohttp, curl_cffi) | 16,668 database entries (869 disabled, 13,084 built from forum-engine templates; README says "10,000+"). Default run checks the top 500 | `-J simple\|ndjson`, `-C` CSV, plus HTML, PDF, MD, XMind, graph, Neo4j |
| **[socid_extractor](https://github.com/soxoj/socid-extractor)** | v0.1.2 (2026-11-20) | MIT | Python ≥3.10 | "250+ schemes" (README) | `--json` |
| **[Blackbird](https://github.com/antoniaci/blackbird)** (moved from p1ngul1n0) | No releases; last commit 2026-11-03 | **CC BY-NC-SA 4.0** (`.github/LICENSE`) | Python | Live WMN data from `main`, plus 16 email checks | `--json`, `--csv`, `--pdf` |
| **[Social-Analyzer](https://github.com/qeeqbox/social-analyzer)** | PyPI 0.45 (2022-05-24), npm 1.0.0 (2021); last merge 2026-11-08 | **AGPL-3.0** | Node.js and Python | 999 | `--output json` |
| [Naminter](https://github.com/3xp0rt/naminter) (WMN client, for reference) | v1.0.9 (2026-08-13) | MIT | Python ≥3.11 | WMN data | `--json`, `--csv`, `--html`, `--pdf` |

Open issues plus PRs: Sherlock 454, Maigret 85, Social-Analyzer 27, Blackbird 16, socid_extractor 4.

## 2. WhatsMyName data format

**Upstream raw URLs**
- Data: `https://raw.githubusercontent.com/WebBreacher/WhatsMyName/main/wmn-data.json`. It is 250,787 bytes. The SHA-256 of my copy is `a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324`.
- Schema: `https://raw.githubusercontent.com/WebBreacher/WhatsMyName/main/wmn-data-schema.json`
- Fixed-version URL to pin: `https://raw.githubusercontent.com/WebBreacher/WhatsMyName/abcb19d6809f0e963e353819c571133b45b6a106/wmn-data.json`

**Top level** (`additionalProperties: false`): four required keys.
- `license`: a fixed 5-line array.
- `authors`
- `categories`
- `sites`

**Site object.** Required fields are marked "required".
- `name` (required)
- `uri_check` (required): an `http(s)://` URL. It must contain `{account}` unless the entry uses `post_body`.
- `uri_pretty`: the human-readable profile URL, used when `uri_check` is an API endpoint.
- `post_body`: if present, the check is a POST. It must contain `{account}` and requires `headers`.
- `headers`: an object of string values.
- `strip_bad_char`: each character in it is removed from the username separately.
- `e_code` (required): HTTP status (100–599) when the account exists.
- `e_string` (required): text present only when the account exists.
- `m_code` (required): HTTP status when the account does not exist.
- `m_string` (required): text present only when the account does not exist.
- `known` (required): usernames that existed when the entry was last verified. Use them for self-tests.
- `cat` (required): one of `archived, art, blog, business, coding, dating, finance, gaming, health, hobby, images, misc, music, news, political, search, shopping, social, tech, video, xx NSFW xx`.
- `valid`: always `false` when present, meaning the entry is broken and should be skipped.
- `protection`: any of `akamai, anubis, captcha, cloudflare, cloudfront, ddos-guard, multiple, other, user-agent, user-auth`.

**Detection algorithm (from the README)**
1. Remove the `strip_bad_char` characters from the username.
2. Replace `{account}` using plain string replacement. Do not use a template engine: many `post_body` values are JSON and would break.
3. Send a POST with `post_body` and `headers` if `post_body` exists; otherwise send a GET, still with any `headers`.
4. Classify:
   - **Found** only if the status equals `e_code` and the body contains `e_string`.
   - **Missing** only if the status equals `m_code` and the body contains `m_string`.
   - **Unknown** otherwise.

**What I found in the frozen file**
- 23 POST entries, 37 with headers, 229 with `uri_pretty`.
- 65 entries have `protection`: cloudflare 33, other 17, cloudfront 6, user-agent 4, ddos-guard 3, anubis 1, captcha 1.
- 39 entries are NSFW.
- 169 entries use the same code for found and missing, so only the strings decide.
- 31 entries have an empty `m_string`, so the status code alone decides "missing".
- **67 `m_code` values and 3 `e_code` values are 3xx, so a checker must not follow redirects.** Naminter defaults to `allow_redirects=False`. The archived checker followed redirects, which does not fit these entries.

**The "official" checker** was deleted. Its last version is at [`aa62074/scripts/checker`](https://github.com/WebBreacher/WhatsMyName/tree/aa62074cc6c7e5b6f6e196ee826c3e44822b4f67/scripts/checker).
- It was a tool for maintainers to validate the data, not for end users.
- It used `requests` with a random browser user-agent picked from a pool, and checked each site with a known username and a random one.
- If that looked blocked or wrong, it re-checked the site in headless Playwright.
- Its block detection is worth reusing:
  - page titles: "just a moment", "attention required", "access denied", "ddos-guard";
  - body markers: `cf-turnstile`, `g-recaptcha`, `datadome`, `perimeterx`, `incapsula incident id`;
  - the header `cf-mitigated: challenge`.
- **Do not reuse** the user-agent rotation or the browser fallback. Both are evasion.

**Attribution.** The data is CC BY-SA 4.0, "Copyright (C) 2015-2026 Micah Hoffman". If you distribute the data, or a modified version, you must:
- credit the author, linking the repo;
- link to the license;
- say what you changed;
- release any adapted data under CC BY-SA 4.0.

The README also says the tools it lists credit the project. I believe app code that only reads the file is not an "adaptation", but that is my interpretation and **UNVERIFIED** (not legal advice). Either way, keep the dataset and our own overrides in separate files.

## 3. Tool-by-tool notes

### Sherlock

**Command for another process**

`sherlock USER --csv --print-all --no-color --folderoutput DIR --json pinned.json [--site X] [--timeout N] [--nsfw]`

**Output**
- CSV columns: `username,name,url_main,url_user,exists,http_status,response_time_s`.
- `exists` is one of `Claimed`, `Available`, `Unknown`, `Illegal` or `WAF`.
- The CSV is always named `{username}.csv`.
- On screen it prints `[+] Site: URL` lines.

**Data loading**
- By default it downloads the live manifest from `data.sherlockproject.xyz` and the false-positive exclusion list from GitHub ([sites.py](https://github.com/sherlock-project/sherlock/blob/master/sherlock_project/sites.py)).
- **`--local` turns the exclusions off**, which gives more false positives. To pin the data and keep the exclusions, pass `--json <file>` instead.

**False positives:** v0.16.0 added automatic filtering of sites prone to false positives ([release notes](https://github.com/sherlock-project/sherlock/releases/tag/v0.16.0)).

**Network behaviour**
- It sends one fixed Firefox user-agent and runs up to 20 workers.
- `--proxy` is available.
- There are no Tor flags in v0.16.2.
- When a WAF blocks it, the result is `WAF`; it does not try to get around the block.
- This fits our rules.

### Maigret

**Command for another process.** Maigret's own help text for scripts and agents gives:

`maigret USER -J ndjson -fo ./out --no-color --no-progressbar`

**JSON output**
- The output file is `./out/report_USER_ndjson.json`, written only when the scan ends.
- It contains **only Claimed results**.
- Keys per result: `username, parsing_enabled, url_main, url_user, status{username,site_name,url,status,ids,tags,keywords,keyword_match_status}, http_status, is_similar, rank, site{…}, ids_usernames, ids_links`. The ndjson form adds `sitename`.
- Add `-C` to get every status as CSV, with columns `username,name,url_main,url_user,exists,http_status,error_reason`.

**Useful flags**
- Scope control: `--no-recursion`, `--no-extracting`.
- Data pinning: `--no-autoupdate`, `--db FILE`.
- Site selection: `--site`, `--tags`, `--top-sites`.
- Network: `--timeout` (default 30), `-n` (default 100 connections), `--retries`.
- Lookups: `--id-type`, `--parse URL`.
- False positives: `--print-errors` separates "blocked" from a real miss, and `[?]` results are only similar-name guesses.

**Conflicts with our no-evasion rule**
- Flags to never use: `--cloudflare-bypass` (a FlareSolverr-style gateway), `--tor-proxy`, `--i2p-proxy`. The README advertises proxies for "bypassing WAFs".
- **Default behaviour** also conflicts ([checking.py](https://github.com/soxoj/maigret/blob/main/maigret/checking.py)):
  - it picks a random user-agent for each request;
  - it impersonates Chrome's TLS fingerprint (curl_cffi) for the 114 sites tagged `tls_fingerprint`.
- Workaround: build a filtered database that drops sites whose `protection` includes any of `tls_fingerprint, cf_js_challenge, cf_firewall, js_challenge, aws_waf_js_challenge, ddos_guard_challenge, ip_reputation, custom_bot_protection, login`.
- The random user-agent stays; I found no CLI switch for it (**UNVERIFIED** for the library API).

### socid_extractor

**Commands and output**
- `socid_extractor --url URL --json` returns `[{"url":…,"info":{…}}]`. It also tries variations of the URL.
- `--file page.html --json` returns a flat dictionary.
- Fields follow its [FIELDS.md](https://github.com/soxoj/socid-extractor/blob/master/FIELDS.md): for example `username`, `fullname`, `created_at`, `is_verified`, `links`, and platform IDs such as GAIA ID, Facebook UID or Instagram pk.

**Avoid**
- `--cookies`, `--cookie-jar` and `--activation`: these are logged-in or token-based requests.
- `--ai-fallback`: it sends the page to OpenAI (`gpt-4o`).

**Best use:** use `--file` on pages we already captured. That way the Python process makes no network requests.

### Blackbird

**Command**

`python blackbird.py -u USER --json --no-nsfw --no-update`

**Output**
- The file is named `<user>_<date>_blackbird`.
- Each item is `{name,url,category,status,metadata}`, where `status` is `FOUND`, `NOT-FOUND` or `ERROR`.

**Problems**
- It picks a random user-agent from `useragents.txt`.
- It turns off TLS certificate checks (`verify=False` / `ssl=False`).
- The license is non-commercial.
- Where `--ai` sends data is **UNVERIFIED**.

**Skip it.**

### Social-Analyzer

**Command and output**
- `--username X --output json --filter good --profiles detected` returns `{"detected":[{link,rate,status,title,text,language,country,rank,type,method,found,good}],"unknown":[…],"failed":[…]}`.
- Flags are from [app.py](https://github.com/qeeqbox/social-analyzer/blob/main/app.py); the exact launch command is **UNVERIFIED**.

**Problems**
- `--mode special` drives Facebook account-recovery and Google sign-up/sign-in pages in a headless browser. That breaks our rules.
- The published packages are stale (latest PyPI release 2022).
- The license is AGPL-3.0.

**Skip it.**

### Naminter

- Its result categories are worth copying: `EXISTS, PARTIAL_EXISTS, PARTIAL_MISSING, CONFLICTING, MISSING, UNKNOWN, ERROR, NOT_VALID`.
- By default it impersonates Chrome (`--impersonate chrome`).
- `--akamai` and `--extra-fp` fake browser fingerprints. That is evasion.

## Recommendation for this project

1. **Yes: build a native WMN checker in Rust as the first integration.**
   - The data is one 250 KB declarative file, and the algorithm is small.
   - The dataset is frozen, so it will not change under us.
   - Rust gives us control over redirects, the user-agent, rate limits and evidence capture, with no Python needed at first run.
   - Do the HTTP calls in Rust (reqwest + rustls), not in the TypeScript webview, where CORS gets in the way. Expose it as a Tauri command and as an agent tool.

2. **Engine rules**
   - **Data loading:**
     - Ship a copy pinned at commit `abcb19d`, check its SHA-256 on load, and validate it with the `jsonschema` crate.
     - Keep the `license` and `authors` arrays exactly as they are.
     - Show WMN attribution in the About screen and in every report that uses WMN results.
   - **Requests:**
     - Use `redirect::Policy::none()` and record the `Location` header.
     - Send one fixed, honest user-agent, such as `Mozilla/5.0 (compatible; <App>/x.y)`.
     - No user-agent rotation, no TLS impersonation, no headless fallback.
     - Accept that the four sites flagged `user-agent` will often come back as unknown.
   - **Rate limits:**
     - Run 8–16 requests at a time overall, one per host, with a 15–20 s timeout and a 2 MB body cap.
     - Treat 429/503 responses or challenge markers as `blocked` or `rate_limited`. Honour `Retry-After` at most once, and never switch IP.
     - Allow one fixed egress proxy set by the user, for operational security only, never rotated.
   - **Results:**
     - Categories: `found / not_found / conflicting / partial / blocked / rate_limited / error / skipped`. Skip `valid:false` entries, and include NSFW sites only when the user opts in.
     - Handle empty `m_string` entries carefully.
   - **Provenance:** store each `found` as a **claim** that the account exists at `uri_pretty`, never as an identity match. Record:
     - the site entry and dataset SHA;
     - `collected_at` and the HTTP status;
     - the response body's SHA-256, with the body itself stored in the evidence vault.
   - **Health check:**
     - Port the known-username plus random-username test as a "Verify dataset" job.
     - Base confidence on each site's measured reliability.
     - Keep fixes and new sites in a separate CC BY-SA `wmn-overrides.json`, because nobody upstream maintains the data any more.

3. **Phase 2 (native):** import Sherlock's `data.json` into the same engine. It is MIT, has 481 sites and uses three error types: `status_code`, `message`, `response_url`. Deduplicate by domain.

4. **Optional Python helper**, using a uv-managed virtual environment with pinned versions:
   - **socid_extractor==0.1.2 (highest priority).** Use `--file` mode on pages we captured. Its IDs and links give evidence for or against identity matches.
   - **maigret==0.6.7.** Use it with the filtered `--db`, plus `--no-autoupdate --no-recursion --print-errors -J ndjson -C`.
   - **Sherlock: optional.** It adds little once its manifest is imported natively.
   - **Skip:** Blackbird, Social-Analyzer and Naminter.

5. **Calling external tools**
   - Run them through the Tauri shell plugin or as a sidecar, passing an argument array, never a shell string.
   - Close stdin, set a timeout and kill on expiry, and give each run its own temp directory.
   - Parse the output files, not stdout.
   - Treat every title, bio and text field as untrusted (prompt-injection risk) before an LLM agent sees it.
   - Require approval for agent-started scans: one scan sends about 690 requests that reveal the target username to third parties.