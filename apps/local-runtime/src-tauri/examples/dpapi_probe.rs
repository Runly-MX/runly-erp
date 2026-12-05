//! Diagnostic for the cross-account DPAPI test (scripts/dpapi-cross-account.ps1).
//!   dpapi_probe seal <file> <name>   seals a fixed probe payload with the runtime's purpose for `name`
//!   dpapi_probe open <file> <name>   prints OPEN_OK or OPEN_FAILED; never prints the payload
use runly_local_runtime_lib::vault;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (mode, file, name) = (a.get(1).expect("mode"), a.get(2).expect("file"), a.get(3).expect("name"));
    let purpose = format!("runly.local-runtime/runly.prototype/{name}/v1");
    match mode.as_str() {
        "seal" => std::fs::write(file, vault::seal(&purpose, b"probe").expect("seal")).expect("write"),
        _ => match vault::open(&purpose, &std::fs::read(file).expect("read")) {
            Ok(p) => println!("OPEN_OK {}", p.len()),
            Err(e) => println!("OPEN_FAILED {e}"),
        },
    }
}
