//! Notice of a newer version, on Windows and Android. runly.mx publishes which version is current; this only compares and tells.
//! Nothing is downloaded or installed here, nothing about the register is sent, and a failed check is silent: the register never
//! depends on it. The page that opens is fixed in this file, never taken from the answer.
use crate::commands::guard;
use serde_json::{json, Value};
use tauri::WebviewWindow;

const FEED: &str = "https://runly.mx/runly-pos/version.json";
const PLATFORM: &str = if cfg!(target_os = "android") { "android" } else { "windows" };
const PAGE: &str = if cfg!(target_os = "android") { "https://runly.mx/runly-pos/descargar/#android" } else { "https://runly.mx/runly-pos/descargar/" };
const MAX_FEED: usize = 4096;

fn feed() -> String {
    // Labs: from the environment, or fixed at build time on Android, where an app gets no environment.
    if crate::net::LAB_OVERRIDES { if let Some(u) = std::env::var("RUNLY_LR_UPDATE_FEED").ok().or(option_env!("RUNLY_LR_UPDATE_FEED").map(String::from)) { return u; } }
    FEED.into()
}

/// The published version of this platform, only when it is newer than the running one.
fn newer(body: &[u8], platform: &str, current: &str) -> Option<String> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let v = v[platform].as_str()?;
    let plain = v.len() <= 32 && v.starts_with(|c: char| c.is_ascii_digit()) && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    (plain && crate::update_sig::is_newer(v, current)).then(|| v.to_string())
}

#[tauri::command]
pub async fn shell_update_latest(window: WebviewWindow, app: tauri::AppHandle) -> Result<Value, String> {
    guard(&window)?;
    let current = app.package_info().version.to_string();
    let mut res = crate::net::client(10)?.get(feed()).send().await.and_then(|r| r.error_for_status()).map_err(|e| crate::net::reason(&e).to_string())?;
    let mut body = vec![];
    while let Some(c) = res.chunk().await.map_err(|e| crate::net::reason(&e).to_string())? {
        body.extend_from_slice(&c);
        if body.len() > MAX_FEED { return Err("UPDATE_FEED_INVALID".into()); }
    }
    Ok(json!({ "current": current, "latest": newer(&body, PLATFORM, &current) }))
}

/// Opens the download page in the browser of the system. Not while the kiosk lock is on: it would take the person out of it.
#[tauri::command]
pub fn shell_update_open(window: WebviewWindow) -> Result<(), String> {
    guard(&window)?;
    if crate::shell_cmd::kiosk_on() { return Err("UPDATE_KIOSK_ON".into()); }
    open_page().map_err(|_| "UPDATE_OPEN_FAILED".into())
}

#[cfg(windows)]
fn open_page() -> Result<(), String> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (verb, page) = (w("open"), w(PAGE));
    let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), page.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
    if r as isize > 32 { Ok(()) } else { Err("OPEN".into()) }
}

#[cfg(target_os = "android")]
fn open_page() -> Result<(), String> {
    use jni::objects::{JObject, JValue};
    fn x<E>(_: E) -> String { "OPEN".into() }
    const NEW_TASK: i32 = 0x1000_0000;
    crate::vault_android::with_env(|e| {
        let app = e.call_static_method("android/app/ActivityThread", "currentApplication", "()Landroid/app/Application;", &[]).map_err(x)?.l().map_err(x)?;
        let page: JObject = e.new_string(PAGE).map_err(x)?.into();
        let uri = e.call_static_method("android/net/Uri", "parse", "(Ljava/lang/String;)Landroid/net/Uri;", &[JValue::Object(&page)]).map_err(x)?.l().map_err(x)?;
        let view: JObject = e.new_string("android.intent.action.VIEW").map_err(x)?.into();
        let intent = e.new_object("android/content/Intent", "(Ljava/lang/String;Landroid/net/Uri;)V", &[JValue::Object(&view), JValue::Object(&uri)]).map_err(x)?;
        e.call_method(&intent, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(NEW_TASK)]).map_err(x)?;
        e.call_method(&app, "startActivity", "(Landroid/content/Intent;)V", &[JValue::Object(&intent)]).map_err(x)?;
        Ok(())
    })
}
#[cfg(not(any(windows, target_os = "android")))]
fn open_page() -> Result<(), String> { Err("OPEN".into()) }

#[cfg(test)]
mod tests {
    use super::newer;
    #[test]
    fn tells_only_about_a_newer_version_of_this_platform() {
        let feed = br#"{"windows":"0.11.0-rc.24","android":"0.11.0-rc.23"}"#;
        assert_eq!(newer(feed, "windows", "0.11.0-rc.23").as_deref(), Some("0.11.0-rc.24"));
        assert_eq!(newer(feed, "windows", "0.11.0-rc.9").as_deref(), Some("0.11.0-rc.24"));
        assert_eq!(newer(feed, "android", "0.11.0-rc.23"), None);
        assert_eq!(newer(feed, "windows", "0.11.0"), None);
        for bad in [&b"<html>"[..], b"{}", br#"{"windows":9}"#, br#"{"windows":"99 <b>"}"#, br#"{"windows":"vNext"}"#] { assert_eq!(newer(bad, "windows", "0.11.0-rc.1"), None); }
    }
}
