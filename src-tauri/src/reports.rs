//! Exports of reports: the PDF, and the files that are already text.
//!
//! The template is fixed and compiled into the binary. A report reaches Typst
//! only as `report.json`, read as strings, and the Typst world holds nothing
//! else than that file, the template, the fonts and the pictures of the report:
//! no file system, no packages, no network.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use typst::foundations::{Datetime, Smart};
use typst_as_lib::{TypstEngine, TypstTemplateMainFile};
use typst_layout::PagedDocument;
use typst_pdf::{PdfOptions, Timestamp};
use url::Url;

use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::vault::{StoredBlob, Vault};

const TEMPLATE: &str = include_str!("../resources/report/report.typ");
const FONTS: [&[u8]; 5] = [
    include_bytes!("../resources/fonts/SourceSerif4-Regular.ttf"),
    include_bytes!("../resources/fonts/SourceSerif4-It.ttf"),
    include_bytes!("../resources/fonts/SourceSerif4-Bold.ttf"),
    include_bytes!("../resources/fonts/Inter-Regular.ttf"),
    include_bytes!("../resources/fonts/Inter-SemiBold.ttf"),
];

const MAX_JSON_BYTES: usize = 4 * 1024 * 1024;
const MAX_DEPTH: usize = 20;
const MAX_HREF: usize = 8000;
const MAX_IMAGES: usize = 20;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
/// Of all pictures together.
const MAX_PIXELS: u64 = 100_000_000;
/// Layout recurses once per nested block: 20 levels overflow 1 MB in a debug build.
const STACK_BYTES: usize = 64 * 1024 * 1024;

// -------------------------------------------------------------------- model

/// Mirrors `ReportIR` in src/domain/report/ir.ts.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Report {
    schema_version: u32,
    report_id: String,
    title: String,
    investigation: String,
    version: u32,
    draft: bool,
    date: String,
    author_label: Option<String>,
    tlp: Option<Tlp>,
    sections: Vec<Section>,
    sources: Vec<Source>,
    attributions: Vec<Attribution>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
enum Tlp {
    #[serde(rename = "TLP:CLEAR")]
    Clear,
    #[serde(rename = "TLP:GREEN")]
    Green,
    #[serde(rename = "TLP:AMBER")]
    Amber,
    #[serde(rename = "TLP:AMBER+STRICT")]
    AmberStrict,
    #[serde(rename = "TLP:RED")]
    Red,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Section {
    key: String,
    number: Option<u32>,
    title: String,
    blocks: Vec<Block>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Source {
    n: usize,
    evidence_id: String,
    title: String,
    footnote: String,
    fields: Vec<Field>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Field {
    label: String,
    value: Vec<Inline>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Attribution {
    title: String,
    lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Inline {
    Text { text: String, marks: Vec<Mark>, href: Option<String> },
    Break,
    Ref { n: usize, first: bool, locator: Option<String> },
    Status { status: Status },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mark {
    Bold,
    Italic,
    Strike,
    Underline,
    Code,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Fact,
    Claim,
    Inference,
    Hypothesis,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Block {
    Paragraph { inlines: Vec<Inline> },
    Heading { level: u8, inlines: Vec<Inline> },
    List { ordered: bool, start: u32, items: Vec<Vec<Block>> },
    Quote { blocks: Vec<Block> },
    Code { text: String },
    Rule,
    Judgment { lead: String, inlines: Vec<Inline>, confidence: String, basis: Vec<Inline> },
    Image { sha256: String, alt: String, caption: String },
    Table { headers: Vec<String>, widths: Vec<u32>, rows: Vec<Vec<Vec<Inline>>> },
}

// --------------------------------------------------------------- validation

fn invalid(what: &str) -> AppError {
    AppError::msg(format!("O relatório não pode virar PDF: {what}."))
}

/// `2026-12-02T10:05:59.000Z`, the only form the app writes.
fn parse_date(date: &str) -> Option<Datetime> {
    let shape = b"0000-00-00T00:00:00.000Z";
    let fits = date.len() == shape.len()
        && date.bytes().zip(shape).all(|(b, s)| if *s == b'0' { b.is_ascii_digit() } else { b == *s });
    if !fits {
        return None;
    }
    let part = |from: usize, to: usize| date[from..to].parse::<u8>().ok();
    Datetime::from_ymd_hms(
        date[0..4].parse().ok()?,
        part(5, 7)?,
        part(8, 10)?,
        part(11, 13)?,
        part(14, 16)?,
        part(17, 19)?,
    )
}

fn check_inlines(inlines: &[Inline], sources: usize) -> AppResult<()> {
    for inline in inlines {
        match inline {
            Inline::Ref { n, .. } if *n == 0 || *n > sources => {
                return Err(invalid("uma citação aponta para uma fonte que não existe"));
            }
            Inline::Text { href: Some(href), .. } => {
                let web = Url::parse(href).is_ok_and(|u| matches!(u.scheme(), "http" | "https"));
                if !web || href.len() > MAX_HREF {
                    return Err(invalid("um link não é um endereço http ou https válido"));
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn check_blocks(blocks: &[Block], sources: usize, depth: usize, images: &mut Vec<String>) -> AppResult<()> {
    if depth > MAX_DEPTH {
        return Err(invalid("há listas ou citações demais umas dentro das outras"));
    }
    for block in blocks {
        match block {
            Block::Paragraph { inlines } => check_inlines(inlines, sources)?,
            Block::Heading { level, inlines } => {
                if !(1..=6).contains(level) {
                    return Err(invalid("um título tem nível inválido"));
                }
                check_inlines(inlines, sources)?;
            }
            Block::List { items, .. } => {
                for item in items {
                    check_blocks(item, sources, depth + 1, images)?;
                }
            }
            Block::Quote { blocks } => check_blocks(blocks, sources, depth + 1, images)?,
            Block::Judgment { inlines, basis, .. } => {
                check_inlines(inlines, sources)?;
                check_inlines(basis, sources)?;
            }
            Block::Image { sha256, .. } => images.push(sha256.clone()),
            Block::Table { headers, widths, rows } => {
                let columns = headers.len();
                let regular = (1..=12).contains(&columns)
                    && widths.len() == columns
                    && widths.iter().all(|w| (1..=100).contains(w))
                    && rows.iter().all(|row| row.len() == columns);
                if !regular {
                    return Err(invalid("uma tabela está incompleta"));
                }
                for cell in rows.iter().flatten() {
                    check_inlines(cell, sources)?;
                }
            }
            Block::Code { .. } | Block::Rule => {}
        }
    }
    Ok(())
}

/// Checks the report and returns the hashes of its pictures.
fn check(report: &Report) -> AppResult<Vec<String>> {
    if report.schema_version != 1 {
        return Err(invalid("a versão do formato é desconhecida"));
    }
    let sources = report.sources.len();
    let mut images = Vec::new();
    for section in &report.sections {
        check_blocks(&section.blocks, sources, 1, &mut images)?;
    }
    for (i, source) in report.sources.iter().enumerate() {
        if source.n != i + 1 {
            return Err(invalid("as fontes estão fora de ordem"));
        }
        for field in &source.fields {
            check_inlines(&field.value, sources)?;
        }
    }
    images.sort();
    images.dedup();
    if images.len() > MAX_IMAGES {
        return Err(invalid("há imagens demais"));
    }
    Ok(images)
}

/// Width times height, read from the header without decoding the picture.
fn png_pixels(bytes: &[u8]) -> Option<u64> {
    let header = bytes.get(..24)?;
    if &header[..8] != b"\x89PNG\r\n\x1a\n" || &header[12..16] != b"IHDR" {
        return None;
    }
    let side = |at: usize| u64::from(u32::from_be_bytes([header[at], header[at + 1], header[at + 2], header[at + 3]]));
    Some(side(16) * side(20))
}

/// Files of the Typst world, by name.
type Files = BTreeMap<String, Vec<u8>>;

fn read_images(vault: &Vault, hashes: &[String]) -> AppResult<Files> {
    let mut images = Files::new();
    let mut pixels = 0;
    for hash in hashes {
        let bytes = vault.read(hash)?;
        let size = png_pixels(&bytes).ok_or_else(|| invalid("uma imagem não é PNG"))?;
        pixels += size;
        if bytes.len() > MAX_IMAGE_BYTES || pixels > MAX_PIXELS {
            return Err(invalid("as imagens são grandes demais"));
        }
        images.insert(format!("{hash}.png"), bytes);
    }
    Ok(images)
}

// ---------------------------------------------------------------------- pdf

fn engine(files: &Files) -> TypstEngine<TypstTemplateMainFile> {
    TypstEngine::builder()
        .main_file(TEMPLATE)
        .fonts(FONTS)
        .with_static_file_resolver(files.iter().map(|(name, bytes)| (name.as_str(), bytes.as_slice())))
        .build()
}

fn compile(files: &Files) -> AppResult<PagedDocument> {
    engine(files).compile().output.map_err(|e| invalid(&format!("o Typst recusou o documento ({e})")))
}

fn render(report: &Report, vault: &Vault) -> AppResult<Vec<u8>> {
    let mut files = read_images(vault, &check(report)?)?;
    let date = parse_date(&report.date).ok_or_else(|| invalid("a data não é válida"))?;
    let json = serde_json::to_vec(report)?;
    if json.len() > MAX_JSON_BYTES {
        return Err(invalid("o texto é grande demais"));
    }
    files.insert("report.json".to_string(), json);
    let options = PdfOptions {
        ident: Smart::Custom(format!("{}/{}", report.report_id, report.version)),
        timestamp: Some(Timestamp::new_utc(date)),
        ..Default::default()
    };
    let build = move || {
        let document = compile(&files)?;
        typst_pdf::pdf(&document, &options).map_err(|e| invalid(&format!("o Typst não gerou o PDF ({e:?})")))
    };
    std::thread::Builder::new()
        .stack_size(STACK_BYTES)
        .spawn(build)?
        .join()
        .map_err(|_| invalid("o Typst parou no meio"))?
}

// ----------------------------------------------------------------- commands

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextFormat {
    Md,
    Html,
}

impl TextFormat {
    fn extension(self) -> &'static str {
        match self {
            Self::Md => "md",
            Self::Html => "html",
        }
    }
}

fn file_name(name: &str, extension: &str) -> String {
    let safe: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(120)
        .collect();
    let safe = safe.trim_matches(|c: char| c == '.' || c.is_whitespace());
    format!("{}.{extension}", if safe.is_empty() { "relatorio" } else { safe })
}

/// Asks where to save, writes the file and keeps a copy in the vault. The path
/// comes from the native dialog only. `None` when the person cancelled.
fn save(app: &AppHandle, bytes: &[u8], name: &str, extension: &str) -> AppResult<Option<StoredBlob>> {
    let dialog = app.dialog().file().add_filter(extension.to_uppercase(), &[extension]);
    let Some(dest) = dialog.set_file_name(file_name(name, extension)).blocking_save_file() else {
        return Ok(None);
    };
    let path = dest.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
    let blob = app.state::<AppState>().vault.put(bytes)?;
    std::fs::write(path, bytes)?;
    Ok(Some(blob))
}

#[tauri::command]
pub async fn report_export_pdf(app: AppHandle, report: Report, filename: String) -> AppResult<Option<StoredBlob>> {
    tauri::async_runtime::spawn_blocking(move || {
        let pdf = render(&report, &app.state::<AppState>().vault)?;
        save(&app, &pdf, &filename, "pdf")
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

#[tauri::command]
pub async fn report_save_file(
    app: AppHandle,
    text: String,
    format: TextFormat,
    filename: String,
) -> AppResult<Option<StoredBlob>> {
    tauri::async_runtime::spawn_blocking(move || save(&app, text.as_bytes(), &filename, format.extension()))
        .await
        .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use typst::layout::{Frame, FrameItem};

    fn report(blocks: Value) -> Value {
        json!({
            "schemaVersion": 1,
            "reportId": "r1",
            "title": "Perfil público: Ação",
            "investigation": "Caso Ponte",
            "version": 1,
            "draft": false,
            "date": "2026-12-02T10:05:59.000Z",
            "authorLabel": "Analista",
            "tlp": "TLP:AMBER+STRICT",
            "sections": [
                { "key": "cover", "number": null, "title": "Capa", "blocks": [] },
                { "key": "summary", "number": 1, "title": "Sumário executivo", "blocks": blocks },
            ],
            "sources": [],
            "attributions": [],
        })
    }

    fn text(text: &str) -> Value {
        json!({ "type": "text", "text": text, "marks": [], "href": null })
    }

    fn cite(n: usize, first: bool, locator: Option<&str>) -> Value {
        json!({ "type": "ref", "n": n, "first": first, "locator": locator })
    }

    fn paragraph(inlines: Value) -> Value {
        json!({ "type": "paragraph", "inlines": inlines })
    }

    fn source(n: usize) -> Value {
        json!({
            "n": n,
            "evidenceId": format!("ev{n}"),
            "title": format!("Fonte {n}"),
            "footnote": format!("Nota da fonte {n}."),
            "fields": [{ "label": "Tipo", "value": [text("Página web")] }],
        })
    }

    fn parse(value: &Value) -> Report {
        serde_json::from_value(value.clone()).unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().to_path_buf()).unwrap();
        (dir, vault)
    }

    fn pdf(value: &Value) -> AppResult<Vec<u8>> {
        render(&parse(value), &vault().1)
    }

    fn refusal(value: &Value) -> String {
        check(&parse(value)).unwrap_err().to_string()
    }

    fn files(value: &Value) -> Files {
        Files::from([("report.json".to_string(), serde_json::to_vec(&parse(value)).unwrap())])
    }

    fn document(value: &Value) -> AppResult<PagedDocument> {
        compile(&files(value))
    }

    fn frame_text(frame: &Frame, out: &mut String) {
        for (_, item) in frame.items() {
            match item {
                FrameItem::Group(group) => frame_text(&group.frame, out),
                FrameItem::Text(run) => out.push_str(&run.text),
                _ => {}
            }
        }
    }

    /// Lines may break anywhere, so spaces do not count.
    fn squeeze(text: &str) -> String {
        text.chars().filter(|c| !c.is_whitespace() && *c != '\u{200b}').collect()
    }

    /// What is printed, page by page.
    fn printed(value: &Value) -> Vec<String> {
        let page = |frame: &Frame| {
            let mut out = String::new();
            frame_text(frame, &mut out);
            squeeze(&out)
        };
        document(value).unwrap().pages().iter().map(|p| page(&p.frame)).collect()
    }

    /// A 1x1 picture whose header may lie about the size.
    fn png(side: u32) -> Vec<u8> {
        let mut bytes = hex::decode(concat!(
            "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de",
            "0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
        ))
        .unwrap();
        bytes[16..20].copy_from_slice(&side.to_be_bytes());
        bytes[20..24].copy_from_slice(&side.to_be_bytes());
        bytes
    }

    fn image(sha256: &str) -> Value {
        json!({ "type": "image", "sha256": sha256, "alt": "Grafo com duas pessoas", "caption": "Rede" })
    }

    fn every_block() -> Value {
        let quote = json!({ "type": "quote", "blocks": [paragraph(json!([text("citado")]))] });
        json!([
            paragraph(json!([
                { "type": "text", "text": "Ana", "marks": ["bold", "italic", "strike", "underline", "code"], "href": null },
                { "type": "break" },
                { "type": "text", "text": "página", "marks": [], "href": "https://exemplo.org/ana" },
                text(" mora em Recife "),
                cite(1, true, Some("p. 3")),
                cite(1, false, None),
                { "type": "status", "status": "fact" },
                { "type": "status", "status": "claim" },
                { "type": "status", "status": "inference" },
                { "type": "status", "status": "hypothesis" },
            ])),
            { "type": "heading", "level": 2, "inlines": [text("Contas "), cite(2, true, None)] },
            { "type": "list", "ordered": true, "start": 3, "items": [[paragraph(json!([text("um")])), quote]] },
            { "type": "list", "ordered": false, "start": 1, "items": [[paragraph(json!([]))]] },
            { "type": "code", "text": "a\n  b" },
            { "type": "rule" },
            {
                "type": "judgment",
                "lead": "É provável que",
                "inlines": [text("sim")],
                "confidence": "moderada",
                "basis": [cite(2, false, None)],
            },
            {
                "type": "table",
                "headers": ["Ref.", "Título"],
                "widths": [1, 3],
                "rows": [[[text("E-1")], [cite(1, false, None)]]],
            },
        ])
    }

    fn full() -> Value {
        let mut value = report(every_block());
        value["sources"] = json!([source(1), source(2)]);
        value["attributions"] = json!([{ "title": "WhatsMyName", "lines": ["CC BY-SA 4.0", "https://exemplo.org"] }]);
        value
    }

    #[test]
    fn renders_every_block_and_the_appendix() {
        let pages = printed(&full()).concat();
        for expected in [
            "Perfil público: Ação",
            "02/12/2026 10:05 UTC",
            "TLP:AMBER+STRICT",
            "1. Sumário executivo",
            "página (https://exemplo.org/ana)",
            "[E-1]",
            "(p. 3)",
            "Nota da fonte 1.",
            "Nota da fonte 2.",
            "Hipótese",
            "3.",
            "Confiança: moderada. Base: [E-2].",
            "Apêndice: fontes",
            "[E-2] Fonte 2",
            "Página web",
            "Atribuições",
            "CC BY-SA 4.0",
        ] {
            assert!(pages.contains(&squeeze(expected)), "missing {expected} in {pages}");
        }
        assert!(!pages.contains("RASCUNHO"));
        assert!(pdf(&full()).unwrap().starts_with(b"%PDF-"));
    }

    #[test]
    fn the_template_finds_its_fonts() {
        let compiled = engine(&files(&full())).compile::<PagedDocument>();
        assert!(compiled.warnings.is_empty(), "{:?}", compiled.warnings);
    }

    #[test]
    fn letters_the_fonts_lack_do_not_stop_the_export() {
        assert!(pdf(&report(json!([paragraph(json!([text("日本語 עברית 🙂 \u{200d}")]))]))).is_ok());
    }

    #[test]
    fn says_when_there_is_no_source() {
        assert!(printed(&report(json!([]))).concat().contains(&squeeze("Nenhuma fonte citada.")));
    }

    #[test]
    fn marks_every_page_of_a_draft() {
        let mut value = report(json!(vec![paragraph(json!([text("linha")])); 120]));
        value["draft"] = json!(true);
        value["version"] = json!(0);
        let pages = printed(&value);
        assert!(pages.len() > 1);
        assert!(pages.iter().all(|p| p.contains("RASCUNHO")), "{pages:?}");
    }

    #[test]
    fn hostile_text_stays_literal() {
        let hostile = [
            r##"#eval("1+1") #image("/etc/passwd") #include "x.typ""##,
            r##"#read("report.json") $x^2$ @ref <label> *a* _b_ `c` = t"##,
            r##"]) #panic("x") [ \u{41} \ // /* */ "##,
            r##""quoted" 'single' -- --- ... ~ http://a.example/<b>"##,
            "#[cfg] #let x = 1; #x #sys.version",
            "<script>alert(1)</script> [x](javascript:alert(1))",
        ];
        let mut value = full();
        let blocks: Vec<Value> = hostile
            .iter()
            .flat_map(|t| {
                [
                    paragraph(json!([text(t)])),
                    paragraph(json!([{ "type": "text", "text": t, "marks": ["code"], "href": null }])),
                    json!({ "type": "code", "text": t }),
                    json!({ "type": "heading", "level": 1, "inlines": [text(t)] }),
                    json!({ "type": "judgment", "lead": t, "inlines": [], "confidence": t, "basis": [] }),
                    json!({ "type": "table", "headers": [t], "widths": [1], "rows": [[[text(t)]]] }),
                ]
            })
            .collect();
        value["sections"][1]["blocks"] = json!(blocks);
        let pages = printed(&value).concat();
        for t in hostile {
            assert!(pages.matches(&squeeze(t)).count() >= 8, "changed: {t}");
        }

        value["sections"][1]["blocks"] = json!([paragraph(json!([cite(1, true, Some(hostile[0]))]))]);
        value["title"] = json!(hostile[0]);
        value["investigation"] = json!(hostile[1]);
        value["authorLabel"] = json!(hostile[2]);
        value["sections"][1]["title"] = json!(hostile[3]);
        value["sources"][0]["footnote"] = json!(hostile[4]);
        value["sources"][0]["title"] = json!(hostile[5]);
        value["attributions"][0] = json!({ "title": hostile[0], "lines": [hostile[1]] });
        let pages = printed(&value).concat();
        for t in hostile {
            assert!(pages.contains(&squeeze(t)), "changed: {t}");
        }
        assert!(pdf(&value).is_ok());
    }

    fn assert_inside(frame: &Frame, x: f64, width: f64) {
        for (pos, item) in frame.items() {
            let left = x + pos.x.to_pt();
            match item {
                FrameItem::Group(group) => assert_inside(&group.frame, left, width),
                FrameItem::Text(run) => assert!(left + run.width().to_pt() <= width, "{left}: {}", run.text),
                _ => {}
            }
        }
    }

    #[test]
    fn long_text_without_spaces_stays_on_the_page() {
        let long = "x".repeat(4000);
        let mut value = full();
        value["sections"][1]["blocks"] = json!([
            paragraph(json!([text(&long)])),
            paragraph(json!([
                { "type": "text", "text": "a", "marks": [], "href": format!("https://exemplo.org/{long}") },
            ])),
            { "type": "table", "headers": ["A", "B"], "widths": [1, 3], "rows": [[[text(&long)], []]] },
        ]);
        for page in document(&value).unwrap().pages() {
            assert_inside(&page.frame, 0.0, page.frame.width().to_pt());
        }
    }

    #[test]
    fn the_same_report_gives_the_same_bytes() {
        let first = pdf(&full()).unwrap();
        assert_eq!(first, pdf(&full()).unwrap());
        let mut later = full();
        later["date"] = json!("2026-12-03T10:05:59.000Z");
        assert_ne!(first, pdf(&later).unwrap());
    }

    #[test]
    fn the_world_holds_nothing_else() {
        let (_dir, vault) = vault();
        let unknown = "a".repeat(64);
        assert!(render(&parse(&report(json!([image(&unknown)]))), &vault).is_err());
        assert!(render(&parse(&report(json!([image("../../report")]))), &vault).is_err());
        assert!(document(&report(json!([image(&unknown)]))).is_err());
    }

    #[test]
    fn pictures_come_from_the_vault() {
        let (_dir, vault) = vault();
        let good = vault.put(&png(1)).unwrap().sha256;
        render(&parse(&report(json!([image(&good), image(&good)]))), &vault).unwrap();

        let refused = |bytes: &[u8]| {
            let hash = vault.put(bytes).unwrap().sha256;
            render(&parse(&report(json!([image(&hash)]))), &vault).unwrap_err().to_string()
        };
        assert!(refused(&png(20_000)).contains("grandes demais"));
        assert!(refused(b"<svg xmlns='http://www.w3.org/2000/svg'/>").contains("PNG"));
    }

    #[test]
    fn nesting_is_limited_and_the_limit_renders() {
        let nest = |depth: usize, list: bool| {
            (1..depth).fold(paragraph(json!([text("fundo")])), |inner, _| {
                if list {
                    json!({ "type": "list", "ordered": false, "start": 1, "items": [[inner]] })
                } else {
                    json!({ "type": "quote", "blocks": [inner] })
                }
            })
        };
        for list in [true, false] {
            assert!(pdf(&report(json!([nest(MAX_DEPTH, list)]))).unwrap().starts_with(b"%PDF-"));
            assert!(refusal(&report(json!([nest(MAX_DEPTH + 1, list)]))).contains("umas dentro das outras"));
        }
    }

    #[test]
    fn refuses_what_the_app_never_writes() {
        let link = |href: &str| json!([paragraph(json!([{ "type": "text", "text": "x", "marks": [], "href": href }]))]);
        let long = format!("https://a.example/{}", "x".repeat(MAX_HREF));
        for href in ["javascript:alert(1)", "file:///etc/passwd", "//exemplo.org", "", &long] {
            assert!(refusal(&report(link(href))).contains("link"), "{href}");
        }
        for n in [0, 1] {
            let blocks = json!([paragraph(json!([cite(n, true, None)]))]);
            assert!(refusal(&report(blocks)).contains("fonte que não existe"));
        }
        assert!(refusal(&report(json!([{ "type": "heading", "level": 7, "inlines": [] }]))).contains("nível"));
        let table = json!({ "type": "table", "headers": ["A", "B"], "widths": [1, 1], "rows": [[[]]] });
        assert!(refusal(&report(json!([table]))).contains("tabela"));

        let with = |key: &str, changed: Value| {
            let mut value = report(json!([]));
            value[key] = changed;
            value
        };
        assert!(refusal(&with("sources", json!([source(2)]))).contains("ordem"));
        assert!(refusal(&with("schemaVersion", json!(2))).contains("formato"));
        assert!(pdf(&with("date", json!("2026-02-30T10:05:59.000Z"))).is_err());
        let big = paragraph(json!([text(&"x ".repeat(MAX_JSON_BYTES / 2))]));
        assert!(pdf(&report(json!([big]))).unwrap_err().to_string().contains("grande demais"));
    }

    #[test]
    fn refuses_unknown_shapes() {
        let mut value = report(json!([]));
        value["sections"][0]["markup"] = json!("#eval");
        assert!(serde_json::from_value::<Report>(value).is_err());
        for block in [
            json!({ "type": "typst", "text": "x" }),
            json!({ "type": "code", "text": "", "eval": true }),
            paragraph(json!([{ "type": "status", "status": "certain" }])),
        ] {
            assert!(serde_json::from_value::<Report>(report(json!([block]))).is_err());
        }
    }

    #[test]
    fn reads_only_the_dates_the_app_writes() {
        assert!(parse_date("2026-12-02T10:05:59.000Z").is_some());
        for date in ["2026-12-02", "2026-12-02T10:05:59Z", "2026-13-02T10:05:59.000Z", "2026-12-02T10:05:59.00é", ""] {
            assert!(parse_date(date).is_none(), "{date}");
        }
    }

    #[test]
    fn file_names_hold_no_path() {
        assert_eq!(file_name("Perfil-Ana-v1", "pdf"), "Perfil-Ana-v1.pdf");
        assert_eq!(file_name("../..\\C:a\n", "md"), "Ca.md");
        assert_eq!(file_name(" .. ", "html"), "relatorio.html");
        assert_eq!(file_name(&"é".repeat(500), "pdf").chars().count(), 124);
    }
}
