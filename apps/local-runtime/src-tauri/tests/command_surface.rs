//! F04-E CP0: the native command surface cannot drift. Every `#[tauri::command]` in src is registered in lib.rs, declared
//! in build.rs (ACL manifest) and allowed in permissions/local-identity.toml, and nothing else is. A command added in a new
//! file, or left behind after a split, fails here instead of being exposed (or silently unreachable).
use std::collections::BTreeSet;

fn read(p: &str) -> String { std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/").to_string() + p).unwrap() }

fn quoted(block: &str) -> BTreeSet<String> {
    block.split('"').skip(1).step_by(2).map(String::from).collect()
}

fn between<'a>(s: &'a str, a: &str, b: &str) -> &'a str {
    let i = s.find(a).unwrap_or_else(|| panic!("missing {a}")) + a.len();
    &s[i..i + s[i..].find(b).unwrap()]
}

#[test]
fn command_lists_agree() {
    let mut declared = BTreeSet::new();
    for e in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/src")).unwrap().flatten() {
        let src = std::fs::read_to_string(e.path()).unwrap_or_default();
        for part in src.split("#[tauri::command]").skip(1) {
            let sig = part.trim_start();
            let name = sig.split("fn ").nth(1).unwrap().split(['(', '<']).next().unwrap().trim();
            assert!(sig.starts_with("pub "), "{name} must be pub");
            declared.insert(name.to_string());
        }
    }
    let lib = read("src/lib.rs");
    let handler: BTreeSet<String> = between(&lib, "generate_handler![", "]")
        .split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).map(|s| s.rsplit("::").next().unwrap().to_string()).collect();
    let manifest = quoted(between(&read("build.rs"), ".commands(&[", "]"));
    let allowed = quoted(between(&read("permissions/local-identity.toml"), "commands.allow = [", "]"));
    assert_eq!(declared, handler, "every #[tauri::command] is registered in lib.rs and nothing else");
    assert_eq!(handler, manifest, "build.rs app manifest equals the invoke handler");
    assert_eq!(handler, allowed, "local-identity.toml allows exactly the registered commands");
    assert_eq!(handler.len(), 47, "a new native command is a reviewed decision: update this count with it"); // 40: shell_prefs (D1 display preferences, validated list, no commercial meaning); 41: tender_online (credit, points and transfers decided only by the central instance, closed action set); 42: quote_online (quotes kept and priced only by the central, closed action set, online only); 43: identity_enroll (an administrator of the company replaces a PIN against the stored instance, nothing of theirs is kept); 45: identity_people (an administrator adds or takes out a cashier, decided and signed by the instance); 47: shell_update_latest and shell_update_open (tell that a newer version exists and open the fixed download page; nothing is downloaded, installed or sent)
}

#[test]
fn only_the_main_window_has_a_capability() {
    let cap = read("capabilities/local.json");
    assert!(cap.contains(r#""windows": ["main"]"#), "the customer display and any other window get no capability");
    assert!(cap.contains(r#""permissions": ["allow-local-identity"]"#));
}
