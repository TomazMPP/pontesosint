mod backup;
mod commands;
mod db;
mod egress;
mod error;
mod export;
mod llm;
mod reports;
mod save;
mod secrets;
#[cfg(test)]
mod testing;
mod tools;
mod vault;

use tauri::{DragDropEvent, Manager, WindowEvent};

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
            app.manage(commands::AppState {
                db,
                vault,
                data_dir,
                scan: Default::default(),
                dropped: Default::default(),
                runs: Default::default(),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                commands::keep_dropped(window.app_handle(), paths);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::db_select,
            commands::db_execute,
            commands::db_batch,
            commands::vault_import_files,
            commands::vault_import_dropped,
            commands::vault_put_text,
            commands::vault_put_bytes,
            commands::vault_read,
            commands::vault_export,
            save::export_save,
            commands::secret_set,
            commands::secret_delete,
            commands::secret_status,
            commands::wmn_info,
            commands::wmn_scan,
            commands::wmn_cancel,
            commands::backup_create,
            commands::backup_restore,
            commands::investigation_export,
            commands::llm_request,
            commands::llm_cancel,
            commands::web_search,
            commands::fetch_url,
            commands::native_confirm,
            commands::app_info,
            reports::report_export_pdf,
            reports::report_save_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
