//! Ids that some entries' APIs return with the profile they found.
//!
//! Read only from the body a found profile already sent: no request is made
//! for them. An id is kept only when the answer is about the name that was
//! asked, and it reaches the interface as what the site said, to be reviewed
//! like any other claim.

use serde_json::Value;

/// Where an entry's answer keeps the account's id.
struct Rule {
    /// The entry's `uri_check`. `*` for the host fits every server of one
    /// software, as long as the host is fixed.
    check: &'static str,
    /// JSON pointer to the id.
    id: &'static str,
    /// JSON pointer to the name the answer is about.
    name: &'static str,
    /// What that name reads for the one asked, `{account}`.
    expect: &'static str,
    /// Scheme of the id; `{host}` stands for the server asked.
    scheme: &'static str,
}

const ACCOUNT: &str = "{account}";
const MAX_ID: usize = 200;

/// Only answers whose shape is documented by the site.
const RULES: &[Rule] = &[
    Rule { check: "https://api.github.com/users/{account}", id: "/id", name: "/login", expect: ACCOUNT, scheme: "id" },
    Rule {
        check: "https://*/api/v4/users?username={account}",
        id: "/0/id",
        name: "/0/username",
        expect: ACCOUNT,
        scheme: "id",
    },
    Rule {
        check: "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor={account}.bsky.social",
        id: "/did",
        name: "/handle",
        expect: "{account}.bsky.social",
        scheme: "did",
    },
    Rule {
        check: "https://api.chess.com/pub/player/{account}",
        id: "/player_id",
        name: "/username",
        expect: ACCOUNT,
        scheme: "id",
    },
    Rule { check: "https://codeberg.org/api/v1/users/{account}", id: "/id", name: "/login", expect: ACCOUNT, scheme: "id" },
    Rule { check: "https://gitea.com/api/v1/users/{account}", id: "/id", name: "/login", expect: ACCOUNT, scheme: "id" },
    Rule {
        check: "https://dev.to/api/users/by_username?url={account}",
        id: "/id",
        name: "/username",
        expect: ACCOUNT,
        scheme: "id",
    },
    Rule {
        check: "https://keybase.io/_/api/1.0/user/lookup.json?usernames={account}",
        id: "/them/0/id",
        name: "/them/0/basics/username",
        expect: ACCOUNT,
        scheme: "id",
    },
    // Mastodon and its forks: an id is unique on its own server only.
    Rule {
        check: "https://*/api/v1/accounts/lookup?acct={account}",
        id: "/id",
        name: "/username",
        expect: ACCOUNT,
        scheme: "local@{host}",
    },
];

fn fits(rule: &str, check: &str) -> bool {
    match rule.strip_prefix("https://*/") {
        None => rule == check,
        Some(path) => check
            .strip_prefix("https://")
            .and_then(|rest| rest.split_once('/'))
            .is_some_and(|(host, rest)| !host.is_empty() && !host.contains('{') && rest == path),
    }
}

fn rule_for(check: &str) -> Option<&'static Rule> {
    RULES.iter().find(|r| fits(r.check, check))
}

/// A whole number or a short printable token. Never a fraction, which would
/// come back rounded.
fn id_text(value: &Value) -> Option<String> {
    let text = match value {
        Value::String(s) => s.clone(),
        Value::Number(n) if n.is_u64() || n.is_i64() => n.to_string(),
        _ => return None,
    };
    let ok = !text.is_empty() && text.len() <= MAX_ID && text.bytes().all(|b| b.is_ascii_graphic());
    ok.then_some(text)
}

/// The id and its scheme in a found profile's answer, for the entry asked
/// (`check`, the dataset's template), the server asked and the name in the
/// request. `None` when the entry has no rule, the body is not the expected
/// answer, or the answer is about another name.
pub(super) fn platform_id(check: &str, host: &str, name: &str, body: &[u8]) -> Option<(String, String)> {
    let rule = rule_for(check)?;
    let answer: Value = serde_json::from_slice(body).ok()?;
    let said = answer.pointer(rule.name)?.as_str()?;
    if said.to_lowercase() != rule.expect.replace(ACCOUNT, name).to_lowercase() {
        return None;
    }
    let id = id_text(answer.pointer(rule.id)?)?;
    Some((id, rule.scheme.replace("{host}", &host.to_lowercase())))
}

#[cfg(test)]
mod tests {
    use super::super::catalog;
    use super::*;

    const GITHUB: &str = "https://api.github.com/users/{account}";
    const LOOKUP: &str = "https://fosstodon.org/api/v1/accounts/lookup?acct={account}";

    #[test]
    fn every_rule_fits_the_pinned_dataset() {
        let sites = &catalog().unwrap().data.sites;
        for rule in RULES {
            assert!(sites.iter().any(|s| fits(rule.check, &s.uri_check)), "{} fits no entry", rule.check);
        }
        // A new dataset that adds a server under a `*` rule shows up here first.
        let mut fitting: Vec<&str> =
            sites.iter().filter(|s| rule_for(&s.uri_check).is_some()).map(|s| s.name.as_str()).collect();
        fitting.sort_unstable();
        assert_eq!(fitting.len(), 31, "{fitting:?}");
        for name in ["GitHub (User)", "GitLab", "GNOME (GitLab)", "Bluesky Username", "Keybase", "masto.ai"] {
            assert!(fitting.contains(&name), "{name}");
        }
        assert!(!fitting.contains(&"GitHub (Gists)"));
    }

    #[test]
    fn reads_the_id_of_the_name_asked() {
        let body = br#"{"login":"Octocat","id":583231,"node_id":"MDQ6VXNlcjU4MzIzMQ=="}"#;
        assert_eq!(platform_id(GITHUB, "api.github.com", "octocat", body), Some(("583231".into(), "id".into())));

        let gitlab = "https://gitlab.gnome.org/api/v4/users?username={account}";
        let body = br#"[{"id":42,"username":"ana","name":"Ana"}]"#;
        assert_eq!(platform_id(gitlab, "gitlab.gnome.org", "ana", body), Some(("42".into(), "id".into())));

        let bsky = RULES[2].check;
        let body = br#"{"did":"did:plc:z72i7hdynmk6r22z27h6tvur","handle":"ana.bsky.social"}"#;
        let found = platform_id(bsky, "public.api.bsky.app", "ana", body);
        assert_eq!(found, Some(("did:plc:z72i7hdynmk6r22z27h6tvur".into(), "did".into())));

        let keybase = RULES[7].check;
        let body = br#"{"status":{"code":0},"them":[{"id":"d6d6f7bd0f4a1e7c1a8e2e28b1e10b19","basics":{"username":"ana"}}]}"#;
        assert_eq!(platform_id(keybase, "keybase.io", "ana", body).unwrap().0, "d6d6f7bd0f4a1e7c1a8e2e28b1e10b19");
    }

    #[test]
    fn scopes_a_mastodon_id_to_its_server() {
        let body = br#"{"id":"109302837129853123","username":"ana","acct":"ana"}"#;
        let found = platform_id(LOOKUP, "Fosstodon.org", "ana", body);
        assert_eq!(found, Some(("109302837129853123".into(), "local@fosstodon.org".into())));
    }

    #[test]
    fn keeps_nothing_it_cannot_trust() {
        let gh = |body: &str| platform_id(GITHUB, "api.github.com", "ana", body.as_bytes());
        assert_eq!(gh(r#"{"login":"bia","id":1}"#), None, "another name");
        assert_eq!(gh(r#"{"id":1}"#), None, "no name");
        assert_eq!(gh(r#"{"login":"ana","id":1.5}"#), None, "a fraction");
        assert_eq!(gh(r#"{"login":"ana","id":"1 2"}"#), None, "whitespace");
        assert_eq!(gh(r#"{"login":"ana","id":""}"#), None, "empty");
        assert_eq!(gh(r#"{"login":"ana","id":true}"#), None, "not an id");
        assert_eq!(gh(&format!(r#"{{"login":"ana","id":"{}"}}"#, "9".repeat(MAX_ID + 1))), None, "too long");
        assert_eq!(gh("<html>ana</html>"), None, "not json");
        assert_eq!(gh(r#"{"login":"ana","id":-7}"#), Some(("-7".into(), "id".into())));

        let gists = "https://api.github.com/users/{account}/gists";
        assert_eq!(platform_id(gists, "api.github.com", "ana", br#"{"login":"ana","id":1}"#), None, "no rule");
    }

    #[test]
    fn a_host_wildcard_needs_a_fixed_host() {
        assert!(fits(RULES[8].check, LOOKUP));
        assert!(!fits(RULES[8].check, "https://{account}.example/api/v1/accounts/lookup?acct={account}"));
        assert!(!fits(RULES[8].check, "https://example.org/api/v1/accounts/lookup?acct={account}&x=1"));
        assert!(!fits(RULES[1].check, "http://gitlab.com/api/v4/users?username={account}"));
    }
}
