//! The only HTTP client constructor. Product builds: HTTPS only, the platform's public web PKI roots, normal
//! certificate and hostname verification. Nothing here can disable verification.
//!
//! `--features lab` (laboratory builds, never distributed; scripts/build-pos.mjs refuses to package them as product)
//! may ADD one laboratory CA root from `RUNLY_LR_LAB_CA_PEM`. Verification stays on: a certificate that does not
//! chain to a trusted root, or names another host, is still refused.

pub fn client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(timeout_secs)).https_only(!cfg!(debug_assertions));
    lab_roots(builder)?.build().map_err(|e| e.to_string())
}

#[cfg(feature = "lab")]
fn lab_roots(builder: reqwest::ClientBuilder) -> Result<reqwest::ClientBuilder, String> {
    match std::env::var("RUNLY_LR_LAB_CA_PEM").ok().filter(|p| !p.is_empty()) {
        None => Ok(builder),
        Some(path) => {
            let pem = std::fs::read(&path).map_err(|_| "LAB_CA_UNREADABLE")?;
            Ok(builder.add_root_certificate(reqwest::Certificate::from_pem(&pem).map_err(|_| "LAB_CA_INVALID")?))
        }
    }
}
#[cfg(not(feature = "lab"))]
fn lab_roots(builder: reqwest::ClientBuilder) -> Result<reqwest::ClientBuilder, String> { Ok(builder) }

/// Stable reason for a failed request: a refused certificate must not read as "no network".
pub fn reason(err: &reqwest::Error) -> &'static str {
    let mut src: Option<&dyn std::error::Error> = Some(err);
    while let Some(e) = src {
        let text = e.to_string().to_ascii_lowercase();
        if text.contains("certificate") || text.contains("unknownissuer") || text.contains("notvalidforname") || text.contains("invalid peer") {
            return "TLS_CERTIFICATE_REJECTED";
        }
        src = e.source();
    }
    if err.is_timeout() { "TIMEOUT" } else { "UNREACHABLE" }
}

/// Builds that may read laboratory overrides (data directory, lab CA). Product release builds: false.
pub const LAB_OVERRIDES: bool = cfg!(debug_assertions) || cfg!(feature = "lab");
pub const BUILD_KIND: &str = if cfg!(debug_assertions) { "debug" } else if cfg!(feature = "lab") { "release-lab" } else { "release" };

/// Reason of an HTTP error answer: the server's stable `code` when it sent one (e.g. SCHEMA_INCOMPATIBLE), else HTTP_<n>.
pub async fn answer_reason(res: reqwest::Response) -> String {
    let status = res.status().as_u16();
    res.json::<serde_json::Value>().await.ok().and_then(|v| v["code"].as_str().map(String::from)).unwrap_or_else(|| format!("HTTP_{status}"))
}
