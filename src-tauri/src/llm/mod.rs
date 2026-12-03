//! Raw byte proxy to the model provider.
//!
//! The webview builds the request body and reads the stream; the host, the
//! path, the key and every limit are decided here. Nothing in this module may
//! put a key or a body in a log or in an error.

use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{
    ACCEPT, AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue, RETRY_AFTER,
};
use serde::Serialize;
use tokio::time::timeout;
use url::Url;

use crate::egress::{Cancel, Egress, Kind, Outgoing, Received, or_cancelled};
use crate::error::{AppError, AppResult};
use crate::tools::wmn::{USER_AGENT, failure_class, header_text};

const TIMEOUT: Duration = Duration::from_secs(120);
const SILENCE: Duration = Duration::from_secs(30);
const MAX_REQUEST: usize = 10 * 1024 * 1024;
const MAX_RESPONSE: u64 = 20 * 1024 * 1024;
const MAX_ERROR_BODY: usize = 64 * 1024;
/// What the webview may set. The content type is always JSON.
const ALLOWED_HEADERS: &[&str] = &["accept", "anthropic-version", "anthropic-beta"];

#[derive(Debug, Clone, Copy)]
enum Auth {
    XApiKey,
    Bearer,
}

#[derive(Debug)]
struct Provider {
    id: &'static str,
    base: &'static str,
    paths: &'static [&'static str],
    /// Cloud providers: how the key, stored under the provider's id, is sent.
    auth: Option<Auth>,
}

/// Ollama is the only provider on this computer, and the only one without a key.
const PROVIDERS: &[Provider] = &[
    Provider {
        id: "anthropic",
        base: "https://api.anthropic.com",
        paths: &["/v1/messages"],
        auth: Some(Auth::XApiKey),
    },
    Provider {
        id: "openai",
        base: "https://api.openai.com",
        paths: &["/v1/chat/completions"],
        auth: Some(Auth::Bearer),
    },
    Provider {
        id: "openrouter",
        base: "https://openrouter.ai",
        paths: &["/api/v1/chat/completions"],
        auth: Some(Auth::Bearer),
    },
    Provider {
        id: "abliteration",
        base: "https://api.abliteration.ai",
        paths: &["/v1/chat/completions"],
        auth: Some(Auth::Bearer),
    },
    Provider { id: "ollama", base: "http://localhost:11434", paths: &["/v1/chat/completions"], auth: None },
];

/// Where a request goes, and for how long and how much it may answer.
#[derive(Debug)]
pub struct Route {
    provider: &'static Provider,
    url: Url,
    silence: Duration,
    max_response: u64,
}

pub fn route(provider: &str, path: &str) -> AppResult<Route> {
    let Some(provider) = PROVIDERS.iter().find(|p| p.id == provider) else {
        return Err(AppError::msg("Provedor de modelo desconhecido."));
    };
    if !provider.paths.contains(&path) {
        return Err(AppError::msg("Caminho não permitido para este provedor."));
    }
    let url = Url::parse(&format!("{}{path}", provider.base)).map_err(|e| AppError::msg(e.to_string()))?;
    Ok(Route { provider, url, silence: SILENCE, max_response: MAX_RESPONSE })
}

/// What the webview sends.
pub struct Call<'a> {
    pub run_id: &'a str,
    pub headers: &'a [(String, String)],
    pub body: &'a str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmResponseMeta {
    pub egress_id: String,
    pub status: u16,
    pub retry_after: Option<String>,
    /// Size of the response. On success, all of it went through `forward`.
    pub bytes: u64,
    /// Body of a response that is not a success, cut at 64 KB.
    pub error_body: Option<String>,
}

/// Sends one request to the provider and forwards the bytes of a successful
/// response as they arrive. `forward` returns false when nobody is reading.
pub async fn request(
    out: &Egress<'_>,
    route: &Route,
    call: &Call<'_>,
    read_key: impl FnOnce(&str) -> AppResult<Option<String>>,
    forward: impl FnMut(Vec<u8>) -> bool,
) -> AppResult<LlmResponseMeta> {
    if call.body.len() > MAX_REQUEST {
        return Err(AppError::msg("O contexto passou de 10 MB e não foi enviado."));
    }
    let mut cancel = out.runs.subscribe(call.run_id)?;
    let egress_id = out.record(&Outgoing {
        run_id: call.run_id,
        tool_call_id: None,
        kind: Kind::Llm { local: route.provider.auth.is_none() },
        method: "POST",
        url: &route.url,
        body: call.body.as_bytes(),
    })?;
    let mut got = Received::default();
    let result = exchange(route, call, read_key, &mut cancel, &mut got, forward).await;
    out.answered(&egress_id, &got)?;
    let answer = result?;
    Ok(LlmResponseMeta {
        egress_id,
        status: answer.status,
        retry_after: answer.retry_after,
        bytes: got.bytes,
        error_body: answer.error_body,
    })
}

struct Answer {
    status: u16,
    retry_after: Option<String>,
    error_body: Option<String>,
}

async fn exchange(
    route: &Route,
    call: &Call<'_>,
    read_key: impl FnOnce(&str) -> AppResult<Option<String>>,
    cancel: &mut Cancel,
    got: &mut Received,
    mut forward: impl FnMut(Vec<u8>) -> bool,
) -> AppResult<Answer> {
    let key = match route.provider.auth {
        Some(_) => Some(read_key(route.provider.id)?.ok_or_else(|| AppError::msg("Chave do provedor não configurada."))?),
        None => None,
    };
    let request = client()?
        .post(route.url.clone())
        .headers(headers(route.provider, call.headers, key.as_deref())?)
        .body(call.body.to_string());
    let resp = or_cancelled(cancel, request.send()).await?.map_err(|e| network(failure_class(&e)))?;
    let status = resp.status();
    got.status = Some(status.as_u16());
    let retry_after = header_text(resp.headers(), RETRY_AFTER, 40);

    let mut error_body = Vec::new();
    let mut chunks = resp.bytes_stream();
    while let Some(chunk) = or_cancelled(cancel, timeout(route.silence, chunks.next()))
        .await?
        .map_err(|_| network("silence"))?
    {
        let chunk = chunk.map_err(|e| network(failure_class(&e)))?;
        got.bytes += chunk.len() as u64;
        if got.bytes > route.max_response {
            return Err(AppError::msg("A resposta do provedor passou do tamanho máximo."));
        }
        if status.is_success() {
            if !forward(chunk.to_vec()) {
                return Err(AppError::msg("A janela parou de receber a resposta."));
            }
        } else {
            error_body.extend_from_slice(&chunk);
            if error_body.len() >= MAX_ERROR_BODY {
                error_body.truncate(MAX_ERROR_BODY);
                break;
            }
        }
    }
    let error_body = (!status.is_success()).then(|| {
        let text = String::from_utf8_lossy(&error_body);
        // A provider may quote the key it refused.
        key.map_or(text.to_string(), |k| text.replace(&k, "[chave]"))
    });
    Ok(Answer { status: status.as_u16(), retry_after, error_body })
}

/// The failure class only: the text of the error may carry the URL.
fn network(class: &str) -> AppError {
    AppError::msg(format!("Falha de rede ao falar com o provedor ({class})."))
}

fn client() -> AppResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .referer(false)
        .no_proxy()
        .no_gzip()
        .timeout(TIMEOUT)
        .connect_timeout(Duration::from_secs(10))
        .build()?)
}

fn headers(provider: &Provider, from_webview: &[(String, String)], key: Option<&str>) -> AppResult<HeaderMap> {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("*/*"));
    for (name, value) in from_webview {
        let name = name.to_ascii_lowercase();
        if ALLOWED_HEADERS.contains(&name.as_str())
            && let (Ok(name), Ok(value)) = (HeaderName::try_from(name), HeaderValue::from_str(value))
        {
            headers.insert(name, value);
        }
    }
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    if let (Some(auth), Some(key)) = (provider.auth, key) {
        let (name, value) = match auth {
            Auth::XApiKey => (HeaderName::from_static("x-api-key"), key.to_string()),
            Auth::Bearer => (AUTHORIZATION, format!("Bearer {key}")),
        };
        let mut value = HeaderValue::from_str(&value).map_err(|_| AppError::msg("A chave guardada não é válida."))?;
        value.set_sensitive(true);
        headers.insert(name, value);
    }
    Ok(headers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{EgressRow, Home, accept, listen, response, serve};
    use std::sync::mpsc;
    use tokio::io::AsyncWriteExt;

    const KEY: &str = "sk-fake-key-for-tests";
    const BODY: &str = r#"{"model":"m","messages":[{"role":"user","content":"olá"}]}"#;

    fn local(provider: &str, path: &str, url: &Url) -> Route {
        Route { url: url.join(path).unwrap(), ..route(provider, path).unwrap() }
    }

    fn anthropic(url: &Url) -> Route {
        local("anthropic", "/v1/messages", url)
    }

    fn fake_key(_: &str) -> AppResult<Option<String>> {
        Ok(Some(KEY.into()))
    }

    async fn ask(home: &Home, route: &Route, headers: &[(&str, &str)]) -> (AppResult<LlmResponseMeta>, Vec<u8>) {
        let headers: Vec<_> = headers.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect();
        let call = Call { run_id: "run", headers: &headers, body: BODY };
        let mut received = Vec::new();
        let result = request(&home.egress(), route, &call, fake_key, |b| {
            received.extend_from_slice(&b);
            true
        })
        .await;
        (result, received)
    }

    fn only_row(home: &Home) -> EgressRow {
        let mut rows = home.egress_rows();
        assert_eq!(rows.len(), 1);
        rows.remove(0)
    }

    #[test]
    fn providers_and_paths_come_from_a_fixed_table() {
        for (provider, path, url) in [
            ("anthropic", "/v1/messages", "https://api.anthropic.com/v1/messages"),
            ("openai", "/v1/chat/completions", "https://api.openai.com/v1/chat/completions"),
            ("openrouter", "/api/v1/chat/completions", "https://openrouter.ai/api/v1/chat/completions"),
            ("abliteration", "/v1/chat/completions", "https://api.abliteration.ai/v1/chat/completions"),
            ("ollama", "/v1/chat/completions", "http://localhost:11434/v1/chat/completions"),
        ] {
            assert_eq!(route(provider, path).unwrap().url.as_str(), url);
        }
        for (provider, path) in [
            ("evil", "/v1/messages"),
            ("https://evil.test", "/v1/messages"),
            ("anthropic", ""),
            ("anthropic", "/v1/files"),
            ("anthropic", "/v1/messages?x=1"),
            ("anthropic", "/v1/messages/../files"),
            ("anthropic", "@evil.test/v1/messages"),
            ("openai", "/v1/messages"),
            ("abliteration", "/v1/messages"),
            ("abliteration", "/v1/images/generations"),
            ("ollama", "/api/pull"),
        ] {
            assert!(route(provider, path).is_err(), "{provider} {path}");
        }
    }

    #[tokio::test]
    async fn the_key_replaces_every_auth_header_of_the_webview() {
        let home = Home::new();
        let from_webview = [
            ("X-Api-Key", "from-webview"),
            ("Authorization", "Bearer from-webview"),
            ("Cookie", "from-webview"),
            ("x-stainless-os", "from-webview"),
            ("User-Agent", "from-webview"),
            ("Host", "from-webview"),
            ("Content-Type", "text/from-webview"),
            ("anthropic-version", "2023-06-01"),
        ];
        let (url, server) = serve(vec![response("200 OK", "", "ok"), response("200 OK", "", "ok")]).await;
        ask(&home, &anthropic(&url), &from_webview).await.0.unwrap();
        ask(&home, &local("openai", "/v1/chat/completions", &url), &from_webview).await.0.unwrap();
        let seen: Vec<String> = server.await.unwrap().iter().map(|r| r.to_lowercase()).collect();
        for request in &seen {
            assert!(!request.contains("from-webview"), "{request}");
            assert!(request.contains("content-type: application/json"));
            assert!(request.contains("anthropic-version: 2023-06-01"));
            assert!(request.contains(&format!("user-agent: {USER_AGENT}").to_lowercase()));
        }
        assert!(seen[0].starts_with("post /v1/messages http/1.1"));
        assert!(seen[0].contains(&format!("x-api-key: {KEY}")) && !seen[0].contains("authorization:"));
        assert!(seen[1].contains(&format!("authorization: bearer {KEY}")) && !seen[1].contains("x-api-key:"));
    }

    #[tokio::test]
    async fn ollama_gets_no_key_and_the_keychain_is_not_read() {
        let home = Home::new();
        home.sql("INSERT INTO setting(key, value) VALUES ('agent.local_only.inv', 'true')");
        let (url, server) = serve(vec![response("200 OK", "", "ok")]).await;
        let route = local("ollama", "/v1/chat/completions", &url);
        let headers = [("authorization".to_string(), "Bearer x".to_string())];
        let call = Call { run_id: "run", headers: &headers, body: BODY };
        request(&home.egress(), &route, &call, |_| panic!("no key to read"), |_| true).await.unwrap();
        let seen = server.await.unwrap().remove(0).to_lowercase();
        assert!(!seen.contains("authorization") && !seen.contains("x-api-key"));

        let refused = ask(&home, &anthropic(&url), &[]).await.0.unwrap_err();
        assert!(refused.to_string().contains("provedor local"));
        assert_eq!(home.egress_rows().len(), 1, "a refused request is not logged as sent");
    }

    #[tokio::test]
    async fn the_body_is_logged_before_it_is_sent() {
        let home = Home::new();
        let (url, listener) = listen().await;
        let route = anthropic(&url);
        let client = ask(&home, &route, &[]);
        let server = async {
            let (mut sock, request) = accept(&listener).await;
            // The request is here and the response is not: the log already exists.
            let row = only_row(&home);
            assert_eq!((row.status, row.bytes_in), (None, None));
            sock.write_all(response("200 OK", "", "data: oi\n\n").as_bytes()).await.unwrap();
            request
        };
        let ((meta, received), request) = tokio::join!(client, server);
        let meta = meta.unwrap();
        assert_eq!(received, b"data: oi\n\n");
        assert_eq!((meta.status, meta.bytes, meta.error_body), (200, 10, None));

        let row = only_row(&home);
        let sent = request.split_once("\r\n\r\n").unwrap().1;
        assert_eq!(home.vault.read(&row.body_sha256).unwrap(), sent.as_bytes());
        assert_eq!(sent, BODY);
        assert_eq!((row.kind.as_str(), row.method.as_str(), row.path.as_str()), ("llm", "POST", "/v1/messages"));
        assert_eq!(row.host, url.authority());
        assert_eq!((row.bytes_out, row.status, row.bytes_in), (BODY.len() as i64, Some(200), Some(10)));
        assert_eq!(row.id, meta.egress_id);
    }

    #[tokio::test]
    async fn cancelling_stops_the_stream() {
        let home = Home::new();
        let (url, listener) = listen().await;
        let route = anthropic(&url);
        let call = Call { run_id: "run", headers: &[], body: BODY };
        let (arrived, first) = mpsc::channel();
        let out = home.egress();
        let client = request(&out, &route, &call, fake_key, |b| arrived.send(b).is_ok());
        let server = async {
            let (mut sock, _) = accept(&listener).await;
            sock.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\ndata: 1").await.unwrap();
            while first.try_recv().is_err() {
                tokio::task::yield_now().await;
            }
            assert!(home.runs.cancel("run").unwrap());
            sock
        };
        let (result, _sock) = tokio::join!(client, server);
        assert!(result.unwrap_err().to_string().contains("cancelada"));
        assert_eq!((only_row(&home).status, only_row(&home).bytes_in), (Some(200), Some(7)));

        let again = ask(&home, &route, &[]).await.0.unwrap_err();
        assert!(again.to_string().contains("cancelada"));
        assert_eq!(home.egress_rows().len(), 1, "a cancelled run sends nothing else");
    }

    #[tokio::test]
    async fn redirects_are_not_followed() {
        let home = Home::new();
        let (elsewhere, other) = listen().await;
        let (url, _server) =
            serve(vec![response("307 Temporary Redirect", &format!("Location: {elsewhere}\r\n"), "")]).await;
        let (meta, received) = ask(&home, &anthropic(&url), &[]).await;
        assert_eq!(meta.unwrap().status, 307);
        assert!(received.is_empty());
        assert!(timeout(Duration::from_millis(50), other.accept()).await.is_err());
    }

    #[tokio::test]
    async fn refusals_come_back_whole_and_without_the_key() {
        let home = Home::new();
        let body = format!("{{\"error\":\"bad key {KEY}\"}}");
        let (url, _server) = serve(vec![response("429 Too Many Requests", "Retry-After: 7\r\n", &body)]).await;
        let (meta, received) = ask(&home, &anthropic(&url), &[]).await;
        let meta = meta.unwrap();
        assert!(received.is_empty());
        assert_eq!((meta.status, meta.retry_after.as_deref()), (429, Some("7")));
        assert_eq!(meta.error_body.as_deref(), Some("{\"error\":\"bad key [chave]\"}"));
        assert_eq!(only_row(&home).status, Some(429));
    }

    #[tokio::test]
    async fn size_and_silence_limits_end_the_stream() {
        let home = Home::new();
        let (url, _server) = serve(vec![response("200 OK", "", &"x".repeat(5000))]).await;
        let route = Route { max_response: 100, ..anthropic(&url) };
        let (meta, received) = ask(&home, &route, &[]).await;
        assert!(meta.unwrap_err().to_string().contains("tamanho máximo"));
        assert!(received.len() <= 100);

        let (url, listener) = listen().await;
        let route = Route { silence: Duration::from_millis(50), ..anthropic(&url) };
        let server = async {
            let (mut sock, _) = accept(&listener).await;
            sock.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\ndata").await.unwrap();
            sock
        };
        let ((meta, received), _sock) = tokio::join!(ask(&home, &route, &[]), server);
        assert!(meta.unwrap_err().to_string().contains("silence"));
        assert_eq!(received, b"data");
    }

    #[tokio::test]
    async fn an_oversized_request_or_a_missing_key_sends_nothing() {
        let home = Home::new();
        let (url, listener) = listen().await;
        let route = anthropic(&url);
        let big = "x".repeat(MAX_REQUEST + 1);
        let call = Call { run_id: "run", headers: &[], body: &big };
        assert!(request(&home.egress(), &route, &call, fake_key, |_| true).await.is_err());
        assert!(home.egress_rows().is_empty());

        let call = Call { run_id: "run", headers: &[], body: BODY };
        let e = request(&home.egress(), &route, &call, |_| Ok(None), |_| true).await.unwrap_err();
        assert!(e.to_string().contains("não configurada"));
        let bad = |_: &str| Ok(Some("line\nbreak".to_string()));
        let e = request(&home.egress(), &route, &call, bad, |_| true).await.unwrap_err();
        assert!(!e.to_string().contains("line"));
        assert!(timeout(Duration::from_millis(50), listener.accept()).await.is_err());
        assert!(home.egress_rows().iter().all(|r| (r.status, r.bytes_in) == (None, Some(0))));
    }

    #[tokio::test]
    async fn errors_carry_neither_the_key_nor_the_body_nor_the_address() {
        let home = Home::new();
        let (url, listener) = listen().await;
        drop(listener);
        let e = ask(&home, &anthropic(&url), &[]).await.0.unwrap_err().to_string();
        assert!(e.contains("Falha de rede"));
        assert!(!e.contains(KEY) && !e.contains("olá") && !e.contains("127.0.0.1"));
    }
}
