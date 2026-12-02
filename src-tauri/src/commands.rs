//! Tauri commands exposed to the webview.
//!
//! The webview has no filesystem, shell or network permissions of its own.
//! Everything that touches the disk, the OS keychain or the network goes
//! through these commands, which validate their inputs.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value as Json;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::watch;

use crate::backup::{self, Restored, Summary};
use crate::db::{Db, ExecResult, Row, Statement};
use crate::error::{AppError, AppResult};
use crate::export::{self, Exported};
use crate::secrets;
use crate::tools::wmn;
use crate::vault::{StoredBlob, Vault, mime_from_name};

pub struct AppState {
    pub db: Db,
    pub vault: Vault,
    pub data_dir: PathBuf,
    /// Stops the username scan in progress, if any.
    pub scan: Mutex<Option<watch::Sender<bool>>>,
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

/// Opens the native file picker and copies the chosen files into the vault.
/// The webview never sees or chooses filesystem paths itself.
#[tauri::command]
pub async fn vault_import_files(app: AppHandle) -> AppResult<Vec<ImportedFile>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(picked) = app.dialog().file().set_title("Importar evidências").blocking_pick_files() else {
            return Ok(Vec::new());
        };
        let state = app.state::<AppState>();
        let mut out = Vec::with_capacity(picked.len());
        for fp in picked {
            let path = fp.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
            let blob = state.vault.import_file(&path)?;
            let filename = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            out.push(ImportedFile { sha256: blob.sha256, size: blob.size, mime: mime_from_name(&filename).into(), filename });
        }
        Ok(out)
    })
    .await
    .map_err(|e| AppError::msg(format!("task failed: {e}")))?
}

/// Stores text (pasted content, tool output, page text) as an immutable blob.
#[tauri::command]
pub async fn vault_put_text(state: State<'_, AppState>, text: String) -> AppResult<StoredBlob> {
    state.vault.put(text.as_bytes())
}

/// Returns the raw bytes of a blob after verifying its hash.
#[tauri::command]
pub async fn vault_read(state: State<'_, AppState>, sha256: String) -> AppResult<Response> {
    Ok(Response::new(state.vault.read(&sha256)?))
}

/// Saves a copy of a blob wherever the user chooses in the native dialog.
#[tauri::command]
pub async fn vault_export(app: AppHandle, sha256: String, filename: String) -> AppResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let bytes = state.vault.read(&sha256)?;
        let safe_name: String =
            filename.chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')).collect();
        let Some(dest) = app.dialog().file().set_file_name(safe_name).blocking_save_file() else {
            return Ok(false);
        };
        let path = dest.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        std::fs::write(path, bytes)?;
        Ok(true)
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
        if let Ok(mut scan) = self.0.lock() {
            *scan = None;
        }
    }
}

fn take_scan_slot(state: &AppState) -> AppResult<(ScanSlot<'_>, watch::Receiver<bool>)> {
    let mut scan = state.scan.lock().map_err(|_| AppError::msg("scan lock poisoned"))?;
    if scan.is_some() {
        return Err(AppError::msg("Já há uma busca por nome de usuário em andamento."));
    }
    let (stop, stopped) = watch::channel(false);
    *scan = Some(stop);
    Ok((ScanSlot(&state.scan), stopped))
}

/// Runs the scan described by a `tool_run` row that is `running`.
#[tauri::command]
pub async fn wmn_scan(
    state: State<'_, AppState>,
    run_id: String,
    on_event: Channel<wmn::Event>,
) -> AppResult<wmn::Summary> {
    let input = wmn::run_input(&state.db, &run_id)?;
    let (_slot, stopped) = take_scan_slot(&state)?;
    // A closed window does not undo requests already made: keep recording.
    let emit = |e| {
        let _ = on_event.send(e);
    };
    wmn::scan(&state.db, &state.vault, &run_id, &input, stopped, emit).await
}

/// Asks the scan in progress to stop. Sites not yet asked are reported as skipped.
#[tauri::command]
pub async fn wmn_cancel(state: State<'_, AppState>) -> AppResult<bool> {
    let scan = state.scan.lock().map_err(|_| AppError::msg("scan lock poisoned"))?;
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
        let Some(picked) = app.dialog().file().set_title("Escolha a pasta do backup").blocking_pick_folder() else {
            return Ok(None);
        };
        let dir = picked.into_path().map_err(|e| AppError::msg(format!("invalid path: {e}")))?;
        let found = backup::verify(&dir)?;
        let message = format!(
            "Backup de {} (versão {})\n\nInvestigações: {}\nEntidades: {}\nEvidências: {}\nArquivos: {}{}\n\n\
             Tudo o que está na base agora será substituído. Uma cópia do banco atual fica guardada na pasta de dados.",
            found.created_at,
            found.app_version,
            found.investigations,
            found.entities,
            found.evidence,
            found.blobs,
            if found.missing > 0 { format!(" ({} já faltavam)", found.missing) } else { String::new() },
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
        backup::restore(&state.db, &state.vault, &state.data_dir, &dir).map(Some)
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

// ------------------------------------------------------------------ misc

/// Native confirmation dialog. Used for approvals of destructive or sensitive
/// actions so that content rendered in the webview cannot imitate the prompt.
#[tauri::command]
pub async fn native_confirm(app: AppHandle, title: String, message: String, confirm_label: String) -> AppResult<bool> {
    let title: String = title.chars().take(120).collect();
    let message: String = message.chars().take(4000).collect();
    let confirm_label: String = confirm_label.chars().take(40).collect();
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(confirm_label, "Cancelar".into()))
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
