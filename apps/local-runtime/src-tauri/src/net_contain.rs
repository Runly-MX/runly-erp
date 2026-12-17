//! B3-19 / S8: network containment of the WebView2 process tree. The page of the POS never needs the internet (it is served by the
//! app's own protocol; every instance/Edge call is made by this runtime), but the WebView2 browser process makes background calls of
//! its own (experimentation, telemetry, updates) that Chromium switches alone did not stop. Two layers, both per-process:
//!   1. browser arguments (tauri.pos.conf.json): no name resolution but loopback, a dead local proxy, background services off;
//!   2. this module: while WebView2 is being spawned, the process environment carries a dead proxy, which the browser process and
//!      its children inherit. It is restored as soon as the main page has loaded, BEFORE any command can run, so this runtime's own
//!      HTTP client keeps its original proxy configuration. Nothing global is touched (no firewall, registry or policy).
use std::ffi::OsString;
use std::sync::Mutex;

const DEAD: &str = "http://127.0.0.1:9";
const VARS: [(&str, &str); 4] = [("HTTP_PROXY", DEAD), ("HTTPS_PROXY", DEAD), ("ALL_PROXY", DEAD), ("NO_PROXY", "localhost,127.0.0.1,::1,tauri.localhost")];
static SAVED: Mutex<Option<Vec<(&'static str, Option<OsString>)>>> = Mutex::new(None);

/// Call before the first WebView2 window exists. Windows only; other platforms have no WebView2.
pub fn arm() {
    if !cfg!(windows) { return; }
    let mut saved = SAVED.lock().unwrap();
    if saved.is_some() { return; }
    let before: Vec<_> = VARS.iter().map(|(k, _)| (*k, std::env::var_os(k))).collect();
    for (k, v) in VARS { std::env::set_var(k, v); }
    *saved = Some(before);
}

/// Call once the main page has loaded (the WebView2 browser process was spawned long before).
pub fn release() {
    let Some(before) = SAVED.lock().unwrap().take() else { return };
    for (k, v) in before { match v { Some(v) => std::env::set_var(k, v), None => std::env::remove_var(k) } }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restores_the_original_environment() {
        std::env::set_var("HTTPS_PROXY", "http://corp.example:3128"); std::env::remove_var("ALL_PROXY");
        if cfg!(windows) {
            arm();
            assert_eq!(std::env::var("HTTPS_PROXY").unwrap(), DEAD);
            release();
        }
        assert_eq!(std::env::var("HTTPS_PROXY").unwrap(), "http://corp.example:3128");
        assert!(std::env::var_os("ALL_PROXY").is_none());
    }
}
