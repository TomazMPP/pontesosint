//! Tauri commands exposed to the webview.
//!
//! The webview has no filesystem, shell or network permissions of its own.
//! Everything that touches the disk, the OS keychain or the network goes
//! through these commands, which validate their inputs.

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value as Json;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request, Response};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::watch;

use crate::backup::{self, Restored, Summary};
use crate::db::{Db, ExecResult, Row, Statement};
use crate::egress::{self, Egress, Kind, Runs, ToolCall};
use crate::error::{AppError, AppResult};
use crate::export::{self, Exported};
use crate::llm::{self, LlmResponseMeta};
use crate::save;
use crate::secrets;
use crate::tools::{fetch, net, search, wmn};
use crate::vault::{StoredBlob, Vault, mime_from_name};

/// The locks around the state kept in memory (`scan`, `drops`, `runs`) are
/// taken back after a panic poisoned them: every change under them is one
/// assignment or one push, so a panic cannot leave a change half made.
pub struct AppState {
    pub db: Db,
    pub vault: Vault,
    pub data_dir: PathBuf,
    /// Stops the username scan in progress, if any.
    pub scan: Mutex<Option<watch::Sender<bool>>>,
    /// Files dropped on the window and where to say how many came.
    pub drops: Drops,
    /// Agent runs with requests in this session of the app.
    pub runs: Runs,
}

// ------------------------------------------------------------------ database

#[tauri::command]
pub async fn db_select(state: State<'_, AppState>, sql: String, params: Option<Vec<Json>>) -> AppResult<Vec<Row>> {
    state.db.bridge_select(&Statement { sql, params: params.unwrap_or_default() })
}

#[tauri::command]
pub async fn db_execute(state: State<'_, AppState>, sql: String, params: Option<Vec<Json>>) -> AppResult<ExecResult> {
    state.db.bridge_execute(&Statement { sql, params: params.unwrap_or_default() })
}

#[tauri::command]
pub async fn db_batch(state: State<'_, AppState>, statements: Vec<Statement>) -> AppResult<Vec<ExecResult>> {
    if statements.len() > 10_000 {
        return Err(AppError::msg("batch too large"));
    }
    state.db.bridge_batch(&statements)
}

// ------------------------------------------------------------------ vault

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedFile {
    pub sha256: String,
    pub size: u64,
    pub filename: String,
    pub mime: String,
}

#[derive(Serialize)]
pub struct FailedFile {
    pub name: String,
    pub error: AppError,
}

#[derive(Default, Serialize)]
pub struct Imported {
    pub files: Vec<ImportedFile>,
    pub failed: Vec<FailedFile>,
}

/// Opens the native file picker and copies the chosen files into the vault.
/// The webview never sees or chooses filesystem paths itself.
#[tauri::command]
pub async fn vault_import_files(app: AppHandle) -> AppResult<Imported> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().set_title("Importar evidências").blocking_pick_files() else {
            return Ok(Imported::default());
        };
        let paths = picked
            .into_iter()
            .map(|fp| fp.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}"))))
            .collect::<AppResult<Vec<_>>>()?;
        Ok(import_paths(&app.state::<AppState>().vault, &paths))
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// Copies the last `count` files dropped on the window into the vault and forgets
/// the others, which were dropped where nothing was going to import them.
#[tauri::command]
pub async fn vault_import_dropped(app: AppHandle, count: usize) -> AppResult<Imported> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        Ok(import_paths(&state.vault, &state.drops.take(count)))
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// One file that cannot be read does not keep the others out.
fn import_paths(vault: &Vault, paths: &[PathBuf]) -> Imported {
    let mut imported = Imported::default();
    for path in paths {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        match vault.import_file(path) {
            Ok(blob) => {
                let mime = mime_from_name(&name).into();
                imported.files.push(ImportedFile { sha256: blob.sha256, size: blob.size, filename: name, mime });
            }
            Err(error) => imported.failed.push(FailedFile { name, error }),
        }
    }
    imported
}

/// Files dropped on the window, kept here until `vault_import_dropped` takes
/// them. The webview learns only how many came, through the channel it gave
/// `drop_watch`: it never sees the paths, and it listens to no Tauri event.
#[derive(Default)]
pub struct Drops {
    /// The files waiting to be imported. The last drop is at the end.
    files: Mutex<Vec<PathBuf>>,
    /// Where to send the count. The latest `drop_watch` wins.
    notice: Mutex<Option<Channel<usize>>>,
}

impl Drops {
    /// Keeps the files of a drop, folders left out, and sends how many there
    /// are. With no channel yet the files are still kept.
    pub fn keep(&self, paths: &[PathBuf]) {
        let files = without_dirs(paths);
        let count = files.len();
        self.files.lock().unwrap_or_else(PoisonError::into_inner).extend(files);
        let notice = self.notice.lock().unwrap_or_else(PoisonError::into_inner).clone();
        if let Some(channel) = notice {
            let _ = channel.send(count);
        }
    }

    /// Sends the next counts to `channel` instead of the one before it.
    fn watch(&self, channel: Channel<usize>) {
        *self.notice.lock().unwrap_or_else(PoisonError::into_inner) = Some(channel);
    }

    /// The last `count` files dropped. The others go: they were dropped where
    /// nothing was going to import them.
    fn take(&self, count: usize) -> Vec<PathBuf> {
        let mut files = std::mem::take(&mut *self.files.lock().unwrap_or_else(PoisonError::into_inner));
        files.split_off(files.len().saturating_sub(count))
    }
}

/// Where the webview hears how many files a drop on the window brought.
#[tauri::command]
pub async fn drop_watch(state: State<'_, AppState>, on_drop: Channel<usize>) -> AppResult<()> {
    state.drops.watch(on_drop);
    Ok(())
}

fn without_dirs(paths: &[PathBuf]) -> Vec<PathBuf> {
    paths.iter().filter(|p| !p.is_dir()).cloned().collect()
}

/// Stores text (pasted content, tool output, page text) as an immutable blob.
#[tauri::command]
pub async fn vault_put_text(state: State<'_, AppState>, text: String) -> AppResult<StoredBlob> {
    state.vault.put(text.as_bytes())
}

/// Largest body `vault_put_bytes` takes: a picture the app made, not a file
/// import (those go through the native dialog). The PDF of a report takes
/// images up to this size too.
const MAX_PUT_BYTES: usize = 20 * 1024 * 1024;

/// The bytes of a `vault_put_bytes` request: a raw body, not empty, within the cap.
fn put_body(body: &InvokeBody) -> AppResult<&[u8]> {
    let InvokeBody::Raw(bytes) = body else {
        return Err(AppError::msg("Nada para guardar: o conteúdo não veio em bytes"));
    };
    if bytes.is_empty() {
        return Err(AppError::msg("Nada para guardar: o conteúdo está vazio"));
    }
    if bytes.len() > MAX_PUT_BYTES {
        return Err(AppError::msg(format!("O conteúdo passa de {} MB", MAX_PUT_BYTES / (1024 * 1024))));
    }
    Ok(bytes)
}

/// Stores bytes the app made (the picture of a canvas, say) as an immutable
/// blob. They come as the raw body of the request, so a picture does not pass
/// through JSON.
#[tauri::command]
pub async fn vault_put_bytes(app: AppHandle, request: Request<'_>) -> AppResult<StoredBlob> {
    let bytes = put_body(request.body())?.to_vec();
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().vault.put(&bytes))
        .await
        .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// Returns the raw bytes of a blob after verifying its hash.
#[tauri::command]
pub async fn vault_read(state: State<'_, AppState>, sha256: String) -> AppResult<Response> {
    Ok(Response::new(state.vault.read(&sha256)?))
}

/// Saves a copy of a blob wherever the user chooses in the native dialog,
/// under the name the webview suggests. That name may come from untrusted
/// text (a page title, a URL), so its extension is checked against what the
/// evidence rows of the blob say it is (`save::Export::file`); a captured
/// page, drawing or XML gets `.txt`, as in the investigation export. On
/// Windows, a file whose bytes came from outside (`save::from_outside`) is
/// marked as from the internet. The hash is checked before the dialog opens.
/// `false` when the user closes the dialog.
#[tauri::command]
pub async fn vault_export(app: AppHandle, sha256: String, filename: String) -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let bytes = state.vault.read(&sha256)?;
        let stored = state.db.with_conn(|c| save::stored(c, &sha256))?;
        let export = save::Export::file(&filename, "evidencia", &stored);
        Ok(save::save(&app, &export, &bytes, || Ok(()))?.is_some())
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

// ------------------------------------------------------------------ secrets

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    pub name: &'static str,
    pub configured: bool,
}

#[tauri::command]
pub async fn secret_set(name: String, value: String) -> AppResult<()> {
    secrets::set(&name, &value)
}

#[tauri::command]
pub async fn secret_delete(name: String) -> AppResult<()> {
    secrets::delete(&name)
}

/// Reports which credentials exist. Values are never returned to the webview.
#[tauri::command]
pub async fn secret_status() -> AppResult<Vec<SecretStatus>> {
    secrets::ALLOWED
        .iter()
        .map(|&name| Ok(SecretStatus { name, configured: secrets::get(name)?.is_some() }))
        .collect()
}

// ------------------------------------------------------------------ tools

/// Scope, rules and attribution of the username checker.
#[tauri::command]
pub async fn wmn_info() -> AppResult<wmn::Info> {
    wmn::info()
}

/// Holds the only scan slot and frees it however the work ends.
struct ScanSlot<'a>(&'a Mutex<Option<watch::Sender<bool>>>);

impl Drop for ScanSlot<'_> {
    fn drop(&mut self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

fn take_scan_slot(state: &AppState) -> AppResult<(ScanSlot<'_>, watch::Receiver<bool>)> {
    let mut scan = state.scan.lock().unwrap_or_else(PoisonError::into_inner);
    if scan.is_some() {
        return Err(AppError::msg("Já há uma busca por nome de usuário em andamento."));
    }
    let (stop, stopped) = watch::channel(false);
    *scan = Some(stop);
    Ok((ScanSlot(&state.scan), stopped))
}

/// Runs the scan described by a `tool_run` row that is `running`. A scan an
/// agent run opened names the tool call that asked for it; which run that is
/// comes from the row, and each request is logged for it.
#[tauri::command]
pub async fn wmn_scan(
    window: WebviewWindow,
    run_id: String,
    tool_call_id: Option<String>,
    on_event: Channel<wmn::Event>,
) -> AppResult<wmn::Summary> {
    let state = window.state::<AppState>();
    let input = wmn::run_input(&state.db, &run_id)?;
    let agent = wmn::agent_call(&state.db, &run_id, tool_call_id.as_deref())?;
    let state = if agent.is_some() { agent_state(&window)? } else { state };
    let (_slot, stopped) = take_scan_slot(&state)?;
    let egress = state.egress();
    let log = match &agent {
        Some((agent_run, call)) => {
            let call = ToolCall { run_id: agent_run, id: call };
            egress.check(call, Kind::Username)?;
            let cancel = state.runs.subscribe(agent_run)?;
            Some(wmn::AgentLog { egress: &egress, call, cancel })
        }
        None => None,
    };
    // A closed window does not undo requests already made: keep recording.
    let emit = |e| {
        let _ = on_event.send(e);
    };
    wmn::scan(&state.db, &state.vault, &run_id, &input, stopped, log, emit).await
}

/// Asks the scan in progress to stop. Sites not yet asked are reported as skipped.
#[tauri::command]
pub async fn wmn_cancel(state: State<'_, AppState>) -> AppResult<bool> {
    let scan = state.scan.lock().unwrap_or_else(PoisonError::into_inner);
    Ok(scan.as_ref().is_some_and(|stop| stop.send(true).is_ok()))
}

// ------------------------------------------------------------------ backup

/// Writes a backup inside a folder chosen in the native dialog.
#[tauri::command]
pub async fn backup_create(app: AppHandle) -> AppResult<Option<Summary>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().set_title("Onde guardar o backup").blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = picked.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        let state = app.state::<AppState>();
        let version = app.package_info().version.to_string();
        backup::create(&state.db, &state.vault, &parent, &version).map(Some)
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// Replaces the base with a backup chosen and confirmed in native dialogs.
/// Nothing in the webview can pick the folder or answer for the user.
#[tauri::command]
pub async fn backup_restore(app: AppHandle) -> AppResult<Option<Restored>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (_slot, _) = take_scan_slot(&state)?;
        let ready = |live: &Connection| egress::ready_for_restore(live, &state.runs);
        state.db.with_conn(|live| ready(live))?;
        let Some(picked) = app.dialog().file().set_title("Escolha a pasta do backup").blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = picked.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        let found = backup::verify(&dir)?;
        let message = format!(
            "Backup de {} (versão {})\n\nInvestigações: {}\nEntidades: {}\nEvidências: {}\nArquivos: {}{}\n\n\
             Tudo o que está na base agora será substituído. Uma cópia do banco atual fica guardada na pasta de dados.",
            visible(&found.created_at),
            visible(&found.app_version),
            found.investigations,
            found.entities,
            found.evidence,
            found.blobs,
            match found.missing {
                0 => String::new(),
                1 => " (1 já faltava)".to_string(),
                n => format!(" ({n} já faltavam)"),
            },
        );
        let confirmed = app
            .dialog()
            .message(message)
            .title("Restaurar backup")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Restaurar".into(), "Cancelar".into()))
            .blocking_show();
        if !confirmed {
            return Ok(None);
        }
        // The agent may start while the dialogs are open or the backup is
        // staged, so the restore checks again under the lock of the swap.
        backup::restore(&state.db, &state.vault, &state.data_dir, &dir, ready).map(Some)
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// Writes one investigation, in an open format, inside a folder chosen in the
/// native dialog.
#[tauri::command]
pub async fn investigation_export(app: AppHandle, id: String) -> AppResult<Option<Exported>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().set_title("Onde exportar a investigação").blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = picked.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        let state = app.state::<AppState>();
        let version = app.package_info().version.to_string();
        export::create(&state.db, &state.vault, &id, &parent, &version).map(Some)
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

// ------------------------------------------------------------------ agent

/// The agent answers to the main window only: other windows may show content
/// from outside.
fn agent_state(window: &WebviewWindow) -> AppResult<State<'_, AppState>> {
    if window.label() != "main" {
        return Err(AppError::msg("Comando restrito à janela principal."));
    }
    Ok(window.state::<AppState>())
}

impl AppState {
    fn egress(&self) -> Egress<'_> {
        Egress { db: &self.db, vault: &self.vault, runs: &self.runs }
    }
}

/// Sends one request to a model provider, streaming the bytes of a successful
/// response. Rust chooses the host and the key.
#[tauri::command]
pub async fn llm_request(
    window: WebviewWindow,
    run_id: String,
    provider: String,
    path: String,
    headers: Vec<(String, String)>,
    body: String,
    on_chunk: Channel<InvokeResponseBody>,
) -> AppResult<LlmResponseMeta> {
    let state = agent_state(&window)?;
    let route = llm::route(&provider, &path)?;
    let call = llm::Call { run_id: &run_id, headers: &headers, body: &body };
    let forward = |bytes| on_chunk.send(InvokeResponseBody::Raw(bytes)).is_ok();
    llm::request(&state.egress(), &route, &call, secrets::get, forward).await
}

/// Cancels a run for good: what is in flight stops, nothing else is sent.
#[tauri::command]
pub async fn llm_cancel(window: WebviewWindow, run_id: String) -> AppResult<bool> {
    agent_state(&window)?.runs.cancel(&run_id)
}

/// Searches the web for a tool call that is `running`.
#[tauri::command]
pub async fn web_search(
    window: WebviewWindow,
    run_id: String,
    tool_call_id: String,
    provider: String,
    query: String,
) -> AppResult<search::SearchResults> {
    let state = agent_state(&window)?;
    let call = ToolCall { run_id: &run_id, id: &tool_call_id };
    search::web_search(&state.egress(), call, &search::vendor(&provider)?, &query, secrets::get).await
}

/// Reads a public page for a tool call that is `running`.
#[tauri::command]
pub async fn fetch_url(
    window: WebviewWindow,
    run_id: String,
    tool_call_id: String,
    url: String,
) -> AppResult<fetch::FetchedPage> {
    let state = agent_state(&window)?;
    let call = ToolCall { run_id: &run_id, id: &tool_call_id };
    fetch::fetch_url(&state.egress(), call, &url, net::is_public).await
}

// ------------------------------------------------------------------ misc

/// Text for a native dialog, with what is drawn as nothing or changes how the
/// rest reads written out: controls, direction overrides, zero-width and tag
/// characters show as `[U+202E]`. Line breaks and tabs stay. The text may
/// quote untrusted content (a page title, a statement the agent proposed),
/// and a right-to-left override in it would reorder the prompt the person
/// approves. Same rule as `visible` in src/agent/visible.ts; a test holds the
/// two together.
fn visible(text: &str) -> String {
    let mut shown = String::with_capacity(text.len());
    text.chars().for_each(|c| show(&mut shown, c));
    shown
}

/// Whether `visible` writes `c` as a marker: a control other than a line
/// break or a tab, a character drawn as nothing (`save::invisible`), or one
/// of the other format characters.
fn hidden(c: char) -> bool {
    !matches!(c, '\n' | '\r' | '\t') && (c.is_control() || save::invisible(c) || format_char(c))
}

/// Format characters that are not default ignorable, so file names keep them
/// (`save::invisible` leaves them out), but that `\p{Cf}` in
/// src/agent/visible.ts covers: signs drawn across the digits after them
/// (Arabic, Syriac, Kaithi) and the Egyptian hieroglyph controls, which join
/// signs without showing.
fn format_char(c: char) -> bool {
    matches!(
        c,
        '\u{0600}'..='\u{0605}'
            | '\u{06DD}'
            | '\u{070F}'
            | '\u{0890}'..='\u{0891}'
            | '\u{08E2}'
            | '\u{110BD}'
            | '\u{110CD}'
            | '\u{13430}'..='\u{1343F}'
    )
}

/// Writes `c` the way `visible` does.
fn show(shown: &mut String, c: char) {
    if hidden(c) {
        shown.push_str(&format!("[U+{:04X}]", c as u32));
    } else {
        shown.push(c);
    }
}

/// How many characters `visible` writes for `c`: one, or the whole marker,
/// `[U+` and `]` around four to six hex digits.
fn width(c: char) -> usize {
    if !hidden(c) {
        return 1;
    }
    let digits = (u32::BITS - (c as u32).leading_zeros()).div_ceil(4) as usize;
    digits.max(4) + 4
}

/// Most characters of each part of a native dialog, counted as `visible`
/// writes them.
const TITLE_MAX: usize = 120;
const MESSAGE_MAX: usize = 4000;
const LABEL_MAX: usize = 40;

/// Stands where the middle of a long message was left out.
const LEFT_OUT: &str = "\n[…]\n";

/// The start of `text` as `visible` writes it, at most `max` characters. A
/// marker that does not fit is left out whole, with all that follows it.
fn beginning(text: &str, max: usize) -> String {
    let mut shown = String::new();
    let mut used = 0;
    for c in text.chars() {
        used += width(c);
        if used > max {
            break;
        }
        show(&mut shown, c);
    }
    shown
}

/// The end of `text` the same way.
fn ending(text: &str, max: usize) -> String {
    let mut kept = Vec::new();
    let mut used = 0;
    for c in text.chars().rev() {
        used += width(c);
        if used > max {
            break;
        }
        kept.push(c);
    }
    let mut shown = String::new();
    kept.into_iter().rev().for_each(|c| show(&mut shown, c));
    shown
}

/// `text` as `visible` writes it, at most `max` characters. A longer one
/// keeps its start and its end with `LEFT_OUT` between them, and no marker is
/// split. Callers say what will happen before a quoted value and put the
/// warning or the reminder after it: a long value full of invisible
/// characters must not push either out of the dialog the person approves.
fn both_ends(text: &str, max: usize) -> String {
    let gap = LEFT_OUT.chars().count();
    if max <= gap || text.chars().map(width).sum::<usize>() <= max {
        return beginning(text, max);
    }
    let room = max - gap;
    format!("{}{LEFT_OUT}{}", beginning(text, room / 2), ending(text, room - room / 2))
}

/// The cancel button of `native_confirm`. tauri-plugin-dialog reports this
/// button, Esc and closing the dialog all as a custom result carrying this
/// label, and counts a custom result equal to the confirm label as yes.
const CANCEL_LABEL: &str = "Cancelar";

/// The confirm label as the dialog shows it. One that reads as the cancel
/// label, in any case or with spaces around it, is refused: equal to it,
/// Cancel and Esc would count as yes; otherwise the person would still see
/// two buttons saying the same. Only our code sets labels, so this is a
/// mistake to fix, not to paper over with another word, and the refusal
/// fails closed: nothing is confirmed.
fn confirm_button_label(label: &str) -> AppResult<String> {
    let shown = beginning(label, LABEL_MAX);
    if shown.trim().to_lowercase() == CANCEL_LABEL.to_lowercase() {
        return Err(AppError::msg("O botão de confirmar não pode se chamar Cancelar."));
    }
    Ok(shown)
}

/// Native confirmation dialog. Used for approvals of destructive or sensitive
/// actions so that content rendered in the webview cannot imitate the prompt.
#[tauri::command]
pub async fn native_confirm(app: AppHandle, title: String, message: String, confirm_label: String) -> AppResult<bool> {
    let title = beginning(&title, TITLE_MAX);
    let message = both_ends(&message, MESSAGE_MAX);
    let confirm_label = confirm_button_label(&confirm_label)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(confirm_label, CANCEL_LABEL.into()))
            .blocking_show()
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub sqlite_version: String,
}

#[tauri::command]
pub async fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: state.data_dir.to_string_lossy().into_owned(),
        sqlite_version: rusqlite::version().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_native_dialog_shows_what_would_be_hidden() {
        // Read as "Excluir exe.pdf?" when the override is kept.
        assert_eq!(visible("Excluir \u{202E}fdp.exe?"), "Excluir [U+202E]fdp.exe?");
        assert_eq!(visible("a\u{200B}b\u{2066}c\u{FEFF}"), "a[U+200B]b[U+2066]c[U+FEFF]");
        assert_eq!(visible("tag\u{E0041}\u{E007F}"), "tag[U+E0041][U+E007F]");
        assert_eq!(visible("\u{0}\u{1B}[31m\u{7F}"), "[U+0000][U+001B][31m[U+007F]");
        assert_eq!(visible("Linha 1\nLinha 2\r\n\tFim"), "Linha 1\nLinha 2\r\n\tFim");
        assert_eq!(visible("Ação: \"São Paulo\" 한국어 ❤"), "Ação: \"São Paulo\" 한국어 ❤");
    }

    /// What `UNSEEN` in src/agent/visible.ts matches: `\p{Cc}`, `\p{Cf}` and
    /// `\p{Default_Ignorable_Code_Point}`, as Node 22 (Unicode 16) has them.
    const UNSEEN_IN_TS: &[(u32, u32)] = &[
        (0x0000, 0x001F),
        (0x007F, 0x009F),
        (0x00AD, 0x00AD),
        (0x034F, 0x034F),
        (0x0600, 0x0605),
        (0x061C, 0x061C),
        (0x06DD, 0x06DD),
        (0x070F, 0x070F),
        (0x0890, 0x0891),
        (0x08E2, 0x08E2),
        (0x115F, 0x1160),
        (0x17B4, 0x17B5),
        (0x180B, 0x180F),
        (0x200B, 0x200F),
        (0x202A, 0x202E),
        (0x2060, 0x206F),
        (0x3164, 0x3164),
        (0xFE00, 0xFE0F),
        (0xFEFF, 0xFEFF),
        (0xFFA0, 0xFFA0),
        (0xFFF0, 0xFFFB),
        (0x110BD, 0x110BD),
        (0x110CD, 0x110CD),
        (0x13430, 0x1343F),
        (0x1BCA0, 0x1BCA3),
        (0x1D173, 0x1D17A),
        (0xE0000, 0xE0FFF),
    ];

    #[test]
    fn a_native_dialog_hides_what_the_webview_hides() {
        for code in 0..=0x10FFFF {
            let Some(c) = char::from_u32(code) else { continue };
            let unseen = UNSEEN_IN_TS.iter().any(|(from, to)| (*from..=*to).contains(&code));
            let kept = matches!(c, '\n' | '\r' | '\t');
            let shown = visible(&c.to_string());
            assert_eq!(shown != c.to_string(), unseen && !kept, "U+{code:04X}");
            assert_eq!(shown.chars().count(), width(c), "U+{code:04X}");
        }
        // Signs that span the digits after them, and the hieroglyph controls.
        assert_eq!(visible("\u{0600}12"), "[U+0600]12");
        assert_eq!(visible("\u{13430}"), "[U+13430]");
    }

    /// Whether every marker in `shown` is whole: with the gap and the whole
    /// markers taken out, no bracket or plus sign is left.
    fn whole_markers(shown: &str) -> bool {
        let gapless = shown.replace(LEFT_OUT, "");
        let mut rest = gapless.as_str();
        let mut outside = String::new();
        while let Some(at) = rest.find("[U+") {
            outside.push_str(&rest[..at]);
            let after = &rest[at + 3..];
            match after.find(']') {
                Some(end) if (4..=6).contains(&end) && after[..end].chars().all(|c| c.is_ascii_hexdigit()) => {
                    rest = &after[end + 1..];
                }
                _ => return false,
            }
        }
        outside.push_str(rest);
        !outside.contains(['[', ']', '+'])
    }

    #[test]
    fn a_long_message_keeps_its_start_and_its_end() {
        // A statement full of invisible characters between what will happen
        // and the reminder: both must stay in the dialog the person approves.
        let message = format!(
            "Um fato é verificado por você.\n\nAfirmação: “{}”\nEvidências contra: 1 (Print)\nA decisão fica no histórico.",
            "\u{200B}".repeat(3000)
        );
        let shown = both_ends(&message, MESSAGE_MAX);
        assert!(shown.chars().count() <= MESSAGE_MAX);
        assert!(shown.starts_with("Um fato é verificado por você.\n\nAfirmação: “[U+200B]"), "{shown}");
        assert!(shown.ends_with("[U+200B]”\nEvidências contra: 1 (Print)\nA decisão fica no histórico."), "{shown}");
        assert_eq!(shown.matches(LEFT_OUT).count(), 1);
        assert!(whole_markers(&shown));
    }

    #[test]
    fn a_message_within_the_limit_is_shown_whole() {
        let short = "Excluir “Ana”?\nVocê pode restaurá-la depois.";
        assert_eq!(both_ends(short, MESSAGE_MAX), short);
        // The marker counts with its written length: 3992 + 8 characters.
        let full = format!("{}\u{202E}", "a".repeat(MESSAGE_MAX - 8));
        assert_eq!(both_ends(&full, MESSAGE_MAX), visible(&full));
        let over = format!("{}\u{202E}", "a".repeat(MESSAGE_MAX - 7));
        let shown = both_ends(&over, MESSAGE_MAX);
        assert!(shown.contains(LEFT_OUT) && shown.ends_with("a[U+202E]"), "{shown}");
        assert!(shown.chars().count() <= MESSAGE_MAX);
    }

    #[test]
    fn a_cut_never_splits_a_marker() {
        assert_eq!(beginning("Excluir\u{202E}", 10), "Excluir");
        assert_eq!(beginning("ab\u{E0041}c", 11), "ab[U+E0041]");
        assert_eq!(beginning("ab\u{E0041}c", 10), "ab");
        assert_eq!(beginning("Promover", 40), "Promover");
        let markers = "\u{202E}x\u{E0041}".repeat(20);
        for max in 0..60 {
            let shown = beginning(&markers, max);
            assert!(shown.chars().count() <= max && whole_markers(&shown), "{max}: {shown}");
        }
        let message = "\u{200B}a\u{E007F}".repeat(400);
        for max in (0..40).chain(3980..4020) {
            let shown = both_ends(&message, max);
            assert!(shown.chars().count() <= max, "{max}");
            assert!(whole_markers(&shown), "{max}: {shown}");
        }
    }

    #[test]
    fn a_confirm_button_never_reads_as_the_cancel_button() {
        // tauri-plugin-dialog reports Cancel, Esc and closing the dialog as a
        // custom result carrying the cancel label, and counts a result equal
        // to the confirm label as yes.
        assert_eq!(CANCEL_LABEL, "Cancelar");
        let padded = format!("{CANCEL_LABEL}{}", " ".repeat(LABEL_MAX));
        for label in ["Cancelar", "cancelar", "CANCELAR", " Cancelar ", "\tCancelar\n", "Cancelar\u{3000}", &padded] {
            assert!(confirm_button_label(label).is_err(), "{label:?}");
        }
        for label in ["Aprovar", "Remover", "Confirmar", "Cancelar pedido", "Cancel", "Cancel\u{200B}ar"] {
            let shown = confirm_button_label(label).unwrap();
            assert_eq!(shown, beginning(label, LABEL_MAX));
            assert_ne!(shown, CANCEL_LABEL);
        }
        assert_eq!(confirm_button_label("Cancel\u{200B}ar").unwrap(), "Cancel[U+200B]ar");
    }

    #[test]
    fn stores_a_raw_body_within_the_cap() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault")).unwrap();
        let body = InvokeBody::Raw(b"picture bytes".to_vec());
        let stored = vault.put(put_body(&body).unwrap()).unwrap();
        assert_eq!(stored.size, 13);
        assert_eq!(vault.read(&stored.sha256).unwrap(), b"picture bytes");

        let largest = InvokeBody::Raw(vec![0; MAX_PUT_BYTES]);
        assert_eq!(put_body(&largest).unwrap().len(), MAX_PUT_BYTES);
    }

    #[test]
    fn refuses_a_body_that_is_not_raw_is_empty_or_too_big() {
        let json = InvokeBody::Json(serde_json::json!({ "bytes": [1, 2, 3] }));
        let empty = InvokeBody::Raw(Vec::new());
        let big = InvokeBody::Raw(vec![0; MAX_PUT_BYTES + 1]);
        for body in [json, empty, big] {
            assert!(put_body(&body).is_err());
        }
    }

    #[test]
    fn imports_dropped_files_and_leaves_folders_out() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault")).unwrap();
        let file = dir.path().join("nota.txt");
        std::fs::write(&file, b"evidence").unwrap();
        let folder = dir.path().join("pasta");
        std::fs::create_dir(&folder).unwrap();

        let paths = without_dirs(&[folder.clone(), file.clone()]);
        assert_eq!(paths, [file]);
        let imported = import_paths(&vault, &paths);
        assert_eq!((imported.files.len(), imported.failed.len()), (1, 0));
        let file = &imported.files[0];
        assert_eq!((file.filename.as_str(), file.mime.as_str()), ("nota.txt", "text/plain"));
        assert_eq!(vault.read(&file.sha256).unwrap(), b"evidence");
    }

    /// A channel that keeps what is sent through it, as the webview would get it.
    fn heard() -> (Channel<usize>, std::sync::Arc<Mutex<Vec<String>>>) {
        let sent = std::sync::Arc::new(Mutex::new(Vec::new()));
        let kept = sent.clone();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else { panic!("the count is not JSON") };
            kept.lock().unwrap().push(json);
            Ok(())
        });
        (channel, sent)
    }

    fn files(dir: &std::path::Path, names: &[&str]) -> Vec<PathBuf> {
        names
            .iter()
            .map(|name| {
                let path = dir.join(name);
                std::fs::write(&path, name.as_bytes()).unwrap();
                path
            })
            .collect()
    }

    #[test]
    fn a_drop_sends_only_how_many_files_came() {
        let dir = tempfile::tempdir().unwrap();
        let [first, second] = <[PathBuf; 2]>::try_from(files(dir.path(), &["a.txt", "b.txt"])).unwrap();
        let folder = dir.path().join("pasta");
        std::fs::create_dir(&folder).unwrap();
        let drops = Drops::default();
        let (channel, sent) = heard();
        drops.watch(channel);

        drops.keep(&[first.clone(), folder.clone()]);
        drops.keep(&[folder]);
        drops.keep(std::slice::from_ref(&second));
        assert_eq!(*sent.lock().unwrap(), ["1", "0", "1"]);
        // The paths stay here for the import, which takes the last drop and
        // forgets the one before it.
        assert_eq!(drops.take(1), [second]);
        assert!(drops.take(1).is_empty());
    }

    #[test]
    fn a_drop_before_any_channel_is_still_kept() {
        let dir = tempfile::tempdir().unwrap();
        let dropped = files(dir.path(), &["a.txt", "b.txt"]);
        let drops = Drops::default();
        drops.keep(&dropped);
        assert_eq!(drops.take(5), dropped);
    }

    #[test]
    fn a_panic_holding_the_drops_loses_no_drop() {
        let dir = tempfile::tempdir().unwrap();
        let drops = Drops::default();
        let (channel, sent) = heard();
        let _ = std::thread::scope(|s| {
            s.spawn(|| {
                let _files = drops.files.lock().unwrap();
                let _notice = drops.notice.lock().unwrap();
                panic!("a bug while holding the drops");
            })
            .join()
        });
        assert!(drops.files.is_poisoned() && drops.notice.is_poisoned());

        drops.watch(channel);
        let dropped = files(dir.path(), &["a.txt"]);
        drops.keep(&dropped);
        assert_eq!(*sent.lock().unwrap(), ["1"]);
        assert_eq!(drops.take(1), dropped);
    }

    #[test]
    fn only_the_latest_channel_hears_a_drop() {
        let dir = tempfile::tempdir().unwrap();
        let drops = Drops::default();
        let (first, first_sent) = heard();
        let (second, second_sent) = heard();
        drops.watch(first);
        drops.watch(second);

        drops.keep(&files(dir.path(), &["a.txt", "b.txt"]));
        assert!(first_sent.lock().unwrap().is_empty());
        assert_eq!(*second_sent.lock().unwrap(), ["2"]);
    }

    #[test]
    fn imports_the_files_next_to_one_that_cannot_be_read() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault")).unwrap();
        let file = dir.path().join("nota.txt");
        std::fs::write(&file, b"evidence").unwrap();

        let imported = import_paths(&vault, &[dir.path().join("sumiu.pdf"), file]);
        assert_eq!(imported.files[0].filename, "nota.txt");
        assert_eq!(imported.failed.len(), 1);
        assert_eq!(imported.failed[0].name, "sumiu.pdf");
    }
}
