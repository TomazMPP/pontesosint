//! Username checker over the final WhatsMyName dataset.
//!
//! Asks public profile pages and APIs whether a username exists. One honest
//! user agent, no redirects, no cookies, no retries around a refusal: a block
//! is a result. Entries that would break the collection rules are skipped and
//! say why. What a run asks for comes from its `tool_run` row, so the record
//! and the requests cannot disagree.
//!
//! A scan an agent run asked for also logs each request in `agent_egress`,
//! before it leaves, and stops when the run is cancelled. A scan a person
//! starts in Ferramentas logs nothing there: its record is the `tool_run`.

use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::StreamExt;
use futures_util::stream;
use reqwest::header::{
    ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue, LOCATION, RETRY_AFTER,
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, watch};
use tokio::time::{Instant, sleep, sleep_until};
use url::Url;

use crate::db::Db;
use crate::egress::{Cancel, Egress, Kind, Outgoing, Received, ToolCall};
use crate::error::{AppError, AppResult};
use crate::vault::{Vault, sha256_hex};

mod ids;

static DATASET: &[u8] = include_bytes!("../../resources/wmn/wmn-data.json");
static OVERRIDES: &[u8] = include_bytes!("../../resources/wmn/wmn-overrides.json");
pub const DATASET_SHA256: &str = "a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324";
pub const DATASET_COMMIT: &str = "abcb19d6809f0e963e353819c571133b45b6a106";
pub const DATASET_URL: &str = "https://github.com/WebBreacher/WhatsMyName";

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const USER_AGENT: &str = concat!("Mozilla/5.0 (compatible; PontesOSINT/", env!("CARGO_PKG_VERSION"), ")");

const NSFW: &str = "xx NSFW xx";
const ACCOUNT: &str = "{account}";
const MAX_USERNAME: usize = 64;
/// Requests in flight. Requests to the same host always run one after another.
const MAX_CONCURRENT: usize = 12;
const SAME_HOST_PAUSE: Duration = Duration::from_millis(500);
pub(super) const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const RUN_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Longest `Retry-After` we are willing to wait for, once.
const MAX_RETRY_WAIT: Duration = Duration::from_secs(10);
/// Applies to the decompressed body.
pub(super) const MAX_BODY: usize = 2 * 1024 * 1024;
/// Entry headers that may be sent. The user agent is always ours.
const ALLOWED_HEADERS: &[HeaderName] = &[ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE];

pub(super) const CHALLENGE_TITLES: &[&str] = &["just a moment", "attention required", "access denied", "ddos-guard"];
pub(super) const CHALLENGE_BODY: &[&str] = &["cf-turnstile", "g-recaptcha", "datadome", "perimeterx", "incapsula incident id"];

// ------------------------------------------------------------------ catalog

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Dataset {
    license: Vec<String>,
    authors: Vec<String>,
    categories: Vec<String>,
    sites: Vec<Site>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Site {
    name: String,
    uri_check: String,
    uri_pretty: Option<String>,
    e_code: u16,
    e_string: String,
    m_code: u16,
    m_string: String,
    /// Names known to exist. Only the live test uses them.
    #[cfg_attr(not(test), expect(dead_code))]
    known: Vec<String>,
    cat: String,
    valid: Option<bool>,
    strip_bad_char: Option<String>,
    post_body: Option<String>,
    headers: Option<BTreeMap<String, String>>,
    protection: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Overrides {
    #[serde(rename = "license")]
    _license: String,
    #[serde(rename = "about")]
    _about: String,
    disabled: Vec<DisabledGroup>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct DisabledGroup {
    reason: String,
    #[serde(rename = "why")]
    _why: String,
    sites: Vec<String>,
}

pub struct Catalog {
    data: Dataset,
    /// Site name to the reason it is never queried.
    disabled: HashMap<String, String>,
    overrides_sha: String,
}

/// The embedded dataset. Refuses to load anything but the pinned bytes.
pub fn catalog() -> AppResult<&'static Catalog> {
    static CATALOG: OnceLock<Result<Catalog, String>> = OnceLock::new();
    CATALOG
        .get_or_init(|| {
            if sha256_hex(DATASET) != DATASET_SHA256 {
                return Err("WhatsMyName dataset does not match its pinned hash".into());
            }
            let data: Dataset = serde_json::from_slice(DATASET).map_err(|e| e.to_string())?;
            let overrides: Overrides = serde_json::from_slice(OVERRIDES).map_err(|e| e.to_string())?;
            let disabled = overrides
                .disabled
                .into_iter()
                .flat_map(|g| g.sites.into_iter().map(move |s| (s, g.reason.clone())))
                .collect();
            Ok(Catalog { data, disabled, overrides_sha: sha256_hex(OVERRIDES) })
        })
        .as_ref()
        .map_err(|e| AppError::msg(e.clone()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInfo {
    pub name: String,
    /// Sites the checker may query, after the collection rules.
    pub sites: usize,
    pub nsfw: bool,
}

/// What the interface shows before a run: scope, rules and attribution.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub version: &'static str,
    pub user_agent: &'static str,
    pub dataset_sha: &'static str,
    pub dataset_commit: &'static str,
    pub dataset_url: &'static str,
    pub overrides_sha: String,
    pub license: Vec<String>,
    pub authors: Vec<String>,
    pub total_sites: usize,
    pub categories: Vec<CategoryInfo>,
    /// Sites never queried, by reason.
    pub disabled: BTreeMap<String, usize>,
}

pub fn info() -> AppResult<Info> {
    let c = catalog()?;
    let mut usable: BTreeMap<&str, usize> = BTreeMap::new();
    let mut disabled: BTreeMap<String, usize> = BTreeMap::new();
    for site in &c.data.sites {
        match policy(c, site) {
            Some(reason) => *disabled.entry(reason.to_string()).or_default() += 1,
            None => *usable.entry(site.cat.as_str()).or_default() += 1,
        }
    }
    let categories = c
        .data
        .categories
        .iter()
        .map(|name| CategoryInfo {
            sites: usable.get(name.as_str()).copied().unwrap_or(0),
            nsfw: name == NSFW,
            name: name.clone(),
        })
        .collect();
    Ok(Info {
        version: VERSION,
        user_agent: USER_AGENT,
        dataset_sha: DATASET_SHA256,
        dataset_commit: DATASET_COMMIT,
        dataset_url: DATASET_URL,
        overrides_sha: c.overrides_sha.clone(),
        license: c.data.license.clone(),
        authors: c.data.authors.clone(),
        total_sites: c.data.sites.len(),
        categories,
        disabled,
    })
}

// ------------------------------------------------------------------ planning

/// The `tool_run.input` of a scan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScanInput {
    pub username: String,
    /// `None` means every category (NSFW still needs its own opt-in).
    #[serde(default)]
    pub categories: Option<Vec<String>>,
    #[serde(default)]
    pub nsfw: bool,
    /// SHA-256 of the overrides the app read when it opened the run. Older
    /// runs have none; a different one is refused (`run_input`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overrides_sha: Option<String>,
}

/// The name is pasted into URLs and JSON bodies as text, so only characters
/// that mean nothing to either are accepted.
pub fn validate_username(name: &str) -> AppResult<()> {
    let ok_chars = name.chars().all(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | '@'));
    if name.chars().count() > MAX_USERNAME || !ok_chars || !name.chars().any(char::is_alphanumeric) {
        return Err(AppError::msg(
            "Nome de usuário inválido: use até 64 letras, números, ponto, hífen, sublinhado ou @.",
        ));
    }
    Ok(())
}

/// Why a site is never queried, whatever the username.
fn policy<'a>(c: &'a Catalog, site: &'a Site) -> Option<&'a str> {
    if site.valid == Some(false) {
        return Some("invalid_entry");
    }
    if let Some(reason) = c.disabled.get(&site.name) {
        return Some(reason);
    }
    if !site.uri_check.starts_with("https://") {
        return Some("no_tls");
    }
    if site.protection.iter().flatten().any(|p| p == "captcha") {
        return Some("captcha");
    }
    let reviewed = |h: &String| {
        h.eq_ignore_ascii_case("user-agent") || ALLOWED_HEADERS.iter().any(|a| a.as_str().eq_ignore_ascii_case(h))
    };
    if !site.headers.iter().flatten().all(|(h, _)| reviewed(h)) {
        return Some("header_not_reviewed");
    }
    None
}

#[derive(Debug)]
struct Planned {
    site: Site,
    /// The name as the request carries it, after the entry's stripped characters.
    account: String,
    url: Url,
    host: String,
    profile_url: String,
    headers: HeaderMap,
    body: Option<String>,
}

impl Planned {
    fn method(&self) -> &'static str {
        if self.body.is_some() { "POST" } else { "GET" }
    }
}

fn in_scope(site: &Site, input: &ScanInput) -> bool {
    (input.nsfw || site.cat != NSFW) && input.categories.as_ref().is_none_or(|cats| cats.contains(&site.cat))
}

/// Turns an entry into a request, or into the reason it cannot be made.
fn plan(c: &Catalog, site: &Site, username: &str) -> Result<Planned, String> {
    if let Some(reason) = policy(c, site) {
        return Err(reason.to_string());
    }
    let bad = site.strip_bad_char.as_deref().unwrap_or("");
    let name: String = username.chars().filter(|ch| !bad.contains(*ch)).collect();
    if !name.chars().any(char::is_alphanumeric) {
        return Err("invalid_for_site".into());
    }
    let invalid = |_| "invalid_for_site".to_string();

    let template_host = site.uri_check["https://".len()..].split('/').next().unwrap_or("");
    let label_ok = name.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
        && !name.starts_with('-')
        && !name.ends_with('-');
    if template_host.contains(ACCOUNT) && !label_ok {
        return Err("invalid_for_site".into());
    }

    let url = Url::parse(&site.uri_check.replace(ACCOUNT, &name)).map_err(|e| invalid(e.to_string()))?;
    let host = match url.host_str() {
        Some(h) if url.scheme() == "https" && url.username().is_empty() && url.password().is_none() => h.to_string(),
        _ => return Err("invalid_for_site".into()),
    };

    let mut headers = HeaderMap::new();
    for (k, v) in site.headers.iter().flatten() {
        let key = HeaderName::from_bytes(k.as_bytes()).map_err(|e| invalid(e.to_string()))?;
        if ALLOWED_HEADERS.contains(&key) {
            headers.insert(key, HeaderValue::from_str(v).map_err(|e| invalid(e.to_string()))?);
        }
    }
    let profile_url = site.uri_pretty.as_ref().unwrap_or(&site.uri_check).replace(ACCOUNT, &name);
    let body = site.post_body.as_ref().map(|b| b.replace(ACCOUNT, &name));
    Ok(Planned { site: site.clone(), account: name, url, host, profile_url, headers, body })
}

// ------------------------------------------------------------------ outcomes

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Found,
    NotFound,
    Conflicting,
    Partial,
    Blocked,
    RateLimited,
    Error,
    Skipped,
}

impl Outcome {
    /// Bodies worth keeping as evidence. The rest is only hashed.
    fn keeps_body(self) -> bool {
        matches!(self, Outcome::Found | Outcome::Conflicting | Outcome::Partial)
    }
}

pub(super) fn page_title(lower: &str) -> &str {
    let Some(start) = lower.find("<title") else { return "" };
    let Some(open) = lower[start..].find('>') else { return "" };
    let rest = &lower[start + open + 1..];
    &rest[..rest.find("</title").unwrap_or(0)]
}

/// Decides what a response means. Pure: no network, no state.
fn classify(site: &Site, status: u16, cf_challenge: bool, body: &str) -> (Outcome, Option<String>) {
    let lower = body.to_lowercase();
    if cf_challenge {
        return (Outcome::Blocked, Some("cf-mitigated".into()));
    }
    let title = page_title(&lower);
    if let Some(m) = CHALLENGE_TITLES.iter().find(|m| title.contains(*m)) {
        return (Outcome::Blocked, Some((*m).into()));
    }
    let marker = CHALLENGE_BODY.iter().find(|m| lower.contains(*m));
    if let Some(m) = marker
        && matches!(status, 401 | 403 | 429 | 503)
    {
        return (Outcome::Blocked, Some((*m).into()));
    }

    let exists_raw = status == site.e_code && body.contains(&site.e_string);
    let missing_raw = status == site.m_code && body.contains(&site.m_string);
    // With equal codes an empty text only means "the other text is absent".
    let same_code = site.e_code == site.m_code;
    let exists = exists_raw && !(same_code && site.e_string.is_empty() && missing_raw);
    let missing = missing_raw && !(same_code && site.m_string.is_empty() && exists_raw);
    match (exists, missing) {
        (true, true) => return (Outcome::Conflicting, None),
        (true, false) => return (Outcome::Found, None),
        (false, true) => return (Outcome::NotFound, None),
        (false, false) => {}
    }

    if let Some(m) = marker {
        return (Outcome::Blocked, Some((*m).into()));
    }
    if matches!(status, 401 | 403 | 451) && status != site.e_code && status != site.m_code {
        return (Outcome::Blocked, Some(format!("http_{status}")));
    }
    let half_exists = status == site.e_code || (!site.e_string.is_empty() && body.contains(&site.e_string));
    let half_missing = status == site.m_code || (!site.m_string.is_empty() && body.contains(&site.m_string));
    match (half_exists, half_missing) {
        (true, true) => (Outcome::Partial, Some("partial_both".into())),
        (true, false) => (Outcome::Partial, Some("partial_found".into())),
        (false, true) => (Outcome::Partial, Some("partial_missing".into())),
        (false, false) => (Outcome::Error, Some("unexpected_response".into())),
    }
}

/// One site of a run, as reported to the interface and recorded in the manifest.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Observation {
    pub site: String,
    pub category: String,
    /// Page a person would open.
    pub url: String,
    pub request_url: Option<String>,
    pub method: Option<&'static str>,
    pub outcome: Outcome,
    pub http_status: Option<u16>,
    /// Reason, block marker or failure class. Never raw response text.
    pub detail: Option<String>,
    /// `Location` of a redirect we did not follow. Untrusted text.
    pub location: Option<String>,
    pub body_sha256: Option<String>,
    pub body_size: Option<usize>,
    pub body_mime: Option<String>,
    /// True when the body is in the vault.
    pub body_stored: bool,
    /// The request went to an API, not to the profile page.
    pub is_api: bool,
    pub collected_at: Option<String>,
    pub elapsed_ms: Option<u64>,
    /// Id the site's own answer gives the profile it found, and its scheme.
    /// What the site said, not a fact.
    pub platform_id: Option<String>,
    pub id_scheme: Option<String>,
}

impl Observation {
    fn skipped(site: &Site, username: &str, reason: &str) -> Self {
        Self {
            site: site.name.clone(),
            category: site.cat.clone(),
            url: site.uri_pretty.as_ref().unwrap_or(&site.uri_check).replace(ACCOUNT, username),
            request_url: None,
            method: None,
            outcome: Outcome::Skipped,
            http_status: None,
            detail: Some(reason.into()),
            location: None,
            body_sha256: None,
            body_size: None,
            body_mime: None,
            body_stored: false,
            is_api: site.uri_pretty.is_some(),
            collected_at: None,
            elapsed_ms: None,
            platform_id: None,
            id_scheme: None,
        }
    }
}

// ------------------------------------------------------------------ requests

fn client() -> AppResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .referer(false)
        .no_proxy()
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(Duration::from_secs(10))
        .build()?)
}

struct Fetched {
    status: Option<u16>,
    outcome: Outcome,
    detail: Option<String>,
    location: Option<String>,
    mime: Option<String>,
    body: Vec<u8>,
}

impl Fetched {
    fn failure(status: Option<u16>, outcome: Outcome, detail: &str) -> Self {
        Self { status, outcome, detail: Some(detail.into()), location: None, mime: None, body: Vec::new() }
    }
}

/// Failure class only: the error text may carry the URL.
pub(crate) fn failure_class(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connect"
    } else if e.is_body() || e.is_decode() {
        "body"
    } else {
        "request"
    }
}

pub(crate) fn header_text(headers: &HeaderMap, name: HeaderName, max: usize) -> Option<String> {
    headers.get(name).map(|v| String::from_utf8_lossy(v.as_bytes()).chars().take(max).collect())
}

pub(super) fn decode(bytes: &[u8], content_type: Option<&str>) -> String {
    let encoding = content_type
        .and_then(|ct| ct.split(';').find_map(|p| p.trim().strip_prefix("charset=")))
        .and_then(|label| encoding_rs::Encoding::for_label(label.trim_matches('"').as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    encoding.decode(bytes).0.into_owned()
}

/// Reads the body, counting in `read` every byte that came, also past the limit.
async fn read_body(resp: reqwest::Response, read: &mut u64) -> Result<Vec<u8>, &'static str> {
    let mut body = Vec::new();
    let mut chunks = resp.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|e| failure_class(&e))?;
        *read += chunk.len() as u64;
        if body.len() + chunk.len() > MAX_BODY {
            return Err("body_too_large");
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// The agent run a scan logs its requests for.
#[derive(Clone, Copy)]
struct Logged<'a> {
    egress: &'a Egress<'a>,
    call: ToolCall<'a>,
}

impl<'a> Logged<'a> {
    fn record(self, p: &Planned) -> AppResult<Sent<'a>> {
        let egress_id = self.egress.record(&Outgoing {
            run_id: self.call.run_id,
            tool_call_id: Some(self.call.id),
            kind: Kind::Username,
            method: p.method(),
            url: &p.url,
            body: p.body.as_deref().unwrap_or_default().as_bytes(),
        })?;
        Ok(Sent { log: self, egress_id, got: Received::default() })
    }
}

/// A logged request. Its answer is written however the request ends: a request
/// the scan drops when it stops says it got no answer, instead of waiting for
/// one forever.
struct Sent<'a> {
    log: Logged<'a>,
    egress_id: String,
    got: Received,
}

impl Drop for Sent<'_> {
    fn drop(&mut self) {
        // The row already says the request left. Failing to add the answer
        // loses only its status and size: the observation keeps both.
        let _ = self.log.egress.answered(&self.egress_id, &self.got);
    }
}

enum Answer {
    Done(Fetched),
    /// 429, or 503 with `Retry-After`: the site asks to wait.
    Busy { status: u16, wait: Option<Duration> },
}

/// One request. `got` follows what came back, for the log.
async fn ask(client: &reqwest::Client, p: &Planned, got: &mut Received) -> Answer {
    let req = match &p.body {
        Some(b) => client.post(p.url.clone()).body(b.clone()),
        None => client.get(p.url.clone()),
    };
    let resp = match req.headers(p.headers.clone()).send().await {
        Ok(r) => r,
        Err(e) => return Answer::Done(Fetched::failure(None, Outcome::Error, failure_class(&e))),
    };
    let status = resp.status().as_u16();
    got.status = Some(status);
    let retry_after = header_text(resp.headers(), RETRY_AFTER, 40);
    if status == 429 || (status == 503 && retry_after.is_some()) {
        let wait = retry_after.and_then(|v| v.trim().parse().ok()).map(Duration::from_secs);
        return Answer::Busy { status, wait };
    }
    let location = header_text(resp.headers(), LOCATION, 2048);
    let content_type = header_text(resp.headers(), CONTENT_TYPE, 200);
    let cf_challenge = resp.headers().get("cf-mitigated").is_some_and(|v| v.as_bytes() == b"challenge");
    let body = match read_body(resp, &mut got.bytes).await {
        Ok(b) => b,
        Err(class) => {
            return Answer::Done(Fetched { location, ..Fetched::failure(Some(status), Outcome::Error, class) });
        }
    };
    let text = decode(&body, content_type.as_deref());
    let (outcome, detail) = classify(&p.site, status, cf_challenge, &text);
    let mime = content_type.map(|ct| ct.split(';').next().unwrap_or("").trim().to_lowercase());
    Answer::Done(Fetched { status: Some(status), outcome, detail, location, mime, body })
}

/// Asks a site, and once more when it asks to wait a little. For an agent run
/// each request, the second one too, is logged before it leaves; when the log
/// refuses it (the run or the call stopped), nothing is sent and the scan is
/// over for this site: `Err("cancelled")`.
async fn fetch(client: &reqwest::Client, p: &Planned, log: Option<Logged<'_>>) -> Result<Fetched, &'static str> {
    let mut waited = false;
    loop {
        let mut sent = match log {
            Some(l) => Some(l.record(p).map_err(|_| "cancelled")?),
            None => None,
        };
        let mut unlogged = Received::default();
        let answer = ask(client, p, sent.as_mut().map_or(&mut unlogged, |s| &mut s.got)).await;
        drop(sent);
        match answer {
            Answer::Done(f) => return Ok(f),
            Answer::Busy { wait: Some(w), .. } if !waited && w <= MAX_RETRY_WAIT => {
                waited = true;
                sleep(w).await;
            }
            Answer::Busy { status, .. } => {
                return Ok(Fetched::failure(Some(status), Outcome::RateLimited, &format!("http_{status}")));
            }
        }
    }
}

// ------------------------------------------------------------------ run

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Started { total: usize },
    Result { observation: Box<Observation> },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub manifest_sha256: String,
    pub manifest_size: u64,
    pub stats: BTreeMap<Outcome, usize>,
    pub started_at: String,
    pub finished_at: String,
    /// `cancelled`, `run_timeout` or nothing when every site was asked.
    pub stopped: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest<'a> {
    tool: &'static str,
    version: &'static str,
    run_id: &'a str,
    dataset_sha: &'static str,
    overrides_sha: &'a str,
    user_agent: &'static str,
    proxy: bool,
    input: &'a ScanInput,
    started_at: &'a str,
    finished_at: &'a str,
    stopped: Option<&'static str>,
    stats: &'a BTreeMap<Outcome, usize>,
    observations: &'a [Observation],
}

/// Reads what to do from the run's own record.
pub fn run_input(db: &Db, run_id: &str) -> AppResult<ScanInput> {
    let found = db.with_conn(|c| {
        let mut stmt = c.prepare("SELECT input FROM tool_run WHERE id = ?1 AND tool = 'wmn' AND status = 'running'")?;
        let mut rows = stmt.query([run_id])?;
        Ok(rows.next()?.map(|r| r.get::<_, String>(0)).transpose()?)
    })?;
    let raw = found.ok_or_else(|| AppError::msg("Esta execução não existe ou já terminou."))?;
    let input: ScanInput = serde_json::from_str(&raw)?;
    validate_username(&input.username)?;
    // The run would skip other sites than the ones its record promises.
    if let Some(sha) = &input.overrides_sha
        && *sha != catalog()?.overrides_sha
    {
        return Err(AppError::msg(
            "A lista de sites que a busca nunca consulta mudou desde que esta busca foi aberta. Abra uma nova busca.",
        ));
    }
    Ok(input)
}

struct Done {
    site: Site,
    planned: Planned,
    fetched: Result<(Fetched, u64), &'static str>,
}

/// The agent run that asked for a scan, read from the scan's own record: the
/// actor our code wrote in `tool_run.initiated_by`. `None` for a scan a person
/// started. The call must be the run's own `username_scan`.
pub fn agent_call(db: &Db, run_id: &str, tool_call_id: Option<&str>) -> AppResult<Option<(String, String)>> {
    let actor: Option<String> = db.with_conn(|c| {
        Ok(c.query_row("SELECT initiated_by FROM tool_run WHERE id = ?1 AND tool = 'wmn'", [run_id], |r| r.get(0))
            .optional()?)
    })?;
    let agent_run = actor.as_deref().and_then(|a| a.strip_prefix("agent:")).map(str::to_string);
    let (agent_run, call) = match (agent_run, tool_call_id) {
        (None, None) => return Ok(None),
        (None, Some(_)) => return Err(AppError::msg("Esta busca não foi aberta pelo agente.")),
        (Some(_), None) => {
            return Err(AppError::msg("A busca aberta pelo agente precisa da chamada que a pediu."));
        }
        (Some(run), Some(call)) => (run, call),
    };
    let asked: bool = db.with_conn(|c| {
        Ok(c.query_row(
            "SELECT EXISTS(SELECT 1 FROM agent_tool_call WHERE id = ?1 AND run_id = ?2 AND tool = 'username_scan')",
            [call, &agent_run],
            |r| r.get(0),
        )?)
    })?;
    if !asked {
        return Err(AppError::msg("A chamada não pediu esta busca."));
    }
    Ok(Some((agent_run, call.to_string())))
}

/// How a scan an agent run asked for logs and stops.
pub struct AgentLog<'a> {
    pub egress: &'a Egress<'a>,
    pub call: ToolCall<'a>,
    /// The cancellation of the agent run.
    pub cancel: Cancel,
}

async fn stop_signal(cancel: &mut watch::Receiver<bool>, agent: Option<&mut Cancel>, deadline: Instant) -> &'static str {
    let agent_stopped = async {
        match agent {
            Some(a) => {
                let _ = a.wait_for(|c| *c).await;
            }
            None => std::future::pending().await,
        }
    };
    tokio::select! {
        _ = cancel.wait_for(|c| *c) => "cancelled",
        _ = agent_stopped => "cancelled",
        _ = sleep_until(deadline) => "run_timeout",
    }
}

/// Runs the whole scan, storing bodies and reporting each site through `emit`.
/// With `log`, each request is logged for the agent run first.
pub async fn scan(
    db: &Db,
    vault: &Vault,
    run_id: &str,
    input: &ScanInput,
    cancel: watch::Receiver<bool>,
    log: Option<AgentLog<'_>>,
    emit: impl Fn(Event),
) -> AppResult<Summary> {
    let c = catalog()?;
    let client = client()?;
    let started_at = db.now()?;
    let deadline = Instant::now() + RUN_TIMEOUT;

    let mut observations = Vec::new();
    let mut hosts: BTreeMap<String, Vec<Planned>> = BTreeMap::new();
    for site in c.data.sites.iter().filter(|s| in_scope(s, input)) {
        match plan(c, site, &input.username) {
            Ok(p) => hosts.entry(p.host.clone()).or_default().push(p),
            Err(reason) => observations.push(Observation::skipped(site, &input.username, &reason)),
        }
    }
    let total = observations.len() + hosts.values().map(Vec::len).sum::<usize>();
    emit(Event::Started { total });
    for o in &observations {
        emit(Event::Result { observation: Box::new(o.clone()) });
    }

    let logged = log.as_ref().map(|l| Logged { egress: l.egress, call: l.call });
    let agent_cancel = log.as_ref().map(|l| &l.cancel);
    let (tx, mut rx) = mpsc::channel::<Done>(MAX_CONCURRENT);
    let producer = {
        let client = &client;
        async move {
            stream::iter(hosts.into_values())
                .for_each_concurrent(MAX_CONCURRENT, |group| {
                    let tx = tx.clone();
                    let mut cancel = cancel.clone();
                    let mut agent_cancel = agent_cancel.cloned();
                    async move {
                        for (i, planned) in group.into_iter().enumerate() {
                            let asked = async {
                                if i > 0 {
                                    sleep(SAME_HOST_PAUSE).await;
                                }
                                let begun = Instant::now();
                                let f = fetch(client, &planned, logged).await?;
                                Ok::<_, &'static str>((f, begun.elapsed().as_millis() as u64))
                            };
                            let fetched = tokio::select! {
                                biased;
                                why = stop_signal(&mut cancel, agent_cancel.as_mut(), deadline) => Err(why),
                                r = asked => r,
                            };
                            let site = planned.site.clone();
                            if tx.send(Done { site, planned, fetched }).await.is_err() {
                                return;
                            }
                        }
                    }
                })
                .await;
            AppResult::Ok(())
        }
    };

    let mut stopped = None;
    let consumer = async {
        while let Some(done) = rx.recv().await {
            let observation = match done.fetched {
                Ok((f, elapsed)) => record(db, vault, &done.planned, f, elapsed)?,
                Err(why) => {
                    stopped = Some(why);
                    Observation::skipped(&done.site, &input.username, why)
                }
            };
            emit(Event::Result { observation: Box::new(observation.clone()) });
            observations.push(observation);
        }
        AppResult::Ok(())
    };
    // A storage failure ends the run at once instead of collecting unrecorded answers.
    tokio::try_join!(producer, consumer)?;

    let mut stats: BTreeMap<Outcome, usize> = BTreeMap::new();
    for o in &observations {
        *stats.entry(o.outcome).or_default() += 1;
    }
    let finished_at = db.now()?;
    let manifest = serde_json::to_vec_pretty(&Manifest {
        tool: "wmn",
        version: VERSION,
        run_id,
        dataset_sha: DATASET_SHA256,
        overrides_sha: &c.overrides_sha,
        user_agent: USER_AGENT,
        proxy: false,
        input,
        started_at: &started_at,
        finished_at: &finished_at,
        stopped,
        stats: &stats,
        observations: &observations,
    })?;
    let blob = vault.put(&manifest)?;
    Ok(Summary { manifest_sha256: blob.sha256, manifest_size: blob.size, stats, started_at, finished_at, stopped })
}

fn record(db: &Db, vault: &Vault, p: &Planned, f: Fetched, elapsed: u64) -> AppResult<Observation> {
    let stored = f.outcome.keeps_body() && !f.body.is_empty();
    if stored {
        vault.put(&f.body)?;
    }
    let has_body = !f.body.is_empty();
    let id = (f.outcome == Outcome::Found)
        .then(|| ids::platform_id(&p.site.uri_check, &p.host, &p.account, &f.body))
        .flatten();
    let (platform_id, id_scheme) = id.unzip();
    Ok(Observation {
        site: p.site.name.clone(),
        category: p.site.cat.clone(),
        url: p.profile_url.clone(),
        request_url: Some(p.url.to_string()),
        method: Some(p.method()),
        outcome: f.outcome,
        http_status: f.status,
        detail: f.detail,
        location: f.location,
        body_sha256: has_body.then(|| sha256_hex(&f.body)),
        body_size: has_body.then_some(f.body.len()),
        body_mime: f.mime,
        body_stored: stored,
        is_api: p.site.uri_pretty.is_some(),
        collected_at: Some(db.now()?),
        elapsed_ms: Some(elapsed),
        platform_id,
        id_scheme,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::egress::Runs;
    use crate::testing::Home;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn site(json: serde_json::Value) -> Site {
        let mut base = serde_json::json!({
            "name": "Test", "uri_check": "https://example.com/u/{account}",
            "e_code": 200, "e_string": "Profile of", "m_code": 404, "m_string": "No such user",
            "known": ["a"], "cat": "social"
        });
        base.as_object_mut().unwrap().extend(json.as_object().unwrap().clone());
        serde_json::from_value(base).unwrap()
    }

    fn input(username: &str) -> ScanInput {
        ScanInput { username: username.into(), categories: None, nsfw: false, overrides_sha: None }
    }

    #[test]
    fn the_embedded_dataset_is_the_pinned_one() {
        let c = catalog().unwrap();
        assert_eq!(c.data.sites.len(), 691);
        assert_eq!(c.data.license.len(), 5);
        assert_eq!(c.data.authors.len(), 9);
        // Every override points at a real entry.
        for name in c.disabled.keys() {
            assert!(c.data.sites.iter().any(|s| &s.name == name), "{name} is not in the dataset");
        }
        assert!(c.data.sites.iter().all(|s| c.data.categories.contains(&s.cat)));
        // Nothing but the name can be taken from the template's host.
        for s in &c.data.sites {
            let host = s.uri_check.split("//").nth(1).unwrap().split('/').next().unwrap();
            assert!(!host.ends_with(ACCOUNT), "{} lets the name choose the host", s.name);
        }
    }

    #[test]
    fn policy_keeps_forbidden_entries_out() {
        let c = catalog().unwrap();
        let reason = |name: &str| policy(c, c.data.sites.iter().find(|s| s.name == name).unwrap());
        assert_eq!(reason("X"), Some("account_flow"));
        assert_eq!(reason("Disqus"), Some("third_party_key"));
        assert_eq!(reason("HudsonRock"), Some("breach_lookup"));
        assert_eq!(reason("VirusTotal"), Some("header_not_reviewed"));
        assert_eq!(reason("Showup.tv"), Some("header_not_reviewed"));
        assert_eq!(reason("igromania"), Some("captcha"));
        assert_eq!(reason("Twitter archived profile"), Some("no_tls"));
        assert_eq!(reason("7cup"), Some("invalid_entry"));
        assert_eq!(reason("Keybase"), None);
        let i = info().unwrap();
        assert_eq!(i.disabled.values().sum::<usize>() + i.categories.iter().map(|c| c.sites).sum::<usize>(), 691);
    }

    #[test]
    fn usernames_cannot_change_the_request() {
        for bad in ["", "..", "a/b", "a?b", "a#b", "a%2f", "a b", "a\"b", "a\\b", "a{b", "a&b", "a\nb", "@"] {
            assert!(validate_username(bad).is_err(), "{bad:?}");
        }
        assert!(validate_username(&"a".repeat(65)).is_err());
        for ok in ["ana.dev", "ana_dev", "ana-dev", "ção", "a@b"] {
            assert!(validate_username(ok).is_ok(), "{ok:?}");
        }
        let c = catalog().unwrap();
        let sub = site(serde_json::json!({ "uri_check": "https://{account}.example.com" }));
        assert_eq!(plan(c, &sub, "ana").unwrap().host, "ana.example.com");
        for bad in ["a@b", "a.b", "a_b", "-a"] {
            assert_eq!(plan(c, &sub, bad).unwrap_err(), "invalid_for_site");
        }
    }

    #[test]
    fn every_usable_entry_becomes_an_https_request() {
        let c = catalog().unwrap();
        for s in c.data.sites.iter().filter(|s| policy(c, s).is_none()) {
            let p = plan(c, s, "ana").unwrap_or_else(|e| panic!("{}: {e}", s.name));
            assert_eq!(p.url.scheme(), "https");
            assert!(!p.headers.contains_key("user-agent") && !p.headers.contains_key("cookie"));
            if let Some(b) = p.body.filter(|b| b.trim_start().starts_with('{')) {
                serde_json::from_str::<serde_json::Value>(&b).unwrap_or_else(|e| panic!("{}: {e}", s.name));
            }
        }
    }

    #[test]
    fn strips_the_characters_a_site_refuses() {
        let c = catalog().unwrap();
        let s = site(serde_json::json!({ "strip_bad_char": ".", "post_body": "{\"u\":\"{account}\"}" }));
        let p = plan(c, &s, "a.na").unwrap();
        assert_eq!(p.url.as_str(), "https://example.com/u/ana");
        assert_eq!(p.body.as_deref(), Some("{\"u\":\"ana\"}"));
    }

    #[test]
    fn scope_follows_categories_and_the_nsfw_opt_in() {
        let nsfw = site(serde_json::json!({ "cat": NSFW }));
        let social = site(serde_json::json!({}));
        assert!(in_scope(&social, &input("a")) && !in_scope(&nsfw, &input("a")));
        assert!(in_scope(&nsfw, &ScanInput { nsfw: true, ..input("a") }));
        let only_gaming = ScanInput { categories: Some(vec!["gaming".into()]), ..input("a") };
        assert!(!in_scope(&social, &only_gaming));
    }

    #[test]
    fn classifies_responses() {
        let s = site(serde_json::json!({}));
        let is = |status, body| classify(&s, status, false, body);
        assert_eq!(is(200, "Profile of ana").0, Outcome::Found);
        assert_eq!(is(404, "No such user").0, Outcome::NotFound);
        assert_eq!(is(200, "hello"), (Outcome::Partial, Some("partial_found".into())));
        assert_eq!(is(404, "hello"), (Outcome::Partial, Some("partial_missing".into())));
        assert_eq!(is(500, "hello"), (Outcome::Error, Some("unexpected_response".into())));
        assert_eq!(is(403, "hello"), (Outcome::Blocked, Some("http_403".into())));
        assert_eq!(is(403, "<div class=cf-turnstile>").0, Outcome::Blocked);
        assert_eq!(is(200, "<title>Just a moment...</title>").0, Outcome::Blocked);
        assert_eq!(classify(&s, 200, true, "Profile of ana").0, Outcome::Blocked);
        // A captcha widget on a page that clearly answers is not a block.
        assert_eq!(is(200, "Profile of ana <div class=g-recaptcha>").0, Outcome::Found);
    }

    #[test]
    fn equal_codes_are_decided_by_the_text() {
        let s = site(serde_json::json!({ "m_code": 200 }));
        assert_eq!(classify(&s, 200, false, "Profile of x. No such user").0, Outcome::Conflicting);
        assert_eq!(classify(&s, 200, false, "nothing"), (Outcome::Partial, Some("partial_both".into())));
        let empty = site(serde_json::json!({ "m_code": 200, "m_string": "" }));
        assert_eq!(classify(&empty, 200, false, "Profile of x").0, Outcome::Found);
        assert_eq!(classify(&empty, 200, false, "other").0, Outcome::NotFound);
    }

    #[test]
    fn a_challenge_page_is_never_not_found() {
        let s = site(serde_json::json!({ "m_code": 403, "m_string": "" }));
        assert_eq!(classify(&s, 403, false, "<title>Attention Required! | Cloudflare</title>").0, Outcome::Blocked);
        assert_eq!(classify(&s, 403, false, "gone").0, Outcome::NotFound);
    }

    /// Answers one canned response per connection and returns the raw requests.
    async fn serve(responses: Vec<String>) -> (Url, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/u/ana", listener.local_addr().unwrap())).unwrap();
        let task = tokio::spawn(async move {
            let mut seen = Vec::new();
            for r in responses {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0; 8192];
                let n = sock.read(&mut buf).await.unwrap();
                seen.push(String::from_utf8_lossy(&buf[..n]).into_owned());
                let _ = sock.write_all(r.as_bytes()).await;
                let _ = sock.shutdown().await;
            }
            seen
        });
        (url, task)
    }

    fn response(status: &str, headers: &str, body: &str) -> String {
        format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
    }

    fn planned(url: Url, s: Site) -> Planned {
        Planned {
            host: url.host_str().unwrap().into(),
            profile_url: url.to_string(),
            url,
            account: "ana".into(),
            site: s,
            headers: HeaderMap::new(),
            body: None,
        }
    }

    #[tokio::test]
    async fn identifies_itself_and_does_not_follow_redirects() {
        let (url, server) = serve(vec![response("302 Found", "Location: https://elsewhere.test/\r\n", "")]).await;
        let s = site(serde_json::json!({ "m_code": 302, "m_string": "" }));
        let f = fetch(&client().unwrap(), &planned(url, s), None).await.unwrap();
        assert_eq!((f.outcome, f.status), (Outcome::NotFound, Some(302)));
        assert_eq!(f.location.as_deref(), Some("https://elsewhere.test/"));
        let seen = server.await.unwrap();
        assert!(seen[0].to_lowercase().contains(&format!("user-agent: {USER_AGENT}").to_lowercase()));
        assert!(!seen[0].to_lowercase().contains("cookie"));
    }

    #[tokio::test]
    async fn waits_once_when_told_to_and_then_gives_up() {
        let busy = || response("429 Too Many Requests", "Retry-After: 0\r\n", "");
        let (url, server) = serve(vec![busy(), busy()]).await;
        let f = fetch(&client().unwrap(), &planned(url, site(serde_json::json!({}))), None).await.unwrap();
        assert_eq!(f.outcome, Outcome::RateLimited);
        assert_eq!(server.await.unwrap().len(), 2);

        let (url, server) = serve(vec![response("429 Too Many Requests", "Retry-After: 3600\r\n", "")]).await;
        let f = fetch(&client().unwrap(), &planned(url, site(serde_json::json!({}))), None).await.unwrap();
        assert_eq!(f.outcome, Outcome::RateLimited);
        assert_eq!(server.await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn refuses_oversized_bodies_and_reads_the_declared_charset() {
        let (url, _server) = serve(vec![response("200 OK", "", &"x".repeat(MAX_BODY + 1))]).await;
        let f = fetch(&client().unwrap(), &planned(url, site(serde_json::json!({}))), None).await.unwrap();
        assert_eq!((f.outcome, f.detail.as_deref()), (Outcome::Error, Some("body_too_large")));
        assert_eq!(decode(&[0xcf, 0xf0], Some("text/html; charset=windows-1251")), "Пр");
    }

    #[test]
    fn a_found_profile_keeps_the_id_its_answer_gives() {
        let home = Home::new();
        let url = Url::parse("https://api.github.com/users/ana").unwrap();
        let p = planned(url, site(serde_json::json!({ "uri_check": "https://api.github.com/users/{account}" })));
        let answer = |outcome| Fetched {
            status: Some(200),
            outcome,
            detail: None,
            location: None,
            mime: Some("application/json".into()),
            body: br#"{"login":"ana","id":583231}"#.to_vec(),
        };
        let o = record(&home.db, &home.vault, &p, answer(Outcome::Found), 5).unwrap();
        assert_eq!((o.platform_id.as_deref(), o.id_scheme.as_deref()), (Some("583231"), Some("id")));
        let json = serde_json::to_value(&o).unwrap();
        assert_eq!((&json["platformId"], &json["idScheme"]), (&serde_json::json!("583231"), &serde_json::json!("id")));

        // Only a profile the site said it found.
        let o = record(&home.db, &home.vault, &p, answer(Outcome::Partial), 5).unwrap();
        assert_eq!((o.platform_id, o.id_scheme), (None, None));
    }

    #[test]
    fn a_run_is_read_from_its_own_record() {
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        db.with_conn(|c| {
            c.execute_batch(
                "INSERT INTO tool_run(id, tool, input, status, created_at) VALUES
                   ('r1', 'wmn', '{\"username\":\"ana\",\"nsfw\":false}', 'running', '2026-12-02T00:00:00.000Z'),
                   ('r2', 'wmn', '{\"username\":\"ana\"}', 'completed', '2026-12-02T00:00:00.000Z'),
                   ('r3', 'wmn', '{\"username\":\"a/b\"}', 'running', '2026-12-02T00:00:00.000Z');",
            )?;
            Ok(())
        })
        .unwrap();
        assert_eq!(run_input(&db, "r1").unwrap().username, "ana");
        assert!(run_input(&db, "r2").is_err(), "finished runs do not start again");
        assert!(run_input(&db, "r3").is_err(), "a bad name never reaches the network");
        assert!(run_input(&db, "none").is_err());
    }

    #[test]
    fn a_run_opened_with_other_overrides_is_refused() {
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        let ours = &catalog().unwrap().overrides_sha;
        let other = "0".repeat(64);
        db.with_conn(|c| {
            c.execute(
                "INSERT INTO tool_run(id, tool, input, status, created_at) VALUES
                   ('same', 'wmn', json_object('username', 'ana', 'overridesSha', ?1), 'running', '2026-12-02T00:00:00.000Z'),
                   ('other', 'wmn', json_object('username', 'ana', 'overridesSha', ?2), 'running', '2026-12-02T00:00:00.000Z'),
                   ('none', 'wmn', '{\"username\":\"ana\"}', 'running', '2026-12-02T00:00:00.000Z')",
                [ours.as_str(), other.as_str()],
            )?;
            Ok(())
        })
        .unwrap();
        assert_eq!(run_input(&db, "same").unwrap().overrides_sha.as_deref(), Some(ours.as_str()));
        let refused = run_input(&db, "other").unwrap_err().to_string();
        assert!(refused.contains("Abra uma nova busca"), "{refused}");
        assert_eq!(run_input(&db, "none").unwrap().overrides_sha, None, "older runs carry no hash");
    }

    #[tokio::test]
    async fn a_cancelled_run_asks_nothing_and_still_leaves_a_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().to_path_buf()).unwrap();
        let db = Db::open_in_memory().unwrap();
        let (_tx, rx) = watch::channel(true);
        let only = ScanInput { categories: Some(vec!["political".into()]), ..input("ana") };
        let count = std::cell::Cell::new(0);
        let s = scan(&db, &vault, "r1", &only, rx, None, |e| {
            if matches!(e, Event::Result { .. }) {
                count.set(count.get() + 1);
            }
        })
        .await
        .unwrap();
        assert_eq!(s.stopped, Some("cancelled"));
        assert_eq!(s.stats.keys().copied().collect::<Vec<_>>(), vec![Outcome::Skipped]);
        assert_eq!(s.stats[&Outcome::Skipped], count.get());
        let manifest: serde_json::Value = serde_json::from_slice(&vault.read(&s.manifest_sha256).unwrap()).unwrap();
        assert_eq!(manifest["datasetSha"], DATASET_SHA256);
        assert_eq!(manifest["observations"].as_array().unwrap().len(), count.get());
    }

    /// Agent run `run` asked for scan `agent` through its call `scan`; scan
    /// `tools` was started by a person.
    fn agent_home() -> Home {
        let home = Home::new();
        home.sql(
            "INSERT INTO agent_tool_call(id, run_id, step, tool, permission, input, status, started_at) VALUES
               ('scan', 'run', 2, 'username_scan', 'network', '{}', 'running', '2026'),
               ('other-scan', 'other', 1, 'username_scan', 'network', '{}', 'running', '2026');
             INSERT INTO tool_run(id, tool, input, status, initiated_by, created_at) VALUES
               ('tools', 'wmn', '{\"username\":\"ana\"}', 'running', 'user', '2026'),
               ('agent', 'wmn', '{\"username\":\"ana\"}', 'running', 'agent:run', '2026');",
        );
        home
    }

    #[test]
    fn the_agent_run_of_a_scan_comes_from_its_record() {
        let home = agent_home();
        let db = &home.db;
        assert_eq!(agent_call(db, "tools", None).unwrap(), None, "a person's scan logs nothing");
        assert_eq!(agent_call(db, "agent", Some("scan")).unwrap(), Some(("run".into(), "scan".into())));
        let refused = |run, call| agent_call(db, run, call).unwrap_err().to_string();
        assert!(refused("tools", Some("scan")).contains("não foi aberta pelo agente"));
        assert!(refused("agent", None).contains("precisa da chamada"));
        // A call of another run, or of another tool, did not ask for this scan.
        for call in ["other-scan", "call", "none"] {
            assert!(refused("agent", Some(call)).contains("não pediu"), "{call}");
        }
    }

    #[tokio::test]
    async fn an_agent_scan_logs_every_request_before_it_leaves() {
        let home = agent_home();
        let egress = home.egress();
        let log = Logged { egress: &egress, call: ToolCall { run_id: "run", id: "scan" } };
        let busy = response("429 Too Many Requests", "Retry-After: 0\r\n", "");
        let (url, server) = serve(vec![busy, response("200 OK", "", "Profile of ana")]).await;
        let p = planned(url.clone(), site(serde_json::json!({})));
        let f = fetch(&client().unwrap(), &p, Some(log)).await.unwrap();
        assert_eq!(f.outcome, Outcome::Found);
        assert_eq!(server.await.unwrap().len(), 2);

        let rows = home.egress_rows();
        assert_eq!(rows.len(), 2, "the second request is logged too");
        for r in &rows {
            assert_eq!((r.kind.as_str(), r.method.as_str(), r.path.as_str()), ("username", "GET", "/u/ana"));
            assert_eq!(r.host, format!("127.0.0.1:{}", url.port().unwrap()));
            assert_eq!((r.body_sha256.as_str(), r.bytes_out), (sha256_hex(b"").as_str(), 0));
        }
        assert_eq!((rows[0].status, rows[0].bytes_in), (Some(429), Some(0)));
        assert_eq!((rows[1].status, rows[1].bytes_in), (Some(200), Some(14)));
        assert_eq!(home.count("SELECT count(*) FROM agent_egress WHERE run_id = 'run' AND tool_call_id = 'scan'"), 2);
        assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 1);

        let (url, _server) = serve(vec![response("200 OK", "", "Profile of ana")]).await;
        let body = "{\"u\":\"ana\"}";
        let p = Planned { body: Some(body.into()), ..planned(url, site(serde_json::json!({}))) };
        fetch(&client().unwrap(), &p, Some(log)).await.unwrap();
        let row = home.egress_rows().pop().unwrap();
        assert_eq!((row.method.as_str(), row.bytes_out), ("POST", 11));
        assert_eq!(home.vault.read(&row.body_sha256).unwrap(), body.as_bytes());
    }

    #[tokio::test]
    async fn a_request_the_log_refuses_never_leaves() {
        let home = agent_home();
        let egress = home.egress();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/u/ana", listener.local_addr().unwrap())).unwrap();
        let p = planned(url, site(serde_json::json!({})));
        home.sql("UPDATE agent_tool_call SET status = 'denied' WHERE id = 'scan'");
        // A call that is not running, and a call of another run.
        for id in ["scan", "other-scan"] {
            let log = Logged { egress: &egress, call: ToolCall { run_id: "run", id } };
            let refused = fetch(&client().unwrap(), &p, Some(log)).await;
            assert!(matches!(refused, Err("cancelled")), "{id}");
        }
        let connected = tokio::time::timeout(Duration::from_millis(200), listener.accept()).await;
        assert!(connected.is_err(), "nothing reached the site");
        assert_eq!(home.count("SELECT count(*) FROM agent_egress"), 0);
    }

    #[tokio::test]
    async fn a_request_the_scan_drops_is_logged_as_unanswered() {
        let home = agent_home();
        let egress = home.egress();
        let log = Logged { egress: &egress, call: ToolCall { run_id: "run", id: "scan" } };
        // The site takes the request and never answers.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/u/ana", listener.local_addr().unwrap())).unwrap();
        let site_side = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            sleep(Duration::from_secs(5)).await;
            drop(socket);
        });
        let p = planned(url, site(serde_json::json!({})));
        // A scan that stops drops the requests still in flight, like this.
        let dropped = tokio::time::timeout(Duration::from_millis(300), fetch(&client().unwrap(), &p, Some(log))).await;
        assert!(dropped.is_err(), "the site never answered");
        site_side.abort();

        let rows = home.egress_rows();
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].status, rows[0].bytes_in), (None, Some(0)), "the row says no answer came");
    }

    #[tokio::test]
    async fn the_agent_run_stops_its_scan() {
        let runs = Runs::default();
        let mut agent = runs.subscribe("run").unwrap();
        let (_tx, mut own) = watch::channel(false);
        runs.cancel("run").unwrap();
        let later = Instant::now() + Duration::from_secs(60);
        assert_eq!(stop_signal(&mut own, Some(&mut agent), later).await, "cancelled");
        assert_eq!(stop_signal(&mut own, None, Instant::now()).await, "run_timeout");
    }

    #[tokio::test]
    async fn a_cancelled_agent_run_ends_its_scan_without_asking() {
        let home = agent_home();
        let egress = home.egress();
        let cancel = home.runs.subscribe("run").unwrap();
        home.runs.cancel("run").unwrap();
        home.sql("UPDATE agent_run SET status = 'cancelled' WHERE id = 'run'");
        let (_tx, own) = watch::channel(false);
        let only = ScanInput { categories: Some(vec!["political".into()]), ..input("ana") };
        let log = AgentLog { egress: &egress, call: ToolCall { run_id: "run", id: "scan" }, cancel };
        let s = scan(&home.db, &home.vault, "agent", &only, own, Some(log), |_| {}).await.unwrap();
        assert_eq!(s.stopped, Some("cancelled"));
        assert_eq!(s.stats.keys().copied().collect::<Vec<_>>(), vec![Outcome::Skipped]);
        assert_eq!(home.count("SELECT count(*) FROM agent_egress"), 0);
    }

    /// Asks a few real sites about the dataset's own test names, over TLS.
    /// Run by hand: `cargo test live -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "uses the network"]
    async fn live_sites_answer() {
        let c = catalog().unwrap();
        let client = client().unwrap();
        for name in ["GitHub (User)", "GitLab", "Keybase", "Hacker News"] {
            let Some(s) = c.data.sites.iter().find(|s| s.name == name) else { continue };
            let Ok(p) = plan(c, s, &s.known[0]) else { continue };
            let f = fetch(&client, &p, None).await.unwrap();
            println!("{name}: {:?} {:?} {:?}", f.outcome, f.status, f.detail);
            assert_ne!(f.outcome, Outcome::Error, "{name}: {:?}", f.detail);
        }
    }
}
