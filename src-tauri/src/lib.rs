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
mod zone;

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
                drops: Default::default(),
                runs: Default::default(),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                window.state::<commands::AppState>().drops.keep(paths);
            }
        })
        // A command added here also goes in COMMANDS in build.rs and in
        // capabilities/default.json, or the webview is refused it.
        .invoke_handler(tauri::generate_handler![
            commands::db_select,
            commands::db_execute,
            commands::db_batch,
            commands::vault_import_files,
            commands::vault_import_dropped,
            commands::drop_watch,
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

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    /// The text between `start` and the first `end` after it.
    fn between<'a>(source: &'a str, start: &str, end: &str) -> &'a str {
        let (_, rest) = source.split_once(start).expect("start marker");
        rest.split_once(end).expect("end marker").0
    }

    fn registered() -> Vec<String> {
        between(include_str!("lib.rs"), "tauri::generate_handler![", "])")
            .split(',')
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(|path| path.rsplit("::").next().unwrap().to_string())
            .collect()
    }

    fn listed() -> Vec<String> {
        between(include_str!("../build.rs"), "const COMMANDS: &[&str] = &[", "];")
            .split(',')
            .map(|name| name.trim().trim_matches('"'))
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .collect()
    }

    fn granted() -> Vec<String> {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().or_else(|| p["identifier"].as_str()).unwrap().to_string())
            .collect()
    }

    fn set(names: &[String]) -> BTreeSet<String> {
        let set: BTreeSet<_> = names.iter().cloned().collect();
        assert_eq!(set.len(), names.len(), "a name is repeated in {names:?}");
        set
    }

    #[test]
    fn every_registered_command_is_listed_and_allowed() {
        let registered = set(&registered());
        assert!(registered.contains("db_select") && registered.contains("report_save_file"));
        assert_eq!(registered, set(&listed()), "generate_handler! and COMMANDS in build.rs differ");
        let allowed: Vec<String> =
            registered.iter().map(|c| format!("allow-{}", c.replace('_', "-"))).collect();
        let app: Vec<String> = granted().into_iter().filter(|p| !p.contains(':')).collect();
        assert_eq!(set(&app), set(&allowed), "capabilities/default.json and the commands differ");
    }

    /// The webview gets only opening web links from Tauri and its plugins. It
    /// listens to no event: Tauri sends the paths of a drop to any page that
    /// listens, so the drop count comes through `drop_watch` instead. Widening
    /// this is a decision, not a side effect.
    #[test]
    fn the_webview_gets_nothing_else() {
        let other: Vec<String> = granted().into_iter().filter(|p| p.contains(':')).collect();
        assert_eq!(other, ["opener:allow-open-url"]);
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let opener = capability["permissions"].as_array().unwrap().last().unwrap();
        assert_eq!(opener["allow"], serde_json::json!([{ "url": "https://*" }, { "url": "http://*" }]));
        assert!(opener.get("deny").is_none());
    }
}
