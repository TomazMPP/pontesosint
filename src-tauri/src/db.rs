//! SQLite access for the app.
//!
//! One connection behind a mutex, taken back after a panic the way a restart
//! would find it (see `Db::lock`). Domain logic lives in TypeScript and talks
//! to SQLite through three thin commands (`db_select`, `db_execute`,
//! `db_batch`). Statements arriving through that bridge are compiled under a
//! SQLite authorizer that only permits plain reads and row writes: no DDL,
//! ATTACH, PRAGMA, transaction control or extension loading, and no tampering
//! with the audit log or the migration ledger. Rust-internal statements
//! (migrations, maintenance) run without those limits.
//!
//! Migrations are plain SQL files shared with the TypeScript test suite and
//! embedded here at compile time.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, params_from_iter};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

use crate::error::{AppError, AppResult};

/// Ordered list of migrations. Never edit a migration that has shipped;
/// append a new file instead.
pub const MIGRATIONS: &[(&str, &str)] = &[
    ("0001_init", include_str!("../migrations/0001_init.sql")),
    ("0002_machine_no_fact", include_str!("../migrations/0002_machine_no_fact.sql")),
    ("0003_human_decisions", include_str!("../migrations/0003_human_decisions.sql")),
    ("0004_canvas", include_str!("../migrations/0004_canvas.sql")),
    ("0005_tool_outcomes", include_str!("../migrations/0005_tool_outcomes.sql")),
    ("0006_reports", include_str!("../migrations/0006_reports.sql")),
    ("0007_agent_log", include_str!("../migrations/0007_agent_log.sql")),
    ("0008_citation_search", include_str!("../migrations/0008_citation_search.sql")),
    ("0009_agent_run_guards", include_str!("../migrations/0009_agent_run_guards.sql")),
    ("0010_agent_session_rules", include_str!("../migrations/0010_agent_session_rules.sql")),
    ("0011_entity_keys", include_str!("../migrations/0011_entity_keys.sql")),
];

/// Upper bound on rows a single bridge SELECT may return.
const MAX_ROWS: usize = 50_000;

pub type Row = Map<String, Json>;

pub struct Db {
    conn: Mutex<Connection>,
    /// True while a bridge statement is being prepared or stepped.
    bridge: Arc<AtomicBool>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    /// An empty database in memory with only these migrations applied.
    pub fn at(migrations: &[(&str, &str)]) -> AppResult<Self> {
        let db = Self::init(Connection::open_in_memory()?)?;
        db.apply(migrations)?;
        Ok(db)
    }

    fn init(mut conn: Connection) -> AppResult<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA trusted_schema = OFF;",
        )?;
        let bridge = Arc::new(AtomicBool::new(false));
        let flag = bridge.clone();
        conn.authorizer(Some(move |ctx: AuthContext<'_>| {
            if flag.load(Ordering::SeqCst) { authorize_bridge(&ctx.action) } else { Authorization::Allow }
        }))?;
        Ok(Self { conn: Mutex::new(conn), bridge })
    }

    pub fn with_conn<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut guard = self.lock()?;
        f(&mut guard)
    }

    /// The connection, also after a panic in an earlier holder poisoned the
    /// lock. Nothing is kept in memory around the connection but the bridge
    /// flag, so the only thing a panic can leave half done is a transaction.
    /// A rusqlite `Transaction` rolls back as the panic unwinds, and the
    /// backup API rolls back an unfinished copy; a transaction still open
    /// here is rolled back too. That is what a restart would find: the last
    /// commit, and the bridge limits off. If the rollback fails the lock
    /// stays poisoned and the next caller tries again.
    fn lock(&self) -> AppResult<MutexGuard<'_, Connection>> {
        let conn = match self.conn.lock() {
            Ok(conn) => return Ok(conn),
            Err(poisoned) => poisoned.into_inner(),
        };
        self.bridge.store(false, Ordering::SeqCst);
        if !conn.is_autocommit() {
            conn.execute_batch("ROLLBACK").map_err(|_| AppError::msg("database lock poisoned"))?;
        }
        self.conn.clear_poison();
        Ok(conn)
    }

    /// Current time in the format every table uses.
    pub fn now(&self) -> AppResult<String> {
        self.with_conn(|c| Ok(c.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| r.get(0))?))
    }

    /// Applies pending migrations inside one transaction each.
    pub fn migrate(&self) -> AppResult<Vec<String>> {
        self.apply(MIGRATIONS)
    }

    fn apply(&self, migrations: &[(&str, &str)]) -> AppResult<Vec<String>> {
        self.with_conn(|conn| {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS _migrations (
                    name TEXT PRIMARY KEY,
                    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
                 );",
            )?;
            let mut applied = Vec::new();
            for (name, sql) in migrations {
                let done: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM _migrations WHERE name = ?1)",
                    [name],
                    |r| r.get(0),
                )?;
                if done {
                    continue;
                }
                let tx = conn.transaction()?;
                tx.execute_batch(sql)?;
                tx.execute("INSERT INTO _migrations(name) VALUES (?1)", [name])?;
                tx.commit()?;
                applied.push((*name).to_string());
            }
            Ok(applied)
        })
    }

    /// Runs `f` with the bridge restrictions active.
    fn as_bridge<T>(&self, f: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
        struct Reset<'a>(&'a AtomicBool);
        impl Drop for Reset<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        self.bridge.store(true, Ordering::SeqCst);
        let _reset = Reset(&self.bridge);
        f()
    }

    pub fn bridge_select(&self, stmt: &Statement) -> AppResult<Vec<Row>> {
        self.with_conn(|conn| self.as_bridge(|| select(conn, stmt)))
    }

    pub fn bridge_execute(&self, stmt: &Statement) -> AppResult<ExecResult> {
        self.with_conn(|conn| self.as_bridge(|| execute(conn, stmt)))
    }

    /// Runs every statement in one transaction; all or nothing.
    pub fn bridge_batch(&self, stmts: &[Statement]) -> AppResult<Vec<ExecResult>> {
        self.with_conn(|conn| {
            let tx = conn.transaction()?;
            let mut results = Vec::with_capacity(stmts.len());
            for s in stmts {
                results.push(self.as_bridge(|| execute(&tx, s))?);
            }
            tx.commit()?;
            Ok(results)
        })
    }
}

const READ_PRAGMAS: &[&str] = &["data_version", "page_size", "page_count", "freelist_count", "schema_version"];

/// Policy for statements that come from the webview.
fn authorize_bridge(action: &AuthAction<'_>) -> Authorization {
    use AuthAction::*;
    // agent_egress records what left this computer; only Rust writes it.
    const PROTECTED: &[&str] = &["_migrations", "sqlite_master", "sqlite_schema", "agent_egress"];
    match action {
        Select | Read { .. } | Recursive => Authorization::Allow,
        Insert { table_name } => {
            if PROTECTED.contains(table_name) { Authorization::Deny } else { Authorization::Allow }
        }
        Update { table_name, .. } | Delete { table_name } => {
            if PROTECTED.contains(table_name) || *table_name == "audit_log" {
                Authorization::Deny
            } else {
                Authorization::Allow
            }
        }
        Function { function_name } => {
            if function_name.eq_ignore_ascii_case("load_extension") {
                Authorization::Deny
            } else {
                Authorization::Allow
            }
        }
        // FTS5 reads a few pragmas internally while the bridge statement runs.
        // Reads only: a pragma with a value is a write and is denied.
        Pragma { pragma_name, pragma_value: None } if READ_PRAGMAS.contains(pragma_name) => Authorization::Allow,
        // DDL, ATTACH/DETACH, other PRAGMAs, transactions, savepoints, VACUUM
        // and anything unknown stay on the Rust side.
        _ => Authorization::Deny,
    }
}

#[derive(Debug, Deserialize)]
pub struct Statement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Json>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecResult {
    pub changes: usize,
    pub last_insert_rowid: i64,
}

fn to_sql_value(v: &Json) -> AppResult<Value> {
    Ok(match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(i64::from(*b)),
        Json::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::Integer(i)
            } else if let Some(f) = n.as_f64() {
                Value::Real(f)
            } else {
                return Err(AppError::msg("numeric parameter out of range"));
            }
        }
        Json::String(s) => Value::Text(s.clone()),
        // Arrays and objects are stored as JSON text (SQLite JSON1 reads them).
        other => Value::Text(other.to_string()),
    })
}

fn to_json(v: ValueRef<'_>) -> Json {
    match v {
        ValueRef::Null => Json::Null,
        ValueRef::Integer(i) => Json::from(i),
        ValueRef::Real(f) => Json::from(f),
        ValueRef::Text(t) => Json::String(String::from_utf8_lossy(t).into_owned()),
        // Blobs never cross the bridge as raw bytes; evidence lives in the vault.
        ValueRef::Blob(b) => Json::String(hex::encode(b)),
    }
}

fn params(stmt: &Statement) -> AppResult<Vec<Value>> {
    stmt.params.iter().map(to_sql_value).collect()
}

// Bridge statements are prepared fresh (not cached) so every one of them is
// compiled under the authorizer that is active at that moment.

pub(crate) fn select(conn: &Connection, stmt: &Statement) -> AppResult<Vec<Row>> {
    let mut prepared = conn.prepare(&stmt.sql)?;
    if !prepared.readonly() {
        return Err(AppError::msg("db_select only accepts read-only statements"));
    }
    let names: Vec<String> = prepared.column_names().map(str::to_string).collect();
    let mut rows = prepared.query(params_from_iter(params(stmt)?))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        if out.len() == MAX_ROWS {
            return Err(AppError::msg(format!("query returned more than {MAX_ROWS} rows; add a LIMIT")));
        }
        let mut obj = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            obj.insert(name.clone(), to_json(row.get_ref(i)?));
        }
        out.push(obj);
    }
    Ok(out)
}

fn execute(conn: &Connection, stmt: &Statement) -> AppResult<ExecResult> {
    let mut prepared = conn.prepare(&stmt.sql)?;
    let changes = prepared.execute(params_from_iter(params(stmt)?))?;
    Ok(ExecResult { changes, last_insert_rowid: conn.last_insert_rowid() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn st(sql: &str, params: Vec<Json>) -> Statement {
        Statement { sql: sql.into(), params }
    }

    fn db() -> Db {
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        db
    }

    const NOW: &str = "2026-12-02T00:00:00.000Z";

    #[test]
    fn migrations_apply_once() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(db.migrate().unwrap().len(), MIGRATIONS.len());
        assert!(db.migrate().unwrap().is_empty());
    }

    #[test]
    fn select_rejects_writes_and_batch_is_atomic() {
        let db = db();
        let ins = "INSERT INTO tag (id, name) VALUES (?1, ?2)";
        assert!(db.bridge_select(&st(ins, vec![json!("a"), json!("x")])).is_err());
        let bad = vec![st(ins, vec![json!("a"), json!("x")]), st(ins, vec![json!("a"), json!("y")])];
        assert!(db.bridge_batch(&bad).is_err());
        let rows = db.bridge_select(&st("SELECT count(*) AS n FROM tag", vec![])).unwrap();
        assert_eq!(rows[0]["n"], json!(0));
        db.bridge_batch(&[st(ins, vec![json!("b"), json!("y")])]).unwrap();
        let rows = db.bridge_select(&st("SELECT id, name FROM tag", vec![])).unwrap();
        assert_eq!(rows[0]["name"], json!("y"));
    }

    #[test]
    fn bridge_cannot_escape_its_sandbox() {
        const EGRESS: &str = "INSERT INTO agent_egress (id, kind, host, method, path, body_sha256, bytes_out, sent_at)
             VALUES ('x', 'llm', 'h', 'POST', '/', printf('%064d', 0), 1, 'now')";
        let db = db();
        for sql in [
            "DROP TABLE entity",
            "CREATE TABLE x (a)",
            "ALTER TABLE entity ADD COLUMN x",
            "ATTACH DATABASE 'evil.db' AS evil",
            "PRAGMA foreign_keys = OFF",
            "PRAGMA writable_schema = ON",
            "BEGIN",
            "COMMIT",
            "SAVEPOINT s",
            "VACUUM",
            "DELETE FROM audit_log",
            "UPDATE audit_log SET actor = 'x'",
            "DELETE FROM _migrations",
            "DELETE FROM agent_egress",
            "UPDATE agent_egress SET host = 'x'",
            EGRESS,
            "SELECT load_extension('x')",
            "CREATE TRIGGER t AFTER INSERT ON tag BEGIN SELECT 1; END",
        ] {
            assert!(db.bridge_execute(&st(sql, vec![])).is_err(), "bridge accepted: {sql}");
        }
        // BEGIN is "read-only" to SQLite, so db_select must refuse it too.
        assert!(db.bridge_select(&st("BEGIN", vec![])).is_err());
        // Internal statements are not restricted.
        db.with_conn(|c| Ok(c.execute_batch("PRAGMA foreign_keys = ON;")?)).unwrap();
        db.with_conn(|c| Ok(c.execute_batch(EGRESS)?)).unwrap();
    }

    #[test]
    fn search_index_follows_rows_under_the_authorizer() {
        let db = db();
        let insert = st(
            "INSERT INTO entity (id, type, label, data, created_at, updated_at)
             VALUES (?1, 'account', ?2, ?3, ?4, ?4)",
            vec![json!("e1"), json!("João Silva"), json!({"handle": "jsilva_88"}), json!(NOW)],
        );
        db.bridge_execute(&insert).unwrap();
        let q = |m: &str, table: &str| {
            let sql = format!(
                "SELECT d.ref_id FROM {table} f JOIN search_doc d ON d.rowid = f.rowid WHERE {table} MATCH ?1"
            );
            db.bridge_select(&st(&sql, vec![json!(m)])).unwrap().len()
        };
        assert_eq!(q("joao", "search_fts"), 1, "diacritics are folded");
        assert_eq!(q("silva_8", "search_tri"), 1, "trigram substring match");

        db.bridge_execute(&st("UPDATE entity SET label = 'Maria' WHERE id = 'e1'", vec![])).unwrap();
        assert_eq!(q("joao", "search_fts"), 0);
        assert_eq!(q("maria", "search_fts"), 1);

        db.bridge_execute(&st("UPDATE entity SET deleted_at = ?1 WHERE id = 'e1'", vec![json!(NOW)]))
            .unwrap();
        assert_eq!(q("maria", "search_fts"), 0, "soft-deleted rows leave the index");

        db.bridge_execute(&st("DELETE FROM entity WHERE id = 'e1'", vec![])).unwrap();
        let n = db.bridge_select(&st("SELECT count(*) AS n FROM search_doc", vec![])).unwrap();
        assert_eq!(n[0]["n"], json!(0));

        db.bridge_execute(&st(
            "INSERT INTO evidence (id, kind, title, collected_at, created_at, updated_at)
             VALUES ('ev', 'text', 'T', ?1, ?1, ?1)",
            vec![json!(NOW)],
        ))
        .unwrap();
        db.bridge_execute(&st(
            "INSERT INTO citation (id, evidence_id, target_type, target_id, quote, created_at)
             VALUES ('c1', 'ev', 'entity', 'e1', 'Olinda', ?1)",
            vec![json!(NOW)],
        ))
        .unwrap();
        assert_eq!(q("olinda", "search_fts"), 1, "quotes belong to the evidence");
        db.bridge_execute(&st("DELETE FROM citation WHERE id = 'c1'", vec![])).unwrap();
        assert_eq!(q("olinda", "search_fts"), 0);
    }

    #[test]
    fn machines_cannot_assert_facts_and_evidence_is_immutable() {
        let db = db();
        db.bridge_execute(&st(
            "INSERT INTO entity (id, type, label, created_at, updated_at) VALUES ('p', 'person', 'P', ?1, ?1)",
            vec![json!(NOW)],
        ))
        .unwrap();
        let fact = st(
            "INSERT INTO attribute (id, entity_id, prop, value, status, origin, updated_by, created_at, updated_at)
             VALUES ('a1', 'p', 'full_name', 'X', 'fact', 'agent', 'agent:run1', ?1, ?1)",
            vec![json!(NOW)],
        );
        assert!(db.bridge_execute(&fact).is_err());
        db.bridge_execute(&st(
            "INSERT INTO attribute (id, entity_id, prop, value, status, origin, updated_by, created_at, updated_at)
             VALUES ('a2', 'p', 'full_name', 'X', 'claim', 'agent', 'agent:run1', ?1, ?1)",
            vec![json!(NOW)],
        ))
        .unwrap();
        let promote = st("UPDATE attribute SET status = 'fact', updated_by = 'agent:run1' WHERE id = 'a2'", vec![]);
        assert!(db.bridge_execute(&promote).is_err());
        let human = st("UPDATE attribute SET status = 'fact', updated_by = 'user' WHERE id = 'a2'", vec![]);
        db.bridge_execute(&human).unwrap();

        let tool_row = |id: &str, status: &str| {
            st(
                "INSERT INTO attribute (id, entity_id, prop, value, status, origin, updated_by, created_at, updated_at)
                 VALUES (?1, 'p', 'full_name', 'X', ?2, 'tool', 'tool:run1', ?3, ?3)",
                vec![json!(id), json!(status), json!(NOW)],
            )
        };
        assert!(db.bridge_execute(&tool_row("a3", "fact")).is_err());
        db.bridge_execute(&tool_row("a4", "claim")).unwrap();
        let promote = st("UPDATE attribute SET status = 'fact', updated_by = 'tool:run1' WHERE id = 'a4'", vec![]);
        assert!(db.bridge_execute(&promote).is_err());

        let sha = "a".repeat(64);
        db.bridge_execute(&st(
            "INSERT INTO evidence (id, kind, title, collected_at, sha256, created_at, updated_at)
             VALUES ('ev', 'text', 'T', ?1, ?2, ?1, ?1)",
            vec![json!(NOW), json!(sha)],
        ))
        .unwrap();
        let tamper = st("UPDATE evidence SET sha256 = ?1 WHERE id = 'ev'", vec![json!("b".repeat(64))]);
        assert!(db.bridge_execute(&tamper).is_err());
        let backdate = st("UPDATE evidence SET collected_at = '2020-01-01T00:00:00.000Z' WHERE id = 'ev'", vec![]);
        assert!(db.bridge_execute(&backdate).is_err());
    }

    /// Runs `f` under the lock, where it panics as a bug would.
    fn panics_under_the_lock(db: &Db, f: impl FnOnce(&mut Connection)) {
        let unwound = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            db.with_conn(|conn| {
                f(conn);
                Ok(())
            })
        }));
        assert!(unwound.is_err());
        assert!(db.conn.is_poisoned());
    }

    #[test]
    fn a_panic_under_the_lock_leaves_what_a_restart_would() {
        let db = db();
        let tags = || db.with_conn(|c| Ok(c.query_row("SELECT count(*) FROM tag", [], |r| r.get::<_, i64>(0))?));
        let insert = "INSERT INTO tag (id, name) VALUES ('a', 'x')";

        // A rusqlite transaction rolls back as the panic unwinds.
        panics_under_the_lock(&db, |conn| {
            let tx = conn.transaction().unwrap();
            tx.execute(insert, []).unwrap();
            panic!("a bug inside a transaction");
        });
        assert_eq!(tags().unwrap(), 0);
        assert!(!db.conn.is_poisoned());

        // One begun by hand is still open when the lock is taken back.
        panics_under_the_lock(&db, |conn| {
            conn.execute_batch(&format!("BEGIN; {insert};")).unwrap();
            panic!("a bug inside a transaction begun by hand");
        });
        assert_eq!(tags().unwrap(), 0);
        assert!(db.with_conn(|c| Ok(c.is_autocommit())).unwrap());

        // The bridge limits do not outlive a panic in a bridge statement.
        panics_under_the_lock(&db, |_| {
            let _ = db.as_bridge(|| -> AppResult<()> { panic!("a bug in the bridge") });
        });
        exec(&db, "PRAGMA user_version = 1").unwrap();

        // Nor does a flag the unwinding did not turn off: the lock does.
        panics_under_the_lock(&db, |_| {
            db.bridge.store(true, Ordering::SeqCst);
            panic!("a bug with the bridge flag on");
        });
        exec(&db, "PRAGMA user_version = 2").unwrap();

        db.bridge_execute(&st(insert, vec![])).unwrap();
        assert_eq!(tags().unwrap(), 1);
    }

    fn exec(db: &Db, sql: &str) -> AppResult<()> {
        db.with_conn(|c| Ok(c.execute_batch(sql)?))
    }

    fn pairs(db: &Db, sql: &str) -> Vec<(String, String)> {
        db.with_conn(|c| {
            let mut stmt = c.prepare(sql)?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        })
        .unwrap()
    }

    fn owned(rows: &[(&str, &str)]) -> Vec<(String, String)> {
        rows.iter().map(|(a, b)| ((*a).to_string(), (*b).to_string())).collect()
    }

    const SESSIONS: &str = "INSERT INTO agent_session (id, title, provider, model, created_at, updated_at)
        VALUES ('s', 'S', 'anthropic', 'm', '2026', '2026'), ('t', 'T', 'anthropic', 'm', '2026', '2026');";

    #[test]
    fn migration_0009_keeps_only_the_newest_open_run_of_a_session() {
        let db = Db::at(&MIGRATIONS[..8]).unwrap();
        exec(&db, SESSIONS).unwrap();
        exec(
            &db,
            "INSERT INTO agent_run (id, session_id, status, error, started_at) VALUES
               ('r0', 's', 'completed', NULL, '2026'), ('r1', 's', 'running', NULL, '2026'),
               ('r2', 's', 'waiting_approval', 'antes', '2026'), ('r3', 's', 'running', NULL, '2026'),
               ('t1', 't', 'running', NULL, '2026');
             INSERT INTO agent_tool_call (id, run_id, step, tool, permission, input, status, started_at) VALUES
               ('c1', 'r1', 1, 'fetch_url', 'network', '{}', 'running', '2026'),
               ('c1ok', 'r1', 1, 'fetch_url', 'network', '{}', 'ok', '2026'),
               ('c2', 'r2', 1, 'merge', 'destructive', '{}', 'awaiting_approval', '2026'),
               ('c3', 'r3', 1, 'fetch_url', 'network', '{}', 'running', '2026');
             INSERT INTO approval (id, run_id, tool_call_id, kind, title, payload, created_at) VALUES
               ('a2', 'r2', 'c2', 'merge', 'Unir', '{}', '2026'), ('a3', 'r3', NULL, 'merge', 'Unir', '{}', '2026');",
        )
        .unwrap();
        assert_eq!(db.migrate().unwrap()[..1], ["0009_agent_run_guards"]);

        let runs = pairs(&db, "SELECT id, status || ' ' || coalesce(error, '-') FROM agent_run ORDER BY id");
        let expected = [
            ("r0", "completed -"),
            ("r1", "failed interrompido"),
            ("r2", "failed antes"),
            ("r3", "running -"),
            ("t1", "running -"),
        ];
        assert_eq!(runs, owned(&expected));
        let unfinished = pairs(&db, "SELECT id, id FROM agent_run WHERE status = 'failed' AND finished_at IS NULL");
        assert!(unfinished.is_empty());
        let calls = pairs(&db, "SELECT id, status FROM agent_tool_call ORDER BY id");
        assert_eq!(calls, owned(&[("c1", "error"), ("c1ok", "ok"), ("c2", "denied"), ("c3", "running")]));
        let output = pairs(
            &db,
            "SELECT json_extract(output, '$.summary'), json_extract(output, '$.text')
             FROM agent_tool_call WHERE id = 'c1'",
        );
        assert_eq!(output, owned(&[("Chamada interrompida.", "Chamada interrompida.")]));
        let approvals = pairs(&db, "SELECT id, status FROM approval ORDER BY id");
        assert_eq!(approvals, owned(&[("a2", "expired"), ("a3", "pending")]));
        let audited = pairs(
            &db,
            "SELECT tbl || ' ' || row_id, json_extract(before, '$.status')
             FROM audit_log WHERE actor = 'system' ORDER BY tbl, row_id",
        );
        let expected = [("agent_run r1", "running"), ("agent_run r2", "waiting_approval"), ("approval a2", "pending")];
        assert_eq!(audited, owned(&expected));

        // From now on the schema holds the rule.
        let open = "INSERT INTO agent_run (id, session_id, status, started_at)
                    VALUES ('r4', 's', 'waiting_approval', '2026')";
        assert!(exec(&db, open).unwrap_err().to_string().contains("UNIQUE constraint failed: agent_run.session_id"));
        assert!(exec(&db, "UPDATE agent_run SET status = 'running' WHERE id = 'r1'").is_err());
        let closed = "INSERT INTO agent_run (id, session_id, status, started_at)
                      VALUES ('r5', 's', 'completed', '2026')";
        exec(&db, closed).unwrap();
        exec(&db, "UPDATE agent_run SET status = 'completed' WHERE id = 'r3'").unwrap();
        exec(&db, open).unwrap();
    }

    #[test]
    fn a_run_stays_tainted() {
        let db = db();
        exec(&db, SESSIONS).unwrap();
        exec(&db, "INSERT INTO agent_run (id, session_id, started_at) VALUES ('r', 's', '2026')").unwrap();
        let set = |value: &str, or: &str| exec(&db, &format!("UPDATE {or} agent_run SET tainted = {value} WHERE id = 'r'"));
        let refused = |value: &str, or: &str| {
            let err = set(value, or).unwrap_err();
            assert!(err.to_string().contains("run taint is permanent"), "{or} {value}: {err}");
        };
        // Values some reader takes for "not tainted"; NULL under OR REPLACE becomes the default 0.
        let odd = ["'x'", "2", "-1"];
        for value in odd {
            refused(value, "");
        }
        refused("NULL", "OR REPLACE");
        set("0", "").unwrap();
        set("1", "").unwrap();
        for clear in ["0", "'0'", "0.0"].into_iter().chain(odd) {
            refused(clear, "");
        }
        refused("NULL", "OR REPLACE");
        set("'1'", "").unwrap();
        exec(&db, "UPDATE agent_run SET tainted = 1, status = 'completed' WHERE id = 'r'").unwrap();
        assert_eq!(pairs(&db, "SELECT id, CAST(tainted AS TEXT) FROM agent_run"), owned(&[("r", "1")]));
    }
}
