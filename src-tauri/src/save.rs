//! Saves what the webview exported (a canvas, a report) where the user
//! chooses. The webview suggests a name and one of the known extensions; the
//! path only ever comes from the native dialog. `export_save` and the report
//! commands all go through `save`, so names are cleaned and files written in
//! one way.

use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};

/// Extensions the app exports, with the name the dialog shows.
const KINDS: [(&str, &str); 6] = [
    ("png", "Imagem PNG"),
    ("svg", "Imagem SVG"),
    ("json", "JSON"),
    ("md", "Markdown"),
    ("html", "Página HTML"),
    ("pdf", "PDF"),
];

const MAX_NAME: usize = 120;

const TITLE: &str = "Exportar: o arquivo contém dados da investigação";

/// What is saved: a name without path, a known extension and the name the
/// dialog shows for that extension.
#[derive(Debug, PartialEq)]
pub struct Export {
    name: String,
    extension: &'static str,
    kind: &'static str,
}

impl Export {
    /// `fallback` names the file when nothing of `name` is left.
    pub fn new(name: &str, extension: &str, fallback: &str) -> AppResult<Self> {
        let (extension, kind) = KINDS
            .into_iter()
            .find(|(ext, _)| *ext == extension)
            .ok_or_else(|| AppError::msg("Formato de exportação desconhecido"))?;
        Ok(Self { name: safe_name(name, fallback), extension, kind })
    }

    /// The name the dialog suggests.
    fn file_name(&self) -> String {
        format!("{}.{}", self.name, self.extension)
    }
}

/// Reads `name=...&extension=...`. Headers are ASCII, so the pair comes
/// percent-encoded.
fn parse(header: &str) -> AppResult<Export> {
    let field = |key: &str| {
        url::form_urlencoded::parse(header.as_bytes())
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    };
    Export::new(&field("name"), &field("extension"), "exportacao")
}

/// A file name without path, control or reserved characters.
fn safe_name(name: &str, fallback: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(MAX_NAME)
        .collect();
    let trimmed = kept.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() { fallback.into() } else { trimmed.into() }
}

/// The chosen path, ending in the extension of what is written.
fn with_extension(path: &Path, extension: &str) -> PathBuf {
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case(extension)) {
        return path.to_path_buf();
    }
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(extension);
    name.into()
}

/// Writes `bytes` at the chosen path, after `keep`. `keep` runs only once the
/// path is known to be usable, and the file is written only if `keep` worked.
fn write<T>(chosen: &Path, export: &Export, bytes: &[u8], keep: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
    let path = with_extension(chosen, export.extension);
    // The dialog asked about replacing the path it returned, not this one.
    if path != chosen && path.exists() {
        return Err(AppError::msg("Já existe um arquivo com este nome e esta extensão"));
    }
    let kept = keep()?;
    std::fs::write(path, bytes)?;
    Ok(kept)
}

/// Asks where to save and writes `bytes` there; the path comes from the native
/// dialog only. `keep` runs just before the file is written (the reports keep
/// a copy in the vault) and its result is returned. `None` when the person
/// closed the dialog. Blocks until then: call it off the async runtime.
pub fn save<T>(
    app: &AppHandle,
    export: &Export,
    bytes: &[u8],
    keep: impl FnOnce() -> AppResult<T>,
) -> AppResult<Option<T>> {
    let dialog = app
        .dialog()
        .file()
        .set_title(TITLE)
        .set_file_name(export.file_name())
        .add_filter(export.kind, &[export.extension]);
    let Some(dest) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let chosen = dest.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
    write(&chosen, export, bytes, keep).map(Some)
}

/// Saves the raw body of the request. `false` when the user closes the dialog.
#[tauri::command]
pub async fn export_save(app: AppHandle, request: Request<'_>) -> AppResult<bool> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::msg("Exportação sem conteúdo"));
    };
    let bytes = bytes.clone();
    let header = request.headers().get("x-export").and_then(|h| h.to_str().ok()).unwrap_or_default();
    let export = parse(header)?;
    tauri::async_runtime::spawn_blocking(move || Ok(save(&app, &export, &bytes, || Ok(()))?.is_some()))
        .await
        .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;
    use crate::vault::Vault;

    fn export(name: &str, extension: &str) -> Export {
        Export::new(name, extension, "relatorio").unwrap()
    }

    #[test]
    fn reads_a_percent_encoded_name() {
        let export = parse("name=Caso+Jo%C3%A3o+%2B+1&extension=png").unwrap();
        assert_eq!(export, Export { name: "Caso João + 1".into(), extension: "png", kind: "Imagem PNG" });
    }

    #[test]
    fn refuses_extensions_outside_the_list() {
        for header in ["name=a&extension=exe", "name=a&extension=PNG", "name=a&extension=", "name=a", ""] {
            assert!(parse(header).is_err(), "{header}");
        }
        assert!(Export::new("a", "exe", "relatorio").is_err());
    }

    #[test]
    fn a_name_is_never_a_path() {
        assert_eq!(safe_name("../../etc/passwd", "x"), "etcpasswd");
        assert_eq!(safe_name("C:\\Windows\\a\u{0}b", "x"), "CWindowsab");
        assert_eq!(safe_name(" .. ", "x"), "x");
        assert_eq!(safe_name(&"á".repeat(500), "x").chars().count(), MAX_NAME);
        assert_eq!(parse("name=..&extension=png").unwrap().name, "exportacao");
    }

    #[test]
    fn report_names_hold_no_path() {
        assert_eq!(export("Perfil-Ana-v1", "pdf").file_name(), "Perfil-Ana-v1.pdf");
        assert_eq!(export("../..\\C:a\n", "md").file_name(), "Ca.md");
        assert_eq!(export(" .. ", "html").file_name(), "relatorio.html");
        assert_eq!(export(&"é".repeat(500), "pdf").file_name().chars().count(), MAX_NAME + 4);
    }

    #[test]
    fn the_file_ends_in_what_it_is() {
        assert_eq!(with_extension(Path::new("a.png"), "png"), Path::new("a.png"));
        assert_eq!(with_extension(Path::new("a.PNG"), "png"), Path::new("a.PNG"));
        assert_eq!(with_extension(Path::new("a"), "png"), Path::new("a.png"));
        assert_eq!(with_extension(Path::new("a.exe"), "png"), Path::new("a.exe.png"));
        assert_eq!(with_extension(Path::new("Sr. Silva"), "md"), Path::new("Sr. Silva.md"));
    }

    #[test]
    fn writes_and_replaces_only_what_the_dialog_returned() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.json");
        let json = export("a", "json");
        write(&file, &json, b"one", || Ok(())).unwrap();
        write(&file, &json, b"two", || Ok(())).unwrap();
        assert!(write(&dir.path().join("a"), &json, b"three", || Ok(())).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"two");
    }

    #[test]
    fn keeps_before_writing_and_only_on_a_usable_path() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = export("a", "pdf");
        let file = dir.path().join("a.pdf");
        let kept = write(&file, &pdf, b"%PDF-", || {
            assert!(!file.exists());
            Ok(7)
        });
        assert_eq!(kept.unwrap(), 7);

        let ran = Cell::new(false);
        let refused = write(&dir.path().join("a"), &pdf, b"x", || {
            ran.set(true);
            Ok(())
        });
        assert!(refused.is_err());
        assert!(!ran.get());

        let other = dir.path().join("b.pdf");
        assert!(write(&other, &pdf, b"x", || Err::<(), _>(AppError::msg("cheio"))).is_err());
        assert!(!other.exists());
    }

    #[test]
    fn a_report_keeps_the_copy_it_wrote() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault")).unwrap();
        let file = dir.path().join("r.md");
        let bytes = b"# Relatorio";
        let blob = write(&file, &export("r", "md"), bytes, || vault.put(bytes)).unwrap();
        assert_eq!(vault.read(&blob.sha256).unwrap(), std::fs::read(&file).unwrap());
    }
}
