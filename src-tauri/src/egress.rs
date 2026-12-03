//! The agent's way out of this computer.
//!
//! Every request made for a run passes here first: the run must be running,
//! within its budget and allowed by the policy of its investigation, and the
//! exact body is logged in `agent_egress` before anything is sent. Cancellation
//! and the rules per host live in memory, per run.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use tokio::sync::watch;
use tokio::time::Instant;
use url::{Position, Url};

use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::vault::Vault;

/// Starts every refusal caused by a budget. `isRunLimit` in `src/lib/ipc.ts`
/// looks for it.
const LIMIT: &str = "Limite da execução atingido";
const CANCELLED: &str = "Execução cancelada.";

/// Requests a host takes at once; after that, one per `REFILL`.
const BURST: u32 = 3;
const REFILL: Duration = Duration::from_secs(1);
/// Longest `Retry-After` we keep, in seconds.
const MAX_RETRY_AFTER: u64 = 24 * 60 * 60;

pub struct Egress<'a> {
    pub db: &'a Db,
    pub vault: &'a Vault,
    pub runs: &'a Runs,
}

#[derive(Clone, Copy)]
pub enum Kind {
    Llm { local: bool },
    Search,
    Fetch,
    /// One request of a username scan. A scan is one call of the budget, however
    /// many sites it asks.
    Username,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Kind::Llm { .. } => "llm",
            Kind::Search => "search",
            Kind::Fetch => "fetch",
            Kind::Username => "username",
        }
    }
}

/// The row of `agent_tool_call` a network tool runs for.
#[derive(Clone, Copy)]
pub struct ToolCall<'a> {
    pub run_id: &'a str,
    pub id: &'a str,
}

/// A request about to leave.
pub struct Outgoing<'a> {
    pub run_id: &'a str,
    pub tool_call_id: Option<&'a str>,
    pub kind: Kind,
    pub method: &'a str,
    pub url: &'a Url,
    pub body: &'a [u8],
}

/// What came back, also when the exchange ended early.
#[derive(Debug, Default)]
pub struct Received {
    pub status: Option<u16>,
    pub bytes: u64,
}

// ------------------------------------------------------------------ log and limits

/// Limits kept in `agent_run.budget`. The ones the TypeScript loop enforces
/// share the same object and are ignored here.
#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Budget {
    steps: u32,
    network_calls: u32,
}

impl Default for Budget {
    fn default() -> Self {
        Self { steps: 25, network_calls: 40 }
    }
}

impl Egress<'_> {
    /// Checks the run and logs the request, in one transaction. Returns the id
    /// of the `agent_egress` row.
    pub fn record(&self, out: &Outgoing) -> AppResult<String> {
        self.db.with_conn(|c| {
            let tx = c.transaction()?;
            check_run(&tx, out.run_id, out.tool_call_id, out.kind)?;
            let counted = match out.kind {
                Kind::Llm { .. } => false,
                Kind::Search | Kind::Fetch => true,
                Kind::Username => !scan_started(&tx, out.run_id, out.tool_call_id)?,
            };
            let body = self.vault.put(out.body)?;
            let id = tx.query_row(
                "INSERT INTO agent_egress(id, run_id, tool_call_id, kind, host, method, path, body_sha256, bytes_out, sent_at)
                 VALUES (lower(hex(randomblob(16))), ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                 RETURNING id",
                params![
                    out.run_id,
                    out.tool_call_id,
                    out.kind.name(),
                    &out.url[Position::BeforeHost..Position::AfterPort],
                    out.method,
                    &out.url[Position::BeforePath..Position::AfterQuery],
                    body.sha256,
                    body.size as i64,
                ],
                |r| r.get(0),
            )?;
            if counted {
                tx.execute("UPDATE agent_run SET network_calls = network_calls + 1 WHERE id = ?1", [out.run_id])?;
            }
            tx.commit()?;
            Ok(id)
        })
    }

    /// The checks of `record`, without logging anything: to refuse a run
    /// before work that ends in requests begins.
    pub fn check(&self, call: ToolCall, kind: Kind) -> AppResult<()> {
        self.db.with_conn(|c| check_run(c, call.run_id, Some(call.id), kind))
    }

    /// Fills in the response of a logged request. The table accepts it once.
    pub fn answered(&self, egress_id: &str, got: &Received) -> AppResult<()> {
        self.db.with_conn(|c| {
            c.execute(
                "UPDATE agent_egress SET http_status = ?2, bytes_in = ?3 WHERE id = ?1",
                params![egress_id, got.status, got.bytes as i64],
            )?;
            Ok(())
        })
    }

    /// Marks that untrusted content is about to reach the run.
    pub fn taint(&self, call: ToolCall) -> AppResult<()> {
        self.db.with_conn(|c| {
            let tx = c.transaction()?;
            tx.execute("UPDATE agent_run SET tainted = 1 WHERE id = ?1", [call.run_id])?;
            tx.execute("UPDATE agent_tool_call SET tainted = 1 WHERE id = ?1", [call.id])?;
            tx.commit()?;
            Ok(())
        })
    }
}

fn check_run(c: &Connection, run_id: &str, tool_call_id: Option<&str>, kind: Kind) -> AppResult<()> {
    let run: Option<(String, Option<String>, Option<String>)> = c
        .query_row(
            "SELECT r.status, r.budget, s.investigation_id
             FROM agent_run r JOIN agent_session s ON s.id = r.session_id WHERE r.id = ?1",
            [run_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((status, budget, investigation)) = run else {
        return Err(AppError::msg("Execução do agente não encontrada."));
    };
    if status != "running" {
        return Err(AppError::msg("A execução do agente não está em andamento."));
    }
    if let Some(id) = tool_call_id {
        check_tool_call(c, run_id, id)?;
    }
    if let (Kind::Llm { local: false }, Some(id)) = (kind, &investigation) {
        check_local_only(c, id)?;
    }
    // A scan that already began was counted at its first request.
    if matches!(kind, Kind::Username) && scan_started(c, run_id, tool_call_id)? {
        return Ok(());
    }

    let budget: Budget = budget.map(|b| serde_json::from_str(&b)).transpose()?.unwrap_or_default();
    let (sql, limit, one, many) = match kind {
        Kind::Llm { .. } => {
            ("SELECT count(*) FROM agent_egress WHERE run_id = ?1 AND kind = 'llm'", budget.steps, "passo", "passos")
        }
        Kind::Search | Kind::Fetch | Kind::Username => {
            (NETWORK_CALLS, budget.network_calls, "chamada de rede", "chamadas de rede")
        }
    };
    let used: i64 = c.query_row(sql, [run_id], |r| r.get(0))?;
    if used >= i64::from(limit) {
        return Err(AppError::msg(limit_reached(limit, one, many)));
    }
    Ok(())
}

/// The limit as the panel and the TypeScript loop write it (`formatQuantity`
/// in `src/agent/numbers.ts`): a dot between thousands, and the noun in the
/// singular only for one.
fn limit_reached(limit: u32, one: &str, many: &str) -> String {
    let digits = limit.to_string();
    let mut count = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            count.push('.');
        }
        count.push(digit);
    }
    format!("{LIMIT}: {count} {}.", if limit == 1 { one } else { many })
}

/// Network calls of a run: each search and each fetch, redirects included,
/// and each username scan once.
const NETWORK_CALLS: &str = "SELECT
    (SELECT count(*) FROM agent_egress WHERE run_id = ?1 AND kind IN ('search', 'fetch'))
  + (SELECT count(DISTINCT coalesce(tool_call_id, id)) FROM agent_egress WHERE run_id = ?1 AND kind = 'username')";

/// Whether the scan of this call already logged a request.
fn scan_started(c: &Connection, run_id: &str, tool_call_id: Option<&str>) -> AppResult<bool> {
    let Some(id) = tool_call_id else { return Ok(false) };
    Ok(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_egress WHERE run_id = ?1 AND tool_call_id = ?2 AND kind = 'username')",
        [run_id, id],
        |r| r.get(0),
    )?)
}

/// A call that was denied, or still waits for a person, reaches no network.
fn check_tool_call(c: &Connection, run_id: &str, id: &str) -> AppResult<()> {
    let running: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_tool_call WHERE id = ?1 AND run_id = ?2 AND status = 'running')",
        [id, run_id],
        |r| r.get(0),
    )?;
    if running { Ok(()) } else { Err(AppError::msg("A chamada da ferramenta não está em andamento.")) }
}

/// Setting `agent.local_only.<investigation id>`. Anything but `false` is on.
fn check_local_only(c: &Connection, investigation: &str) -> AppResult<()> {
    let value: Option<String> = c
        .query_row("SELECT value FROM setting WHERE key = 'agent.local_only.' || ?1", [investigation], |r| r.get(0))
        .optional()?;
    if value.is_some_and(|v| v != "false") {
        return Err(AppError::msg("Esta investigação só permite o provedor local (Ollama)."));
    }
    Ok(())
}

// ------------------------------------------------------------------ runs in memory

pub type Cancel = watch::Receiver<bool>;

#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Run>>);

#[derive(Default)]
struct Run {
    cancel: watch::Sender<bool>,
    hosts: HashMap<String, Host>,
}

struct Host {
    closed: bool,
    /// When the token bucket is full again.
    full_at: Instant,
}

/// Whether a run may ask a host now.
#[derive(Debug, PartialEq)]
pub enum Turn {
    Wait(Duration),
    /// The host refused this run before.
    Closed,
}

impl Runs {
    /// Each change under the lock is a field set or an entry added, so what a
    /// panic leaves behind is a state the runs could be in: the lock is taken
    /// back instead of failing every request until a restart.
    fn with<T>(&self, run_id: &str, f: impl FnOnce(&mut Run) -> T) -> AppResult<T> {
        let mut runs = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(f(runs.entry(run_id.to_string()).or_default()))
    }

    /// Follows the cancellation of a run. Fails when it was already cancelled.
    pub fn subscribe(&self, run_id: &str) -> AppResult<Cancel> {
        let cancel = self.with(run_id, |r| r.cancel.subscribe())?;
        if *cancel.borrow() {
            return Err(AppError::msg(CANCELLED));
        }
        Ok(cancel)
    }

    /// Cancels a run for good. `false` when nothing was in flight.
    pub fn cancel(&self, run_id: &str) -> AppResult<bool> {
        self.with(run_id, |r| {
            r.cancel.send_replace(true);
            r.cancel.receiver_count() > 0
        })
    }

    /// Whether a request of any run is in flight: each one follows the
    /// cancellation of its run, from before it is logged until its answer is.
    pub fn in_flight(&self) -> AppResult<bool> {
        let runs = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(runs.values().any(|r| r.cancel.receiver_count() > 0))
    }

    fn with_host<T>(&self, run_id: &str, host: &str, f: impl FnOnce(&mut Host, Instant) -> T) -> AppResult<T> {
        let now = Instant::now();
        self.with(run_id, |r| {
            f(r.hosts.entry(host.to_string()).or_insert(Host { closed: false, full_at: now }), now)
        })
    }

    /// Takes a token of the host's bucket, unless the wait would exceed `max`.
    pub fn turn(&self, run_id: &str, host: &str, max: Duration) -> AppResult<Turn> {
        self.with_host(run_id, host, |h, now| {
            if h.closed {
                return Turn::Closed;
            }
            let full_at = h.full_at.max(now) + REFILL;
            let wait = (full_at - now).saturating_sub(BURST * REFILL);
            if wait <= max {
                h.full_at = full_at;
            }
            Turn::Wait(wait)
        })
    }

    /// The host refused: no more requests to it in this run.
    pub fn close_host(&self, run_id: &str, host: &str) -> AppResult<()> {
        self.with_host(run_id, host, |h, _| h.closed = true)
    }

    /// Honors `Retry-After`. A value that is not a number of seconds closes the host.
    pub fn hold_host(&self, run_id: &str, host: &str, retry_after: &str) -> AppResult<()> {
        self.with_host(run_id, host, |h, now| match retry_after.trim().parse::<u64>() {
            Ok(s) => h.full_at = now + Duration::from_secs(s.min(MAX_RETRY_AFTER)) + (BURST - 1) * REFILL,
            Err(_) => h.closed = true,
        })
    }
}

/// A restore swaps the database under the agent, so it waits until the agent
/// does nothing: no request in flight, and no run `running` in the database
/// (its loop is about to write again; one left by a crash is closed when the
/// agent workspace opens). A run waiting for approval does nothing until the
/// person decides, and the app reloads after a restore, so it does not count.
///
/// It reads the live connection, so the restore can run it under the lock it
/// swaps the database with: a run started after the check then has to wait.
pub fn ready_for_restore(live: &Connection, runs: &Runs) -> AppResult<()> {
    let running: i64 = live.query_row("SELECT count(*) FROM agent_run WHERE status = 'running'", [], |r| r.get(0))?;
    if running > 0 || runs.in_flight()? {
        return Err(AppError::msg(
            "O agente está trabalhando. Pare a execução no painel do agente, ou espere que termine, antes de restaurar um backup.",
        ));
    }
    Ok(())
}

/// Runs `f` until the run is cancelled.
pub async fn or_cancelled<T>(cancel: &mut Cancel, f: impl Future<Output = T>) -> AppResult<T> {
    let stopped = async {
        let _ = cancel.wait_for(|c| *c).await;
    };
    tokio::select! {
        biased;
        _ = stopped => Err(AppError::msg(CANCELLED)),
        v = f => Ok(v),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Home;

    fn url(u: &str) -> Url {
        Url::parse(u).unwrap()
    }

    fn llm<'a>(run_id: &'a str, url: &'a Url, local: bool) -> Outgoing<'a> {
        Outgoing { run_id, tool_call_id: None, kind: Kind::Llm { local }, method: "POST", url, body: b"{}" }
    }

    fn fetch<'a>(call: &'a str, url: &'a Url) -> Outgoing<'a> {
        Outgoing { run_id: "run", tool_call_id: Some(call), kind: Kind::Fetch, method: "GET", url, body: b"" }
    }

    fn error(r: AppResult<String>) -> String {
        r.unwrap_err().to_string()
    }

    #[test]
    fn only_a_running_run_and_call_reach_the_network() {
        let home = Home::new();
        let u = url("https://example.com/a?b=1");
        let out = home.egress();
        out.record(&llm("run", &u, false)).unwrap();
        assert!(error(out.record(&llm("none", &u, false))).contains("não encontrada"));
        assert!(error(out.record(&fetch("denied", &u))).contains("chamada da ferramenta"));
        assert!(error(out.record(&fetch("other-run-call", &u))).contains("chamada da ferramenta"));
        home.sql("UPDATE agent_run SET status = 'waiting_approval'");
        assert!(error(out.record(&llm("run", &u, false))).contains("não está em andamento"));
        assert_eq!(home.count("SELECT count(*) FROM agent_egress"), 1);
    }

    #[test]
    fn budgets_stop_the_run() {
        let home = Home::new();
        let u = url("https://example.com/");
        let out = home.egress();
        home.sql("UPDATE agent_run SET budget = '{\"steps\":1,\"networkCalls\":2,\"minutes\":15}'");
        out.record(&llm("run", &u, false)).unwrap();
        assert_eq!(error(out.record(&llm("run", &u, false))), format!("{LIMIT}: 1 passo."));
        out.record(&fetch("call", &u)).unwrap();
        out.record(&fetch("call", &u)).unwrap();
        assert_eq!(error(out.record(&fetch("call", &u))), format!("{LIMIT}: 2 chamadas de rede."));
        assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 2);
        // A budget that cannot be read is not "no budget".
        home.sql("UPDATE agent_run SET budget = '{\"steps\":\"many\"}'");
        assert!(out.record(&llm("run", &u, false)).is_err());
        home.sql("UPDATE agent_run SET budget = NULL");
        out.record(&llm("run", &u, false)).unwrap();
    }

    #[test]
    fn a_limit_agrees_in_number_and_separates_thousands() {
        assert_eq!(limit_reached(1, "passo", "passos"), format!("{LIMIT}: 1 passo."));
        assert_eq!(limit_reached(0, "chamada de rede", "chamadas de rede"), format!("{LIMIT}: 0 chamadas de rede."));
        assert_eq!(limit_reached(1, "chamada de rede", "chamadas de rede"), format!("{LIMIT}: 1 chamada de rede."));
        assert_eq!(limit_reached(999, "passo", "passos"), format!("{LIMIT}: 999 passos."));
        assert_eq!(limit_reached(1_000, "passo", "passos"), format!("{LIMIT}: 1.000 passos."));
        assert_eq!(limit_reached(4_294_967_295, "passo", "passos"), format!("{LIMIT}: 4.294.967.295 passos."));
    }

    #[test]
    fn a_username_scan_is_one_network_call() {
        let home = Home::new();
        home.sql(
            "UPDATE agent_run SET budget = '{\"networkCalls\":2}';
             INSERT INTO agent_tool_call(id, run_id, step, tool, permission, input, status, started_at) VALUES
               ('scan', 'run', 2, 'username_scan', 'network', '{}', 'running', '2026'),
               ('scan2', 'run', 3, 'username_scan', 'network', '{}', 'running', '2026');",
        );
        let out = home.egress();
        let site = |n: usize| url(&format!("https://site{n}.test/u/ana"));
        let scan = |call: &'static str, u: &Url| {
            out.record(&Outgoing { run_id: "run", tool_call_id: Some(call), kind: Kind::Username, method: "GET", url: u, body: b"" })
        };

        out.check(ToolCall { run_id: "run", id: "scan" }, Kind::Username).unwrap();
        for n in 0..5 {
            scan("scan", &site(n)).unwrap();
        }
        assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 1);
        assert_eq!(home.count("SELECT count(*) FROM agent_egress WHERE kind = 'username'"), 5);

        out.record(&fetch("call", &site(9))).unwrap();
        let full = format!("{LIMIT}: 2 chamadas de rede.");
        assert_eq!(error(out.record(&fetch("call", &site(9)))), full);
        // A new scan is refused before it begins; the one that began goes on.
        assert_eq!(out.check(ToolCall { run_id: "run", id: "scan2" }, Kind::Username).unwrap_err().to_string(), full);
        assert_eq!(error(scan("scan2", &site(0))), full);
        scan("scan", &site(5)).unwrap();
        assert_eq!(home.count("SELECT network_calls FROM agent_run WHERE id = 'run'"), 2);

        // It still needs a running run and call.
        home.sql("UPDATE agent_tool_call SET status = 'ok' WHERE id = 'scan'");
        assert!(error(scan("scan", &site(6))).contains("chamada da ferramenta"));
        home.sql("UPDATE agent_tool_call SET status = 'running' WHERE id = 'scan'; UPDATE agent_run SET status = 'cancelled'");
        assert!(error(scan("scan", &site(6))).contains("não está em andamento"));
        assert_eq!(home.count("SELECT count(*) FROM agent_egress WHERE kind = 'username'"), 6);
    }

    #[test]
    fn an_investigation_can_require_the_local_provider() {
        let home = Home::new();
        let u = url("https://example.com/");
        let out = home.egress();
        for (value, cloud_allowed) in [("true", false), ("null", false), ("\"x\"", false), ("false", true)] {
            home.sql(&format!("INSERT OR REPLACE INTO setting(key, value) VALUES ('agent.local_only.inv', '{value}')"));
            assert_eq!(out.record(&llm("run", &u, false)).is_ok(), cloud_allowed, "{value}");
            out.record(&llm("run", &u, true)).unwrap();
        }
    }

    #[test]
    fn the_log_keeps_the_exact_request() {
        let home = Home::new();
        let out = home.egress();
        let u = url("https://example.com:8443/a/b?c=d#e");
        let id = out.record(&fetch("call", &u)).unwrap();
        let row = home.egress_rows().remove(0);
        assert_eq!((row.host.as_str(), row.path.as_str()), ("example.com:8443", "/a/b?c=d"));
        assert_eq!((row.kind.as_str(), row.method.as_str()), ("fetch", "GET"));
        assert_eq!((row.status, row.bytes_in), (None, None));
        out.answered(&id, &Received { status: Some(200), bytes: 10 }).unwrap();
        assert!(out.answered(&id, &Received { status: Some(500), bytes: 0 }).is_err(), "filled in once");
        out.taint(ToolCall { run_id: "run", id: "call" }).unwrap();
        assert_eq!(home.count("SELECT tainted FROM agent_run WHERE id = 'run'"), 1);
        assert_eq!(home.count("SELECT tainted FROM agent_tool_call WHERE id = 'call'"), 1);
        assert_eq!(home.count("SELECT count(*) FROM agent_run WHERE tainted"), 1);
    }

    #[tokio::test]
    async fn cancelling_is_final_for_the_run() {
        let runs = Runs::default();
        assert!(!runs.cancel("idle").unwrap());
        assert!(runs.subscribe("idle").is_err());
        let mut cancel = runs.subscribe("busy").unwrap();
        assert!(runs.cancel("busy").unwrap());
        assert!(or_cancelled(&mut cancel, std::future::pending::<()>()).await.is_err());
        runs.subscribe("another").unwrap();
    }

    #[test]
    fn a_restore_waits_for_the_agent() {
        let home = Home::new();
        let ready = || home.db.with_conn(|c| ready_for_restore(c, &home.runs));
        assert!(ready().unwrap_err().to_string().contains("O agente está trabalhando"), "runs are running");

        home.sql("UPDATE agent_run SET status = 'completed'");
        ready().unwrap();
        home.sql("UPDATE agent_run SET status = 'waiting_approval' WHERE id = 'run'");
        ready().unwrap();

        // A request still in flight, even of a run the database closed.
        let request = home.runs.subscribe("run").unwrap();
        assert!(ready().is_err());
        drop(request);
        ready().unwrap();

        home.sql("UPDATE agent_run SET status = 'running' WHERE id = 'other'");
        assert!(ready().is_err());
    }

    #[test]
    fn hosts_have_a_bucket_and_can_close() {
        let runs = Runs::default();
        let max = Duration::from_secs(30);
        let turn = |host| runs.turn("run", host, max).unwrap();
        for _ in 0..BURST {
            assert_eq!(turn("a.test"), Turn::Wait(Duration::ZERO));
        }
        assert!(matches!(turn("a.test"), Turn::Wait(w) if w > Duration::ZERO && w <= REFILL));
        assert_eq!(turn("b.test"), Turn::Wait(Duration::ZERO));

        runs.hold_host("run", "b.test", "3600").unwrap();
        for _ in 0..2 {
            assert!(matches!(turn("b.test"), Turn::Wait(w) if w > max && w <= Duration::from_secs(3600)));
        }
        runs.hold_host("run", "c.test", "99999999999999999").unwrap();
        runs.hold_host("run", "d.test", "Wed, 02 Dec 2026 10:00:00 GMT").unwrap();
        assert_eq!(turn("d.test"), Turn::Closed);
        runs.close_host("run", "a.test").unwrap();
        assert_eq!(turn("a.test"), Turn::Closed);
        assert_eq!(runs.turn("other", "a.test", max).unwrap(), Turn::Wait(Duration::ZERO));
    }
}
