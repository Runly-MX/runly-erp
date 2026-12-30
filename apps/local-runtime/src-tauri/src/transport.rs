//! F04-B: byte transports of the Device Hub (TCP to a LAN printer, Bluetooth Classic through the Windows virtual COM port).
//! They carry ONLY bytes the Rust generator produced for an authorized device: no module, page or command ever supplies a
//! destination or a payload. A network destination is checked three times: when an administrator saves it (resolution and
//! policy), when the job is claimed (policy on the PINNED address) and again right before connecting. The connection goes to
//! the pinned IP, never to a freshly resolved name (no DNS rebinding), nothing is ever read back (the transport cannot act as
//! a proxy) and the port range is closed. RAW TCP printers have no authentication or encryption: they belong on a trusted,
//! segmented LAN. Acceptance by the transport is "delivered to the transport", never "printed" or "drawer opened".
use std::collections::HashMap;
use std::io::Write;
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

pub const PORT_MIN: u16 = 9100;
pub const PORT_MAX: u16 = 9109;
pub const DEFAULT_PORT: u16 = 9100;
/// Codes after which bytes MAY have reached the device: the job becomes UNKNOWN and is never resent by the system.
pub const UNCERTAIN: [&str; 6] = ["SPOOLER_TIMEOUT", "TCP_WRITE_PARTIAL", "TCP_WRITE_TIMEOUT", "BT_WRITE_PARTIAL", "BT_WRITE_TIMEOUT", "BT_LINK_LOST_AFTER_WRITE"];
pub fn is_uncertain(code: &str) -> bool { UNCERTAIN.contains(&code) }

/// Laboratory builds may target loopback (the lab receiver); product builds never.
fn lab() -> bool { crate::net::LAB_OVERRIDES }

/// Is this address a place a receipt printer may live? Private LAN ranges only.
pub fn ip_allowed(ip: IpAddr, allow_loopback: bool) -> Result<(), &'static str> {
    match ip {
        IpAddr::V4(a) => {
            if a.is_loopback() { return if allow_loopback { Ok(()) } else { Err("DEST_LOOPBACK") }; }
            if a.is_unspecified() || a.is_broadcast() || a.is_multicast() || a.is_link_local() || a.is_documentation() { return Err("DEST_NOT_ALLOWED"); }
            if a.is_private() { Ok(()) } else { Err("DEST_NOT_PRIVATE") }
        }
        IpAddr::V6(a) => {
            if a.is_loopback() { return if allow_loopback { Ok(()) } else { Err("DEST_LOOPBACK") }; }
            if a.is_unspecified() || a.is_multicast() { return Err("DEST_NOT_ALLOWED"); }
            if (a.segments()[0] & 0xfe00) == 0xfc00 { Ok(()) } else { Err("DEST_NOT_PRIVATE") } // unique-local only
        }
    }
}

pub fn port_allowed(port: u16) -> Result<(), &'static str> { if (PORT_MIN..=PORT_MAX).contains(&port) { Ok(()) } else { Err("DEST_PORT_NOT_ALLOWED") } }

fn host_ok(h: &str) -> bool {
    let t = h.trim();
    !t.is_empty() && t.len() <= 253 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':')
}

/// Validates a destination typed by an administrator and returns the address to PIN. Every address the name resolves to must be
/// allowed (a name that also points somewhere public is refused: that is how rebinding hides). `resolver` is injectable for tests.
pub fn validate_destination(host: &str, port: u16, resolver: &dyn Fn(&str, u16) -> Vec<IpAddr>, allow_loopback: bool) -> Result<IpAddr, String> {
    if !host_ok(host) { return Err("DEST_HOST_INVALID".into()); }
    port_allowed(port).map_err(String::from)?;
    let ips: Vec<IpAddr> = match host.trim().parse::<IpAddr>() { Ok(ip) => vec![ip], Err(_) => resolver(host.trim(), port) };
    if ips.is_empty() { return Err("DEST_UNRESOLVED".into()); }
    for ip in &ips { ip_allowed(*ip, allow_loopback).map_err(String::from)?; }
    Ok(*ips.iter().find(|i| i.is_ipv4()).unwrap_or(&ips[0]))
}
pub fn system_resolver(host: &str, port: u16) -> Vec<IpAddr> { (host, port).to_socket_addrs().map(|a| a.map(|s| s.ip()).collect()).unwrap_or_default() }
pub fn resolve_for_save(host: &str, port: u16) -> Result<IpAddr, String> { validate_destination(host, port, &system_resolver, lab()) }

/// One writer per target at a time: a receipt and a drawer pulse (or two receipts) never interleave on the same device.
fn target_lock(key: &str) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).entry(key.to_string()).or_default().clone()
}

/// Debug/lab only: simulated link faults for the TCP and COM paths (RUNLY_LR_PRINT_FAULT).
fn fault() -> Option<String> { if !lab() { return None; } std::env::var("RUNLY_LR_PRINT_FAULT").ok().filter(|v| !v.is_empty()) }

pub struct Net<'a> { pub ip: &'a str, pub port: u16, pub connect_ms: u64, pub write_ms: u64 }

/// Sends the bytes to the pinned printer. Err codes: certain-not-sent (FAILED) or uncertain (see `UNCERTAIN`, becomes UNKNOWN).
pub fn send_tcp(n: &Net, bytes: &[u8]) -> Result<(), String> {
    let ip: IpAddr = n.ip.parse().map_err(|_| "DEST_HOST_INVALID".to_string())?;
    ip_allowed(ip, lab()).map_err(String::from)?;
    port_allowed(n.port).map_err(String::from)?;
    if bytes.is_empty() || bytes.len() > crate::escpos::MAX_BYTES { return Err("RAW_PAYLOAD_SIZE".into()); }
    let lock = target_lock(&format!("tcp:{ip}:{}", n.port));
    let _g = lock.lock().unwrap_or_else(|e| e.into_inner());
    let f = fault();
    if f.as_deref() == Some("tcp-connect-timeout") { return Err("TCP_CONNECT_TIMEOUT".into()); }
    let mut s = TcpStream::connect_timeout(&SocketAddr::new(ip, n.port), Duration::from_millis(n.connect_ms)).map_err(|e| match e.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => "TCP_CONNECT_TIMEOUT".to_string(),
        std::io::ErrorKind::ConnectionRefused => "TCP_CONNECT_REFUSED".to_string(),
        _ => "TCP_CONNECT_FAILED".to_string(),
    })?;
    let _ = s.set_nodelay(true);
    let _ = s.set_write_timeout(Some(Duration::from_millis(n.write_ms)));
    let mut sent = 0usize;
    let cut = if f.as_deref() == Some("tcp-partial") { Some(bytes.len() / 2) } else { None };
    while sent < bytes.len() {
        let end = cut.map_or(bytes.len(), |c| if sent < c { c } else { sent });
        if end == sent { return Err("TCP_WRITE_PARTIAL".into()); } // simulated mid-send link loss: part of the document is already out
        if f.as_deref() == Some("tcp-write-timeout") { std::thread::sleep(Duration::from_millis(n.write_ms)); return Err("TCP_WRITE_TIMEOUT".into()); }
        match s.write(&bytes[sent..end]) {
            Ok(0) => return Err(if sent == 0 { "TCP_WRITE_FAILED" } else { "TCP_WRITE_PARTIAL" }.into()),
            Ok(k) => sent += k,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) if matches!(e.kind(), std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock) => return Err("TCP_WRITE_TIMEOUT".into()),
            Err(_) => return Err(if sent == 0 { "TCP_WRITE_FAILED" } else { "TCP_WRITE_PARTIAL" }.into()),
        }
    }
    let _ = s.flush();
    let _ = s.shutdown(std::net::Shutdown::Write);
    if f.as_deref() == Some("tcp-link-lost-after") { return Err("TCP_WRITE_TIMEOUT".into()); } // everything was written but the end is unknowable
    Ok(())
}

/// "Reachable" level only: a TCP connection opens and closes without sending a single byte. It proves nothing about paper.
pub fn probe_tcp(n: &Net) -> Result<(), String> {
    let ip: IpAddr = n.ip.parse().map_err(|_| "DEST_HOST_INVALID".to_string())?;
    ip_allowed(ip, lab()).map_err(String::from)?;
    port_allowed(n.port).map_err(String::from)?;
    let lock = target_lock(&format!("tcp:{ip}:{}", n.port));
    let _g = lock.lock().unwrap_or_else(|e| e.into_inner());
    TcpStream::connect_timeout(&SocketAddr::new(ip, n.port), Duration::from_millis(n.connect_ms)).map(|_| ()).map_err(|e| match e.kind() {
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => "TCP_CONNECT_TIMEOUT".to_string(),
        std::io::ErrorKind::ConnectionRefused => "TCP_CONNECT_REFUSED".to_string(),
        _ => "TCP_CONNECT_FAILED".to_string(),
    })
}

/// A serial port Windows exposes. `bluetooth` = created by a paired Bluetooth device (`\Device\BthModem*`).
#[derive(Debug, Clone, PartialEq)]
pub struct ComPort { pub name: String, pub label: String, pub bluetooth: bool, pub simulated: bool }

/// Lab only: simulated Bluetooth ports are files in RUNLY_LR_BT_SIM_DIR (`<port>.bin` receives the bytes, `<port>.fault` holds
/// absent|partial|after). This is SOFTWARE evidence of the recovery logic, never of a real Bluetooth link.
fn bt_sim_dir() -> Option<std::path::PathBuf> { if !lab() { return None; } std::env::var("RUNLY_LR_BT_SIM_DIR").ok().filter(|v| !v.is_empty()).map(Into::into) }

pub fn com_ports() -> Vec<ComPort> {
    let mut out = real_ports();
    if let Some(d) = bt_sim_dir() { for n in ["LABBT1", "LABBT2"] { out.push(ComPort { name: n.into(), label: n.into(), bluetooth: true, simulated: true }); } let _ = d; }
    out
}

pub fn send_com(port: &str, bytes: &[u8], write_ms: u64) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() > crate::escpos::MAX_BYTES { return Err("RAW_PAYLOAD_SIZE".into()); }
    let known = com_ports().into_iter().find(|p| p.name == port && p.bluetooth).ok_or("BT_PORT_NOT_AVAILABLE")?;
    let lock = target_lock(&format!("com:{port}"));
    let _g = lock.lock().unwrap_or_else(|e| e.into_inner());
    if known.simulated {
        let dir = bt_sim_dir().ok_or("BT_PORT_NOT_AVAILABLE")?;
        let mode = std::fs::read_to_string(dir.join(format!("{port}.fault"))).unwrap_or_default();
        match mode.trim() {
            "absent" => return Err("BT_OPEN_FAILED:SIM".into()),
            "partial" => { std::fs::write(dir.join(format!("{port}.bin")), &bytes[..bytes.len() / 2]).map_err(|_| "BT_WRITE_FAILED")?; return Err("BT_WRITE_PARTIAL".into()); }
            "after" => { std::fs::write(dir.join(format!("{port}.bin")), bytes).map_err(|_| "BT_WRITE_FAILED")?; return Err("BT_LINK_LOST_AFTER_WRITE".into()); }
            _ => {}
        }
        return std::fs::write(dir.join(format!("{port}.bin")), bytes).map_err(|_| "BT_WRITE_FAILED".to_string());
    }
    real_com_write(port, bytes, write_ms)
}

#[cfg(target_os = "android")]
fn real_ports() -> Vec<ComPort> { crate::bt_android::paired() }
#[cfg(target_os = "android")]
fn real_com_write(p: &str, b: &[u8], _w: u64) -> Result<(), String> { crate::bt_android::send(p, b) }
#[cfg(not(any(windows, target_os = "android")))]
fn real_ports() -> Vec<ComPort> { vec![] }
#[cfg(not(any(windows, target_os = "android")))]
fn real_com_write(_p: &str, _b: &[u8], _w: u64) -> Result<(), String> { Err("UNSUPPORTED_PLATFORM".into()) }

#[cfg(windows)]
fn real_ports() -> Vec<ComPort> {
    use windows_sys::Win32::System::Registry::*;
    let mut out = vec![];
    let key: Vec<u16> = "HARDWARE\\DEVICEMAP\\SERIALCOMM".encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: read-only registry enumeration with buffers owned here; the key is closed on every path.
    unsafe {
        let mut h: HKEY = std::ptr::null_mut();
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, key.as_ptr(), 0, KEY_READ, &mut h) != 0 { return out; }
        for i in 0..64u32 {
            let (mut name, mut data) = (vec![0u16; 256], vec![0u16; 64]);
            let (mut nl, mut dl, mut ty) = (name.len() as u32, (data.len() * 2) as u32, 0u32);
            if RegEnumValueW(h, i, name.as_mut_ptr(), &mut nl, std::ptr::null(), &mut ty, data.as_mut_ptr().cast(), &mut dl) != 0 { break; }
            if ty != REG_SZ { continue; }
            let n = String::from_utf16_lossy(&name[..nl as usize]);
            let d = String::from_utf16_lossy(&data[..(dl as usize / 2).saturating_sub(1)]);
            if d.len() >= 4 && d.len() <= 8 && d.starts_with("COM") && d[3..].bytes().all(|b| b.is_ascii_digit()) { out.push(ComPort { label: d.clone(), name: d, bluetooth: n.contains("BthModem"), simulated: false }); }
        }
        RegCloseKey(h);
    }
    out
}

#[cfg(windows)]
fn real_com_write(port: &str, bytes: &[u8], write_ms: u64) -> Result<(), String> {
    use windows_sys::Win32::Devices::Communication::{SetCommTimeouts, COMMTIMEOUTS};
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, GENERIC_WRITE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, WriteFile, OPEN_EXISTING};
    let path: Vec<u16> = format!("\\\\.\\{port}").encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: CreateFileW/WriteFile on a handle owned here (closed on every path); the buffer outlives each call.
    unsafe {
        let h = CreateFileW(path.as_ptr(), GENERIC_WRITE, 0, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut());
        if h == INVALID_HANDLE_VALUE { return Err(format!("BT_OPEN_FAILED:{}", GetLastError())); } // not paired / out of range: nothing was sent
        let t = COMMTIMEOUTS { ReadIntervalTimeout: 0, ReadTotalTimeoutMultiplier: 0, ReadTotalTimeoutConstant: 0, WriteTotalTimeoutMultiplier: 0, WriteTotalTimeoutConstant: write_ms as u32 };
        SetCommTimeouts(h, &t);
        let mut sent = 0usize;
        while sent < bytes.len() {
            let mut w = 0u32;
            if WriteFile(h, bytes[sent..].as_ptr().cast(), (bytes.len() - sent) as u32, &mut w, std::ptr::null_mut()) == 0 { CloseHandle(h); return Err(if sent == 0 { "BT_WRITE_FAILED" } else { "BT_WRITE_PARTIAL" }.into()); }
            if w == 0 { CloseHandle(h); return Err(if sent == 0 { "BT_WRITE_TIMEOUT" } else { "BT_WRITE_PARTIAL" }.into()); }
            sent += w as usize;
        }
        CloseHandle(h);
    }
    Ok(())
}
