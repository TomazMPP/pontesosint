/// Every command the webview may call, by the name it calls it. With this list
/// Tauri checks app commands against the capabilities: each one gets an
/// `allow-<name>` permission (underscores become dashes), and a command that no
/// capability allows is refused. A command registered in `generate_handler!`
/// in lib.rs goes here and in capabilities/default.json too; a test in lib.rs
/// checks that the three lists agree.
const COMMANDS: &[&str] = &[
    "db_select",
    "db_execute",
    "db_batch",
    "vault_import_files",
    "vault_import_dropped",
    "drop_watch",
    "vault_put_text",
    "vault_put_bytes",
    "vault_read",
    "vault_export",
    "export_save",
    "secret_set",
    "secret_delete",
    "secret_status",
    "wmn_info",
    "wmn_scan",
    "wmn_cancel",
    "backup_create",
    "backup_restore",
    "investigation_export",
    "llm_request",
    "llm_cancel",
    "web_search",
    "fetch_url",
    "native_confirm",
    "app_info",
    "report_export_pdf",
    "report_save_file",
];

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run tauri-build");
}
