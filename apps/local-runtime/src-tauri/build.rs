use std::path::{Path, PathBuf};

/// F04-E: functional identity of this build, embedded in the executable so a lab preflight
/// (scripts/lab-preflight.mjs) can refuse a binary older than the code or schema without launching it.
/// The same inputs and the same FNV-1a 64 are computed in JS: Rust sources and migrations, the packaged UI,
/// manifests, capabilities and permissions. Documentation never changes it.
const INPUTS: &[&str] = &["src", "../ui", "Cargo.toml", "Cargo.lock", "build.rs", "capabilities", "permissions/local-identity.toml", "tauri.conf.json", "tauri.pos.conf.json"];

fn files(p: &Path, out: &mut Vec<PathBuf>) {
    if p.is_dir() {
        for e in std::fs::read_dir(p).into_iter().flatten().flatten() { files(&e.path(), out) }
    } else if p.is_file() {
        out.push(p.to_path_buf())
    }
}

fn build_mark() -> String {
    let mut list = vec![];
    for i in INPUTS { files(Path::new(i), &mut list) }
    let mut rel: Vec<(String, PathBuf)> = list.into_iter().map(|p| (p.to_string_lossy().replace('\\', "/"), p)).collect();
    rel.sort_by(|a, b| a.0.cmp(&b.0));
    let mut h: u64 = 0xcbf29ce484222325;
    let mut eat = |b: &[u8]| for x in b { h ^= u64::from(*x); h = h.wrapping_mul(0x100000001b3) };
    for (name, p) in &rel {
        eat(name.as_bytes());
        eat(&[0]);
        eat(&std::fs::read(p).unwrap_or_default());
        eat(&[0]);
    }
    let schema = std::fs::read_dir("src/store/sql").into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().to_string_lossy().split('_').next().and_then(|n| n.parse::<u32>().ok())).max().unwrap_or(0);
    let app = std::env::var("RUNLY_LR_APP_ID").unwrap_or_else(|_| "runly.prototype".into());
    let kind = if std::env::var("PROFILE").as_deref() == Ok("debug") { "debug" } else if std::env::var("CARGO_FEATURE_LAB").is_ok() { "release-lab" } else { "release" };
    format!("RUNLY-LR-BUILD{{id={h:016x};schema={schema};app={app};kind={kind};files={}}}", rel.len())
}

fn main() {
    for i in INPUTS { println!("cargo:rerun-if-changed={i}") }
    println!("cargo:rerun-if-env-changed=RUNLY_LR_APP_ID");
    println!("cargo:rustc-env=RUNLY_LR_BUILD_MARK={}", build_mark());
    // Only these scoped commands exist; there is no SQL, shell, filesystem or secret command. Kept equal to the
    // invoke handler in lib.rs and to permissions/local-identity.toml (tests/command_surface.rs).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "identity_status",
        "app_info",
        "identity_provision",
        "edge_probe",
        "identity_provision_options",
        "identity_login",
        "identity_logout",
        "shell_status",
        "shell_prefs",
        "tender_online",
        "quote_online",
        "shell_set_kiosk",
        "shell_set_autostart",
        "shell_update_check",
        "shell_update_latest",
        "shell_update_open",
        "shell_update_verify",
        "shell_update_apply",
        "identity_authorize",
        "identity_renew",
        "identity_enroll", "identity_people", "register_reset",
        "local_catalog_search",
        "catalog_images",
        "local_sim_create",
        "local_history",
        "pos_cart",
        "pos_till",
        "pos_doc",
        "pos_print",
        "local_pending",
        "sync_run",
        "sync_status",
        "storage_backup",
        "storage_restore",
        "storage_verify",
        "identity_recover_export",
        "commerce_recovery",
        "commerce_status",
        "edge_sale_commit",
        "edge_read",
        "edge_refund",
        "edge_contingency_prepare",
        "edge_contingency_status",
        "edge_contingency_activate",
        "edge_contingency_return",
    ])))
    .expect("Tauri build configuration failed");
}
