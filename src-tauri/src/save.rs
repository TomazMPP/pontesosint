//! Saves what the webview exported (a canvas, a report) or a file of the
//! vault where the user chooses. The webview suggests a name and one of the
//! known extensions, or the name the file came with; the path only ever comes
//! from the native dialog. `export_save`, the report commands and
//! `vault_export` all go through `save`, so names are cleaned and files
//! written in one way.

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

/// What is saved: a name without path and, for what the app made, a known
/// extension with the name the dialog shows for it.
#[derive(Debug, PartialEq)]
pub struct Export {
    name: String,
    /// The extension and its name in the dialog. A file of the vault has none:
    /// its name keeps the extension it came with, and nothing is added.
    format: Option<(&'static str, &'static str)>,
}

impl Export {
    /// `fallback` names the file when nothing of `name` is left.
    pub fn new(name: &str, extension: &str, fallback: &str) -> AppResult<Self> {
        let format = KINDS
            .into_iter()
            .find(|(ext, _)| *ext == extension)
            .ok_or_else(|| AppError::msg("Formato de exportação desconhecido"))?;
        Ok(Self { name: safe_name(name, fallback), format: Some(format) })
    }

    /// A file of the vault under the name it came with. Its extension stays
    /// when it is a plain one (letters and digits); the rest of the name is
    /// cleaned like any other, so a long name does not lose its extension.
    pub fn file(filename: &str, fallback: &str) -> Self {
        let plain = |ext: &str| (1..=16).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric());
        let name = match filename.rsplit_once('.') {
            Some((stem, ext)) if plain(ext) => format!("{}.{ext}", safe_name(stem, fallback)),
            _ => safe_name(filename, fallback),
        };
        Self { name, format: None }
    }

    /// The name the dialog suggests.
    fn file_name(&self) -> String {
        match self.format {
            Some((extension, _)) => format!("{}.{extension}", self.name),
            None => self.name.clone(),
        }
    }

    /// Where the file goes: the chosen path, ending in the known extension.
    fn path(&self, chosen: &Path) -> PathBuf {
        match self.format {
            Some((extension, _)) => with_extension(chosen, extension),
            None => chosen.to_path_buf(),
        }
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

/// A file name without path, control, reserved or invisible characters, at
/// most `MAX_NAME` characters, with no dot or space at either end: Windows
/// drops them at the end anyway, so what is suggested is what gets saved.
fn safe_name(name: &str, fallback: &str) -> String {
    let cut: String = clean(name).chars().take(MAX_NAME).collect();
    let trimmed = cut.trim_matches(['.', ' ']);
    if trimmed.is_empty() { fallback.into() } else { trimmed.into() }
}

/// Drops path, control, reserved and invisible characters and makes each
/// run of spaces one space, so a wide gap cannot push the real extension out
/// of sight (`fatura.pdf      .hta`).
fn clean(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !invisible(*c) && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Characters drawn as nothing, which change how a name reads without
/// showing: a right-to-left override makes `fotogpj.exe` read as
/// `fotoexe.jpg`, zero-width characters make two names that look the same
/// differ, and tag characters carry text no one sees. Covers Unicode's
/// default ignorable code points (bidi controls, zero-width characters, the
/// byte order mark, the soft hyphen, fillers, variation selectors and tags)
/// and the interlinear annotation marks.
fn invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{034F}'
            | '\u{061C}'
            | '\u{115F}'..='\u{1160}'
            | '\u{17B4}'..='\u{17B5}'
            | '\u{180B}'..='\u{180F}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFFB}'
            | '\u{1BCA0}'..='\u{1BCA3}'
            | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0000}'..='\u{E0FFF}'
    )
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
    let path = export.path(chosen);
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
    let mut dialog = app.dialog().file().set_title(TITLE).set_file_name(export.file_name());
    if let Some((extension, kind)) = export.format {
        dialog = dialog.add_filter(kind, &[extension]);
    }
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
        assert_eq!(export, Export { name: "Caso João + 1".into(), format: Some(("png", "Imagem PNG")) });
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
    fn a_name_cannot_hide_what_it_is() {
        // Shown as "fotoexe.jpg" when the override is kept.
        assert_eq!(safe_name("foto\u{202E}gpj.exe", "x"), "fotogpj.exe");
        assert_eq!(Export::file("foto\u{202E}gpj.exe", "evidencia").file_name(), "fotogpj.exe");
        assert_eq!(export("relatorio\u{202E}fdp", "html").file_name(), "relatoriofdp.html");
        let hidden = [
            '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}',
            '\u{200E}', '\u{200F}', '\u{061C}', '\u{200B}', '\u{200C}', '\u{200D}', '\u{FEFF}', '\u{2060}', '\u{00AD}',
        ];
        for c in hidden {
            assert_eq!(safe_name(&format!("{c}a{c}b{c}"), "x"), "ab", "U+{:04X}", c as u32);
        }
        assert_eq!(safe_name("\u{FEFF}\u{200B} \u{202E}", "x"), "x");
        assert_eq!(safe_name("Ação - São Paulo", "x"), "Ação - São Paulo", "visible text stays");
    }

    #[test]
    fn a_name_cannot_carry_text_that_is_drawn_as_nothing() {
        // Tag characters spell "exe" without showing it.
        assert_eq!(safe_name("foto\u{E0065}\u{E0078}\u{E0065}.jpg", "x"), "foto.jpg");
        // Unicode's default ignorable characters, which are drawn as nothing,
        // and the annotation marks.
        let hidden = [
            '\u{034F}', '\u{115F}', '\u{1160}', '\u{17B4}', '\u{17B5}', '\u{180B}', '\u{180F}', '\u{3164}', '\u{FE00}',
            '\u{FE0F}', '\u{FFA0}', '\u{FFF0}', '\u{FFF9}', '\u{FFFB}', '\u{1BCA0}', '\u{1BCA3}', '\u{1D173}',
            '\u{1D17A}', '\u{E0000}', '\u{E0001}', '\u{E007F}', '\u{E0100}', '\u{E01EF}', '\u{E0FFF}',
        ];
        for c in hidden {
            assert_eq!(safe_name(&format!("{c}a{c}b{c}"), "x"), "ab", "U+{:04X}", c as u32);
        }
        assert_eq!(safe_name("\u{3164}", "x"), "x", "a blank name falls back");
        for visible in ["한국어", "ㅎㅏㄴ", "ភាសាខ្មែរ", "ᠮᠣᠩᠭᠣᠯ", "❤ ok"] {
            assert_eq!(safe_name(visible, "x"), visible, "visible text stays");
        }
    }

    #[test]
    fn a_name_cannot_push_its_extension_out_of_sight() {
        assert_eq!(safe_name("fatura.pdf      .hta", "x"), "fatura.pdf .hta");
        assert_eq!(safe_name("a \t\u{3000}\u{00A0} b", "x"), "a b");
        assert_eq!(safe_name("  a  .. ", "x"), "a");
        assert_eq!(safe_name(&format!("a{}b", " ".repeat(500)), "x"), "a b");
        assert_eq!(Export::file("fatura.pdf      .appref-ms", "evidencia").file_name(), "fatura.pdf .appref-ms");
        assert_eq!(Export::file("foto   final.jpg", "evidencia").file_name(), "foto final.jpg");
        assert_eq!(export("Caso    Ana", "pdf").file_name(), "Caso Ana.pdf");
    }

    #[test]
    fn report_names_hold_no_path() {
        assert_eq!(export("Perfil-Ana-v1", "pdf").file_name(), "Perfil-Ana-v1.pdf");
        assert_eq!(export("../..\\C:a\n", "md").file_name(), "Ca.md");
        assert_eq!(export(" .. ", "html").file_name(), "relatorio.html");
        assert_eq!(export(&"é".repeat(500), "pdf").file_name().chars().count(), MAX_NAME + 4);
    }

    #[test]
    fn a_vault_file_keeps_its_name_and_extension() {
        let file = |name: &str| Export::file(name, "evidencia").file_name();
        assert_eq!(file("foto.JPG"), "foto.JPG");
        assert_eq!(file("captura.de.tela.png"), "captura.de.tela.png");
        assert_eq!(file("LEIAME"), "LEIAME");
        assert_eq!(file("../../etc/passwd"), "etcpasswd");
        assert_eq!(file("C:\\Users\\a\u{0}.txt"), "CUsersa.txt");
        assert_eq!(file("a.tar/gz"), "a.targz");
        assert_eq!(file(".pdf"), "evidencia.pdf");
        assert_eq!(file(" .. "), "evidencia");
        assert_eq!(file(""), "evidencia");
        let long = file(&format!("{}.pdf", "é".repeat(500)));
        assert_eq!(long.chars().count(), MAX_NAME + 4);
        assert!(long.ends_with(".pdf"));
    }

    #[test]
    fn a_vault_file_is_written_where_the_dialog_said() {
        let dir = tempfile::tempdir().unwrap();
        let photo = Export::file("foto.jpg", "evidencia");
        for name in ["foto.jpg", "sem extensao", "outra.png"] {
            write(&dir.path().join(name), &photo, b"jpg", || Ok(())).unwrap();
            assert_eq!(std::fs::read(dir.path().join(name)).unwrap(), b"jpg");
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 3);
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
