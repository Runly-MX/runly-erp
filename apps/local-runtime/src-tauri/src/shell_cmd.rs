//! F06/F07 Windows shell: kiosk mode, optional start with Windows and the update contract. All of it is reversible and
//! authorized by the runtime (a supervisor holding `device.recover`), never by the web layer. Kiosk is a presentation lock
//! (fullscreen, no close) and NOT an operating-system security boundary: Alt+Tab, Ctrl+Alt+Del and a locked-down Windows
//! account are the owner's job (docs/RUNLY_POS_WINDOWS_KIOSK.md).
use crate::commands::{guard, lock, now, Rt};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::WebviewWindow;

static KIOSK: AtomicBool = AtomicBool::new(false);
/// Closing always ends the process. Seen on rc.9 after a night of sleep: the window was gone but the main thread never came back,
/// and the leftover process kept the database lock, so the register would not open again. A normal close is over long before this
/// fires. It waits for the runtime (an operation being written) for a bounded time; SQLite transactions survive the end anyway.
pub fn exit_guard(app: &tauri::AppHandle) {
    #[cfg(windows)] {
        use std::time::Duration;
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            let rt = tauri::Manager::try_state::<std::sync::Mutex<crate::runtime::Runtime>>(&app);
            let mut held = None;
            for _ in 0..30 {
                held = rt.as_ref().and_then(|m| m.try_lock().ok());
                if held.is_some() { break; }
                std::thread::sleep(Duration::from_millis(100));
            }
            // Not process::exit: its DLL shutdown can wait on the same stuck thread.
            unsafe { use windows_sys::Win32::System::Threading::{GetCurrentProcess, TerminateProcess}; TerminateProcess(GetCurrentProcess(), 0); }
            drop(held);
        });
    }
    #[cfg(not(windows))] let _ = app;
}
/// Arms `exit_guard` from the window procedure itself. Seen on rc.11 after a night of sleep with the window minimized: Windows
/// delivered the close, the window kept answering, and the event never reached the application, so its guard never started.
pub fn watch_close(w: &tauri::WebviewWindow) {
    #[cfg(windows)] {
        use std::sync::OnceLock;
        use windows_sys::Win32::{Foundation::{HWND, LPARAM, LRESULT, WPARAM}, UI::{Shell::{DefSubclassProc, SetWindowSubclass}, WindowsAndMessaging::WM_CLOSE}};
        static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
        unsafe extern "system" fn watch(h: HWND, m: u32, wp: WPARAM, lp: LPARAM, _: usize, _: usize) -> LRESULT {
            if m == WM_CLOSE && !kiosk_on() { if let Some(a) = APP.get() { exit_guard(a); } }
            unsafe { DefSubclassProc(h, m, wp, lp) }
        }
        let _ = APP.set(tauri::Manager::app_handle(w).clone());
        if let Ok(h) = w.hwnd() { unsafe { SetWindowSubclass(h.0 as _, Some(watch), 1, 0) }; }
    }
    #[cfg(not(windows))] let _ = w;
}
pub fn kiosk_on() -> bool { KIOSK.load(Ordering::Relaxed) }

fn fullscreen(w: &tauri::WebviewWindow, on: bool) -> Result<(), String> {
    #[cfg(desktop)] { w.set_fullscreen(on).map_err(|e| e.to_string()) }
    // Android: the window is already full screen; screen pinning is an operating-system setting (docs/RUNLY_POS_ANDROID_F07.md).
    #[cfg(mobile)] { let _ = (w, on); Ok(()) }
}

fn file(dir: &std::path::Path) -> std::path::PathBuf { dir.join("shell.json") }
fn read(dir: &std::path::Path) -> Value { std::fs::read(file(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({})) }
fn write(dir: &std::path::Path, v: &Value) -> Result<(), String> {
    use std::io::Write;
    let tmp = dir.join("shell.json.tmp");
    // Flushed before the rename: a power cut leaves the old file or the complete new one, never a torn one.
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    f.write_all(&serde_json::to_vec(v).map_err(|e| e.to_string())?).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, file(dir)).map_err(|e| e.to_string())
}

/// D1: display preferences the register must recover after a forced kill (WebView2 storage may lose them). Display only:
/// no commercial meaning, so no authorization; every key and value is checked against this list.
const PREFS: &[(&str, &[&str])] = &[("theme", &["system", "light", "dark"]), ("density", &["compact", "standard", "touch"]), ("lite", &["0", "1"]), ("mode", &["visual", "counter"])];
pub fn prefs_merge(current: &Value, set: &Value) -> Result<Value, String> {
    let mut out = json!({});
    for (k, allowed) in PREFS { if let Some(v) = current[*k].as_str().filter(|v| allowed.contains(v)) { out[*k] = json!(v); } }
    for (k, v) in set.as_object().ok_or("PREFS_INVALID")? {
        let allowed = PREFS.iter().find(|(name, _)| name == k).ok_or("PREFS_INVALID")?.1;
        match v.as_str() { Some(s) if allowed.contains(&s) => out[k.as_str()] = json!(s), _ => return Err("PREFS_INVALID".into()) }
    }
    Ok(out)
}

#[tauri::command]
pub fn shell_prefs(window: WebviewWindow, rt: Rt, set: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let mut cfg = read(r.dir());
    let prefs = prefs_merge(&cfg["prefs"], set.as_ref().unwrap_or(&json!({})))?;
    if set.is_some() { cfg["prefs"] = prefs.clone(); write(r.dir(), &cfg)?; }
    Ok(prefs)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefs_keep_only_known_values() {
        let cur = json!({ "theme": "dark", "density": "huge", "other": "x" });
        assert_eq!(prefs_merge(&cur, &json!({ "mode": "counter" })).unwrap(), json!({ "theme": "dark", "mode": "counter" }));
        assert!(prefs_merge(&cur, &json!({ "theme": "neon" })).is_err());
        assert!(prefs_merge(&cur, &json!({ "url": "https://x" })).is_err());
    }
}

/// After a reset nobody could sign in to leave the kiosk: it ends with the register it belonged to.
pub fn leave_kiosk(window: &WebviewWindow, dir: &std::path::Path) {
    let mut cfg = read(dir);
    cfg["kiosk"] = json!(false);
    let _ = write(dir, &cfg);
    if KIOSK.swap(false, Ordering::Relaxed) { let _ = fullscreen(window, false); }
}

/// At start: restore the kiosk lock after a restart or a crash (the register comes back as it was left).
pub fn restore(window: &tauri::WebviewWindow, dir: &std::path::Path) {
    if read(dir)["kiosk"].as_bool() == Some(true) { KIOSK.store(true, Ordering::Relaxed); let _ = fullscreen(window, true); }
}

#[cfg(windows)]
mod autostart {
    use windows_sys::Win32::System::Registry::*;
    const KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    fn w(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }
    // Lab builds use their own value so a lab never touches the installed product's start-up entry.
    fn name() -> Vec<u16> { w(if crate::net::LAB_OVERRIDES { "RunlyPOS-Lab" } else { "RunlyPOS" }) }
    pub fn get() -> bool {
        unsafe {
            let mut k: HKEY = std::ptr::null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, w(KEY).as_ptr(), 0, KEY_READ, &mut k) != 0 { return false }
            let r = RegQueryValueExW(k, name().as_ptr(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
            RegCloseKey(k); r == 0
        }
    }
    pub fn set(on: bool) -> Result<(), String> {
        unsafe {
            let mut k: HKEY = std::ptr::null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, w(KEY).as_ptr(), 0, KEY_SET_VALUE, &mut k) != 0 { return Err("AUTOSTART_UNAVAILABLE".into()) }
            let r = if on {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let v = w(&format!("\"{}\"", exe.display()));
                RegSetValueExW(k, name().as_ptr(), 0, REG_SZ, v.as_ptr() as *const u8, (v.len() * 2) as u32)
            } else { let r = RegDeleteValueW(k, name().as_ptr()); if r == 2 { 0 } else { r } };
            RegCloseKey(k);
            if r == 0 { Ok(()) } else { Err("AUTOSTART_FAILED".into()) }
        }
    }
}
#[cfg(not(windows))]
mod autostart { pub fn get() -> bool { false } pub fn set(_: bool) -> Result<(), String> { Err("AUTOSTART_UNAVAILABLE".into()) } }

fn status_json(rt: &crate::runtime::Runtime) -> Value {
    let cfg = read(rt.dir());
    json!({ "kiosk": kiosk_on(), "autostart": autostart::get(), "lastVersion": cfg["lastVersion"], "kioskBy": cfg["kioskBy"] })
}

fn supervisor(rt: &crate::runtime::Runtime, intent: &str) -> Result<(), String> {
    match rt.authorize("device.recover", intent, now())? { (true, _) => Ok(()), (false, why) => Err(format!("NOT_AUTHORIZED:{why}")) }
}

#[tauri::command]
pub fn shell_status(window: WebviewWindow, rt: Rt) -> Result<Value, String> { guard(&window)?; Ok(status_json(&*lock(&rt)?)) }

/// Kiosk on/off. Both directions need a signed-in supervisor (device.recover); a cashier cannot leave or enter it.
#[tauri::command]
pub fn shell_set_kiosk(window: WebviewWindow, rt: Rt, enabled: bool) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    supervisor(&*r, "shell.kiosk")?;
    let mut cfg = read(r.dir());
    cfg["kiosk"] = json!(enabled);
    cfg["kioskBy"] = json!(r.session.as_ref().map(|s| s.user_id.clone()));
    write(r.dir(), &cfg)?;
    KIOSK.store(enabled, Ordering::Relaxed);
    fullscreen(&window, enabled)?;
    Ok(status_json(&*r))
}

/// Start with Windows (current user only, reversible; no service, no machine-wide change).
#[tauri::command]
pub fn shell_set_autostart(window: WebviewWindow, rt: Rt, enabled: bool) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    supervisor(&*r, "shell.autostart")?;
    autostart::set(enabled)?;
    Ok(status_json(&*r))
}

/// Update contract: the runtime records the version it ran last; a newer build reports `upgraded` once and a build older
/// than the data refuses to open it (the migrations are forward-only, see the upgrade runbook). The data directory is never touched.
#[tauri::command]
pub fn shell_update_check(window: WebviewWindow, app: tauri::AppHandle, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let mut cfg = read(r.dir());
    let now_v = app.package_info().version.to_string();
    let schema = crate::store::migrations::MIGRATIONS.last().map(|m| m.version).unwrap_or(0);
    let prev = cfg["lastVersion"].as_str().map(String::from);
    let prev_schema = cfg["lastSchema"].as_i64().unwrap_or(0);
    let downgrade = prev_schema > schema as i64;
    let upgraded = prev.as_deref().map_or(false, |p| p != now_v) && !downgrade;
    if !downgrade { cfg["lastVersion"] = json!(now_v); cfg["lastSchema"] = json!(schema); write(r.dir(), &cfg)?; }
    Ok(json!({ "version": now_v, "previous": prev, "upgraded": upgraded, "schema": schema, "dataSchema": prev_schema.max(schema as i64), "downgradeBlocked": downgrade,
        "channel": "manual-installer", "signedUpdater": !crate::update_sig::pinned_key().is_empty() }))
}

const MAX_INSTALLER: u64 = 256 * 1024 * 1024;

fn authorize_update(app: &tauri::AppHandle, r: &crate::runtime::Runtime, path: &str, manifest: &str, signature: &str) -> Result<Value, String> {
    supervisor(r, "shell.update")?;
    let meta = std::fs::metadata(path).map_err(|_| "UPDATE_INSTALLER_UNREADABLE".to_string())?;
    if !meta.is_file() || meta.len() > MAX_INSTALLER { return Err("UPDATE_INSTALLER_UNREADABLE".into()); }
    let bytes = std::fs::read(path).map_err(|_| "UPDATE_INSTALLER_UNREADABLE".to_string())?;
    let schema = crate::store::migrations::MIGRATIONS.last().map(|m| m.version).unwrap_or(0) as i64;
    crate::update_sig::authorize(manifest, signature, &crate::update_sig::pinned_key(), &bytes, &app.config().identifier, &app.package_info().version.to_string(), schema)
}

/// Manual update flow, step 1: verify a downloaded installer against its signed manifest. Nothing is executed.
#[tauri::command]
pub fn shell_update_verify(window: WebviewWindow, app: tauri::AppHandle, rt: Rt, path: String, manifest: String, signature: String) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let m = authorize_update(&app, &*r, &path, &manifest, &signature)?;
    Ok(json!({ "ok": true, "version": m["version"] }))
}

/// Step 2: verifies again (the file may have changed since step 1) and only then starts the installer. The runtime data directory is
/// never touched; pending operations survive the update (install-lab I4).
#[tauri::command]
pub fn shell_update_apply(window: WebviewWindow, app: tauri::AppHandle, rt: Rt, path: String, manifest: String, signature: String) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let m = authorize_update(&app, &*r, &path, &manifest, &signature)?;
    #[cfg(windows)] {
        let mut installer = std::process::Command::new(&path);
        // Lab builds only: the signed-update lab runs the verified installer silently (no wizard taking the focus). The product
        // always shows the installer to the supervisor; this branch is compiled out of it.
        if crate::net::LAB_OVERRIDES && std::env::var("RUNLY_LR_UPDATE_SILENT").as_deref() == Ok("1") { installer.arg("/S"); }
        installer.spawn().map_err(|_| "UPDATE_LAUNCH_FAILED".to_string())?;
        // rc.4 A-2 handoff: the register leaves so the installer finds the executable released (its hook waits for that)
        // instead of having to shut a running register down. The pause only lets this answer reach the screen.
        let h = app.clone();
        std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(400)); exit_guard(&h); h.exit(0) });
    }
    #[cfg(not(windows))] { return Err("UPDATE_UNSUPPORTED_PLATFORM".into()); }
    #[allow(unreachable_code)] Ok(json!({ "ok": true, "version": m["version"], "launched": true }))
}
