//! Reads a public page for the agent: the raw body goes to the vault, only text
//! and metadata come back. Markup never leaves Rust.

use reqwest::header::{ACCEPT, HeaderValue, LOCATION};
use reqwest::{Method, Request};
use serde::Serialize;
use url::Url;

use super::html;
use super::net::{self, AddressRule, Exchange, Outcome, Reply};
use super::wmn::{decode, header_text};
use crate::egress::{Cancel, Egress, Kind, ToolCall};
use crate::error::{AppError, AppResult};

const MAX_REDIRECTS: usize = 5;
const MAX_URL: usize = 2048;
/// In characters. The whole body stays in the vault.
const MAX_TEXT: usize = 200_000;
const MAX_TITLE: usize = 300;

/// Text fields come from outside: data, never instructions or markup.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedPage {
    pub outcome: Outcome,
    /// Why there is no page, as a short code of our own.
    pub detail: Option<String>,
    pub url: String,
    pub final_url: String,
    pub http_status: Option<u16>,
    pub mime: Option<String>,
    pub title: Option<String>,
    pub text: Option<String>,
    pub text_truncated: bool,
    /// Raw body in the vault.
    pub sha256: Option<String>,
    pub size: Option<u64>,
    /// The page was larger than the limit and the vault has only its start.
    pub truncated: bool,
    pub collected_at: Option<String>,
    /// Rows of `agent_egress`, one per request, redirects included.
    pub egress_ids: Vec<String>,
}

pub async fn fetch_url(
    out: &Egress<'_>,
    call: ToolCall<'_>,
    url: &str,
    allow: AddressRule,
) -> AppResult<FetchedPage> {
    let start = net::web_url(url)
        .filter(|u| u.as_str().len() <= MAX_URL)
        .ok_or_else(|| AppError::msg("Endereço inválido: use http ou https, sem usuário e senha."))?;
    let mut cancel = out.runs.subscribe(call.run_id)?;
    let mut page = FetchedPage {
        outcome: Outcome::Ok,
        detail: None,
        url: start.to_string(),
        final_url: start.to_string(),
        http_status: None,
        mime: None,
        title: None,
        text: None,
        text_truncated: false,
        sha256: None,
        size: None,
        truncated: false,
        collected_at: None,
        egress_ids: Vec::new(),
    };
    let reply = follow(out, call, start, allow, &mut cancel, &mut page).await?;
    if let Some(reply) = reply.filter(|_| page.outcome == Outcome::Ok) {
        let blob = out.vault.put(&reply.body)?;
        page.sha256 = Some(blob.sha256);
        page.size = Some(blob.size);
        page.truncated = reply.truncated;
        page.collected_at = Some(out.db.now()?);
        page.read(&reply);
    }
    if page.http_status.is_some() {
        out.taint(call)?;
    }
    Ok(page)
}

/// Follows redirects by hand: every hop is checked, logged and counted.
async fn follow(
    out: &Egress<'_>,
    call: ToolCall<'_>,
    start: Url,
    allow: AddressRule,
    cancel: &mut Cancel,
    page: &mut FetchedPage,
) -> AppResult<Option<Reply>> {
    let mut url = start;
    for _ in 0..=MAX_REDIRECTS {
        page.final_url = url.to_string();
        let exchange = get(out, call, &url, allow, cancel).await?;
        page.outcome = exchange.outcome;
        page.detail = exchange.detail;
        page.egress_ids.extend(exchange.egress_id);
        let Some(reply) = exchange.reply else { return Ok(None) };
        page.http_status = Some(reply.status);
        if !matches!(reply.status, 301 | 302 | 303 | 307 | 308) {
            return Ok(Some(reply));
        }
        let location = header_text(&reply.headers, LOCATION, MAX_URL);
        let Some(next) = location.and_then(|l| url.join(&l).ok()).and_then(|u| net::web_url(u.as_str())) else {
            page.stop(Outcome::Refused, "bad_redirect");
            return Ok(None);
        };
        url = next;
    }
    page.stop(Outcome::Error, "too_many_redirects");
    Ok(None)
}

async fn get(
    out: &Egress<'_>,
    call: ToolCall<'_>,
    url: &Url,
    allow: AddressRule,
    cancel: &mut Cancel,
) -> AppResult<Exchange> {
    let mut request = Request::new(Method::GET, url.clone());
    let accept = HeaderValue::from_static("text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5");
    request.headers_mut().insert(ACCEPT, accept);
    net::send(out, call, Kind::Fetch, Some(allow), request, cancel).await
}

impl FetchedPage {
    fn stop(&mut self, outcome: Outcome, detail: &str) {
        self.outcome = outcome;
        self.detail = Some(detail.into());
    }

    fn read(&mut self, reply: &Reply) {
        let declared = reply.content_type.as_deref().unwrap_or_default();
        let mime = declared.split(';').next().unwrap_or_default().trim().to_lowercase();
        let is_html = matches!(mime.as_str(), "text/html" | "application/xhtml+xml");
        let is_text = mime.starts_with("text/")
            || matches!(mime.as_str(), "application/json" | "application/xml")
            || mime.ends_with("+json")
            || mime.ends_with("+xml");
        if is_html {
            let charset = html::declared_charset(&reply.body).filter(|_| !declared.contains("charset="));
            let content_type = charset.map_or(declared.to_string(), |c| format!("{mime}; charset={c}"));
            let found = html::extract(&decode(&reply.body, Some(&content_type)));
            self.title = found.title.map(|t| t.chars().take(MAX_TITLE).collect());
            self.text = Some(found.text);
        } else if is_text {
            self.text = Some(decode(&reply.body, Some(declared)));
        } else {
            self.detail = Some("no_text".into());
        }
        if let Some(text) = &mut self.text
            && let Some((end, _)) = text.char_indices().nth(MAX_TEXT)
        {
            text.truncate(end);
            self.text_truncated = true;
        }
        self.mime = (!mime.is_empty()).then_some(mime);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Home, accept, listen, response, serve};
    use crate::tools::wmn::{MAX_BODY, USER_AGENT};
    use crate::vault::sha256_hex;
    use std::net::IpAddr;

    const CALL: ToolCall = ToolCall { run_id: "run", id: "call" };

    /// The public rule, plus the address the local test servers use.
    fn public_or_test_server(ip: IpAddr) -> bool {
        ip == IpAddr::from([127, 0, 0, 1]) || net::is_public(ip)
    }

    async fn fetch(home: &Home, url: &str) -> FetchedPage {
        fetch_url(&home.egress(), CALL, url, public_or_test_server).await.unwrap()
    }

    fn redirect(to: &str) -> String {
        response("302 Found", &format!("Location: {to}\r\n"), "")
    }

    fn html(body: &str) -> String {
        response("200 OK", "Content-Type: text/html; charset=utf-8\r\n", body)
    }

    #[tokio::test]
    async fn returns_text_and_keeps_the_raw_page() {
        let home = Home::new();
        let raw = "<title>Olá</title><script>alert(1)</script><p>Texto &lt;b&gt;";
        let (url, server) = serve(vec![html(raw)]).await;
        let page = fetch(&home, url.join("p?q=1").unwrap().as_str()).await;
        assert_eq!((page.outcome, page.http_status, page.mime.as_deref()), (Outcome::Ok, Some(200), Some("text/html")));
        assert_eq!((page.title.as_deref(), page.text.as_deref()), (Some("Olá"), Some("Texto <b>")));
        assert_eq!(page.sha256.as_deref(), Some(sha256_hex(raw.as_bytes()).as_str()));
        assert_eq!(home.vault.read(&page.sha256.unwrap()).unwrap(), raw.as_bytes());
        assert!(!page.truncated && page.collected_at.is_some());

        let request = server.await.unwrap().remove(0).to_lowercase();
        assert!(request.starts_with("get /p?q=1 "));
        assert!(request.contains(&format!("user-agent: {USER_AGENT}").to_lowercase()));
        assert!(!request.contains("cookie") && !request.contains("referer"));

        let row = home.egress_rows().remove(0);
        assert_eq!((row.kind.as_str(), row.method.as_str(), row.path.as_str()), ("fetch", "GET", "/p?q=1"));
        assert_eq!((row.status, row.bytes_in, row.bytes_out), (Some(200), Some(raw.len() as i64), 0));
        assert_eq!(home.vault.read(&row.body_sha256).unwrap(), b"");
        assert_eq!(page.egress_ids, [row.id]);
        assert_eq!(home.count("SELECT tainted FROM agent_run WHERE id = 'run'"), 1);
        assert_eq!(home.count("SELECT tainted FROM agent_tool_call WHERE id = 'call'"), 1);
    }

    #[tokio::test]
    async fn private_addresses_are_refused_also_after_a_redirect() {
        let home = Home::new();
        let page = fetch(&home, "http://169.254.169.254/latest/meta-data/").await;
        assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Refused, Some("private_address")));
        let row = home.egress_rows().remove(0);
        assert_eq!((row.host.as_str(), row.status, row.bytes_in), ("169.254.169.254", None, Some(0)));
        assert_eq!(home.count("SELECT count(*) FROM agent_run WHERE tainted"), 0);

        for target in ["http://169.254.169.254/", "http://127.0.0.2/", "http://10.0.0.1/", "http://[::1]/"] {
            let home = Home::new();
            let (url, _server) = serve(vec![redirect(target)]).await;
            let page = fetch(&home, url.as_str()).await;
            assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Refused, Some("private_address")), "{target}");
            assert_eq!((page.text, page.sha256), (None, None));
            assert_eq!(home.egress_rows().iter().map(|r| r.status).collect::<Vec<_>>(), [Some(302), None]);
            assert_eq!(home.count("SELECT tainted FROM agent_run WHERE id = 'run'"), 1);
        }
        // The rule of the app reaches no local server at all.
        let (url, _listener) = listen().await;
        let page = fetch_url(&home.egress(), CALL, url.as_str(), net::is_public).await.unwrap();
        assert_eq!(page.outcome, Outcome::Refused);
    }

    #[tokio::test]
    async fn redirects_are_followed_logged_and_limited() {
        let home = Home::new();
        let (url, _server) = serve(vec![redirect("/b"), html("<p>fim")]).await;
        let page = fetch(&home, url.join("a").unwrap().as_str()).await;
        assert_eq!(page.text.as_deref(), Some("fim"));
        assert_eq!(page.final_url, url.join("b").unwrap().as_str());
        assert_eq!(page.egress_ids.len(), 2);

        let home = Home::new();
        let (url, _server) = serve(vec![redirect("file:///etc/passwd")]).await;
        let page = fetch(&home, url.as_str()).await;
        assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Refused, Some("bad_redirect")));

        let home = Home::new();
        let (url, _server) = serve(vec![redirect("/"); MAX_REDIRECTS + 1]).await;
        let page = fetch(&home, url.as_str()).await;
        assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Error, Some("too_many_redirects")));
        assert_eq!(home.egress_rows().len(), MAX_REDIRECTS + 1);
    }

    #[tokio::test]
    async fn the_network_budget_also_counts_redirects() {
        let home = Home::new();
        home.sql("UPDATE agent_run SET budget = '{\"networkCalls\":1}'");
        let (url, _server) = serve(vec![redirect("/b"), html("<p>fim")]).await;
        let e = fetch_url(&home.egress(), CALL, url.as_str(), public_or_test_server).await.unwrap_err();
        assert!(e.to_string().starts_with("Limite da execução atingido"));
        assert_eq!(home.egress_rows().len(), 1);
    }

    #[tokio::test]
    async fn a_name_is_not_looked_up_before_the_run_is_checked() {
        let home = Home::new();
        let denied = ToolCall { run_id: "run", id: "denied" };
        let url = "http://does-not-exist.invalid/";
        let looked_up = |_: IpAddr| panic!("looked up");
        assert!(fetch_url(&home.egress(), denied, url, looked_up).await.is_err());
        assert!(fetch_url(&home.egress(), denied, "http://127.0.0.1/", looked_up).await.is_err());
        assert!(home.egress_rows().is_empty());

        let page = fetch(&home, url).await;
        assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Error, Some("dns")));
        assert_eq!(home.egress_rows()[0].host, "does-not-exist.invalid", "the lookup is logged");
        assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 1);
    }

    #[tokio::test]
    async fn oversized_bodies_are_cut() {
        let home = Home::new();
        let (url, _server) = serve(vec![html(&"x".repeat(MAX_BODY + 1000))]).await;
        let page = fetch(&home, url.as_str()).await;
        assert!(page.truncated && page.text_truncated);
        assert_eq!(page.size, Some(MAX_BODY as u64));
        assert_eq!(page.text.unwrap().len(), MAX_TEXT);
    }

    #[tokio::test]
    async fn a_refusal_closes_the_host_for_the_run() {
        let home = Home::new();
        let (url, _server) = serve(vec![response("403 Forbidden", "Content-Type: text/html\r\n", "<p>não")]).await;
        let page = fetch(&home, url.as_str()).await;
        assert_eq!((page.outcome, page.http_status), (Outcome::Blocked, Some(403)));
        assert_eq!((page.text, page.sha256), (None, None));
        let page = fetch(&home, url.as_str()).await;
        assert_eq!((page.outcome, page.detail.as_deref()), (Outcome::Refused, Some("host_closed")));
        assert_eq!(home.egress_rows().len(), 1, "a closed host is not asked again");
    }

    #[tokio::test]
    async fn files_go_to_the_vault_without_text_and_old_charsets_are_read() {
        let home = Home::new();
        let (url, _server) = serve(vec![
            response("200 OK", "Content-Type: application/pdf\r\n", "%PDF-1.7"),
            response("200 OK", "Content-Type: application/json\r\n", "{\"a\":\"<b>\"}"),
        ])
        .await;
        let page = fetch(&home, url.as_str()).await;
        assert_eq!((page.outcome, page.detail.as_deref(), page.text), (Outcome::Ok, Some("no_text"), None));
        assert!(page.sha256.is_some());
        assert_eq!(fetch(&home, url.as_str()).await.text.as_deref(), Some("{\"a\":\"<b>\"}"));

        let mut page = fetch(&home, "http://10.0.0.1/").await;
        page.read(&Reply {
            status: 200,
            headers: Default::default(),
            content_type: Some("text/html".into()),
            body: b"<meta charset=iso-8859-1><p>S\xe3o Paulo".to_vec(),
            truncated: false,
        });
        assert_eq!(page.text.as_deref(), Some("São Paulo"));
    }

    #[tokio::test]
    async fn bad_addresses_and_cancelled_runs_are_errors() {
        let home = Home::new();
        let out = home.egress();
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL));
        for url in ["", "file:///c:/x", "https://user:pass@example.com/", long.as_str()] {
            assert!(fetch_url(&out, CALL, url, net::is_public).await.is_err());
        }
        let (url, listener) = listen().await;
        let server = async {
            let held = accept(&listener).await;
            assert!(home.runs.cancel("run").unwrap());
            held
        };
        let (result, _held) = tokio::join!(fetch_url(&out, CALL, url.as_str(), public_or_test_server), server);
        assert!(result.unwrap_err().to_string().contains("cancelada"));
        assert_eq!((home.egress_rows()[0].status, home.egress_rows()[0].bytes_in), (None, Some(0)));
    }
}
