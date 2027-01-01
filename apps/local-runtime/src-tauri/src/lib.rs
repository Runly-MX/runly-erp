pub mod commands;
pub mod identity_cmd;
pub mod peripheral_device_cmd;
pub mod print_cmd;
pub mod recovery_cmd;
pub mod sync_cmd;
pub mod commerce_cmd;
pub mod contingency_cmd;
pub mod device_evidence;
pub mod display;
pub mod escpos;
pub mod identity;
pub mod label;
pub mod localtime;
pub mod money;
pub mod net;
pub mod net_contain;
pub mod pos;
pub mod peripherals_cmd;
pub mod pricing;
pub mod pos_docs;
pub mod quantity;
pub mod print;
pub mod receipt;
pub mod receipt_template;
pub mod runtime;
pub mod scale;
pub mod shell_cmd;
pub mod tender_cmd;
pub mod quote_cmd;
pub mod store;
pub mod transport;
mod update_cmd;
pub mod update_sig;
pub mod vault;
#[cfg(target_os = "android")]
pub mod bt_android;
#[cfg(target_os = "android")]
pub mod vault_android;

use tauri::Manager;

/// The main window is created hidden (tauri.conf.json) and shown here. Lab builds may be asked not to take the focus from
/// the person working at this machine (RUNLY_LR_LAB_NOFOCUS=1, set by the lab preflight); product builds always show normally.
fn show_main(w: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if net::LAB_OVERRIDES && std::env::var("RUNLY_LR_LAB_NOFOCUS").as_deref() == Ok("1") {
        if let Ok(h) = w.hwnd() {
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNA};
            unsafe { ShowWindow(h.0 as _, SW_SHOWNA) }; // shown in its current state (maximized too), not activated
            return;
        }
    }
    let _ = w.show();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // B3-19: contain the WebView2 process tree while it is spawned; restored when the main page has loaded.
    net_contain::arm();
    tauri::Builder::default()
        .on_page_load(|w, p| if w.label() == "main" && p.event() == tauri::webview::PageLoadEvent::Finished { net_contain::release() })
        .setup(|app| {
            // Laboratory builds only (debug, or release with --features lab): each run points at its own disposable
            // directory. A release lab build only accepts a directory its lab marked as its own, so it can never be
            // aimed at an installed product's data. Product release builds ignore the variable entirely.
            // The branch is compiled out of product builds (LAB_OVERRIDES is a constant false there).
            let lab_dir = if net::LAB_OVERRIDES { std::env::var("RUNLY_LR_DATA_DIR").ok().filter(|d| !d.is_empty()) } else { None };
            let dir = match lab_dir {
                Some(d) => {
                    let d = std::path::PathBuf::from(d);
                    if !cfg!(debug_assertions) && !d.parent().map(|p| p.join(".runly-lab-owner").is_file()).unwrap_or(false) {
                        return Err("RUNLY_LR_DATA_DIR: lab marker .runly-lab-owner missing in the parent directory".into());
                    }
                    d
                }
                None => app.path().app_local_data_dir()?.join("local-identity"),
            };
            let rt = runtime::Runtime::new(dir)?;
            let dir = rt.dir().to_path_buf();
            app.manage(std::sync::Mutex::new(rt));
            // The window is created only now ("create": false): on Android the page calls the runtime from its own thread and, on a
            // slow first start (new key and database), asked before the runtime was managed, got an error and stayed blank.
            let main = app.config().app.windows.iter().find(|w| w.label == "main").ok_or("main window missing in the configuration")?.clone();
            let w = tauri::WebviewWindowBuilder::from_config(app.handle(), &main)?.build()?;
            shell_cmd::restore(&w, &dir); shell_cmd::watch_close(&w); show_main(&w);
            Ok(())
        })
        // F04-D: the customer display never outlives the POS window (it would also keep the process alive).
        .on_window_event(|w, e| {
            // Kiosk: the window cannot be closed from the keyboard or the title bar; a supervisor leaves kiosk first.
            if let (true, tauri::WindowEvent::CloseRequested { api, .. }) = (w.label() == "main" && shell_cmd::kiosk_on(), e) { api.prevent_close(); return; }
            // Lab builds only: the close request is received by the window and never reaches the application (rc.12, see watch_close).
            if let (true, tauri::WindowEvent::CloseRequested { api, .. }) = (net::LAB_OVERRIDES && w.label() == "main" && std::env::var("RUNLY_LR_LAB_STUCK_EXIT").as_deref() == Ok("2"), e) { api.prevent_close(); return; }
            if w.label() == "main" && matches!(e, tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed) {
                shell_cmd::exit_guard(w.app_handle());
                if let Some(c) = w.app_handle().get_webview_window(display::LABEL) { let _ = c.destroy(); }
                // Lab builds only: reproduces the main thread that never returns from the close.
                if net::LAB_OVERRIDES && std::env::var("RUNLY_LR_LAB_STUCK_EXIT").as_deref() == Ok("1") { loop { std::thread::park(); } }
            }
        })
        .invoke_handler(tauri::generate_handler![
            identity_cmd::identity_status,
            commands::app_info,
            identity_cmd::identity_provision,
            identity_cmd::edge_probe,
            identity_cmd::identity_provision_options,
            identity_cmd::identity_login,
            identity_cmd::identity_logout,
            shell_cmd::shell_status,
            shell_cmd::shell_prefs,
            tender_cmd::tender_online,
            quote_cmd::quote_online,
            shell_cmd::shell_set_kiosk,
            shell_cmd::shell_set_autostart,
            shell_cmd::shell_update_check,
            update_cmd::shell_update_latest,
            update_cmd::shell_update_open,
            shell_cmd::shell_update_verify,
            shell_cmd::shell_update_apply,
            identity_cmd::identity_authorize,
            identity_cmd::identity_renew,
            identity_cmd::identity_enroll,
            identity_cmd::identity_people,
            identity_cmd::register_reset,
            commands::local_catalog_search,
            commands::catalog_images,
            commands::local_sim_create,
            commands::pos_cart,
            commands::pos_till,
            commands::pos_doc,
            print_cmd::pos_print,
            commands::local_history,
            commands::local_pending,
            sync_cmd::sync_run,
            sync_cmd::sync_status,
            recovery_cmd::storage_backup,
            recovery_cmd::storage_restore,
            recovery_cmd::storage_verify,
            recovery_cmd::identity_recover_export,
            commerce_cmd::commerce_recovery,
            commerce_cmd::commerce_status,
            commerce_cmd::edge_sale_commit,
            commerce_cmd::edge_read,
            commerce_cmd::edge_refund,
            contingency_cmd::edge_contingency_prepare,
            contingency_cmd::edge_contingency_status,
            contingency_cmd::edge_contingency_activate,
            contingency_cmd::edge_contingency_return,
        ])
        .run(tauri::generate_context!())
        .expect("runly local runtime failed to start");
}
mod edge_refund;
