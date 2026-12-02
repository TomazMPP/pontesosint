//! Web search for the agent, through the vendor whose key the user stored.
//! The query reveals the target to that vendor. Only titles, addresses and
//! snippets come back, and the response is not kept: whether results may be
//! stored depends on terms nobody verified yet.

use reqwest::header::{ACCEPT, HeaderName, HeaderValue};
use reqwest::{Client, Request};
use serde::Serialize;
use serde_json::{Value as Json, json};
use url::Url;

use super::html;
use super::net::{self, Outcome};
use crate::egress::{Egress, Kind, ToolCall};
use crate::error::{AppError, AppResult};

const MAX_QUERY: usize = 400;
const MAX_RESULTS: usize = 10;

#[derive(Debug, Clone, Copy)]
enum Api {
    Brave,
    Tavily,
    Exa,
}

/// A search vendor. Its id is also the name of its key in the keychain.
#[derive(Debug)]
pub struct Vendor {
    api: Api,
    id: &'static str,
    url: Url,
}

pub fn vendor(id: &str) -> AppResult<Vendor> {
    let (api, id, url) = match id {
        "brave" => (Api::Brave, "brave", "https://api.search.brave.com/res/v1/web/search"),
        "tavily" => (Api::Tavily, "tavily", "https://api.tavily.com/search"),
        "exa" => (Api::Exa, "exa", "https://api.exa.ai/search"),
        _ => return Err(AppError::msg("Fornecedor de busca desconhecido.")),
    };
    Ok(Vendor { api, id, url: Url::parse(url).map_err(|e| AppError::msg(e.to_string()))? })
}

/// Every field comes from outside: data, never instructions or markup.
#[derive(Debug, PartialEq, Serialize)]
pub struct SearchHit {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub outcome: Outcome,
    pub detail: Option<String>,
    pub provider: &'static str,
    pub query: String,
    pub http_status: Option<u16>,
    pub results: Vec<SearchHit>,
    pub collected_at: String,
    pub egress_id: Option<String>,
}

pub async fn web_search(
    out: &Egress<'_>,
    call: ToolCall<'_>,
    vendor: &Vendor,
    query: &str,
    read_key: impl FnOnce(&str) -> AppResult<Option<String>>,
) -> AppResult<SearchResults> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > MAX_QUERY || query.chars().any(char::is_control) {
        return Err(AppError::msg(format!("A consulta deve ter de 1 a {MAX_QUERY} caracteres, numa linha.")));
    }
    let mut cancel = out.runs.subscribe(call.run_id)?;
    let key = read_key(vendor.id)?.ok_or_else(|| AppError::msg("Chave do fornecedor de busca não configurada."))?;
    let request = build(&net::client()?, vendor, query, &key)?;
    let exchange = net::send(out, call, Kind::Search, None, request, &mut cancel).await?;

    let mut found = SearchResults {
        outcome: exchange.outcome,
        detail: exchange.detail,
        provider: vendor.id,
        query: query.to_string(),
        http_status: exchange.reply.as_ref().map(|r| r.status),
        results: Vec::new(),
        collected_at: out.db.now()?,
        egress_id: exchange.egress_id,
    };
    if let Some(reply) = exchange.reply.filter(|_| found.outcome == Outcome::Ok) {
        match serde_json::from_slice(&reply.body) {
            Ok(body) if (200..300).contains(&reply.status) => found.results = hits(vendor.api, &body),
            _ => {
                found.outcome = Outcome::Error;
                found.detail = Some("unexpected_response".into());
            }
        }
    }
    if found.http_status.is_some() {
        out.taint(call)?;
    }
    Ok(found)
}

fn build(client: &Client, vendor: &Vendor, query: &str, key: &str) -> AppResult<Request> {
    let request = match vendor.api {
        Api::Brave => {
            let mut url = vendor.url.clone();
            url.query_pairs_mut().append_pair("q", query).append_pair("count", &MAX_RESULTS.to_string());
            client.get(url)
        }
        Api::Tavily => client.post(vendor.url.clone()).json(&json!({ "query": query, "max_results": MAX_RESULTS })),
        Api::Exa => client.post(vendor.url.clone()).json(
            &json!({ "query": query, "numResults": MAX_RESULTS, "contents": { "highlights": true } }),
        ),
    };
    let (name, value) = match vendor.api {
        Api::Brave => ("x-subscription-token", key.to_string()),
        Api::Tavily => ("authorization", format!("Bearer {key}")),
        Api::Exa => ("x-api-key", key.to_string()),
    };
    let mut value = HeaderValue::from_str(&value).map_err(|_| AppError::msg("A chave guardada não é válida."))?;
    value.set_sensitive(true);
    Ok(request
        .header(ACCEPT, "application/json")
        .header(HeaderName::from_static(name), value)
        .build()?)
}

fn hits(api: Api, body: &Json) -> Vec<SearchHit> {
    let list = match api {
        Api::Brave => &body["web"]["results"],
        Api::Tavily | Api::Exa => &body["results"],
    };
    let list = list.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter().filter_map(|r| hit(api, r)).take(MAX_RESULTS).collect()
}

fn hit(api: Api, r: &Json) -> Option<SearchHit> {
    let url = net::web_url(r["url"].as_str()?).filter(|u| u.as_str().len() <= 2048)?;
    let snippet = match api {
        Api::Brave => r["description"].as_str().unwrap_or_default().to_string(),
        Api::Tavily => r["content"].as_str().unwrap_or_default().to_string(),
        Api::Exa => {
            let parts = r["highlights"].as_array().map(Vec::as_slice).unwrap_or_default();
            parts.iter().filter_map(Json::as_str).collect::<Vec<_>>().join(" ... ")
        }
    };
    Some(SearchHit { title: plain(r["title"].as_str().unwrap_or_default(), 300), url: url.into(), snippet: plain(&snippet, 600) })
}

fn plain(markup: &str, max: usize) -> String {
    html::text(markup).chars().take(max).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Home, response, serve};

    const CALL: ToolCall = ToolCall { run_id: "run", id: "call" };
    const KEY: &str = "fake-search-key";

    fn fake_key(_: &str) -> AppResult<Option<String>> {
        Ok(Some(KEY.into()))
    }

    async fn search(home: &Home, id: &str, answer: String) -> (SearchResults, String) {
        let (url, server) = serve(vec![answer]).await;
        let vendor = Vendor { url: url.join("search").unwrap(), ..vendor(id).unwrap() };
        let found = web_search(&home.egress(), CALL, &vendor, " ana \"souza\" ", fake_key).await.unwrap();
        (found, server.await.unwrap().remove(0))
    }

    fn json_response(body: Json) -> String {
        response("200 OK", "Content-Type: application/json\r\n", &body.to_string())
    }

    #[tokio::test]
    async fn each_vendor_gets_its_own_format_and_key() {
        let hit = json!({
            "title": "A &amp; <b>B</b>", "url": "https://example.com/a",
            "description": "um <strong>trecho</strong>", "content": "um trecho", "highlights": ["um", "trecho"],
        });
        let bad = json!({ "title": "x", "url": "javascript:alert(1)" });
        for (id, auth) in [
            ("brave", format!("x-subscription-token: {KEY}")),
            ("tavily", format!("authorization: bearer {KEY}")),
            ("exa", format!("x-api-key: {KEY}")),
        ] {
            let home = Home::new();
            let list = json!([bad, hit]);
            let (found, request) =
                search(&home, id, json_response(json!({ "web": { "results": list }, "results": list }))).await;
            assert_eq!((found.outcome, found.provider, found.query.as_str()), (Outcome::Ok, id, "ana \"souza\""));
            assert_eq!(found.results.len(), 1);
            assert_eq!((found.results[0].title.as_str(), found.results[0].url.as_str()), ("A & B", "https://example.com/a"));
            assert!(found.results[0].snippet.starts_with("um"));
            assert!(request.to_lowercase().contains(&auth), "{request}");

            let row = home.egress_rows().remove(0);
            assert_eq!((row.kind.as_str(), row.status), ("search", Some(200)));
            assert_eq!(home.vault.read(&row.body_sha256).unwrap(), request.split_once("\r\n\r\n").unwrap().1.as_bytes());
            assert!(format!("{} {}", row.path, request).contains(if id == "brave" { "q=ana+%22souza%22" } else { "ana" }));
            assert!(!row.path.contains(KEY));
            assert_eq!(home.count("SELECT tainted FROM agent_run WHERE id = 'run'"), 1);
            assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 1);
        }
    }

    #[tokio::test]
    async fn refusals_and_odd_answers_are_results() {
        let home = Home::new();
        let (found, _) = search(&home, "brave", response("429 Too Many Requests", "Retry-After: 1\r\n", "")).await;
        assert_eq!((found.outcome, found.http_status), (Outcome::RateLimited, Some(429)));
        let home = Home::new();
        let (found, _) = search(&home, "exa", response("200 OK", "", "not json")).await;
        assert_eq!((found.outcome, found.detail.as_deref()), (Outcome::Error, Some("unexpected_response")));
        let home = Home::new();
        let (found, _) = search(&home, "tavily", response("302 Found", "Location: https://evil.test/\r\n", "{}")).await;
        assert_eq!(found.outcome, Outcome::Error, "redirects are not followed");
    }

    #[tokio::test]
    async fn bad_queries_unknown_vendors_and_missing_keys_send_nothing() {
        let home = Home::new();
        let out = home.egress();
        assert!(vendor("google").is_err());
        let brave = vendor("brave").unwrap();
        for query in ["", "  ", "a\nb", &"a".repeat(MAX_QUERY + 1)] {
            assert!(web_search(&out, CALL, &brave, query, fake_key).await.is_err());
        }
        assert!(web_search(&out, CALL, &brave, "ana", |_| Ok(None)).await.is_err());
        home.sql("UPDATE agent_run SET status = 'completed'");
        assert!(web_search(&out, CALL, &brave, "ana", fake_key).await.is_err());
        assert!(home.egress_rows().is_empty());
    }
}
