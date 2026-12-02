//! Saves what the webview exported (a canvas, a report) where the user
//! chooses. The webview suggests a name and one of the known extensions; the
//! path only ever comes from the native dialog.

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

#[derive(Debug, PartialEq)]
struct Export {
    name: String,
    extension: &'static str,
    kind: &'static str,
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
    let wanted = field("extension");
    let (extension, kind) = KINDS
        .into_iter()
        .find(|(ext, _)| *ext == wanted)
        .ok_or_else(|| AppError::msg("Formato de exportação desconhecido"))?;
    Ok(Export { name: safe_name(&field("name")), extension, kind })
}

/// A file name without path, control or reserved characters.
fn safe_name(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(MAX_NAME)
        .collect();
    let trimmed = kept.trim_matches(|c: char| c == '.' || c.is_whitespace());
    if trimmed.is_empty() { "exportacao".into() } else { trimmed.into() }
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

fn write(chosen: &Path, extension: &str, bytes: &[u8]) -> AppResult<()> {
    let path = with_extension(chosen, extension);
    // The dialog asked about replacing the path it returned, not this one.
    if path != chosen && path.exists() {
        return Err(AppError::msg("Já existe um arquivo com este nome e esta extensão"));
    }
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Saves the raw body of the request. `false` when the user closes the dialog.
#[tauri::command]
pub async fn export_save(app: AppHandle, request: Request<'_>) -> AppResult<bool> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::msg("Exportação sem conteúdo"));
    };
    let bytes = bytes.clone();
    let header = request.headers().get("x-export").and_then(|h| h.to_str().ok()).unwrap_or_default();
    let Export { name, extension, kind } = parse(header)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .set_title("Exportar: o arquivo contém dados da investigação")
            .set_file_name(format!("{name}.{extension}"))
            .add_filter(kind, &[extension]);
        let Some(dest) = dialog.blocking_save_file() else {
            return Ok(false);
        };
        let path = dest.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        write(&path, extension, &bytes)?;
        Ok(true)
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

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
    }

    #[test]
    fn a_name_is_never_a_path() {
        assert_eq!(safe_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(safe_name("C:\\Windows\\a\u{0}b"), "CWindowsab");
        assert_eq!(safe_name(" .. "), "exportacao");
        assert_eq!(safe_name(&"á".repeat(500)).chars().count(), MAX_NAME);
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
        write(&file, "json", b"one").unwrap();
        write(&file, "json", b"two").unwrap();
        assert!(write(&dir.path().join("a"), "json", b"three").is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"two");
    }
}
