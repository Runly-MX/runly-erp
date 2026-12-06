pub mod commands;
pub mod commerce_cmd;
pub mod identity;
pub mod localtime;
pub mod money;
pub mod pos;
pub mod pos_docs;
pub mod print;
pub mod receipt;
pub mod runtime;
pub mod store;
pub mod vault;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Debug builds only: the lab points each run at its own disposable directory.
            let dir = match std::env::var("RUNLY_LR_DATA_DIR").ok().filter(|_| cfg!(debug_assertions)) {
                Some(d) => std::path::PathBuf::from(d),
                None => app.path().app_local_data_dir()?.join("local-identity"),
            };
            app.manage(std::sync::Mutex::new(runtime::Runtime::new(dir)?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::identity_status,
            commands::identity_provision,
            commands::identity_login,
            commands::identity_logout,
            commands::identity_authorize,
            commands::identity_renew,
            commands::local_catalog_search,
            commands::local_sim_create,
            commands::pos_cart,
            commands::pos_till,
            commands::pos_doc,
            commands::pos_print,
            commands::local_history,
            commands::local_pending,
            commands::sync_run,
            commands::sync_status,
            commands::storage_backup,
            commands::storage_restore,
            commands::storage_verify,
            commands::identity_recover_export,
            commerce_cmd::commerce_recovery,
            commerce_cmd::commerce_status,
        ])
        .run(tauri::generate_context!())
        .expect("runly local runtime failed to start");
}
