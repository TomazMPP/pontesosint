//! Content-addressed evidence vault.
//!
//! Every captured artifact (page snapshot, screenshot, document, tool output)
//! is stored once under its SHA-256: `vault/ab/cd/<sha256>`. Files are written
//! to a temp file of their own first and renamed, so a crash never leaves a
//! partial blob under a valid hash; the temp files a crash leaves go when the
//! vault opens again. Blobs are immutable; metadata lives in SQLite.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

/// Hard cap for a single artifact (200 MB).
pub const MAX_BLOB_BYTES: u64 = 200 * 1024 * 1024;

/// A temp file untouched for this long belongs to a write that will never end.
/// A put takes seconds, and another copy of the app may be in the middle of
/// one, so a recent temp file is left alone.
const STALE: Duration = Duration::from_secs(60 * 60);

pub struct Vault {
    root: PathBuf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredBlob {
    pub sha256: String,
    pub size: u64,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// Best-effort MIME type from a file name, for display and viewer selection.
pub fn mime_from_name(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "mhtml" | "mht" => "multipart/related",
        "warc" => "application/warc",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// The extension for what a mime type says the bytes are, the other way of
/// `mime_from_name`; `bin` when no extension fits. Markup gets its own
/// extension, a script never does: other text is `txt`. Mirrors
/// `extensionFor` in src/features/evidence/view.ts. Exports name files by
/// `save::export_extension`, which gives active content `txt` instead.
pub fn extension_for(mime: &str) -> &'static str {
    match essence(mime).as_str() {
        "text/html" | "application/xhtml+xml" => "html",
        "text/plain" => "txt",
        "text/markdown" => "md",
        "text/csv" => "csv",
        "image/svg+xml" => "svg",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/tiff" => "tif",
        "image/heic" => "heic",
        "application/pdf" => "pdf",
        "multipart/related" => "mhtml",
        "message/rfc822" => "eml",
        "application/warc" => "warc",
        "application/msword" => "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => "docx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => "xlsx",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "audio/mpeg" => "mp3",
        "application/zip" => "zip",
        "application/json" => "json",
        "application/xml" | "text/xml" => "xml",
        m if m.ends_with("+json") => "json",
        m if m.ends_with("+xml") => "xml",
        m if m.starts_with("text/") => "txt",
        _ => "bin",
    }
}

/// A mime type without its parameters, in lowercase: `text/html` of
/// `Text/HTML; charset=utf-8`.
pub fn essence(mime: &str) -> String {
    mime.split(';').next().unwrap_or_default().trim().to_ascii_lowercase()
}

fn valid_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl Vault {
    pub fn new(root: PathBuf) -> AppResult<Self> {
        let tmp = root.join("tmp");
        fs::create_dir_all(&tmp)?;
        remove_stale(&tmp, SystemTime::now());
        Ok(Self { root })
    }

    /// Path of a blob inside a vault: `ab/cd/<sha256>`.
    pub fn relative(sha: &str) -> AppResult<PathBuf> {
        if !valid_hash(sha) {
            return Err(AppError::msg("invalid sha256"));
        }
        Ok(Path::new(&sha[0..2]).join(&sha[2..4]).join(sha))
    }

    pub fn blob_path(&self, sha: &str) -> AppResult<PathBuf> {
        Ok(self.root.join(Self::relative(sha)?))
    }

    /// Hash of every blob in the vault, in order. Contents are not checked.
    pub fn list(&self) -> AppResult<Vec<String>> {
        fn names(dir: &Path) -> AppResult<Vec<String>> {
            let mut out = Vec::new();
            for entry in fs::read_dir(dir)? {
                out.extend(entry?.file_name().into_string().ok());
            }
            out.sort();
            Ok(out)
        }
        let prefix = |n: &String| n.len() == 2;
        let mut out = Vec::new();
        for a in names(&self.root)?.iter().filter(|n| prefix(n)) {
            let dir = self.root.join(a);
            for b in names(&dir)?.iter().filter(|n| prefix(n)) {
                let found = names(&dir.join(b))?;
                out.extend(found.into_iter().filter(|n| valid_hash(n) && n.starts_with(&format!("{a}{b}"))));
            }
        }
        Ok(out)
    }

    /// Takes in a file that should have this hash, replacing a damaged copy.
    /// The checks and the read use one open file, so it cannot be swapped for
    /// another between them, and the read stops past the limit.
    pub fn adopt(&self, path: &Path, sha: &str) -> AppResult<()> {
        if self.read(sha).is_ok() {
            return Ok(());
        }
        let too_big = || AppError::msg("artifact exceeds the 200 MB limit");
        let file = fs::File::open(path)?;
        let meta = file.metadata()?;
        if !meta.is_file() {
            return Err(AppError::msg("not a regular file"));
        }
        if meta.len() > MAX_BLOB_BYTES {
            return Err(too_big());
        }
        let mut bytes = Vec::new();
        file.take(MAX_BLOB_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_BLOB_BYTES {
            return Err(too_big());
        }
        if sha256_hex(&bytes) != sha {
            return Err(AppError::msg("artifact failed integrity check"));
        }
        let dest = self.blob_path(sha)?;
        if dest.exists() {
            fs::remove_file(&dest)?;
        }
        self.put(&bytes)?;
        Ok(())
    }

    pub fn put(&self, bytes: &[u8]) -> AppResult<StoredBlob> {
        if bytes.len() as u64 > MAX_BLOB_BYTES {
            return Err(AppError::msg("artifact exceeds the 200 MB limit"));
        }
        let sha = sha256_hex(bytes);
        let dest = self.blob_path(&sha)?;
        let blob = StoredBlob { sha256: sha, size: bytes.len() as u64 };
        if dest.exists() {
            return Ok(blob);
        }
        fs::create_dir_all(dest.parent().expect("blob path has a parent"))?;
        let (tmp, mut file) = self.temp_file(&blob.sha256)?;
        let written = file.write_all(bytes).and_then(|()| file.sync_all());
        drop(file);
        if let Err(e) = written.and_then(|()| fs::rename(&tmp, &dest)) {
            let _ = fs::remove_file(&tmp);
            // Another put of the same bytes renamed its copy first: the blob is
            // there, whole, and that is all this put promised.
            if !dest.exists() {
                return Err(e.into());
            }
        }
        Ok(blob)
    }

    /// A new file in `tmp/`, named for this write alone, so puts of the same
    /// bytes running at once never share a temp file.
    fn temp_file(&self, sha: &str) -> AppResult<(PathBuf, fs::File)> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        loop {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = self.root.join("tmp").join(format!("{sha}.{}.{n}.part", std::process::id()));
            match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => return Ok((path, file)),
                // Left by an earlier process that had the same id.
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.into()),
            }
        }
    }

    /// Imports a file chosen by the user (path comes from the native dialog).
    pub fn import_file(&self, path: &Path) -> AppResult<StoredBlob> {
        let meta = fs::metadata(path)?;
        if !meta.is_file() {
            return Err(AppError::msg("not a regular file"));
        }
        if meta.len() > MAX_BLOB_BYTES {
            return Err(AppError::msg("artifact exceeds the 200 MB limit"));
        }
        self.put(&fs::read(path)?)
    }

    pub fn read(&self, sha: &str) -> AppResult<Vec<u8>> {
        let path = self.blob_path(sha)?;
        let bytes = fs::read(&path).map_err(|_| AppError::msg("artifact not found in vault"))?;
        // Integrity check on every read: a tampered blob is reported, not served.
        if sha256_hex(&bytes) != sha {
            return Err(AppError::msg("artifact failed integrity check"));
        }
        Ok(bytes)
    }
}

/// Removes the temp files of `tmp/` that a crash or a power cut left behind,
/// those last written more than `STALE` before `now`. Best effort: what cannot
/// be read or removed stays for the next time.
fn remove_stale(tmp: &Path, now: SystemTime) {
    let Ok(entries) = fs::read_dir(tmp) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        let old = meta.modified().is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > STALE));
        if meta.is_file() && path.extension().is_some_and(|ext| ext == "part") && old {
            let _ = fs::remove_file(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Barrier;

    use super::*;

    #[test]
    fn a_mime_type_gives_the_extension_that_fits() {
        let cases = [
            ("text/html", "html"),
            ("text/html; charset=UTF-8", "html"),
            ("application/xhtml+xml", "html"),
            ("TEXT/PLAIN", "txt"),
            ("text/javascript", "txt"),
            ("text/x-script.python", "txt"),
            ("application/json", "json"),
            ("application/ld+json", "json"),
            ("application/xml", "xml"),
            ("application/rss+xml", "xml"),
            ("image/svg+xml", "svg"),
            ("image/jpeg", "jpg"),
            ("application/pdf", "pdf"),
            ("multipart/related", "mhtml"),
            ("application/javascript", "bin"),
            ("application/x-msdownload", "bin"),
            ("application/hta", "bin"),
            ("application/octet-stream", "bin"),
            ("", "bin"),
        ];
        for (mime, ext) in cases {
            assert_eq!(extension_for(mime), ext, "{mime}");
        }
        // Every mime the app gives a file name maps back to an extension of it.
        for name in ["a.png", "a.jpeg", "a.tiff", "a.svg", "a.log", "a.htm", "a.mht", "a.docx", "a.mp3", "a.zip"] {
            let mime = mime_from_name(name);
            assert_eq!(mime_from_name(&format!("a.{}", extension_for(mime))), mime, "{name}");
        }
    }

    #[test]
    fn put_is_idempotent_and_read_verifies() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        let a = v.put(b"evidence").unwrap();
        let b = v.put(b"evidence").unwrap();
        assert_eq!(a.sha256, b.sha256);
        assert_eq!(v.read(&a.sha256).unwrap(), b"evidence");

        // Tampering is detected.
        let p = v.blob_path(&a.sha256).unwrap();
        fs::write(&p, b"tampered").unwrap();
        assert!(v.read(&a.sha256).is_err());
    }

    #[test]
    fn concurrent_puts_of_the_same_bytes_all_succeed() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        const THREADS: usize = 8;
        for round in 0..10u8 {
            let mut bytes = vec![7u8; 256 * 1024];
            bytes[0] = round;
            let start = Barrier::new(THREADS);
            let hashes: Vec<String> = std::thread::scope(|s| {
                let puts: Vec<_> = (0..THREADS)
                    .map(|_| {
                        s.spawn(|| {
                            start.wait();
                            v.put(&bytes)
                        })
                    })
                    .collect();
                puts.into_iter().map(|p| p.join().unwrap().unwrap().sha256).collect()
            });
            assert!(hashes.iter().all(|h| *h == hashes[0]));
            assert_eq!(v.read(&hashes[0]).unwrap(), bytes);
        }
        assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0, "temp files left behind");
    }

    /// A file written `age` ago.
    fn written(path: &Path, age: Duration) {
        fs::write(path, b"pedaco").unwrap();
        let file = fs::File::options().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - age).unwrap();
    }

    #[test]
    fn opening_the_vault_removes_the_temp_files_a_crash_left() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path().join("tmp");
        fs::create_dir(&tmp).unwrap();
        let left = tmp.join(format!("{}.41.0.part", "a".repeat(64)));
        let writing = tmp.join(format!("{}.42.0.part", "b".repeat(64)));
        written(&left, STALE * 2);
        written(&writing, Duration::ZERO);

        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        assert!(!left.exists());
        assert!(writing.exists(), "another copy of the app may still be writing it");
        assert_eq!(v.read(&v.put(b"evidence").unwrap().sha256).unwrap(), b"evidence");
    }

    #[test]
    fn only_temp_files_go() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        let blob = v.put(b"evidence").unwrap().sha256;
        let tmp = dir.path().join("tmp");
        let kept = [tmp.join("notas.txt"), tmp.join("part"), dir.path().join("fora.part")];
        for path in &kept {
            written(path, STALE * 2);
        }
        fs::create_dir(tmp.join("pasta.part")).unwrap();

        remove_stale(&tmp, SystemTime::now() + STALE * 2);
        assert!(kept.iter().all(|path| path.exists()));
        assert!(tmp.join("pasta.part").is_dir());
        assert_eq!(v.read(&blob).unwrap(), b"evidence");
    }

    #[test]
    fn rejects_path_traversal_hashes() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        assert!(v.read("../../etc/passwd").is_err());
        assert!(v.read(&"A".repeat(64)).is_err());
    }

    #[test]
    fn adopt_refuses_a_file_over_the_limit_before_reading_it() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().join("vault")).unwrap();
        let big = dir.path().join("grande");
        fs::File::create(&big).unwrap().set_len(MAX_BLOB_BYTES + 1).unwrap();
        let refused = v.adopt(&big, &"a".repeat(64)).unwrap_err().to_string();
        assert!(refused.contains("200 MB"), "{refused}");
    }

    #[test]
    fn adopt_takes_in_a_file_with_the_right_hash() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().join("vault")).unwrap();
        let file = dir.path().join("evidencia");
        fs::write(&file, b"evidence").unwrap();
        let sha = sha256_hex(b"evidence");
        let refused = v.adopt(&file, &sha256_hex(b"other")).unwrap_err().to_string();
        assert!(refused.contains("integrity"), "{refused}");
        v.adopt(&file, &sha).unwrap();
        assert_eq!(v.read(&sha).unwrap(), b"evidence");
    }

    /// A link to a device passes a size check (it has none) and would be
    /// read forever.
    #[cfg(unix)]
    #[test]
    fn adopt_takes_only_a_regular_file() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().join("vault")).unwrap();
        let link = dir.path().join("dispositivo");
        std::os::unix::fs::symlink("/dev/zero", &link).unwrap();
        let refused = v.adopt(&link, &"a".repeat(64)).unwrap_err().to_string();
        assert!(refused.contains("not a regular file"), "{refused}");
    }
}
