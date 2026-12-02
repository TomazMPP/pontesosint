//! One request of an agent tool: which addresses it may reach, the rules per
//! host of the run, and the log.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{CONTENT_TYPE, HeaderMap, RETRY_AFTER};
use serde::Serialize;
use tokio::time::sleep;
use url::{Host, Url};

use super::wmn::{
    CHALLENGE_BODY, CHALLENGE_TITLES, MAX_BODY, REQUEST_TIMEOUT, USER_AGENT, decode, failure_class, header_text,
    page_title,
};
use crate::egress::{Cancel, Egress, Kind, Outgoing, Received, ToolCall, Turn, or_cancelled};
use crate::error::{AppError, AppResult};

/// The host has no address we may reach.
const PRIVATE: &str = "private_address";
/// Longest wait for the turn of a host.
const MAX_WAIT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Ok,
    /// The server refused. It is not asked again in this run.
    Blocked,
    RateLimited,
    /// Our own rules stopped the request: at most the name was looked up.
    Refused,
    Error,
}

// ------------------------------------------------------------------ addresses

/// Decides which addresses may be reached. Tests let a local server in.
pub type AddressRule = fn(IpAddr) -> bool;

/// Addresses of the public internet: no loopback, private, link-local, carrier,
/// documentation, multicast or cloud metadata address.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_public_v4(ip),
        IpAddr::V6(ip) => is_public_v6(ip),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    let reserved = ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (18..20).contains(&b))
        // Azure metadata, inside a public range.
        || ip.octets() == [168, 63, 129, 16];
    !reserved
}

/// Only global unicast, without the ranges that carry an IPv4 address inside.
fn is_public_v6(ip: Ipv6Addr) -> bool {
    let [a, b, ..] = ip.segments();
    let reserved = (a == 0x2001 && b < 0x0200) // Teredo and other special uses
        || (a == 0x2001 && b == 0x0db8)
        || a == 0x2002
        || (a == 0x3fff && b < 0x1000);
    (0x2000..0x4000).contains(&a) && !reserved
}

/// An http(s) URL without credentials.
pub fn web_url(url: &str) -> Option<Url> {
    Url::parse(url).ok().filter(|u| {
        matches!(u.scheme(), "http" | "https") && u.has_host() && u.username().is_empty() && u.password().is_none()
    })
}

/// Addresses of the host that may be reached, or why there is none.
async fn addresses(url: &Url, allow: AddressRule) -> AppResult<Result<Vec<SocketAddr>, &'static str>> {
    let port = url.port_or_known_default().unwrap_or_default();
    let found = match url.host() {
        Some(Host::Ipv4(ip)) => vec![SocketAddr::from((ip, port))],
        Some(Host::Ipv6(ip)) => vec![SocketAddr::from((ip, port))],
        Some(Host::Domain(name)) => {
            let name = name.to_string();
            let lookup = move || (name.as_str(), port).to_socket_addrs().map(Vec::from_iter);
            match tauri::async_runtime::spawn_blocking(lookup).await {
                Ok(Ok(found)) => found,
                Ok(Err(_)) => return Ok(Err("dns")),
                Err(e) => return Err(AppError::msg(format!("task failed: {e}"))),
            }
        }
        None => Vec::new(),
    };
    let allowed: Vec<SocketAddr> = found.into_iter().filter(|a| allow(a.ip())).collect();
    Ok(if allowed.is_empty() { Err(PRIVATE) } else { Ok(allowed) })
}

fn builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .referer(false)
        .no_proxy()
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(Duration::from_secs(10))
}

/// Client that reaches any address: for the fixed hosts of vendors.
pub fn client() -> AppResult<reqwest::Client> {
    Ok(builder().build()?)
}

/// Answers every name with addresses that were already checked.
struct Pinned(Vec<SocketAddr>);

impl Resolve for Pinned {
    fn resolve(&self, _: Name) -> Resolving {
        let found: Addrs = Box::new(self.0.clone().into_iter());
        Box::pin(std::future::ready(Ok(found)))
    }
}

/// Client for one URL, that only reaches the addresses checked here: a second
/// DNS answer cannot point it elsewhere.
async fn pinned_client(url: &Url, allow: AddressRule) -> AppResult<Result<reqwest::Client, &'static str>> {
    Ok(match addresses(url, allow).await? {
        Ok(found) => Ok(builder().dns_resolver(Arc::new(Pinned(found))).build()?),
        Err(reason) => Err(reason),
    })
}

// ------------------------------------------------------------------ requests

pub struct Reply {
    pub status: u16,
    pub headers: HeaderMap,
    pub content_type: Option<String>,
    pub body: Vec<u8>,
    /// The body was larger than we read.
    pub truncated: bool,
}

/// What came of one request. `reply` is there only when the server answered.
pub struct Exchange {
    pub outcome: Outcome,
    /// Short code of our own, never text from outside.
    pub detail: Option<String>,
    pub egress_id: Option<String>,
    pub reply: Option<Reply>,
}

impl Exchange {
    /// The request never left.
    pub fn stopped(outcome: Outcome, detail: &str) -> Self {
        Self { outcome, detail: Some(detail.into()), egress_id: None, reply: None }
    }
}

/// Sends one logged request, waiting for the turn of the host. A refusal
/// closes the host for the run: it is a result, never something to get around.
///
/// `allow` is the rule for a host that came from outside. Its name is looked up
/// only after the log, because the lookup already reveals it.
pub async fn send(
    out: &Egress<'_>,
    call: ToolCall<'_>,
    kind: Kind,
    allow: Option<AddressRule>,
    request: reqwest::Request,
    cancel: &mut Cancel,
) -> AppResult<Exchange> {
    let host = request.url().host_str().unwrap_or_default().to_string();
    match out.runs.turn(call.run_id, &host, MAX_WAIT)? {
        Turn::Closed => return Ok(Exchange::stopped(Outcome::Refused, "host_closed")),
        Turn::Wait(wait) if wait > MAX_WAIT => return Ok(Exchange::stopped(Outcome::RateLimited, "retry_after")),
        Turn::Wait(wait) => or_cancelled(cancel, sleep(wait)).await?,
    }
    let egress_id = out.record(&Outgoing {
        run_id: call.run_id,
        tool_call_id: Some(call.id),
        kind,
        method: request.method().as_str(),
        url: request.url(),
        body: request.body().and_then(|b| b.as_bytes()).unwrap_or_default(),
    })?;
    let mut got = Received::default();
    let answer = or_cancelled(cancel, download(allow, request, &mut got)).await;
    out.answered(&egress_id, &got)?;
    let reply = match answer?? {
        Ok(reply) => reply,
        Err(class) => {
            let outcome = if class == PRIVATE { Outcome::Refused } else { Outcome::Error };
            return Ok(Exchange { egress_id: Some(egress_id), ..Exchange::stopped(outcome, class) });
        }
    };

    let (outcome, detail) = judge(&reply);
    match (outcome, header_text(&reply.headers, RETRY_AFTER, 40)) {
        (Outcome::RateLimited, Some(wait)) if reply.status == 503 => out.runs.hold_host(call.run_id, &host, &wait)?,
        (Outcome::RateLimited | Outcome::Blocked, _) => out.runs.close_host(call.run_id, &host)?,
        _ => {}
    }
    Ok(Exchange { outcome, detail, egress_id: Some(egress_id), reply: Some(reply) })
}

async fn download(
    allow: Option<AddressRule>,
    request: reqwest::Request,
    got: &mut Received,
) -> AppResult<Result<Reply, &'static str>> {
    let client = match allow {
        Some(allow) => match pinned_client(request.url(), allow).await? {
            Ok(client) => client,
            Err(reason) => return Ok(Err(reason)),
        },
        None => client()?,
    };
    Ok(read(&client, request, got).await)
}

async fn read(
    client: &reqwest::Client,
    request: reqwest::Request,
    got: &mut Received,
) -> Result<Reply, &'static str> {
    let resp = client.execute(request).await.map_err(|e| failure_class(&e))?;
    let status = resp.status().as_u16();
    got.status = Some(status);
    let headers = resp.headers().clone();
    let mut body = Vec::new();
    let mut truncated = false;
    let mut chunks = resp.bytes_stream();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|e| failure_class(&e))?;
        got.bytes += chunk.len() as u64;
        let room = MAX_BODY - body.len();
        body.extend_from_slice(&chunk[..chunk.len().min(room)]);
        if chunk.len() > room {
            truncated = true;
            break;
        }
    }
    let content_type = header_text(&headers, CONTENT_TYPE, 200);
    Ok(Reply { status, headers, content_type, body, truncated })
}

/// Reads the refusals a page may come with. Pure.
fn judge(reply: &Reply) -> (Outcome, Option<String>) {
    let challenge = reply.headers.get("cf-mitigated").is_some_and(|v| v.as_bytes() == b"challenge");
    if challenge {
        return (Outcome::Blocked, Some("cf-mitigated".into()));
    }
    let lower = decode(&reply.body, reply.content_type.as_deref()).to_lowercase();
    let title = page_title(&lower);
    if let Some(m) = CHALLENGE_TITLES.iter().find(|m| title.contains(*m)) {
        return (Outcome::Blocked, Some((*m).into()));
    }
    let code = Some(format!("http_{}", reply.status));
    match reply.status {
        429 => (Outcome::RateLimited, code),
        503 if reply.headers.contains_key(RETRY_AFTER) => (Outcome::RateLimited, code),
        401 | 403 | 451 => (Outcome::Blocked, code),
        // A login page may carry a captcha; an error page with one is a refusal.
        400.. if CHALLENGE_BODY.iter().any(|m| lower.contains(m)) => (Outcome::Blocked, Some("captcha".into())),
        400.. => (Outcome::Error, code),
        _ => (Outcome::Ok, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses_are_reachable() {
        for ip in [
            "0.0.0.0", "10.0.0.1", "100.64.0.1", "100.100.100.200", "127.0.0.1", "127.9.9.9", "168.63.129.16",
            "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.192", "192.0.2.1", "192.168.1.1", "198.18.0.1",
            "203.0.113.9", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1",
            "::ffff:8.8.8.8", "64:ff9b::7f00:1", "fc00::1", "fd00:ec2::254", "fe80::1", "fec0::1", "ff02::1",
            "2001::1", "2001:db8::1", "2002:7f00:1::", "3fff::1",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.1.1.1", "8.8.8.8", "100.128.0.1", "172.32.0.1", "2606:4700::1111", "2804:14c::1", "2001:4860::8888"] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn only_plain_web_urls_are_accepted() {
        for url in [
            "file:///etc/passwd", "ftp://example.com/", "javascript:alert(1)", "data:text/html,x", "example.com",
            "https://user@example.com/", "https://user:pass@example.com/", "",
        ] {
            assert!(web_url(url).is_none(), "{url}");
        }
        assert!(web_url("https://example.com:8443/a?b#c").is_some());
    }

    #[tokio::test]
    async fn addresses_are_checked_after_resolution() {
        let reason = async |url: &str| addresses(&Url::parse(url).unwrap(), is_public).await.unwrap().unwrap_err();
        for url in [
            "http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/",
            "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest/meta-data/",
        ] {
            assert_eq!(reason(url).await, PRIVATE, "{url}");
        }
        assert_eq!(reason("http://does-not-exist.invalid/").await, "dns");
    }

    #[test]
    fn refusals_are_told_apart_from_pages() {
        let judge = |status: u16, header: Option<(&'static str, &str)>, body: &str| {
            let mut headers = HeaderMap::new();
            if let Some((name, value)) = header {
                headers.insert(name, value.parse().unwrap());
            }
            judge(&Reply { status, headers, content_type: None, body: body.into(), truncated: false }).0
        };
        assert_eq!(judge(200, None, "<title>Olá</title><div class=g-recaptcha>"), Outcome::Ok);
        assert_eq!(judge(200, None, "<title>Just a moment...</title>"), Outcome::Blocked);
        assert_eq!(judge(200, Some(("cf-mitigated", "challenge")), ""), Outcome::Blocked);
        assert_eq!(judge(302, None, ""), Outcome::Ok);
        assert_eq!(judge(403, None, ""), Outcome::Blocked);
        assert_eq!(judge(404, None, ""), Outcome::Error);
        assert_eq!(judge(405, None, "<div class=g-recaptcha>"), Outcome::Blocked);
        assert_eq!(judge(429, None, ""), Outcome::RateLimited);
        assert_eq!(judge(503, None, ""), Outcome::Error);
        assert_eq!(judge(503, Some(("retry-after", "5")), ""), Outcome::RateLimited);
    }
}
