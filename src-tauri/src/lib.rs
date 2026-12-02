mod commands;
mod db;
mod egress;
mod error;
mod llm;
mod secrets;
#[cfg(test)]
mod testing;
mod tools;
mod vault;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db = db::Db::open(&data_dir.join("pontesosint.db"))?;
            db.migrate()?;
            let vault = vault::Vault::new(data_dir.join("vault"))?;
            app.manage(commands::AppState { db, vault, data_dir, scan: Default::default(), runs: Default::default() });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::db_select,
            commands::db_execute,
            commands::db_batch,
            commands::vault_import_files,
            commands::vault_put_text,
            commands::vault_read,
            commands::vault_export,
            commands::secret_set,
            commands::secret_delete,
            commands::secret_status,
            commands::wmn_info,
            commands::wmn_scan,
            commands::wmn_cancel,
            commands::llm_request,
            commands::llm_cancel,
            commands::web_search,
            commands::fetch_url,
            commands::native_confirm,
            commands::app_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
