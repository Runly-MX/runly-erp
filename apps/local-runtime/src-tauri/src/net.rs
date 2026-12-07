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

/// F03-A: client for a Runly Edge. The ONLY trust anchor is the Edge CA whose SHA-256 fingerprint (hex) was pinned
/// at provisioning: public roots are not used, and the presented chain must still verify to that CA with the
/// normal web PKI rules (validity, signatures, host name). `None` = ordinary instance client.
pub fn client_pinned(timeout_secs: u64, pin: Option<&str>) -> Result<reqwest::Client, String> {
    let Some(pin) = pin else { return client(timeout_secs) };
    let pin = normalize_fingerprint(pin).ok_or("EDGE_FINGERPRINT_INVALID")?;
    #[allow(deprecated)] // the ring provider is the one reqwest 0.12 is built with; post-quantum KX is not needed for a LAN pin
    let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
    let tls = rustls::ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous() // rustls' name for "custom verifier"; PinnedCa delegates to the standard WebPKI verifier
        .with_custom_certificate_verifier(std::sync::Arc::new(PinnedCa { pin, provider }))
        .with_no_client_auth();
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(timeout_secs)).https_only(true).use_preconfigured_tls(tls).build().map_err(|e| e.to_string())
}

/// "AB12-CD34-..." / "ab:12:..." / plain hex -> 32 bytes.
pub fn normalize_fingerprint(text: &str) -> Option<[u8; 32]> {
    let hex: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 64 || text.chars().any(|c| !(c.is_ascii_hexdigit() || c == '-' || c == ':' || c == ' ')) { return None }
    let mut out = [0u8; 32];
    for (i, b) in out.iter_mut().enumerate() { *b = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()? }
    Some(out)
}
pub fn fingerprint_hex(bytes: &[u8; 32]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }

#[derive(Debug)]
struct PinnedCa {
    pin: [u8; 32],
    provider: std::sync::Arc<rustls::crypto::CryptoProvider>,
}
impl rustls::client::danger::ServerCertVerifier for PinnedCa {
    fn verify_server_cert(&self, end_entity: &rustls::pki_types::CertificateDer<'_>, intermediates: &[rustls::pki_types::CertificateDer<'_>], server_name: &rustls::pki_types::ServerName<'_>, ocsp: &[u8], now: rustls::pki_types::UnixTime) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        let ca = intermediates.iter().find(|c| ring::digest::digest(&ring::digest::SHA256, c.as_ref()).as_ref() == self.pin)
            .ok_or(rustls::Error::InvalidCertificate(rustls::CertificateError::UnknownIssuer))?;
        let mut roots = rustls::RootCertStore::empty();
        roots.add(ca.clone().into_owned()).map_err(|_| rustls::Error::InvalidCertificate(rustls::CertificateError::BadEncoding))?;
        rustls::client::WebPkiServerVerifier::builder_with_provider(std::sync::Arc::new(roots), self.provider.clone())
            .build().map_err(|e| rustls::Error::General(e.to_string()))?
            .verify_server_cert(end_entity, intermediates, server_name, ocsp, now)
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &rustls::pki_types::CertificateDer<'_>, dss: &rustls::DigitallySignedStruct) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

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

#[cfg(test)]
mod tests {
    #[test]
    fn fingerprints_accept_display_forms_and_refuse_anything_else() {
        let hex = "ab".repeat(32);
        let dashed = hex.to_uppercase().as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("-");
        assert_eq!(super::normalize_fingerprint(&hex), Some([0xab; 32]));
        assert_eq!(super::normalize_fingerprint(&dashed), Some([0xab; 32]));
        assert_eq!(super::fingerprint_hex(&[0xab; 32]), hex);
        for bad in ["", &hex[..62], &format!("{hex}00"), &format!("{}zz", &hex[..62]), &format!("https://{hex}")] {
            assert_eq!(super::normalize_fingerprint(bad), None, "{bad}");
        }
    }
}
