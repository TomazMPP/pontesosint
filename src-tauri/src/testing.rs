//! Shared by the tests of what the agent sends: a data folder with a run in
//! progress, and local servers that answer canned responses.

use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;
use url::Url;

use crate::db::Db;
use crate::egress::{Egress, Runs};
use crate::vault::Vault;

pub struct Home {
    pub db: Db,
    pub vault: Vault,
    pub runs: Runs,
    _dir: TempDir,
}

pub struct EgressRow {
    pub id: String,
    pub kind: String,
    pub host: String,
    pub method: String,
    pub path: String,
    pub body_sha256: String,
    pub bytes_out: i64,
    pub status: Option<i64>,
    pub bytes_in: Option<i64>,
}

impl Home {
    /// Run `run` in investigation `inv`, with a tool call `call` in progress.
    /// Run `other`, also running, is in a session of its own: a session has at
    /// most one open run.
    pub fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().to_path_buf()).unwrap();
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        let home = Self { db, vault, runs: Runs::default(), _dir: dir };
        home.sql(
            "INSERT INTO investigation(id, title, created_at, updated_at) VALUES ('inv', 'Caso', '2026', '2026');
             INSERT INTO agent_session(id, investigation_id, title, provider, model, created_at, updated_at)
               VALUES ('s', 'inv', 'Sessão', 'anthropic', 'model', '2026', '2026'),
                      ('s2', 'inv', 'Outra', 'anthropic', 'model', '2026', '2026');
             INSERT INTO agent_run(id, session_id, started_at) VALUES ('run', 's', '2026'), ('other', 's2', '2026');
             INSERT INTO agent_tool_call(id, run_id, step, tool, permission, input, status, started_at) VALUES
               ('call', 'run', 1, 'fetch_url', 'network', '{}', 'running', '2026'),
               ('denied', 'run', 1, 'fetch_url', 'network', '{}', 'denied', '2026'),
               ('other-run-call', 'other', 1, 'fetch_url', 'network', '{}', 'running', '2026');",
        );
        home
    }

    pub fn egress(&self) -> Egress<'_> {
        Egress { db: &self.db, vault: &self.vault, runs: &self.runs }
    }

    pub fn sql(&self, sql: &str) {
        self.db.with_conn(|c| Ok(c.execute_batch(sql)?)).unwrap();
    }

    pub fn count(&self, sql: &str) -> i64 {
        self.db.with_conn(|c| Ok(c.query_row(sql, [], |r| r.get(0))?)).unwrap()
    }

    pub fn egress_rows(&self) -> Vec<EgressRow> {
        self.db
            .with_conn(|c| {
                let mut stmt = c.prepare(
                    "SELECT id, kind, host, method, path, body_sha256, bytes_out, http_status, bytes_in
                     FROM agent_egress ORDER BY rowid",
                )?;
                let rows = stmt.query_map([], |r| {
                    Ok(EgressRow {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        host: r.get(2)?,
                        method: r.get(3)?,
                        path: r.get(4)?,
                        body_sha256: r.get(5)?,
                        bytes_out: r.get(6)?,
                        status: r.get(7)?,
                        bytes_in: r.get(8)?,
                    })
                })?;
                Ok(rows.collect::<Result<_, _>>()?)
            })
            .unwrap()
    }
}

/// A local address nobody answers yet.
pub async fn listen() -> (Url, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    (url, listener)
}

/// Accepts one connection and reads a whole request, body included.
pub async fn accept(listener: &TcpListener) -> (TcpStream, String) {
    let (mut sock, _) = listener.accept().await.unwrap();
    let mut seen = Vec::new();
    loop {
        let mut buf = [0; 8192];
        let n = sock.read(&mut buf).await.unwrap();
        seen.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&seen).into_owned();
        if n == 0 || complete(&text) {
            return (sock, text);
        }
    }
}

fn complete(request: &str) -> bool {
    let Some((head, body)) = request.split_once("\r\n\r\n") else { return false };
    let length = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:")?.trim().parse().ok());
    body.len() >= length.unwrap_or(0)
}

/// Answers one canned response per connection and returns the raw requests.
pub async fn serve(responses: Vec<String>) -> (Url, JoinHandle<Vec<String>>) {
    let (url, listener) = listen().await;
    let task = tokio::spawn(async move {
        let mut seen = Vec::new();
        for r in responses {
            let (mut sock, request) = accept(&listener).await;
            seen.push(request);
            let _ = sock.write_all(r.as_bytes()).await;
            let _ = sock.shutdown().await;
        }
        seen
    });
    (url, task)
}

pub fn response(status: &str, headers: &str, body: &str) -> String {
    format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}
