//! F04-D: commercial scales. ONE documented protocol, Mettler Toledo MT-SICS level 0 (S = stable weight, SI = weight now,
//! TA = tare value, T = tare), over a serial line (RS-232 or a USB virtual COM port). Only these four fixed commands are ever
//! written: no caller supplies bytes, no other port setting is reachable. Weights are exact decimals (micro-units in i64),
//! never floats. What the scale reported (net, tare, stable/dynamic) is kept apart from what Runly computes (gross).
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub const WEIGHT_EVENT_VERSION: &str = "runly.weight-event/v1";
pub const PROTOCOLS: [&str; 1] = ["MT_SICS"];
pub const UNITS: [&str; 4] = ["kg", "g", "lb", "oz"];
pub const BAUDS: [i64; 8] = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
pub const READING_TTL_MS: i64 = 3000;
const MAX_LINE: usize = 64;

/// The only commands that exist. Anything else cannot be expressed.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Cmd { Stable, Immediate, TareQuery, Tare }
impl Cmd {
    fn wire(self) -> &'static str { match self { Cmd::Stable => "S", Cmd::Immediate => "SI", Cmd::TareQuery => "TA", Cmd::Tare => "T" } }
}

/// Exact decimal: value x 10^6.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Dec(pub i64);
impl Dec {
    pub fn parse(s: &str) -> Option<Dec> {
        let (neg, body) = match s.strip_prefix('-') { Some(b) => (true, b), None => (false, s.strip_prefix('+').unwrap_or(s)) };
        let (w, f) = body.split_once('.').unwrap_or((body, ""));
        if w.is_empty() || w.len() > 9 || f.len() > 6 || !w.bytes().all(|b| b.is_ascii_digit()) || !f.bytes().all(|b| b.is_ascii_digit()) || (body.contains('.') && f.is_empty()) { return None; }
        let v: i64 = format!("{w}{f:0<6}").parse().ok()?;
        Some(Dec(if neg { -v } else { v }))
    }
    pub fn text(self) -> String {
        let (sign, a) = (if self.0 < 0 { "-" } else { "" }, self.0.unsigned_abs());
        let frac = format!("{:06}", a % 1_000_000);
        let frac = frac.trim_end_matches('0');
        if frac.is_empty() { format!("{sign}{}", a / 1_000_000) } else { format!("{sign}{}.{frac}", a / 1_000_000) }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Frame { Weight { stable: bool, value: Dec, unit: String }, Tare { value: Dec, unit: String }, Busy, Overload, Underload }

/// Parses one MT-SICS reply line for the command that was sent. A reply to another command, an unknown unit, a malformed
/// number or a non-printable byte is an error, never a weight.
pub fn parse(cmd: Cmd, line: &str) -> Result<Frame, String> {
    if line.len() > MAX_LINE || !line.bytes().all(|b| (0x20..0x7f).contains(&b)) { return Err("SCALE_MALFORMED".into()); }
    let t: Vec<&str> = line.split_whitespace().collect();
    let unit = |u: &str| UNITS.contains(&u).then(|| u.to_string()).ok_or_else(|| "SCALE_UNIT_UNKNOWN".to_string());
    let num = |v: &str| Dec::parse(v).ok_or_else(|| "SCALE_MALFORMED".to_string());
    match (cmd, t.as_slice()) {
        (_, ["ES"]) => Err("SCALE_ERR_SYNTAX".into()),
        (_, ["ET"]) => Err("SCALE_ERR_TRANSMISSION".into()),
        (_, ["EL"]) => Err("SCALE_ERR_LOGICAL".into()),
        (Cmd::Stable | Cmd::Immediate, ["S", "S", v, u]) => Ok(Frame::Weight { stable: true, value: num(v)?, unit: unit(u)? }),
        (Cmd::Immediate, ["S", "D", v, u]) => Ok(Frame::Weight { stable: false, value: num(v)?, unit: unit(u)? }),
        (Cmd::Stable | Cmd::Immediate, ["S", "I"]) | (Cmd::TareQuery, ["TA", "I"]) | (Cmd::Tare, ["T", "I"]) => Ok(Frame::Busy),
        (Cmd::Stable | Cmd::Immediate, ["S", "+"]) | (Cmd::Tare, ["T", "+"]) => Ok(Frame::Overload),
        (Cmd::Stable | Cmd::Immediate, ["S", "-"]) | (Cmd::Tare, ["T", "-"]) => Ok(Frame::Underload),
        (Cmd::TareQuery, ["TA", "A", v, u]) | (Cmd::Tare, ["T", "S", v, u]) => Ok(Frame::Tare { value: num(v)?, unit: unit(u)? }),
        _ => Err("SCALE_MALFORMED".into()),
    }
}

/// Serial settings of one scale, validated against the selected protocol.
#[derive(Debug, Clone, PartialEq)]
pub struct Serial { pub port: String, pub baud: u32, pub data_bits: u8, pub parity: char, pub stop_bits: u8, pub timeout_ms: u64 }

pub fn check_options(o: &Value) -> Result<Value, String> {
    let protocol = o["protocol"].as_str().filter(|p| PROTOCOLS.contains(p)).ok_or("INVALID_ARG:protocol")?;
    let baud = o["baud"].as_i64().unwrap_or(9600);
    if !BAUDS.contains(&baud) { return Err("INVALID_ARG:baud".into()); }
    let data_bits = o["dataBits"].as_i64().unwrap_or(8);
    if ![7, 8].contains(&data_bits) { return Err("INVALID_ARG:dataBits".into()); }
    let parity = o["parity"].as_str().unwrap_or("N");
    if !["N", "E", "O"].contains(&parity) { return Err("INVALID_ARG:parity".into()); }
    let stop_bits = o["stopBits"].as_i64().unwrap_or(1);
    if ![1, 2].contains(&stop_bits) { return Err("INVALID_ARG:stopBits".into()); }
    let timeout = o["timeoutMs"].as_i64().unwrap_or(1000);
    if !(200..=5000).contains(&timeout) { return Err("INVALID_ARG:timeoutMs".into()); }
    let unit = o["unit"].as_str().filter(|u| UNITS.contains(u)).ok_or("INVALID_ARG:unit")?;
    Ok(json!({ "protocol": protocol, "baud": baud, "dataBits": data_bits, "parity": parity, "stopBits": stop_bits, "timeoutMs": timeout, "unit": unit, "readTare": o["readTare"].as_bool().unwrap_or(true) }))
}

pub fn serial_of(port: &str, o: &Value) -> Serial {
    Serial { port: port.into(), baud: o["baud"].as_u64().unwrap_or(9600) as u32, data_bits: o["dataBits"].as_u64().unwrap_or(8) as u8, parity: o["parity"].as_str().and_then(|p| p.chars().next()).unwrap_or('N'), stop_bits: o["stopBits"].as_u64().unwrap_or(1) as u8, timeout_ms: o["timeoutMs"].as_u64().unwrap_or(1000) }
}

/// Lab only: simulated scale ports LABSCALE1/2 talk to a controlled MT-SICS simulator over loopback TCP (RUNLY_LR_SCALE_SIM).
fn sim_addr() -> Option<String> { if !crate::net::LAB_OVERRIDES { return None; } std::env::var("RUNLY_LR_SCALE_SIM").ok().filter(|v| v.starts_with("127.0.0.1:")) }
pub fn is_simulated(port: &str) -> bool { port.starts_with("LABSCALE") }

/// Ports a scale may use: the serial ports Windows lists (plus the lab simulator ports in lab builds).
pub fn ports() -> Vec<Value> {
    let mut out: Vec<Value> = crate::transport::com_ports().iter().filter(|p| !p.simulated).map(|p| json!({ "name": p.name, "bluetooth": p.bluetooth, "simulated": false })).collect();
    if sim_addr().is_some() { for n in ["LABSCALE1", "LABSCALE2"] { out.push(json!({ "name": n, "bluetooth": false, "simulated": true })); } }
    out
}
pub fn port_allowed(port: &str) -> bool { ports().iter().any(|p| p["name"] == port) }

/// Reads bytes until CR LF. Fragmented replies are reassembled; a reply without terminator is SCALE_PARTIAL, silence is
/// SCALE_TIMEOUT, a closed link SCALE_DISCONNECTED.
fn read_line(src: &mut dyn FnMut(&mut [u8]) -> Result<usize, String>, deadline: std::time::Instant) -> Result<String, String> {
    let mut acc: Vec<u8> = vec![];
    let mut buf = [0u8; 64];
    loop {
        if let Some(i) = acc.iter().position(|b| *b == b'\n') { return String::from_utf8(acc[..i].to_vec()).map(|s| s.trim_end_matches('\r').to_string()).map_err(|_| "SCALE_MALFORMED".to_string()); }
        if acc.len() > MAX_LINE * 2 { return Err("SCALE_MALFORMED".into()); }
        if std::time::Instant::now() >= deadline { return Err(if acc.is_empty() { "SCALE_TIMEOUT" } else { "SCALE_PARTIAL" }.into()); }
        match src(&mut buf)? { 0 => {} n => acc.extend_from_slice(&buf[..n]) }
    }
}

/// One command, one reply line. Opens the port for this exchange only and closes it afterwards.
pub fn exchange(s: &Serial, cmd: Cmd) -> Result<String, String> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(s.timeout_ms);
    if is_simulated(&s.port) {
        let addr = sim_addr().ok_or("SCALE_PORT_NOT_AVAILABLE")?;
        let mut tcp = std::net::TcpStream::connect_timeout(&addr.parse().map_err(|_| "SCALE_PORT_NOT_AVAILABLE")?, std::time::Duration::from_millis(s.timeout_ms)).map_err(|_| "SCALE_OPEN_FAILED")?;
        tcp.write_all(format!("{}|{}\r\n", s.port, cmd.wire()).as_bytes()).map_err(|_| "SCALE_DISCONNECTED")?;
        tcp.set_read_timeout(Some(std::time::Duration::from_millis(40))).ok();
        let mut src = |b: &mut [u8]| match tcp.read(b) { Ok(0) => Err("SCALE_DISCONNECTED".to_string()), Ok(n) => Ok(n), Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => Ok(0), Err(_) => Err("SCALE_DISCONNECTED".to_string()) };
        return read_line(&mut src, deadline);
    }
    win::exchange(s, cmd.wire(), deadline)
}

#[cfg(not(windows))]
mod win { pub fn exchange(_s: &super::Serial, _c: &str, _d: std::time::Instant) -> Result<String, String> { Err("UNSUPPORTED_PLATFORM".into()) } }

#[cfg(windows)]
mod win {
    use windows_sys::Win32::Devices::Communication::{GetCommState, PurgeComm, SetCommState, SetCommTimeouts, COMMTIMEOUTS, DCB, PURGE_RXCLEAR};
    use windows_sys::Win32::Foundation::{CloseHandle, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, ReadFile, WriteFile, OPEN_EXISTING};
    struct H(windows_sys::Win32::Foundation::HANDLE);
    impl Drop for H { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
    pub fn exchange(s: &super::Serial, cmd: &str, deadline: std::time::Instant) -> Result<String, String> {
        let path: Vec<u16> = format!("\\\\.\\{}", s.port).encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: Win32 serial calls on a handle owned by `H` (closed on every path); buffers outlive each call.
        unsafe {
            let h = CreateFileW(path.as_ptr(), GENERIC_READ | GENERIC_WRITE, 0, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut());
            if h == INVALID_HANDLE_VALUE { return Err("SCALE_OPEN_FAILED".into()); }
            let h = H(h);
            let mut dcb: DCB = std::mem::zeroed();
            dcb.DCBlength = std::mem::size_of::<DCB>() as u32;
            if GetCommState(h.0, &mut dcb) == 0 { return Err("SCALE_CONFIG_FAILED".into()); }
            dcb.BaudRate = s.baud; dcb.ByteSize = s.data_bits;
            dcb.Parity = match s.parity { 'E' => 2, 'O' => 1, _ => 0 };
            dcb.StopBits = if s.stop_bits == 2 { 2 } else { 0 };
            dcb._bitfield |= 1; // fBinary
            if SetCommState(h.0, &dcb) == 0 { return Err("SCALE_CONFIG_FAILED".into()); }
            // Return at once with what arrived, waiting at most 50 ms for the first byte of each read.
            let t = COMMTIMEOUTS { ReadIntervalTimeout: u32::MAX, ReadTotalTimeoutMultiplier: u32::MAX, ReadTotalTimeoutConstant: 50, WriteTotalTimeoutMultiplier: 0, WriteTotalTimeoutConstant: 500 };
            SetCommTimeouts(h.0, &t);
            PurgeComm(h.0, PURGE_RXCLEAR); // a stale line from before must not answer this command
            let out = format!("{cmd}\r\n");
            let mut w = 0u32;
            if WriteFile(h.0, out.as_ptr().cast(), out.len() as u32, &mut w, std::ptr::null_mut()) == 0 || w as usize != out.len() { return Err("SCALE_DISCONNECTED".into()); }
            let mut src = |b: &mut [u8]| { let mut n = 0u32; if ReadFile(h.0, b.as_mut_ptr().cast(), b.len() as u32, &mut n, std::ptr::null_mut()) == 0 { Err("SCALE_DISCONNECTED".to_string()) } else { Ok(n as usize) } };
            super::read_line(&mut src, deadline)
        }
    }
}

static SEQ: AtomicU64 = AtomicU64::new(0);
static LAST: Mutex<Vec<(String, Value)>> = Mutex::new(Vec::new());

fn status_of(code: &str) -> &'static str {
    match code {
        "SCALE_TIMEOUT" => "TIMEOUT", "SCALE_DISCONNECTED" | "SCALE_OPEN_FAILED" | "SCALE_PORT_NOT_AVAILABLE" | "SCALE_CONFIG_FAILED" => "DISCONNECTED",
        "SCALE_UNIT_UNKNOWN" => "UNIT_UNKNOWN", c if c.starts_with("SCALE_ERR_") => "DEVICE_ERROR", _ => "MALFORMED",
    }
}

/// Builds the structured weight event. `expected_unit` is the unit configured for the scale: another unit is reported as
/// UNIT_MISMATCH and never converted silently. Sale by weight is blocked: local commerce quantities are integers today.
pub fn event(device_id: &str, port: &str, expected_unit: &str, weight: Result<Frame, String>, tare: Option<Result<Frame, String>>, context: Option<&str>, now: i64) -> Value {
    let seq = SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let mut ev = json!({ "version": WEIGHT_EVENT_VERSION, "readingId": crate::runtime::uuid_v4().unwrap_or_default(), "deviceId": device_id, "protocol": "MT_SICS", "seq": seq, "at": now, "validUntil": now + READING_TTL_MS,
        "context": context, "simulated": is_simulated(port), "evidence": if is_simulated(port) { "SIMULATED" } else { "DEVICE_REPORTED" }, "expectedUnit": expected_unit,
        "unit": null, "net": null, "netSource": null, "tare": null, "tareSource": null, "gross": null, "grossSource": null, "stability": "UNKNOWN", "stabilitySource": "NONE",
        "status": "", "error": null, "usable": false, "saleable": false, "saleBlockedReason": "OPERATOR_CONFIRMATION_REQUIRED" });
    match weight {
        Ok(Frame::Weight { stable, value, unit }) => {
            ev["unit"] = json!(unit); ev["net"] = json!(value.text()); ev["netSource"] = json!("SCALE");
            ev["stability"] = json!(if stable { "STABLE" } else { "UNSTABLE" }); ev["stabilitySource"] = json!("HARDWARE");
            let status = if unit != expected_unit { "UNIT_MISMATCH" } else if value.0 == 0 { "ZERO" } else if value.0 < 0 { "NEGATIVE" } else { "OK" };
            ev["status"] = json!(status);
            ev["usable"] = json!(status == "OK" && stable);
            if let Some(Ok(Frame::Tare { value: tv, unit: tu })) = tare {
                ev["tare"] = json!(tv.text()); ev["tareSource"] = json!("SCALE");
                // Gross is Runly's arithmetic on two values the scale reported, in the same unit only.
                if tu == unit { if let Some(g) = value.0.checked_add(tv.0) { ev["gross"] = json!(Dec(g).text()); ev["grossSource"] = json!("RUNLY"); } }
            }
        }
        Ok(Frame::Busy) => ev["status"] = json!("BUSY"),
        Ok(Frame::Overload) => ev["status"] = json!("OVERLOAD"),
        Ok(Frame::Underload) => ev["status"] = json!("UNDERLOAD"),
        Ok(Frame::Tare { .. }) => { ev["status"] = json!("MALFORMED"); ev["error"] = json!("SCALE_MALFORMED"); }
        Err(code) => { ev["status"] = json!(status_of(&code)); ev["error"] = json!(code); }
    }
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    last.retain(|(d, _)| d != device_id);
    last.push((device_id.to_string(), ev.clone()));
    ev
}

static APPLIED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// A weight cleared to become the quantity of a sale line.
#[derive(Debug)]
pub struct SaleWeight { pub net: String, pub unit: String, pub seq: u64, pub simulated: bool }

/// F05-C0: may reading `reading_id` of scale `device_id` be applied to a sale line NOW? Only the scale's own last reading, valid, stable,
/// not expired, not applied before, with at most three decimals (never rounded). A disconnection, a timeout or a zero is never a weight.
/// The caller still needs the operator's confirmation, the item's unit rule and the quota; this never touches a cart or a charge.
pub fn check_for_sale(device_id: &str, reading_id: &str, now: i64) -> Result<SaleWeight, String> {
    let ev = last(device_id, now).ok_or("WEIGHT_NOT_CURRENT")?;
    if ev["readingId"].as_str() != Some(reading_id) { return Err("WEIGHT_NOT_CURRENT".into()); }
    if ev["stale"] == json!(true) { return Err("WEIGHT_STALE".into()); }
    match ev["status"].as_str() { Some("OK") => {} Some(s) => return Err(format!("WEIGHT_{s}")), None => return Err("WEIGHT_MALFORMED".into()) }
    if ev["stability"] != json!("STABLE") { return Err("WEIGHT_UNSTABLE".into()); }
    if APPLIED.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|r| r == reading_id) { return Err("WEIGHT_ALREADY_APPLIED".into()); }
    let text = ev["net"].as_str().ok_or("WEIGHT_MALFORMED")?;
    // The scale reports up to six decimals; the sale keeps three. Only trailing zeros may go: anything else would be rounding.
    let net = match text.split_once('.') { Some((w, f)) if f.len() > 3 => { if f[3..].bytes().all(|b| b == b'0') { format!("{w}.{}", &f[..3]) } else { return Err("WEIGHT_PRECISION".into()); } } _ => text.to_string() };
    crate::quantity::parse_milli(&net).ok_or("WEIGHT_MALFORMED")?;
    Ok(SaleWeight { net, unit: ev["unit"].as_str().unwrap_or("").to_string(), seq: ev["seq"].as_u64().unwrap_or(0), simulated: ev["simulated"] == json!(true) })
}
/// Marks a reading as used: one weighing becomes one line quantity.
pub fn mark_applied(reading_id: &str) {
    let mut a = APPLIED.lock().unwrap_or_else(|e| e.into_inner());
    a.push(reading_id.to_string());
    if a.len() > 256 { a.remove(0); }
}

/// The last reading of a scale, marked stale once its validity passed: a stale weight is never "current".
pub fn last(device_id: &str, now: i64) -> Option<Value> {
    let last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    last.iter().find(|(d, _)| d == device_id).map(|(_, v)| { let mut v = v.clone(); let stale = v["validUntil"].as_i64().unwrap_or(0) < now; v["stale"] = json!(stale); if stale { v["usable"] = json!(false); } v })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decimals_are_exact_and_strict() {
        assert_eq!(Dec::parse("0.256"), Some(Dec(256_000)));
        assert_eq!(Dec::parse("-1.5").map(|d| d.text()), Some("-1.5".into()));
        assert_eq!(Dec::parse("100.000").map(|d| d.text()), Some("100".into()));
        for bad in ["", ".5", "1.", "1,5", "1e3", "0x10", "1.0000001", "--1", "12345678901"] { assert_eq!(Dec::parse(bad), None, "{bad}"); }
    }
    #[test]
    fn sics_replies() {
        assert_eq!(parse(Cmd::Immediate, "S S      0.256 kg"), Ok(Frame::Weight { stable: true, value: Dec(256_000), unit: "kg".into() }));
        assert_eq!(parse(Cmd::Immediate, "S D    129.07 g"), Ok(Frame::Weight { stable: false, value: Dec(129_070_000), unit: "g".into() }));
        assert_eq!(parse(Cmd::Stable, "S D 1 g"), Err("SCALE_MALFORMED".into()), "S never answers dynamic");
        assert_eq!(parse(Cmd::Immediate, "S +"), Ok(Frame::Overload));
        assert_eq!(parse(Cmd::Immediate, "S -"), Ok(Frame::Underload));
        assert_eq!(parse(Cmd::Immediate, "S I"), Ok(Frame::Busy));
        assert_eq!(parse(Cmd::TareQuery, "TA A 0.100 kg"), Ok(Frame::Tare { value: Dec(100_000), unit: "kg".into() }));
        assert_eq!(parse(Cmd::Immediate, "TA A 0.100 kg"), Err("SCALE_MALFORMED".into()), "a reply to another command is not a weight");
        assert_eq!(parse(Cmd::Immediate, "S S 1.0 st"), Err("SCALE_UNIT_UNKNOWN".into()));
        assert_eq!(parse(Cmd::Immediate, "S S 1.0\u{1b} kg"), Err("SCALE_MALFORMED".into()));
        assert_eq!(parse(Cmd::Immediate, "ES"), Err("SCALE_ERR_SYNTAX".into()));
    }
    #[test]
    fn fragmented_partial_and_silent_lines() {
        let deadline = || std::time::Instant::now() + std::time::Duration::from_millis(100);
        let mut parts = vec![b"S S  ".to_vec(), b"0.2".to_vec(), b"56 kg\r".to_vec(), b"\n".to_vec()].into_iter();
        assert_eq!(read_line(&mut |b: &mut [u8]| { let p = parts.next().unwrap_or_default(); b[..p.len()].copy_from_slice(&p); Ok(p.len()) }, deadline()), Ok("S S  0.256 kg".into()));
        let mut once = Some(b"S S 1".to_vec());
        assert_eq!(read_line(&mut |b: &mut [u8]| { let p = once.take().unwrap_or_default(); b[..p.len()].copy_from_slice(&p); Ok(p.len()) }, deadline()), Err("SCALE_PARTIAL".into()));
        assert_eq!(read_line(&mut |_b: &mut [u8]| Ok(0), deadline()), Err("SCALE_TIMEOUT".into()));
    }
    #[test]
    fn events_keep_scale_and_runly_values_apart() {
        let e = event("d1", "COM9", "kg", Ok(Frame::Weight { stable: true, value: Dec(256_000), unit: "kg".into() }), Some(Ok(Frame::Tare { value: Dec(100_000), unit: "kg".into() })), Some("TEST"), 1000);
        assert_eq!((e["net"].as_str(), e["netSource"].as_str(), e["gross"].as_str(), e["grossSource"].as_str(), e["status"].as_str(), e["usable"].as_bool(), e["saleable"].as_bool()), (Some("0.256"), Some("SCALE"), Some("0.356"), Some("RUNLY"), Some("OK"), Some(true), Some(false)));
        let g = event("d1", "COM9", "kg", Ok(Frame::Weight { stable: true, value: Dec(256_000_000), unit: "g".into() }), None, None, 1000);
        assert_eq!((g["status"].as_str(), g["usable"].as_bool()), (Some("UNIT_MISMATCH"), Some(false)), "grams are never read as kilograms");
        let u = event("d1", "COM9", "kg", Ok(Frame::Weight { stable: false, value: Dec(1), unit: "kg".into() }), None, None, 1000);
        assert_eq!(u["usable"], json!(false));
        assert_eq!(last("d1", 1000 + READING_TTL_MS + 1).unwrap()["stale"], json!(true));
        assert_eq!(event("d1", "COM9", "kg", Err("SCALE_TIMEOUT".into()), None, None, 1)["status"], json!("TIMEOUT"));
    }
}
