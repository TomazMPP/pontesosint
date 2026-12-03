//! Backup and restore of the whole base.
//!
//! A backup is a folder the user can inspect and copy anywhere:
//!
//! - `manifest.json`: what is inside, with the SHA-256 of every file;
//! - `pontesosint.db`: the database;
//! - `vault/ab/cd/<sha256>`: every file of the vault (evidence, exported
//!   reports, the canvas pictures of reports, request bodies).
//!
//! API keys are never included: they stay in the OS keychain.
//!
//! Restoring checks everything first and replaces the database in a single
//! step. Evidence files are only added, and the database that was in use is
//! kept in `backups/`, so a restore can be undone.

use std::collections::BTreeSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::backup::Backup;
use rusqlite::{Connection, OpenFlags, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::db::{Db, MIGRATIONS};
use crate::error::{AppError, AppResult};
use crate::vault::{MAX_BLOB_BYTES, Vault};

const FORMAT: &str = "pontesosint-backup";
const VERSION: u32 = 1;
const MANIFEST: &str = "manifest.json";
const DATABASE: &str = "pontesosint.db";
const MAX_MANIFEST_BYTES: u64 = 64 * 1024 * 1024;

/// Rows that promise a file in the vault. A manifest lists each one, as
/// copied or as missing, or the restore refuses it.
const REFERENCES: &str = "SELECT sha256 FROM evidence WHERE sha256 IS NOT NULL
     UNION SELECT sha256 FROM report_export
     UNION SELECT body_sha256 FROM agent_egress
     ORDER BY 1";

/// Picks, in `json_tree(doc) j`, a picture a report document shows: the PNG of
/// a canvas, which the document keeps by its hash under `assetSha256`. Only
/// what reads as a SHA-256 counts.
pub(crate) const PICTURE: &str =
    "j.key = 'assetSha256' AND j.type = 'text' AND length(j.value) = 64 AND j.value NOT GLOB '*[^0-9a-f]*'";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct FileRef {
    pub sha256: String,
    pub size: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    version: u32,
    app_version: String,
    created_at: String,
    database: FileRef,
    blobs: Vec<FileRef>,
    /// Files the database refers to and the vault did not have intact.
    missing: Vec<String>,
}

/// What a backup holds.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub path: String,
    pub app_version: String,
    pub created_at: String,
    pub investigations: u64,
    pub entities: u64,
    pub evidence: u64,
    pub blobs: usize,
    pub bytes: u64,
    /// Files the database refers to that are absent or were altered.
    pub missing: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub summary: Summary,
    /// Copy of the database that was replaced.
    pub previous: String,
}

// ------------------------------------------------------------------- files

fn hash_into(input: &mut fs::File, mut output: Option<&mut fs::File>) -> AppResult<FileRef> {
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        if let Some(out) = output.as_deref_mut() {
            out.write_all(&buf[..n])?;
        }
        size += n as u64;
    }
    Ok(FileRef { sha256: hex::encode(hasher.finalize()), size })
}

/// Only a regular file: a link to a device or a pipe would never end.
fn hash_file(path: &Path) -> AppResult<FileRef> {
    let mut file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(AppError::msg("not a regular file"));
    }
    hash_into(&mut file, None)
}

/// Copies `src` to `dest` and returns the hash and size of what was written.
pub(crate) fn copy_hashed(src: &Path, dest: &Path) -> AppResult<FileRef> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut output = fs::File::create(dest)?;
    let file = hash_into(&mut fs::File::open(src)?, Some(&mut output))?;
    output.sync_all()?;
    Ok(file)
}

/// Where a blob lives inside a backup. The name always comes from a checked hash.
fn blob_in(dir: &Path, sha: &str) -> AppResult<PathBuf> {
    Ok(dir.join("vault").join(Vault::relative(sha)?))
}

fn short(sha: &str) -> &str {
    sha.get(..12).unwrap_or(sha)
}

/// `2026-12-02T18:30:05.123Z` as `20261202-183005`.
pub(crate) fn file_stamp(now: &str) -> String {
    let digits: String = now.chars().filter(char::is_ascii_digit).take(14).collect();
    let (day, time) = digits.split_at(digits.len().min(8));
    format!("{day}-{time}")
}

/// Fills a folder that does not exist yet. It only gets its name once complete.
pub(crate) fn new_folder<T>(dest: &Path, fill: impl FnOnce(&Path) -> AppResult<T>) -> AppResult<T> {
    let part = dest.with_extension("part");
    if dest.exists() || part.exists() {
        return Err(AppError::msg("Já existe uma pasta com este nome no lugar escolhido."));
    }
    fs::create_dir(&part)?;
    let filled = fill(&part).and_then(|out| {
        fs::rename(&part, dest)?;
        Ok(out)
    });
    if filled.is_err() {
        let _ = fs::remove_dir_all(&part);
    }
    filled
}

// ---------------------------------------------------------------- database

/// Byte copy of `src` into `dest`, consistent even while `src` is in use.
fn copy_database(src: &Connection, dest: &mut Connection) -> AppResult<()> {
    Backup::new(src, dest)?.run_to_completion(1024, Duration::ZERO, None)?;
    Ok(())
}

/// Writes a copy of the live database as one closed file, without a WAL. A
/// copy cut short is removed: kept beside the others, it would pass for one.
fn snapshot(live: &Connection, dest: &Path) -> AppResult<()> {
    let copied = (|| -> AppResult<()> {
        let mut copy = Connection::open(dest)?;
        copy_database(live, &mut copy)?;
        copy.query_row("PRAGMA journal_mode = DELETE", [], |_| Ok(()))?;
        copy.close().map_err(|(_, e)| e)?;
        Ok(())
    })();
    if copied.is_err() {
        for suffix in ["", "-journal", "-wal", "-shm"] {
            let mut path = dest.as_os_str().to_owned();
            path.push(suffix);
            let _ = fs::remove_file(path);
        }
    }
    copied
}

fn references(conn: &Connection) -> AppResult<Vec<String>> {
    hashes(conn, REFERENCES)
}

/// The pictures of every report and of every saved version of one. They are
/// in the vault like any file, so the copy already takes them; this is what
/// tells a lost one apart. A manifest may leave them out: backups made before
/// pictures were counted did not list a lost one, and a picture is not worth
/// refusing the whole restore for.
fn pictures(conn: &Connection) -> AppResult<Vec<String>> {
    let sql = format!(
        "SELECT j.value FROM report r, json_tree(r.doc) j WHERE {PICTURE}
         UNION SELECT j.value FROM report_version v, json_tree(v.doc) j WHERE {PICTURE}"
    );
    hashes(conn, &sql)
}

fn hashes(conn: &Connection, sql: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn count(conn: &Connection, table: &str) -> AppResult<u64> {
    let sql = format!("SELECT count(*) FROM {table} WHERE deleted_at IS NULL");
    Ok(conn.query_row(&sql, [], |r| r.get::<_, i64>(0))?.unsigned_abs())
}

type Schema = BTreeSet<(String, String, String)>;

fn schema(conn: &Connection) -> AppResult<Schema> {
    let mut stmt = conn.prepare(
        "SELECT type, name, coalesce(sql, '') FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Opens the database of a backup for reading and checks it is whole and ours.
///
/// The schema has to be exactly what our migrations produce: a database with
/// other triggers, or without ours, would drop the rules this app relies on.
fn open_checked(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    conn.execute_batch("PRAGMA trusted_schema = OFF;")?;
    let applied: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT name FROM _migrations ORDER BY name")
            .map_err(|_| AppError::msg("O banco do backup não é do Pontes OSINT."))?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    if applied.len() > MIGRATIONS.len() {
        return Err(AppError::msg("O backup foi feito por uma versão mais nova do app. Atualize o app e tente de novo."));
    }
    let known = &MIGRATIONS[..applied.len()];
    if !known.iter().map(|(name, _)| *name).eq(applied.iter().map(String::as_str)) {
        return Err(AppError::msg("O banco do backup não corresponde às migrações deste app."));
    }
    if schema(&conn)? != Db::at(known)?.with_conn(|c| schema(c))? {
        return Err(AppError::msg("A estrutura do banco do backup foi alterada fora do app."));
    }
    let integrity: String = conn.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(AppError::msg("O banco do backup está corrompido."));
    }
    if conn.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(AppError::msg("O banco do backup tem referências quebradas."));
    }
    Ok(conn)
}

// ------------------------------------------------------------------ backup

/// Writes a backup folder inside `parent`. Nothing is left there on failure.
pub fn create(db: &Db, vault: &Vault, parent: &Path, app_version: &str) -> AppResult<Summary> {
    let created_at = db.now()?;
    let dest = parent.join(format!("pontesosint-backup-{}", file_stamp(&created_at)));
    let summary = new_folder(&dest, |part| write(db, vault, part, &created_at, app_version))?;
    Ok(Summary { path: dest.to_string_lossy().into_owned(), ..summary })
}

fn write(db: &Db, vault: &Vault, dir: &Path, created_at: &str, app_version: &str) -> AppResult<Summary> {
    // The database goes first: every file it refers to is already in the vault.
    let database = dir.join(DATABASE);
    db.with_conn(|live| snapshot(live, &database))?;

    let mut blobs = Vec::new();
    for sha in vault.list()? {
        let copy = blob_in(dir, &sha)?;
        let file = copy_hashed(&vault.blob_path(&sha)?, &copy)?;
        if file.sha256 == sha {
            blobs.push(file);
        } else {
            // Altered on disk: it no longer is the evidence the hash names.
            fs::remove_file(&copy)?;
        }
    }

    let conn = open_checked(&database)?;
    let present: BTreeSet<&str> = blobs.iter().map(|b| b.sha256.as_str()).collect();
    let wanted: BTreeSet<String> = references(&conn)?.into_iter().chain(pictures(&conn)?).collect();
    let missing = wanted.into_iter().filter(|sha| !present.contains(sha.as_str())).collect();
    let manifest = Manifest {
        format: FORMAT.into(),
        version: VERSION,
        app_version: app_version.into(),
        created_at: created_at.into(),
        database: hash_file(&database)?,
        blobs,
        missing,
    };
    let summary = summarize(&conn, &manifest, dir)?;
    drop(conn);

    let mut out = fs::File::create(dir.join(MANIFEST))?;
    out.write_all(&serde_json::to_vec_pretty(&manifest)?)?;
    out.sync_all()?;
    Ok(summary)
}

fn summarize(conn: &Connection, manifest: &Manifest, dir: &Path) -> AppResult<Summary> {
    Ok(Summary {
        path: dir.to_string_lossy().into_owned(),
        app_version: manifest.app_version.clone(),
        created_at: manifest.created_at.clone(),
        investigations: count(conn, "investigation")?,
        entities: count(conn, "entity")?,
        evidence: count(conn, "evidence")?,
        blobs: manifest.blobs.len(),
        bytes: manifest.database.size + manifest.blobs.iter().map(|b| b.size).sum::<u64>(),
        missing: manifest.missing.len(),
    })
}

// ----------------------------------------------------------------- restore

/// Checks every file of a backup against its manifest, without changing anything.
pub fn verify(dir: &Path) -> AppResult<Summary> {
    Ok(inspect(dir)?.1)
}

fn inspect(dir: &Path) -> AppResult<(Manifest, Summary)> {
    let not_ours = || AppError::msg("A pasta escolhida não é um backup do Pontes OSINT.");
    let file = fs::File::open(dir.join(MANIFEST)).map_err(|_| not_ours())?;
    if !file.metadata()?.is_file() {
        return Err(not_ours());
    }
    // Reads one byte past the limit at most: a size read before can change.
    let mut raw = Vec::new();
    file.take(MAX_MANIFEST_BYTES + 1).read_to_end(&mut raw)?;
    if raw.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(AppError::msg("O manifesto do backup é grande demais."));
    }
    let manifest: Manifest =
        serde_json::from_slice(&raw).map_err(|_| AppError::msg("O manifesto do backup não pode ser lido."))?;
    if manifest.format != FORMAT {
        return Err(AppError::msg("A pasta escolhida não é um backup do Pontes OSINT."));
    }
    if [&manifest.app_version, &manifest.created_at].iter().any(|s| s.len() > 40 || s.contains(char::is_control)) {
        return Err(AppError::msg("O manifesto do backup não pode ser lido."));
    }
    if manifest.version != VERSION {
        return Err(AppError::msg("O backup usa um formato que esta versão do app não conhece."));
    }
    let database = dir.join(DATABASE);
    if hash_file(&database).map_err(|_| AppError::msg("Falta no backup o banco de dados."))? != manifest.database {
        return Err(AppError::msg("O banco do backup foi alterado: o hash não confere."));
    }
    for blob in &manifest.blobs {
        let path = blob_in(dir, &blob.sha256)?;
        // The vault never holds a file this big, and taking one in reads it whole.
        if blob.size > MAX_BLOB_BYTES {
            return Err(AppError::msg(format!("O arquivo {} do backup passa do limite de 200 MB.", short(&blob.sha256))));
        }
        let file =
            hash_file(&path).map_err(|_| AppError::msg(format!("Falta no backup o arquivo {}.", short(&blob.sha256))))?;
        if file != *blob {
            return Err(AppError::msg(format!("O arquivo {} do backup foi alterado: o hash não confere.", short(&blob.sha256))));
        }
    }

    let conn = open_checked(&database)?;
    let listed: BTreeSet<&str> =
        manifest.blobs.iter().map(|b| b.sha256.as_str()).chain(manifest.missing.iter().map(String::as_str)).collect();
    if references(&conn)?.iter().any(|sha| !listed.contains(sha.as_str())) {
        return Err(AppError::msg("Faltam arquivos no backup: o banco cita evidências que não estão na lista."));
    }
    let summary = summarize(&conn, &manifest, dir)?;
    Ok((manifest, summary))
}

/// Replaces the live database with the one in `dir` and adds its files to the
/// vault. The backup is checked again here, right before it is used.
///
/// `ready` runs on the live database once the backup is staged, under the same
/// lock as the copy of what was in use and the swap. Staging can take long
/// (every file of the backup is copied), and nothing written in that time,
/// or between the copy and the swap, may slip past the check or be lost.
pub fn restore(
    db: &Db,
    vault: &Vault,
    data_dir: &Path,
    dir: &Path,
    ready: impl FnOnce(&Connection) -> AppResult<()>,
) -> AppResult<Restored> {
    let (manifest, summary) = inspect(dir)?;
    let kept = data_dir.join("backups");
    fs::create_dir_all(&kept)?;
    let now = db.now()?;
    let stamp = file_stamp(&now);

    // The copy is brought up to date before it replaces anything.
    let staged = kept.join(format!("restauracao-{stamp}.part"));
    let previous = kept.join(format!("antes-da-restauracao-{stamp}.db"));
    let result = stage(dir, &manifest, &staged, &now).and_then(|incoming| {
        for blob in &manifest.blobs {
            vault.adopt(&blob_in(dir, &blob.sha256)?, &blob.sha256)?;
        }
        if previous.exists() {
            return Err(AppError::msg("Já houve uma restauração neste segundo. Tente de novo."));
        }
        db.with_conn(|live| {
            ready(live)?;
            snapshot(live, &previous)?;
            incoming.with_conn(|src| copy_database(src, live))
        })
    });
    for suffix in ["", "-wal", "-shm"] {
        let mut path = staged.clone().into_os_string();
        path.push(suffix);
        let _ = fs::remove_file(path);
    }
    result?;
    Ok(Restored { summary, previous: previous.to_string_lossy().into_owned() })
}

/// Copies the database of the backup aside, migrates it and records the restore.
fn stage(dir: &Path, manifest: &Manifest, staged: &Path, now: &str) -> AppResult<Db> {
    if copy_hashed(&dir.join(DATABASE), staged)? != manifest.database {
        return Err(AppError::msg("O banco do backup mudou durante a restauração."));
    }
    let incoming = Db::open(staged)?;
    incoming.migrate()?;
    let after = json!({
        "createdAt": manifest.created_at,
        "appVersion": manifest.app_version,
        "sha256": manifest.database.sha256,
    });
    incoming.with_conn(|c| {
        c.execute(
            "INSERT INTO audit_log (ts, actor, action, tbl, row_id, after, reason)
             VALUES (?1, 'user', 'restore', 'database', ?2, ?3, 'Base restaurada de um backup')",
            params![now, manifest.database.sha256, after.to_string()],
        )?;
        Ok(())
    })?;
    Ok(incoming)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Statement;
    use crate::vault::sha256_hex;
    use serde_json::Value as Json;

    const NOW: &str = "2026-12-02T00:00:00.000Z";

    struct Base {
        dir: tempfile::TempDir,
        db: Db,
        vault: Vault,
    }

    impl Base {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let db = Db::open(&dir.path().join(DATABASE)).unwrap();
            db.migrate().unwrap();
            let vault = Vault::new(dir.path().join("vault")).unwrap();
            Self { dir, db, vault }
        }

        fn rows(&self, sql: &str) -> Vec<crate::db::Row> {
            self.db.bridge_select(&Statement { sql: sql.into(), params: vec![] }).unwrap()
        }

        fn run(&self, sql: &str, params: Vec<Json>) -> AppResult<()> {
            self.db.bridge_execute(&Statement { sql: sql.into(), params }).map(|_| ())
        }

        fn person(&self, id: &str, label: &str) {
            let sql = "INSERT INTO entity (id, type, label, created_at, updated_at) VALUES (?1, 'person', ?2, ?3, ?3)";
            self.run(sql, vec![json!(id), json!(label), json!(NOW)]).unwrap();
        }

        fn evidence(&self, id: &str, content: &[u8]) -> String {
            let sha = self.vault.put(content).unwrap().sha256;
            let sql = "INSERT INTO evidence (id, kind, title, collected_at, sha256, created_at, updated_at)
                       VALUES (?1, 'text', 'T', ?2, ?3, ?2, ?2)";
            self.run(sql, vec![json!(id), json!(NOW), json!(sha)]).unwrap();
            sha
        }

        fn labels(&self) -> Vec<String> {
            let rows = self.rows("SELECT label FROM entity ORDER BY label");
            rows.iter().map(|r| r["label"].as_str().unwrap().to_string()).collect()
        }

        fn backup(&self, parent: &Path) -> PathBuf {
            PathBuf::from(create(&self.db, &self.vault, parent, "0.1.0").unwrap().path)
        }

        fn restore(&self, dir: &Path) -> AppResult<Restored> {
            restore(&self.db, &self.vault, self.dir.path(), dir, |_| Ok(()))
        }
    }

    fn error(result: AppResult<impl std::fmt::Debug>) -> String {
        result.unwrap_err().to_string()
    }

    fn edit_manifest(dir: &Path, edit: impl FnOnce(&mut Manifest)) {
        let mut manifest = serde_json::from_slice(&fs::read(dir.join(MANIFEST)).unwrap()).unwrap();
        edit(&mut manifest);
        fs::write(dir.join(MANIFEST), serde_json::to_vec(&manifest).unwrap()).unwrap();
    }

    #[test]
    fn a_clean_machine_gets_the_same_base_with_the_same_hashes() {
        let old = Base::new();
        old.person("p1", "Ana");
        let sha = old.evidence("e1", b"pagina capturada");
        let out = tempfile::tempdir().unwrap();
        let dir = old.backup(out.path());
        let made = verify(&dir).unwrap();
        assert_eq!((made.entities, made.evidence, made.blobs, made.missing), (1, 1, 1, 0));

        let new = Base::new();
        assert_eq!(new.restore(&dir).unwrap().summary.entities, 1);
        assert_eq!(new.labels(), ["Ana"]);
        assert_eq!(new.vault.read(&sha).unwrap(), b"pagina capturada");

        // The rules came along: the hash of evidence cannot change, search and history work.
        let tamper = "UPDATE evidence SET sha256 = ?1 WHERE id = 'e1'";
        assert!(new.run(tamper, vec![json!("b".repeat(64))]).is_err());
        assert_eq!(new.rows("SELECT rowid FROM search_fts WHERE search_fts MATCH 'ana'").len(), 1);
        let log = new.rows("SELECT tbl FROM audit_log WHERE action = 'restore'");
        assert_eq!((log.len(), &log[0]["tbl"]), (1, &json!("database")));

        // The base goes on as usual, and reopens from disk.
        new.person("p2", "Bia");
        let Base { dir: data, db, .. } = new;
        drop(db);
        let reopened = Db::open(&data.path().join(DATABASE)).unwrap();
        assert!(reopened.migrate().unwrap().is_empty());
        let n: i64 =
            reopened.with_conn(|c| Ok(c.query_row("SELECT count(*) FROM entity", [], |r| r.get(0))?)).unwrap();
        assert_eq!(n, 2);
    }

    #[test]
    fn a_restore_keeps_what_was_in_use() {
        let base = Base::new();
        base.person("p1", "Ana");
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        base.person("p2", "Bia");
        let sha = base.evidence("e2", b"depois do backup");

        let restored = base.restore(&dir).unwrap();
        assert_eq!(base.labels(), ["Ana"]);
        assert_eq!(base.vault.read(&sha).unwrap(), b"depois do backup", "files are only added");

        let previous = open_checked(Path::new(&restored.previous)).unwrap();
        assert_eq!(count(&previous, "entity").unwrap(), 2);
        let kept = fs::read_dir(base.dir.path().join("backups")).unwrap().count();
        assert_eq!(kept, 1, "no staged copy stays behind");
    }

    #[test]
    fn the_last_check_reads_the_base_in_use_after_staging() {
        let base = Base::new();
        base.person("p1", "Ana");
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        base.person("p2", "Bia");

        let kept = base.dir.path().join("backups");
        let mut checked = false;
        let refused = restore(&base.db, &base.vault, base.dir.path(), &dir, |live| {
            let staged = fs::read_dir(&kept).unwrap().any(|e| e.unwrap().path().extension().is_some_and(|x| x == "part"));
            assert!(staged, "the slow part is done before the check");
            assert_eq!(count(live, "entity").unwrap(), 2, "the base in use, not the backup");
            checked = true;
            Err(AppError::msg("O agente está trabalhando."))
        });
        assert!(checked);
        assert!(error(refused).contains("O agente está trabalhando"));
        assert_eq!(base.labels(), ["Ana", "Bia"]);
        assert_eq!(fs::read_dir(&kept).unwrap().count(), 0, "nothing stays behind");
    }

    #[test]
    fn an_altered_backup_changes_nothing() {
        let base = Base::new();
        base.person("p1", "Ana");
        let sha = base.evidence("e1", b"original");
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        base.person("p2", "Bia");

        let blob = blob_in(&dir, &sha).unwrap();
        fs::write(&blob, b"adulterado").unwrap();
        assert!(error(base.restore(&dir)).contains("hash não confere"));
        fs::remove_file(&blob).unwrap();
        assert!(error(base.restore(&dir)).contains("Falta no backup"));
        fs::write(&blob, b"original").unwrap();
        verify(&dir).unwrap();

        let bytes = fs::read(dir.join(DATABASE)).unwrap();
        fs::write(dir.join(DATABASE), [&bytes[..], b"x"].concat()).unwrap();
        assert!(error(base.restore(&dir)).contains("hash não confere"));
        assert_eq!(base.labels(), ["Ana", "Bia"]);
    }

    #[test]
    fn a_database_without_our_rules_is_refused() {
        let base = Base::new();
        base.evidence("e1", b"x");
        for (sql, says) in [
            ("DROP TRIGGER evidence_hash_immutable", "estrutura"),
            ("CREATE TRIGGER t AFTER INSERT ON tag BEGIN DELETE FROM entity; END", "estrutura"),
            ("INSERT INTO _migrations (name) VALUES ('9999_future')", "mais nova"),
            ("DELETE FROM _migrations WHERE name = '0002_machine_no_fact'", "migrações"),
            (
                "INSERT INTO evidence (id, kind, title, collected_at, sha256, created_at, updated_at)
                 VALUES ('e3', 'text', 'T', '2026', printf('%064d', 7), '2026', '2026')",
                "Faltam arquivos",
            ),
            (
                "PRAGMA foreign_keys = OFF; UPDATE evidence SET source_id = 'nada'",
                "quebradas",
            ),
        ] {
            let out = tempfile::tempdir().unwrap();
            let dir = base.backup(out.path());
            let conn = Connection::open(dir.join(DATABASE)).unwrap();
            conn.execute_batch(sql).unwrap();
            conn.close().unwrap();
            let database = hash_file(&dir.join(DATABASE)).unwrap();
            edit_manifest(&dir, |m| m.database = database);
            let message = error(verify(&dir));
            assert!(message.contains(says), "{sql}: {message}");
        }
    }

    #[test]
    fn a_manifest_cannot_point_outside_the_backup() {
        let base = Base::new();
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        edit_manifest(&dir, |m| m.blobs.push(FileRef { sha256: "../../../../segredo".into(), size: 1 }));
        assert!(verify(&dir).is_err());
        assert!(error(verify(out.path())).contains("não é um backup"));
    }

    #[test]
    fn a_restore_reads_no_more_than_a_backup_can_hold() {
        let base = Base::new();
        base.evidence("e1", b"x");
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        edit_manifest(&dir, |m| m.blobs[0].size = MAX_BLOB_BYTES + 1);
        assert!(error(verify(&dir)).contains("limite de 200 MB"));

        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join(MANIFEST)).unwrap();
        assert!(error(verify(folder.path())).contains("não é um backup"));
    }

    #[test]
    fn a_copy_cut_short_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let broken = dir.path().join("estragado.db");
        fs::write(&broken, "isto não é um banco de dados, só texto para a cópia falhar no meio".repeat(20)).unwrap();
        let live = Connection::open(&broken).unwrap();
        let dest = dir.path().join("antes-da-restauracao.db");
        assert!(snapshot(&live, &dest).is_err());
        assert!(!dest.exists(), "a copy cut short is no copy of the base");
    }

    /// A link to a device would be read forever.
    #[cfg(unix)]
    #[test]
    fn a_backup_file_must_be_a_regular_file() {
        let base = Base::new();
        let sha = base.evidence("e1", b"x");
        let out = tempfile::tempdir().unwrap();
        let dir = base.backup(out.path());
        let blob = blob_in(&dir, &sha).unwrap();
        fs::remove_file(&blob).unwrap();
        std::os::unix::fs::symlink("/dev/zero", &blob).unwrap();
        assert!(error(verify(&dir)).contains("Falta no backup"));
        fs::remove_file(dir.join(MANIFEST)).unwrap();
        std::os::unix::fs::symlink("/dev/zero", dir.join(MANIFEST)).unwrap();
        assert!(error(verify(&dir)).contains("não é um backup"));
    }

    /// A report document with the canvas pictures `shas`.
    fn report_doc(shas: &[&str]) -> Json {
        let pictures = shas.iter().map(|sha| json!({ "type": "graphImage", "attrs": { "assetSha256": sha, "caption": "" } }));
        json!({ "type": "doc", "content": pictures.collect::<Vec<_>>() }).to_string().into()
    }

    #[test]
    fn report_pictures_are_copied_and_a_lost_one_is_counted() {
        let base = Base::new();
        let shown = base.vault.put(b"png do grafo").unwrap().sha256;
        let older = base.vault.put(b"png de uma versao").unwrap().sha256;
        let lost = sha256_hex(b"png que sumiu");
        base.run("INSERT INTO investigation (id, title, created_at, updated_at) VALUES ('i1', 'Caso', ?1, ?1)", vec![json!(NOW)])
            .unwrap();
        let sql = "INSERT INTO report (id, investigation_id, title, doc, created_at, updated_at) VALUES ('r1', 'i1', 'R', ?1, ?2, ?2)";
        base.run(sql, vec![report_doc(&[&shown, &lost, "../../fora"]), json!(NOW)]).unwrap();
        let sql = "INSERT INTO report_version (id, report_id, version, doc, sha256, created_at) VALUES ('v1', 'r1', 1, ?1, 'x', ?2)";
        base.run(sql, vec![report_doc(&[&older]), json!(NOW)]).unwrap();

        let out = tempfile::tempdir().unwrap();
        let made = create(&base.db, &base.vault, out.path(), "0.1.0").unwrap();
        assert_eq!((made.blobs, made.missing), (2, 1));
        let dir = PathBuf::from(made.path);
        assert_eq!(fs::read(blob_in(&dir, &older).unwrap()).unwrap(), b"png de uma versao");
        let manifest: Manifest = serde_json::from_slice(&fs::read(dir.join(MANIFEST)).unwrap()).unwrap();
        assert_eq!(manifest.missing, [lost]);
        assert_eq!(verify(&dir).unwrap().missing, 1);

        // A backup made before pictures were counted did not list a lost one.
        edit_manifest(&dir, |manifest| manifest.missing.clear());
        assert_eq!(verify(&dir).unwrap().missing, 0);
    }

    #[test]
    fn damaged_files_are_reported_and_a_good_copy_repairs_them() {
        let base = Base::new();
        let kept = base.evidence("e1", b"inteiro");
        let altered = base.evidence("e2", b"vai mudar");
        let lost = base.evidence("e3", b"vai sumir");
        let good = base.backup(tempfile::tempdir().unwrap().keep().as_path());
        fs::write(base.vault.blob_path(&altered).unwrap(), b"outro").unwrap();
        fs::remove_file(base.vault.blob_path(&lost).unwrap()).unwrap();

        let out = tempfile::tempdir().unwrap();
        let made = create(&base.db, &base.vault, out.path(), "0.1.0").unwrap();
        assert_eq!((made.blobs, made.missing), (1, 2));
        let dir = PathBuf::from(made.path);
        assert_eq!(fs::read(blob_in(&dir, &kept).unwrap()).unwrap(), b"inteiro");
        assert!(!blob_in(&dir, &altered).unwrap().exists());
        assert_eq!(verify(&dir).unwrap().missing, 2, "a loss before the backup does not block it");

        base.restore(&good).unwrap();
        assert_eq!(base.vault.read(&altered).unwrap(), b"vai mudar");
        assert_eq!(base.vault.read(&lost).unwrap(), b"vai sumir");
        assert_eq!(altered, sha256_hex(b"vai mudar"));
        fs::remove_dir_all(good.parent().unwrap()).unwrap();
    }
}
