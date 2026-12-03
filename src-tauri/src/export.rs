//! One investigation as a folder that can be read without this app:
//!
//! - `investigacao.json`: the rows that belong to the case, table by table,
//!   with the column names of the database;
//! - `arquivos/<sha256>.<ext>`: the evidence, the exported reports and the
//!   canvas pictures the reports show. An evidence file takes its extension
//!   from what its rows say it is, by the rule `vault_export` follows
//!   (`save::fitting_extension`): pages, drawings, XML, saved pages and
//!   e-mails go out as `.txt`. On Windows, one whose bytes came from outside
//!   (`save::from_outside`) is marked as from the internet (`zone::mark`),
//!   as `vault_export` marks it. Reports and pictures are the app's and are
//!   marked only when an evidence row says their bytes came from outside (a
//!   report can show a PNG of the evidence); `investigacao.json` and
//!   `SHA256SUMS` never are;
//! - `SHA256SUMS`: the hash of every file, as `sha256sum -c` reads it.
//!
//! Conversations with the agent, credentials and what other investigations
//! say about the same people stay out.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs;
use std::io::Write;
use std::path::Path;

use rusqlite::{Connection, params};
use serde::Serialize;
use serde_json::json;

use crate::backup::{FileRef, PICTURE, copy_hashed, file_stamp, new_folder};
use crate::db::{Db, MIGRATIONS, Row, Statement, select};
use crate::error::{AppError, AppResult};
use crate::save::{self, Stored};
use crate::vault::{Vault, sha256_hex};

const FORMAT: &str = "pontesosint-investigacao";
const VERSION: u32 = 1;
const DATA: &str = "investigacao.json";
const FILES: &str = "arquivos";
const SUMS: &str = "SHA256SUMS";

/// What the case holds: its members, with the records the user said are the
/// same person, what was said about them here or nowhere in particular, and
/// the evidence behind it.
const SCOPE: &str = "WITH RECURSIVE
  member(id) AS (
    SELECT e.id FROM entity e WHERE e.deleted_at IS NULL AND coalesce(e.canonical_id, e.id) IN (
      SELECT coalesce(m.canonical_id, m.id) FROM investigation_entity ie JOIN entity m ON m.id = ie.entity_id
      WHERE ie.investigation_id = ?1 AND m.deleted_at IS NULL)),
  attr(id, entity_id) AS (
    SELECT a.id, a.entity_id FROM attribute a JOIN entity e ON e.id = a.entity_id
    WHERE e.deleted_at IS NULL AND (a.investigation_id = ?1
      OR (a.investigation_id IS NULL AND a.entity_id IN (SELECT id FROM member)))),
  rel(id, source_id, target_id) AS (
    SELECT r.id, r.source_id, r.target_id FROM relation r
    JOIN entity s ON s.id = r.source_id JOIN entity t ON t.id = r.target_id
    WHERE s.deleted_at IS NULL AND t.deleted_at IS NULL AND (r.investigation_id = ?1
      OR (r.investigation_id IS NULL AND (r.source_id IN (SELECT id FROM member)
        OR r.target_id IN (SELECT id FROM member))))),
  nt(id) AS (
    SELECT n.id FROM note n WHERE n.deleted_at IS NULL AND (n.investigation_id = ?1
      OR (n.investigation_id IS NULL AND n.id IN (
        SELECT note_id FROM note_entity WHERE entity_id IN (SELECT id FROM member))))),
  ent(id) AS (
    SELECT id FROM member UNION SELECT entity_id FROM attr
    UNION SELECT source_id FROM rel UNION SELECT target_id FROM rel
    UNION SELECT e.id FROM note_entity ne JOIN entity e ON e.id = ne.entity_id
      WHERE ne.note_id IN (SELECT id FROM nt) AND e.deleted_at IS NULL),
  mat(id) AS (
    SELECT id FROM match_judgement WHERE deleted_at IS NULL
      AND a_id IN (SELECT id FROM ent) AND b_id IN (SELECT id FROM ent)),
  rep(id) AS (SELECT id FROM report WHERE investigation_id = ?1 AND deleted_at IS NULL),
  cv(id) AS (SELECT id FROM canvas WHERE investigation_id = ?1 AND deleted_at IS NULL),
  run(id) AS (SELECT id FROM tool_run WHERE investigation_id = ?1),
  cited(id, evidence_id) AS (
    SELECT id, evidence_id FROM citation WHERE
      (target_type = 'attribute' AND target_id IN (SELECT id FROM attr)) OR
      (target_type = 'relation' AND target_id IN (SELECT id FROM rel)) OR
      (target_type = 'note' AND target_id IN (SELECT id FROM nt)) OR
      (target_type = 'entity' AND target_id IN (SELECT id FROM ent)) OR
      (target_type = 'match' AND target_id IN (SELECT id FROM mat))),
  ev(id) AS (
    SELECT e.id FROM evidence e WHERE e.deleted_at IS NULL AND (
      e.id IN (SELECT evidence_id FROM investigation_evidence WHERE investigation_id = ?1) OR
      e.id IN (SELECT evidence_id FROM cited) OR
      e.id IN (SELECT evidence_id FROM match_signal WHERE judgement_id IN (SELECT id FROM mat)) OR
      e.id IN (SELECT evidence_id FROM report_citation WHERE report_id IN (SELECT id FROM rep)) OR
      e.id IN (SELECT evidence_id FROM tool_result WHERE run_id IN (SELECT id FROM run)))
    UNION
    SELECT p.id FROM evidence c JOIN ev ON ev.id = c.id JOIN evidence p ON p.id = c.derived_from
    WHERE p.deleted_at IS NULL)";

/// Which rows of each table go out.
const TABLES: &[(&str, &str)] = &[
    ("investigation", "t.id = ?1"),
    ("entity", "t.id IN (SELECT id FROM ent)"),
    ("investigation_entity", "t.investigation_id = ?1 AND t.entity_id IN (SELECT id FROM ent)"),
    ("attribute", "t.id IN (SELECT id FROM attr)"),
    ("relation", "t.id IN (SELECT id FROM rel)"),
    ("match_judgement", "t.id IN (SELECT id FROM mat)"),
    ("match_signal", "t.judgement_id IN (SELECT id FROM mat)"),
    ("evidence", "t.id IN (SELECT id FROM ev)"),
    ("investigation_evidence", "t.investigation_id = ?1 AND t.evidence_id IN (SELECT id FROM ev)"),
    ("evidence_entity", "t.evidence_id IN (SELECT id FROM ev) AND t.entity_id IN (SELECT id FROM ent)"),
    ("source", "t.id IN (SELECT source_id FROM evidence WHERE id IN (SELECT id FROM ev))"),
    ("citation", "t.id IN (SELECT id FROM cited) AND t.evidence_id IN (SELECT id FROM ev)"),
    ("note", "t.id IN (SELECT id FROM nt)"),
    ("note_entity", "t.note_id IN (SELECT id FROM nt) AND t.entity_id IN (SELECT id FROM ent)"),
    ("canvas", "t.id IN (SELECT id FROM cv)"),
    ("canvas_node", "t.canvas_id IN (SELECT id FROM cv)"),
    ("canvas_annotation", "t.canvas_id IN (SELECT id FROM cv)"),
    ("canvas_hidden_relation", "t.canvas_id IN (SELECT id FROM cv)"),
    ("tool_run", "t.id IN (SELECT id FROM run)"),
    ("tool_result", "t.run_id IN (SELECT id FROM run)"),
    ("report", "t.id IN (SELECT id FROM rep)"),
    ("report_version", "t.report_id IN (SELECT id FROM rep)"),
    ("report_citation", "t.report_id IN (SELECT id FROM rep)"),
    ("report_export", "t.report_id IN (SELECT id FROM rep)"),
    ("tagging", TAGGED),
    ("tag", "t.id IN (SELECT tag_id FROM tagging t WHERE TAGGED)"),
    (
        "audit_log",
        "(t.tbl = 'investigation' AND t.row_id = ?1) OR (t.tbl = 'entity' AND t.row_id IN (SELECT id FROM ent))
         OR (t.tbl = 'attribute' AND t.row_id IN (SELECT id FROM attr))
         OR (t.tbl = 'relation' AND t.row_id IN (SELECT id FROM rel))
         OR (t.tbl = 'evidence' AND t.row_id IN (SELECT id FROM ev))
         OR (t.tbl = 'note' AND t.row_id IN (SELECT id FROM nt))
         OR (t.tbl = 'match_judgement' AND t.row_id IN (SELECT id FROM mat))
         OR (t.tbl = 'canvas' AND t.row_id IN (SELECT id FROM cv))
         OR (t.tbl = 'report' AND t.row_id IN (SELECT id FROM rep))",
    ),
];

const TAGGED: &str = "(t.item_type = 'investigation' AND t.item_id = ?1)
    OR (t.item_type = 'entity' AND t.item_id IN (SELECT id FROM ent))
    OR (t.item_type = 'evidence' AND t.item_id IN (SELECT id FROM ev))
    OR (t.item_type = 'note' AND t.item_id IN (SELECT id FROM nt))";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    pub path: String,
    pub entities: usize,
    pub evidence: usize,
    pub files: usize,
    /// Files the case refers to that are absent or were altered.
    pub missing: usize,
}

type Tables = BTreeMap<&'static str, Vec<Row>>;

/// The evidence rows of each file the case cites, by hash: all of them,
/// removed ones and those of other cases too, as `vault_export` reads them
/// (`save::stored`), so a file gets the same name either way.
type Rows = BTreeMap<String, Vec<Stored>>;

/// What goes out: the rows of the case, the hashes of the pictures its
/// reports show, and what the rows of each evidence file say about it.
struct Case {
    tables: Tables,
    pictures: Vec<String>,
    rows: Rows,
}

/// Writes the export folder inside `parent`. Nothing is left there on failure.
pub fn create(db: &Db, vault: &Vault, id: &str, parent: &Path, app_version: &str) -> AppResult<Exported> {
    let now = db.now()?;
    let case = db.with_conn(|conn| read(conn, id))?;
    let tables = &case.tables;
    let dest = parent.join(format!("pontesosint-investigacao-{}", file_stamp(&now)));
    let (files, missing, sha256) = new_folder(&dest, |part| write(vault, &case, part, &now, app_version))?;

    let after = json!({ "files": files, "missing": missing, "sha256": sha256 });
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO audit_log (ts, actor, action, tbl, row_id, after) VALUES (?1, 'user', 'export', 'investigation', ?2, ?3)",
            params![now, id, after.to_string()],
        )?;
        Ok(())
    })?;
    Ok(Exported {
        path: dest.to_string_lossy().into_owned(),
        entities: tables["entity"].len(),
        evidence: tables["evidence"].len(),
        files,
        missing,
    })
}

/// The rows of the case, the hashes of the pictures its reports show and
/// the evidence rows of every file that goes out.
fn read(conn: &mut Connection, id: &str) -> AppResult<Case> {
    // One transaction, so the rows agree with each other.
    let tx = conn.transaction()?;
    let mut out = Tables::new();
    for (table, rows) in TABLES {
        let rows = rows.replace("TAGGED", TAGGED);
        let sql = format!("{SCOPE} SELECT t.* FROM {table} t WHERE {rows} ORDER BY t.rowid");
        out.insert(table, select(&tx, &Statement { sql, params: vec![json!(id)] })?);
    }
    if out["investigation"].is_empty() {
        return Err(AppError::msg("A investigação não existe."));
    }
    // The pictures of the reports that go out, and of their saved versions.
    let sql = format!(
        "{SCOPE} SELECT j.value FROM report r, json_tree(r.doc) j WHERE r.id IN (SELECT id FROM rep) AND {PICTURE}
         UNION SELECT j.value FROM report_version v, json_tree(v.doc) j
           WHERE v.report_id IN (SELECT id FROM rep) AND {PICTURE}
         ORDER BY 1"
    );
    let pictures: Vec<String> = tx.prepare(&sql)?.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let mut rows = Rows::new();
    let cited = out["evidence"].iter().chain(&out["report_export"]).filter_map(|row| row["sha256"].as_str());
    for sha in cited.chain(pictures.iter().map(String::as_str)) {
        if !rows.contains_key(sha) {
            rows.insert(sha.to_string(), save::stored(&tx, sha)?);
        }
    }
    Ok(Case { tables: out, pictures, rows })
}

/// How a file of the vault goes out: its extension, and whether it gets the
/// Mark of the Web.
struct Entry {
    ext: &'static str,
    mark: bool,
}

/// The files of the vault the case takes, by hash. A file cited twice is
/// written once, under the first name found. The reports and the pictures
/// are what the app made, and no row speaks for them, so they are marked
/// only when some evidence row says their bytes came from outside: a report
/// can show a PNG of the evidence, not only a picture of the canvas.
fn entries(case: &Case) -> BTreeMap<&str, Entry> {
    let rows = |sha: &str| case.rows.get(sha).map_or(&[][..], Vec::as_slice);
    let made = |sha: &str, ext| {
        let rows = rows(sha);
        Entry { ext, mark: !rows.is_empty() && save::from_outside(rows) }
    };
    let mut wanted = BTreeMap::new();
    for row in &case.tables["evidence"] {
        if let Some(sha) = row["sha256"].as_str() {
            wanted.entry(sha).or_insert_with(|| {
                let rows = rows(sha);
                Entry { ext: save::fitting_extension(rows), mark: save::from_outside(rows) }
            });
        }
    }
    for row in &case.tables["report_export"] {
        if let Some(sha) = row["sha256"].as_str() {
            wanted.entry(sha).or_insert_with(|| made(sha, report_extension(row["format"].as_str().unwrap_or_default())));
        }
    }
    // The app makes these itself, as PNG.
    for sha in &case.pictures {
        wanted.entry(sha).or_insert_with(|| made(sha, "png"));
    }
    wanted
}

fn write(vault: &Vault, case: &Case, dir: &Path, now: &str, app_version: &str) -> AppResult<(usize, usize, String)> {
    let mut sums = String::new();
    let (mut files, mut missing) = (Vec::new(), Vec::new());
    for (sha, Entry { ext, mark }) in entries(case) {
        let source = vault.blob_path(sha)?;
        let name = format!("{FILES}/{sha}.{ext}");
        let copy = dir.join(&name);
        let copied = if source.exists() { Some(copy_hashed(&source, &copy)?) } else { None };
        match copied {
            Some(FileRef { sha256, size }) if sha256 == sha => {
                if mark {
                    crate::zone::mark(&copy);
                }
                let _ = writeln!(sums, "{sha}  {name}");
                files.push(json!({ "sha256": sha, "size": size, "path": name }));
            }
            // Altered on disk: it no longer is the evidence the hash names.
            Some(_) => {
                fs::remove_file(&copy)?;
                missing.push(sha);
            }
            None => missing.push(sha),
        }
    }

    let data = serde_json::to_vec_pretty(&json!({
        "format": FORMAT,
        "version": VERSION,
        "appVersion": app_version,
        "exportedAt": now,
        "schema": MIGRATIONS.last().map(|(name, _)| name),
        "tables": case.tables,
        "files": files,
        "missing": missing,
    }))?;
    let sha256 = sha256_hex(&data);
    let _ = writeln!(sums, "{sha256}  {DATA}");
    for (name, bytes) in [(DATA, data.as_slice()), (SUMS, sums.as_bytes())] {
        let mut out = fs::File::create(dir.join(name))?;
        out.write_all(bytes)?;
        out.sync_all()?;
    }
    Ok((files.len(), missing.len(), sha256))
}

/// Extension of a report the app exported, by its format. An HTML report
/// goes out as text, as it did before files of the vault had a shared rule.
fn report_extension(format: &str) -> &'static str {
    match format {
        "md" => "md",
        "pdf" => "pdf",
        "html" => "txt",
        _ => "bin",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::mime_from_name;
    use serde_json::Value as Json;

    const CASE: &str = "
      INSERT INTO investigation (id, title, created_at, updated_at) VALUES ('i1', 'Caso', 'n', 'n'), ('i2', 'Outro', 'n', 'n');
      INSERT INTO entity (id, type, label, canonical_id, deleted_at, created_at, updated_at) VALUES
        ('ana', 'person', 'Ana', 'ana', NULL, 'n', 'n'), ('ana2', 'person', 'Ana S.', 'ana', NULL, 'n', 'n'),
        ('bia', 'person', 'Bia', NULL, NULL, 'n', 'n'), ('caio', 'person', 'Caio', NULL, NULL, 'n', 'n'),
        ('dora', 'person', 'Dora', NULL, 'n', 'n', 'n');
      INSERT INTO investigation_entity (investigation_id, entity_id, added_at) VALUES
        ('i1', 'ana', 'n'), ('i1', 'dora', 'n'), ('i2', 'caio', 'n');
      INSERT INTO attribute (id, entity_id, prop, value, status, investigation_id, created_at, updated_at) VALUES
        ('a1', 'ana', 'alias', 'aqui', 'claim', 'i1', 'n', 'n'), ('a2', 'ana2', 'alias', 'global', 'claim', NULL, 'n', 'n'),
        ('a3', 'ana', 'alias', 'outro caso', 'claim', 'i2', 'n', 'n'), ('a4', 'caio', 'alias', 'x', 'claim', NULL, 'n', 'n');
      INSERT INTO relation (id, source_id, target_id, type, status, created_at, updated_at) VALUES
        ('r1', 'ana', 'bia', 'knows', 'claim', 'n', 'n'), ('r2', 'bia', 'caio', 'knows', 'claim', 'n', 'n');
      INSERT INTO note (id, investigation_id, body, created_at, updated_at) VALUES ('n1', 'i1', 'x', 'n', 'n'), ('n2', 'i2', 'y', 'n', 'n');
      INSERT INTO tag (id, name) VALUES ('t1', 'usada'), ('t2', 'de outro');
      INSERT INTO tagging (tag_id, item_type, item_id) VALUES ('t1', 'entity', 'ana'), ('t2', 'entity', 'caio');
      INSERT INTO setting (key, value) VALUES ('k', '1');
      INSERT INTO audit_log (ts, actor, action, tbl, row_id) VALUES ('n', 'user', 'create', 'attribute', 'a1'), ('n', 'user', 'create', 'attribute', 'a3');";

    struct Base {
        _dir: tempfile::TempDir,
        db: Db,
        vault: Vault,
        out: tempfile::TempDir,
    }

    fn base() -> Base {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        db.with_conn(|c| Ok(c.execute_batch(CASE)?)).unwrap();
        let vault = Vault::new(dir.path().join("vault")).unwrap();
        Base { _dir: dir, db, vault, out: tempfile::tempdir().unwrap() }
    }

    impl Base {
        /// A file the person imported: its mime comes from its name.
        fn evidence(&self, id: &str, filename: &str, content: &[u8]) -> String {
            self.captured(id, Some(filename), mime_from_name(filename), "user", content)
        }

        fn captured(&self, id: &str, filename: Option<&str>, mime: &str, origin: &str, content: &[u8]) -> String {
            let sha = self.vault.put(content).unwrap().sha256;
            let sql = "INSERT INTO evidence (id, kind, title, collected_at, sha256, filename, mime, origin, created_at, updated_at)
                       VALUES (?1, 'text', 'T', 'n', ?2, ?3, ?4, ?5, 'n', 'n')";
            self.db.with_conn(|c| Ok(c.execute(sql, params![id, sha, filename, mime, origin])?)).unwrap();
            sha
        }

        fn run(&self, sql: &str) {
            self.db.with_conn(|c| Ok(c.execute_batch(sql)?)).unwrap();
        }

        fn export(&self) -> (Exported, Json) {
            let made = create(&self.db, &self.vault, "i1", self.out.path(), "0.1.0").unwrap();
            let data = serde_json::from_slice(&fs::read(Path::new(&made.path).join(DATA)).unwrap()).unwrap();
            (made, data)
        }
    }

    fn ids(data: &Json, table: &str) -> Vec<String> {
        let rows = data["tables"][table].as_array().unwrap();
        rows.iter().map(|r| r["id"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn only_what_belongs_to_the_case_goes_out() {
        let base = base();
        let (made, data) = base.export();
        assert_eq!(ids(&data, "entity"), ["ana", "ana2", "bia"]);
        assert_eq!(ids(&data, "attribute"), ["a1", "a2"]);
        assert_eq!(ids(&data, "relation"), ["r1"]);
        assert_eq!(ids(&data, "note"), ["n1"]);
        assert_eq!(ids(&data, "tag"), ["t1"]);
        assert_eq!(data["tables"]["audit_log"].as_array().unwrap().len(), 1);
        assert!(data["tables"].get("setting").is_none());
        assert_eq!((made.entities, made.files, made.missing), (3, 0, 0));
        assert_eq!(data["schema"], json!(MIGRATIONS.last().unwrap().0));

        // The export itself is on record.
        let sql = "SELECT count(*) FROM audit_log WHERE action = 'export' AND tbl = 'investigation' AND row_id = 'i1'";
        assert_eq!(base.db.with_conn(|c| Ok(c.query_row(sql, [], |r| r.get::<_, i64>(0))?)).unwrap(), 1);
    }

    #[test]
    fn files_are_named_by_their_hash_and_checked() {
        let base = base();
        let page = base.evidence("e1", "pagina.HTML", b"<script>x</script>");
        let photo = base.evidence("e2", "foto.png", b"png");
        let gone = base.evidence("e3", "some.pdf", b"some");
        let other = base.evidence("e4", "de outro caso.pdf", b"outro");
        base.run(
            "INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES ('i1', 'e1', 'n'), ('i1', 'e3', 'n'), ('i2', 'e4', 'n');
             INSERT INTO citation (id, evidence_id, target_type, target_id, created_at) VALUES ('c1', 'e2', 'attribute', 'a2', 'n');",
        );
        fs::write(base.vault.blob_path(&gone).unwrap(), b"alterado").unwrap();

        let (made, data) = base.export();
        assert_eq!((made.evidence, made.files, made.missing), (3, 2, 1));
        assert_eq!(data["missing"], json!([gone]));
        let dir = Path::new(&made.path);
        let sums = fs::read_to_string(dir.join(SUMS)).unwrap();
        assert!(!sums.contains(&other));
        for name in [format!("{FILES}/{page}.txt"), format!("{FILES}/{photo}.png"), DATA.to_string()] {
            let sha = sha256_hex(&fs::read(dir.join(&name)).unwrap());
            assert!(sums.lines().any(|l| l == format!("{sha}  {name}")), "{name}");
        }
        assert_eq!(sums.lines().count(), 3);
    }

    #[test]
    fn the_pictures_of_the_case_reports_go_out() {
        let base = base();
        let shown = base.vault.put(b"png do grafo").unwrap().sha256;
        let older = base.vault.put(b"png de uma versao").unwrap().sha256;
        let elsewhere = base.vault.put(b"png de outro caso").unwrap().sha256;
        let deleted = base.vault.put(b"png de um relatorio apagado").unwrap().sha256;
        let lost = sha256_hex(b"png que sumiu");
        let doc = |shas: &[&str]| {
            let pictures = shas.iter().map(|sha| json!({ "type": "graphImage", "attrs": { "assetSha256": sha } }));
            json!({ "type": "doc", "content": pictures.collect::<Vec<_>>() }).to_string()
        };
        let report = "INSERT INTO report (id, investigation_id, title, doc, deleted_at, created_at, updated_at)
                      VALUES (?1, ?2, 'R', ?3, ?4, 'n', 'n')";
        let version = "INSERT INTO report_version (id, report_id, version, doc, sha256, created_at) VALUES (?1, ?2, 1, ?3, 'x', 'n')";
        base.db
            .with_conn(|c| {
                c.execute(report, params!["r1", "i1", doc(&[&shown, &lost, "../../fora", &shown]), None::<String>])?;
                c.execute(report, params!["r2", "i2", doc(&[&elsewhere]), None::<String>])?;
                c.execute(report, params!["r3", "i1", doc(&[&deleted]), "n"])?;
                c.execute(version, params!["v1", "r1", doc(&[&older])])?;
                c.execute(version, params!["v2", "r2", doc(&[&elsewhere])])?;
                Ok(())
            })
            .unwrap();

        let (made, data) = base.export();
        assert_eq!((made.files, made.missing), (2, 1));
        assert_eq!(data["missing"], json!([lost]));
        let dir = Path::new(&made.path);
        let sums = fs::read_to_string(dir.join(SUMS)).unwrap();
        for (sha, bytes) in [(&shown, &b"png do grafo"[..]), (&older, b"png de uma versao")] {
            let name = format!("{FILES}/{sha}.png");
            assert_eq!(fs::read(dir.join(&name)).unwrap(), bytes);
            assert!(sums.lines().any(|l| l == format!("{sha}  {name}")), "{name}");
        }
        assert!(!sums.contains(&elsewhere) && !sums.contains(&deleted));
    }

    #[test]
    fn extensions_never_come_from_the_evidence() {
        let base = base();
        let mut expected = Vec::new();
        for (n, (filename, mime, origin, ext)) in [
            (Some("a.exe"), "application/octet-stream", "user", "bin"),
            (Some("a.PNG"), "image/png", "user", "png"),
            (Some("a.lnk"), "image/png", "tool", "png"),
            (Some("x/../../a.js"), "application/octet-stream", "agent", "bin"),
            (None, "application/javascript", "agent", "bin"),
            (None, "", "tool", "bin"),
            (Some("dados.json"), "application/json", "tool", "json"),
        ]
        .into_iter()
        .enumerate()
        {
            let id = format!("e{n}");
            let sha = base.captured(&id, filename, mime, origin, format!("conteudo {n}").as_bytes());
            base.run(&format!("INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES ('i1', '{id}', 'n')"));
            expected.push(format!("{sha}.{ext}"));
        }
        let (made, _) = base.export();
        let mut names: Vec<String> = fs::read_dir(Path::new(&made.path).join(FILES))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        expected.sort();
        assert_eq!(names, expected);
    }

    /// The same rule as `vault_export`: what a browser, Windows or a mail
    /// program would run goes out as text, the person's own page too, since
    /// here the name is the hash and nothing vouches for an extension.
    #[test]
    fn active_content_goes_out_as_text() {
        let base = base();
        let mut shas = Vec::new();
        for (n, mime) in [
            "text/html; charset=utf-8",
            "application/xhtml+xml",
            "image/svg+xml",
            "application/xml",
            "text/xml",
            "application/rss+xml",
            "multipart/related",
            "message/rfc822",
        ]
        .into_iter()
        .enumerate()
        {
            let id = format!("e{n}");
            shas.push(base.captured(&id, None, mime, "agent", format!("<html>{n}</html>").as_bytes()));
            base.run(&format!("INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES ('i1', '{id}', 'n')"));
        }
        shas.push(base.evidence("own", "pagina.html", b"<html>da pessoa</html>"));
        base.run("INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES ('i1', 'own', 'n')");

        let (made, _) = base.export();
        assert_eq!(made.files, shas.len());
        for sha in shas {
            assert!(Path::new(&made.path).join(FILES).join(format!("{sha}.txt")).is_file(), "{sha}");
        }
    }

    /// As `vault_export` does, evidence the person did not bring in goes out
    /// marked as from the internet; the person's own files, the reports, the
    /// pictures and the data of the case do not.
    #[test]
    fn files_from_outside_carry_the_mark() {
        let base = base();
        let page = base.captured("e1", None, "text/html", "agent", b"<html>");
        let scan = base.captured("e2", Some("wmn-1.json"), "application/json", "tool", b"{}");
        let own = base.evidence("e3", "foto.png", b"png");
        // The person imported these bytes, and the agent captured them in
        // another case.
        let both = base.evidence("e4", "pagina.html", b"<html>de novo</html>");
        base.captured("e5", None, "text/html", "agent", b"<html>de novo</html>");
        let report = base.vault.put(b"# Relatorio").unwrap().sha256;
        let picture = base.vault.put(b"png do grafo").unwrap().sha256;
        let doc = json!({ "type": "doc", "content": [{ "type": "graphImage", "attrs": { "assetSha256": picture } }] });
        base.run(&format!(
            "INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES
               ('i1', 'e1', 'n'), ('i1', 'e2', 'n'), ('i1', 'e3', 'n'), ('i1', 'e4', 'n'), ('i2', 'e5', 'n');
             INSERT INTO report (id, investigation_id, title, doc, created_at, updated_at) VALUES ('r1', 'i1', 'R', '{doc}', 'n', 'n');
             INSERT INTO report_export (id, report_id, version, format, sha256, created_at) VALUES ('x1', 'r1', 0, 'md', '{report}', 'n');"
        ));

        let case = base.db.with_conn(|c| read(c, "i1")).unwrap();
        let wanted = entries(&case);
        assert_eq!(wanted.len(), 6);
        for sha in [&page, &scan, &both] {
            assert!(wanted[sha.as_str()].mark, "{sha}");
        }
        for sha in [&own, &report, &picture] {
            assert!(!wanted[sha.as_str()].mark, "{sha}");
        }

        let (made, _) = base.export();
        assert_eq!(made.files, 6);
        #[cfg(windows)]
        {
            let dir = Path::new(&made.path);
            let file = |sha: &str, ext: &str| dir.join(FILES).join(format!("{sha}.{ext}"));
            for path in [file(&page, "txt"), file(&scan, "json"), file(&both, "txt")] {
                assert_eq!(crate::zone::read(&path).as_deref(), Some("[ZoneTransfer]\r\nZoneId=3\r\n"), "{path:?}");
            }
            for path in [file(&own, "png"), file(&report, "md"), file(&picture, "png"), dir.join(DATA), dir.join(SUMS)] {
                assert!(path.is_file(), "{path:?}");
                assert_eq!(crate::zone::read(&path), None, "{path:?}");
            }
            // The mark is beside the bytes, not in them.
            assert_eq!(fs::read(file(&page, "txt")).unwrap(), b"<html>");
        }
    }

    /// A report can show a PNG of the case's evidence, not only a picture of
    /// the canvas. When that evidence is no longer in the case, the file goes
    /// out as a picture of the report, and bytes from outside keep the mark.
    #[test]
    fn a_picture_from_outside_carries_the_mark() {
        let base = base();
        let shot = base.captured("e1", None, "image/png", "agent", b"png capturado");
        let mine = base.evidence("e2", "foto.png", b"png da pessoa");
        let canvas = base.vault.put(b"png do grafo").unwrap().sha256;
        let shown = [&shot, &mine, &canvas].map(|sha| json!({ "type": "graphImage", "attrs": { "assetSha256": sha } }));
        let doc = json!({ "type": "doc", "content": shown });
        // The capture was removed; the person's photo is in another case.
        base.run(&format!(
            "UPDATE evidence SET deleted_at = 'n' WHERE id = 'e1';
             INSERT INTO investigation_evidence (investigation_id, evidence_id, added_at) VALUES ('i2', 'e2', 'n');
             INSERT INTO report (id, investigation_id, title, doc, created_at, updated_at) VALUES ('r1', 'i1', 'R', '{doc}', 'n', 'n');"
        ));

        let case = base.db.with_conn(|c| read(c, "i1")).unwrap();
        assert!(case.tables["evidence"].is_empty());
        let wanted = entries(&case);
        assert_eq!(wanted.len(), 3);
        assert!(wanted.values().all(|entry| entry.ext == "png"));
        assert!(wanted[shot.as_str()].mark);
        assert!(!wanted[mine.as_str()].mark && !wanted[canvas.as_str()].mark);

        let (made, _) = base.export();
        assert_eq!(made.files, 3);
        #[cfg(windows)]
        {
            let file = |sha: &str| Path::new(&made.path).join(FILES).join(format!("{sha}.png"));
            assert_eq!(crate::zone::read(&file(&shot)).as_deref(), Some("[ZoneTransfer]\r\nZoneId=3\r\n"));
            assert_eq!(crate::zone::read(&file(&mine)), None);
            assert_eq!(crate::zone::read(&file(&canvas)), None);
        }
    }

    #[test]
    fn an_unknown_investigation_leaves_nothing_behind() {
        let base = base();
        assert!(create(&base.db, &base.vault, "nada", base.out.path(), "0.1.0").is_err());
        assert_eq!(fs::read_dir(base.out.path()).unwrap().count(), 0);
    }
}
