//! Saves what the webview exported (a canvas, a report) or a file of the
//! vault where the user chooses. The webview suggests a name and one of the
//! known extensions, or, for a file of the vault, a name whose extension is
//! checked against what the file is; the path only ever comes from the
//! native dialog. `export_save`, the report commands and `vault_export` all
//! go through `save`, so names are cleaned and files written in one way.
//! The investigation export (`export.rs`) names the files of the vault with
//! the same rule (`fitting_extension`) and marks the same ones as from the
//! internet (`from_outside`).

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};
use crate::vault::{essence, extension_for, mime_from_name};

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

/// Extensions that Windows runs, installs, mounts or follows as a shortcut
/// or a setting when the file is opened, Office files that carry macros, and
/// the scripts and packages other systems run. A file of the vault ends in
/// one only when the person imported it under that name.
const EXECUTABLE: &[&str] = &[
    "ade", "adp", "app", "appimage", "appinstaller", "application", "appref-ms", "appx", "appxbundle", "asp", "aspx",
    "asx", "bas", "bat", "bgi", "cab", "cer", "chm", "cmd", "cnt", "com", "command", "cpl", "crt", "csh", "deb", "der",
    "desktop", "diagcab", "dll", "dmg", "docm", "dotm", "exe", "fxp", "gadget", "grp", "hlp", "hpj", "hta", "htc", "img",
    "inf", "ins", "iso", "isp", "its", "jar", "jnlp", "js", "jse", "ksh", "library-ms", "lnk", "mad", "maf", "mag", "mam",
    "maq", "mar", "mas", "mat", "mau", "mav", "maw", "mcf", "mda", "mdb", "mde", "mdt", "mdw", "mdz", "msc", "msh",
    "msh1", "msh1xml", "msh2", "msh2xml", "mshxml", "msi", "msix", "msixbundle", "msp", "mst", "msu", "ocx", "ops",
    "osd", "pcd", "pif", "pkg", "pl", "plg", "potm", "ppam", "ppsm", "pptm", "prf", "prg", "printerexport", "ps1",
    "ps1xml", "ps2", "ps2xml", "psc1", "psc2", "psd1", "psdm1", "psm1", "py", "pyc", "pyo", "pyw", "pyz", "pyzw", "reg",
    "rpm", "scf", "scr", "sct", "search-ms", "searchconnector-ms", "settingcontent-ms", "sh", "shb", "shs", "sldm", "sys",
    "theme", "themepack", "url", "vb", "vbe", "vbp", "vbs", "vhd", "vhdx", "vsmacros", "vsw", "webpnp", "website", "ws",
    "wsb", "wsc", "wsf", "wsh", "xbap", "xlam", "xll", "xlsm", "xltm", "xnk",
];

/// What one evidence row says about a file of the vault.
#[derive(Debug, Clone, PartialEq)]
pub struct Stored {
    pub mime: Option<String>,
    pub filename: Option<String>,
    /// `user`, `agent`, `tool` or `import`: who wrote the row.
    pub origin: String,
}

impl Stored {
    /// Whether the person imported the file under `name` (a drop or the
    /// import dialog) and the row does not say the bytes are something else.
    /// Imports take their mime from the name, so a program the person brought
    /// in keeps its name.
    fn imported_as(&self, name: &str, fallback: &str) -> bool {
        let Some(filename) = self.filename.as_deref() else {
            return false;
        };
        self.origin == "user"
            && vault_name(filename, fallback) == name
            && self.mime.as_deref().is_none_or(|mime| essence(mime) == mime_from_name(name) || fits(&extension_of(name), mime))
    }
}

/// What bytes are when no row says what they are.
const UNKNOWN: &str = "application/octet-stream";

/// Whether a browser, Windows or a mail program runs scripts or loads from
/// the network when it opens bytes of this type as what they are: a page
/// (HTML, XHTML), a drawing (SVG), XML, which a stylesheet can turn into a
/// page, a saved page (MHTML) and an e-mail (EML). A captured page opened
/// from disk could tell the person who made it that someone opened it.
/// Mirrors `isActive` in src/features/evidence/view.ts.
pub fn active(mime: &str) -> bool {
    let mime = essence(mime);
    matches!(mime.as_str(), "text/html" | "application/xml" | "text/xml" | "multipart/related" | "message/rfc822")
        || mime.ends_with("+xml")
}

/// The extension bytes of this type are exported with when nobody vouches
/// for their name: the one that fits them (`vault::extension_for`), but
/// `txt` for active content, so it opens as text and runs nothing. Only the
/// name changes: the bytes and their hash stay. Mirrors `exportExtension` in
/// src/features/evidence/view.ts.
pub fn export_extension(mime: &str) -> &'static str {
    if active(mime) { "txt" } else { extension_for(mime) }
}

/// The extension that fits what the rows of a file say it is: that of the
/// first type that has one other than `bin`. `vault_export` adds it to a
/// name that does not fit, and the investigation export names its files of
/// the vault with it.
pub fn fitting_extension(stored: &[Stored]) -> &'static str {
    stored
        .iter()
        .filter_map(|row| row.mime.as_deref())
        .map(export_extension)
        .find(|ext| *ext != "bin")
        .unwrap_or("bin")
}

/// Whether the bytes of a file came from outside, so an export of it gets
/// the Mark of the Web (`zone::mark`): some row of the file was not written
/// by the person (origin `agent`, `tool` or `import`), or no row speaks for
/// it at all. Only `user` rows are the person's own: a file they imported
/// or text they pasted, whatever URL they typed beside it. One outside row
/// is enough, removed ones and those of other cases included, since the
/// bytes are the same.
pub fn from_outside(stored: &[Stored]) -> bool {
    stored.is_empty() || stored.iter().any(|row| row.origin != "user")
}

/// The evidence rows of the file `sha256`, removed ones too, oldest first.
pub fn stored(conn: &Connection, sha256: &str) -> AppResult<Vec<Stored>> {
    let mut stmt =
        conn.prepare("SELECT mime, filename, origin FROM evidence WHERE sha256 = ?1 ORDER BY created_at, id")?;
    let rows = stmt.query_map([sha256], |r| Ok(Stored { mime: r.get(0)?, filename: r.get(1)?, origin: r.get(2)? }))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// What is saved: a name without path and, for what the app made, a known
/// extension with the name the dialog shows for it.
#[derive(Debug, PartialEq)]
pub struct Export {
    name: String,
    /// The extension and its name in the dialog. A file of the vault has none:
    /// its name already ends in an extension that fits it.
    format: Option<(&'static str, &'static str)>,
    /// Whether the bytes came from outside, so the file gets the Mark of the
    /// Web (`from_outside`).
    mark: bool,
}

impl Export {
    /// `fallback` names the file when nothing of `name` is left.
    pub fn new(name: &str, extension: &str, fallback: &str) -> AppResult<Self> {
        let format = KINDS
            .into_iter()
            .find(|(ext, _)| *ext == extension)
            .ok_or_else(|| AppError::msg("Formato de exportação desconhecido"))?;
        Ok(Self { name: safe_name(name, fallback), format: Some(format), mark: false })
    }

    /// A file of the vault under the name the webview asks for, given the
    /// evidence rows of the file (`stored`). The name may come from untrusted
    /// text, such as a page title, a URL or a username, so its extension must
    /// fit what the rows say the bytes are (`export_extension`). When it does
    /// not, or Windows would run the file, the fitting extension is added: an
    /// HTML page titled `fatura.hta` is saved as `fatura.hta.txt`, and one
    /// titled `perfil.html` as `perfil.html.txt`, since active content fits
    /// only `.txt`. Bytes of unknown type (no mime, or
    /// `application/octet-stream`) fit only `.bin`, so `acesso.rdp` becomes
    /// `acesso.rdp.bin`: the list of what Windows runs cannot be complete. A
    /// name the person imported keeps its extension, even one Windows runs
    /// or one of active content, unless its row says the bytes are something
    /// else.
    pub fn file(filename: &str, fallback: &str, stored: &[Stored]) -> Self {
        let name = vault_name(filename, fallback);
        let extension = extension_of(&name);
        let mut mimes: Vec<&str> = stored.iter().filter_map(|row| row.mime.as_deref()).collect();
        if mimes.is_empty() {
            mimes.push(UNKNOWN);
        }
        let kept = stored.iter().any(|row| row.imported_as(&name, fallback))
            || (!EXECUTABLE.contains(&extension.as_str()) && mimes.iter().any(|mime| fits(&extension, mime)));
        let mark = from_outside(stored);
        if kept {
            return Self { name, format: None, mark };
        }
        Self { name: format!("{name}.{}", fitting_extension(stored)), format: None, mark }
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

/// The name of a file of the vault, cleaned like any other. A plain
/// extension (letters and digits) is kept apart, so a long name does not
/// lose it.
fn vault_name(filename: &str, fallback: &str) -> String {
    let plain = |ext: &str| (1..=16).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric());
    match filename.rsplit_once('.') {
        Some((stem, ext)) if plain(ext) => format!("{}.{ext}", safe_name(stem, fallback)),
        _ => safe_name(filename, fallback),
    }
}

/// What follows the last dot of a name, in lowercase: the extension Windows
/// goes by, whatever characters it has (`appref-ms`).
fn extension_of(name: &str) -> String {
    name.rsplit_once('.').map(|(_, ext)| ext.to_lowercase()).unwrap_or_default()
}

/// Whether a file ending in `extension` opens as what `mime` says it is.
/// Bytes of unknown type fit only `bin`: an extension the app has no type
/// for may still be one a program runs or follows (`.rdp`, `.one`, `.iqy`).
/// Active content fits only `txt`.
fn fits(extension: &str, mime: &str) -> bool {
    let mime = essence(mime);
    export_extension(&mime) == extension
        || (mime != UNKNOWN && !active(&mime) && mime_from_name(&format!("a.{extension}")) == mime)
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
/// of sight (`fatura.pdf      .hta`). Blanks that Unicode does not call
/// whitespace (the blank braille cell, the null notehead) count as spaces.
fn clean(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !invisible(*c) && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .map(|c| if matches!(c, '\u{2800}' | '\u{1D159}') { ' ' } else { c })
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
pub(crate) fn invisible(c: char) -> bool {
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
/// A file from outside is then marked as from the internet; a mark that
/// cannot be written does not undo the file.
fn write<T>(chosen: &Path, export: &Export, bytes: &[u8], keep: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
    let path = export.path(chosen);
    // The dialog asked about replacing the path it returned, not this one.
    if path != chosen && path.exists() {
        return Err(AppError::msg("Já existe um arquivo com este nome e esta extensão"));
    }
    let kept = keep()?;
    std::fs::write(&path, bytes)?;
    if export.mark {
        crate::zone::mark(&path);
    }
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
    use crate::db::Db;
    use crate::vault::Vault;

    fn export(name: &str, extension: &str) -> Export {
        Export::new(name, extension, "relatorio").unwrap()
    }

    #[test]
    fn reads_a_percent_encoded_name() {
        let export = parse("name=Caso+Jo%C3%A3o+%2B+1&extension=png").unwrap();
        assert_eq!(export, Export { name: "Caso João + 1".into(), format: Some(("png", "Imagem PNG")), mark: false });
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
        assert_eq!(Export::file("foto\u{202E}gpj.exe", "evidencia", &[]).file_name(), "fotogpj.exe.bin");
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
        assert_eq!(Export::file("fatura.pdf      .appref-ms", "evidencia", &[]).file_name(), "fatura.pdf .appref-ms.bin");
        let photo = [row(Some("image/jpeg"), None, "tool")];
        assert_eq!(Export::file("foto   final.jpg", "evidencia", &photo).file_name(), "foto final.jpg");
        assert_eq!(export("Caso    Ana", "pdf").file_name(), "Caso Ana.pdf");
    }

    #[test]
    fn a_blank_that_is_not_a_space_is_one() {
        // The blank braille cell and the null notehead are drawn as a gap
        // but are not whitespace, so they could push `.html` out of sight.
        let gap = "\u{2800}".repeat(40);
        assert_eq!(safe_name(&format!("fatura.pdf{gap}.html"), "x"), "fatura.pdf .html");
        assert_eq!(safe_name("a\u{2800} \u{1D159}\u{1D159}b", "x"), "a b");
        assert_eq!(safe_name("\u{2800}a\u{1D159}", "x"), "a");
        assert_eq!(safe_name("\u{2800}", "x"), "x");
        assert_eq!(safe_name("⠓⠑⠇⠇⠕⠀⠺⠕⠗⠇⠙", "x"), "⠓⠑⠇⠇⠕ ⠺⠕⠗⠇⠙", "braille text stays");
        let page = [row(Some("text/html"), None, "agent")];
        assert_eq!(vault_file(&format!("fatura.pdf{gap}.html"), &page), "fatura.pdf.html.txt");
        assert_eq!(export(&format!("fatura.pdf{gap}"), "html").file_name(), "fatura.pdf.html");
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
        // Files the person imported, whose rows take the mime from the name.
        let file = |name: &str| vault_file(name, &[row(Some(mime_from_name(name)), Some(name), "user")]);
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
        let photo = Export::file("foto.jpg", "evidencia", &[]);
        for name in ["foto.jpg", "sem extensao", "outra.png"] {
            write(&dir.path().join(name), &photo, b"jpg", || Ok(())).unwrap();
            assert_eq!(std::fs::read(dir.path().join(name)).unwrap(), b"jpg");
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 3);
    }

    fn row(mime: Option<&str>, filename: Option<&str>, origin: &str) -> Stored {
        Stored { mime: mime.map(Into::into), filename: filename.map(Into::into), origin: origin.into() }
    }

    fn vault_file(requested: &str, stored: &[Stored]) -> String {
        Export::file(requested, "evidencia", stored).file_name()
    }

    #[test]
    fn a_title_cannot_choose_the_extension() {
        let page = [row(Some("text/html"), None, "agent")];
        assert_eq!(vault_file("fatura.hta", &page), "fatura.hta.txt");
        assert_eq!(vault_file("fatura.HTA", &page), "fatura.HTA.txt");
        assert_eq!(vault_file("fatura.pdf", &page), "fatura.pdf.txt");
        assert_eq!(vault_file("fatura.hta.txt", &page), "fatura.hta.txt");
        // A URL is the title of a capture that is not a page.
        let download = [row(Some("application/octet-stream"), None, "agent")];
        assert_eq!(vault_file("https://evil.example/fatura.scr", &download), "httpsevil.examplefatura.scr.bin");
        assert_eq!(vault_file("foto.png", &download), "foto.png.bin");
        assert_eq!(vault_file("dados.xyz", &download), "dados.xyz.bin");
        assert_eq!(vault_file("dados.bin", &download), "dados.bin");
        let photo = [row(Some("IMAGE/PNG"), None, "tool")];
        assert_eq!(vault_file("perfil.exe", &photo), "perfil.exe.png");
        assert_eq!(vault_file("perfil.png", &photo), "perfil.png");
        // The first type the app knows names what is added.
        let both = [row(Some("application/x-unknown"), None, "tool"), row(Some("application/json"), None, "tool")];
        assert_eq!(vault_file("resposta.js", &both), "resposta.js.json");
        assert_eq!(vault_file("resposta.json", &both), "resposta.json");
    }

    #[test]
    fn a_name_never_ends_in_what_windows_runs() {
        // Windows drops dots and spaces at the end, which would expose `.hta`.
        assert_eq!(vault_file("a.hta.", &[]), "a.hta.bin");
        assert_eq!(vault_file("a.hta . .", &[]), "a.hta.bin");
        assert_eq!(vault_file("a.Exe", &[]), "a.Exe.bin");
        let pdf = [row(Some("application/pdf"), None, "tool")];
        assert_eq!(vault_file("fatura.pdf      .hta", &pdf), "fatura.pdf.hta.pdf");
        // Extensions with a dash, and one made by cutting a long name.
        assert_eq!(vault_file("x.appref-ms", &[]), "x.appref-ms.bin");
        assert_eq!(vault_file("x.settingcontent-ms", &pdf), "x.settingcontent-ms.pdf");
        let stem = "x".repeat(MAX_NAME - 4);
        assert_eq!(vault_file(&format!("{stem}.hta-{}", "y".repeat(10)), &[]), format!("{stem}.hta.bin"));
        for ext in ["exe", "scr", "bat", "cmd", "com", "js", "vbs", "wsf", "ps1", "msi", "lnk", "url", "jar", "chm"] {
            assert_eq!(vault_file(&format!("a.{ext}"), &[]), format!("a.{ext}.bin"), "{ext}");
        }
        // A tool or the agent never names a file that Windows runs.
        let named_by_a_tool = [row(Some("application/octet-stream"), Some("setup.exe"), "tool")];
        assert_eq!(vault_file("setup.exe", &named_by_a_tool), "setup.exe.bin");
        assert!(EXECUTABLE.iter().all(|ext| *ext == ext.to_lowercase()));
    }

    #[test]
    fn bytes_of_unknown_type_take_no_extension_from_the_name() {
        // None of these is on the list, and each opens as more than data: a
        // remote desktop connection, a OneNote notebook, an Excel web query.
        let unknown = [row(Some("application/octet-stream"), None, "agent")];
        let untyped = [row(None, None, "tool")];
        for stored in [&unknown[..], &untyped[..], &[]] {
            for ext in ["rdp", "one", "iqy", "slk", "xyz"] {
                assert_eq!(vault_file(&format!("acesso.{ext}"), stored), format!("acesso.{ext}.bin"), "{ext}");
            }
            assert_eq!(vault_file("acesso.bin", stored), "acesso.bin");
            assert_eq!(vault_file("LEIAME", stored), "LEIAME.bin");
        }
        // The person's own file keeps the name it came with.
        let own = [row(Some("application/octet-stream"), Some("acesso.rdp"), "user")];
        assert_eq!(vault_file("acesso.rdp", &own), "acesso.rdp");
        assert_eq!(vault_file("LEIAME", &[row(Some("application/octet-stream"), Some("LEIAME"), "user")]), "LEIAME");
    }

    #[test]
    fn a_file_the_person_imported_keeps_its_name() {
        let setup = [row(Some("application/octet-stream"), Some("setup.exe"), "user")];
        assert_eq!(vault_file("setup.exe", &setup), "setup.exe");
        assert_eq!(vault_file("outro.exe", &setup), "outro.exe.bin");
        assert_eq!(vault_file("script.js", &[row(None, Some("script.js"), "user")]), "script.js");
        assert_eq!(vault_file("foto.JPG", &[row(Some("image/jpeg"), Some("foto.JPG"), "user")]), "foto.JPG");
        let sheet = [row(Some("application/octet-stream"), Some("planilha.ods"), "user")];
        assert_eq!(vault_file("planilha.ods", &sheet), "planilha.ods");
        // Its row says the bytes are a picture.
        assert_eq!(vault_file("foto.exe", &[row(Some("image/png"), Some("foto.exe"), "user")]), "foto.exe.png");
        // The same bytes, also captured as a page.
        let both = [row(Some("text/html"), None, "agent"), row(Some("application/octet-stream"), Some("p.exe"), "user")];
        assert_eq!(vault_file("p.exe", &both), "p.exe");
        assert_eq!(vault_file("p.hta", &both), "p.hta.txt");
        // A page the person brought in stays a page.
        let page = [row(Some("text/html"), Some("pagina.html"), "user")];
        assert_eq!(vault_file("pagina.html", &page), "pagina.html");
        assert_eq!(vault_file("outra.html", &page), "outra.html.txt");
        let drawing = [row(Some("image/svg+xml"), Some("logo.svg"), "user"), row(Some("image/svg+xml"), None, "tool")];
        assert_eq!(vault_file("logo.svg", &drawing), "logo.svg");
    }

    /// The same table as `EXPORT_EXTENSIONS` in src/features/evidence/view.test.ts:
    /// change both together.
    const EXPORT_EXTENSIONS: [(&str, &str); 31] = [
        ("text/html", "txt"),
        ("Text/HTML; charset=utf-8", "txt"),
        ("application/xhtml+xml", "txt"),
        ("image/svg+xml", "txt"),
        ("application/xml", "txt"),
        ("text/xml", "txt"),
        ("application/rss+xml", "txt"),
        ("application/atom+xml", "txt"),
        ("application/xslt+xml", "txt"),
        ("application/vnd.ms-excel.sheet+xml", "txt"),
        ("multipart/related", "txt"),
        ("message/rfc822", "txt"),
        ("text/plain", "txt"),
        ("text/javascript", "txt"),
        ("text/x-component", "txt"),
        ("text/markdown", "md"),
        ("text/csv", "csv"),
        ("application/json", "json"),
        ("application/ld+json", "json"),
        ("image/png", "png"),
        ("image/jpeg", "jpg"),
        ("application/pdf", "pdf"),
        ("application/msword", "doc"),
        ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        ("application/zip", "zip"),
        ("video/mp4", "mp4"),
        ("application/javascript", "bin"),
        ("application/x-msdownload", "bin"),
        ("application/hta", "bin"),
        ("application/octet-stream", "bin"),
        ("", "bin"),
    ];

    #[test]
    fn active_content_is_exported_with_the_text_extension() {
        for (mime, ext) in EXPORT_EXTENSIONS {
            assert_eq!(export_extension(mime), ext, "{mime}");
        }
        // No extension that runs, renders a page or loads from the network.
        for (mime, _) in EXPORT_EXTENSIONS {
            let ext = export_extension(mime);
            assert!(!EXECUTABLE.contains(&ext) && !["html", "htm", "svg", "xml", "mhtml", "mht", "eml"].contains(&ext));
        }
    }

    #[test]
    fn a_captured_page_is_saved_as_text() {
        for (mime, name) in [
            ("text/html", "pagina.html"),
            ("text/html", "pagina.htm"),
            ("application/xhtml+xml", "pagina.xhtml"),
            ("image/svg+xml", "logo.svg"),
            ("application/xml", "dados.xml"),
            ("application/rss+xml", "feed.xml"),
            ("multipart/related", "salva.mht"),
            ("multipart/related", "salva.mhtml"),
            ("message/rfc822", "recado.eml"),
        ] {
            let captured = [row(Some(mime), None, "agent")];
            assert_eq!(vault_file(name, &captured), format!("{name}.txt"), "{mime}");
            // What the webview offers (`exportName`) is kept.
            assert_eq!(vault_file("Perfil.txt", &captured), "Perfil.txt", "{mime}");
        }
        // Text stays text; other types keep the extension that fits.
        assert_eq!(vault_file("notas.log", &[row(Some("text/plain"), None, "tool")]), "notas.log");
        assert_eq!(vault_file("tabela.csv", &[row(Some("text/csv"), None, "tool")]), "tabela.csv");
    }

    #[test]
    fn bytes_the_person_did_not_bring_in_are_from_outside() {
        let (user, agent, tool, import) =
            (row(Some("image/png"), Some("foto.png"), "user"), row(None, None, "agent"), row(None, None, "tool"), row(None, None, "import"));
        // Imported or pasted by the person, and nothing else.
        assert!(!from_outside(std::slice::from_ref(&user)));
        assert!(!from_outside(&[user.clone(), row(Some("text/plain"), None, "user")]));
        // Captured by the agent or a tool, or brought in by the app.
        for other in [&agent, &tool, &import] {
            assert!(from_outside(std::slice::from_ref(other)), "{other:?}");
            // One such row is enough, whatever the person did with the same bytes.
            assert!(from_outside(&[user.clone(), other.clone()]), "{other:?}");
            assert!(from_outside(&[other.clone(), user.clone()]), "{other:?}");
        }
        // Bytes no row speaks for came from somewhere no one recorded.
        assert!(from_outside(&[]));
    }

    #[test]
    fn only_a_file_from_outside_is_marked() {
        assert!(!export("r", "html").mark, "what the app made");
        let own = [row(Some("text/html"), Some("pagina.html"), "user")];
        assert!(!Export::file("pagina.html", "evidencia", &own).mark);
        let captured = [row(Some("text/html"), None, "agent")];
        assert!(Export::file("Perfil.txt", "evidencia", &captured).mark);
        let both = [own[0].clone(), captured[0].clone()];
        assert!(Export::file("pagina.html", "evidencia", &both).mark);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_from_outside_is_written_with_the_mark() {
        let dir = tempfile::tempdir().unwrap();
        let captured = Export::file("Perfil.txt", "evidencia", &[row(Some("text/html"), None, "agent")]);
        let own = Export::file("foto.png", "evidencia", &[row(Some("image/png"), Some("foto.png"), "user")]);
        let (page, photo, report) = (dir.path().join("Perfil.txt"), dir.path().join("foto.png"), dir.path().join("r.md"));
        write(&page, &captured, b"<html>", || Ok(())).unwrap();
        write(&photo, &own, b"png", || Ok(())).unwrap();
        write(&report, &export("r", "md"), b"# R", || Ok(())).unwrap();
        assert_eq!(crate::zone::read(&page).as_deref(), Some("[ZoneTransfer]\r\nZoneId=3\r\n"));
        assert_eq!(std::fs::read(&page).unwrap(), b"<html>");
        assert_eq!(crate::zone::read(&photo), None);
        assert_eq!(crate::zone::read(&report), None);
    }

    #[test]
    fn reads_what_the_rows_of_a_file_say() {
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();
        let (sha, other) = ("a".repeat(64), "b".repeat(64));
        let sql = format!(
            "INSERT INTO evidence (id, kind, title, collected_at, sha256, mime, filename, origin, created_at, updated_at, deleted_at)
             VALUES ('e2', 'other', 'B', '2026', '{sha}', 'application/octet-stream', 'setup.exe', 'user', '2026-02', '2026-02', '2026-03'),
                    ('e1', 'webpage', 'A', '2026', '{sha}', 'text/html', NULL, 'agent', '2026-01', '2026-01', NULL),
                    ('e3', 'image', 'C', '2026', '{other}', 'image/png', NULL, 'tool', '2026-01', '2026-01', NULL);"
        );
        db.with_conn(|c| Ok(c.execute_batch(&sql)?)).unwrap();
        let rows = db.with_conn(|c| stored(c, &sha)).unwrap();
        assert_eq!(
            rows,
            [
                row(Some("text/html"), None, "agent"),
                row(Some("application/octet-stream"), Some("setup.exe"), "user"),
            ]
        );
        assert!(db.with_conn(|c| stored(c, &"c".repeat(64))).unwrap().is_empty());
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
