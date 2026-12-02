//! Content-addressed evidence vault.
//!
//! Every captured artifact (page snapshot, screenshot, document, tool output)
//! is stored once under its SHA-256: `vault/ab/cd/<sha256>`. Files are written
//! to a temp file first and renamed, so a crash never leaves a partial blob
//! under a valid hash. Blobs are immutable; metadata lives in SQLite.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

/// Hard cap for a single artifact (200 MB).
pub const MAX_BLOB_BYTES: u64 = 200 * 1024 * 1024;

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

fn valid_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl Vault {
    pub fn new(root: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(root.join("tmp"))?;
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
    pub fn adopt(&self, path: &Path, sha: &str) -> AppResult<()> {
        if self.read(sha).is_ok() {
            return Ok(());
        }
        let bytes = fs::read(path)?;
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
        if !dest.exists() {
            fs::create_dir_all(dest.parent().expect("blob path has a parent"))?;
            let tmp = self.root.join("tmp").join(format!("{sha}.part"));
            {
                let mut f = fs::File::create(&tmp)?;
                f.write_all(bytes)?;
                f.sync_all()?;
            }
            fs::rename(&tmp, &dest)?;
        }
        Ok(StoredBlob { sha256: sha, size: bytes.len() as u64 })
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn rejects_path_traversal_hashes() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::new(dir.path().to_path_buf()).unwrap();
        assert!(v.read("../../etc/passwd").is_err());
        assert!(v.read(&"A".repeat(64)).is_err());
    }
}
