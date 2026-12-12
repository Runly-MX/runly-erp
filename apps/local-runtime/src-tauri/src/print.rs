//! F02-D: local printing on Windows through the system spooler (GDI). No dialog is ever opened: a printer whose port
//! asks for a file name (Microsoft Print to PDF, XPS Writer) is refused unless an output path is given, so "printed
//! directly" is never claimed when Windows would have asked the user something. The spooler accepting a job is
//! reported as SUBMITTED; this module never reports paper as printed. Runs OUTSIDE the runtime lock.
use crate::store::docs::PrintTask;
use serde_json::{json, Value};
use std::path::Path;

/// Debug builds only: simulate printer failures and crashes (RUNLY_LR_PRINT_FAULT).
fn fault() -> Option<String> {
    if !crate::net::LAB_OVERRIDES { return None; }
    std::env::var("RUNLY_LR_PRINT_FAULT").ok().filter(|v| !v.is_empty())
}

/// Debug builds only: raw ESC/POS jobs go to a file here instead of the spooler (a controlled receiver for the lab).
pub fn lab_raw_sink() -> Option<std::path::PathBuf> {
    if !crate::net::LAB_OVERRIDES { return None; }
    std::env::var("RUNLY_LR_RAW_SINK_DIR").ok().filter(|v| !v.is_empty()).map(std::path::PathBuf::from)
}

/// Lab hygiene: the destination name labs configure for raw ESC/POS. It is not a Windows printer, so the lab never needs
/// (or discovers) one of the user's printers; it resolves only while the controlled sink is active, otherwise
/// PRINTER_NOT_FOUND like any missing printer. Never a fallback.
pub const LAB_SINK_PRINTER: &str = "Runly Lab RAW sink";

/// Raw jobs addressed to the lab destination while the sink is active (lab builds only).
fn lab_sink_dispatch(task: &PrintTask) -> Option<Result<i64, String>> {
    if task.adapter != "ESCPOS_RAW" || task.printer != LAB_SINK_PRINTER { return None; }
    let dir = lab_raw_sink()?;
    let r = (|| {
        let b = task.bytes.as_ref().ok_or("RAW_PAYLOAD_MISSING")?;
        if b.is_empty() || b.len() > crate::escpos::MAX_BYTES { return Err("RAW_PAYLOAD_SIZE".to_string()); }
        std::fs::write(dir.join(format!("{}.bin", task.job_id)), b).map_err(|_| "RAW_SINK_WRITE".to_string())?;
        if fault().as_deref() == Some("abort-after") { std::process::abort(); }
        Ok(-1)
    })();
    Some(r)
}

/// Virtual printers that hand the job to an application or a file (OneNote, Print to PDF, XPS Writer, Fax). They stay
/// selectable on purpose, but are labelled so nobody takes them for a ticket printer.
pub fn is_virtual(driver: &str, port: &str) -> bool {
    let d = driver.to_ascii_lowercase();
    ["onenote", "print to pdf", "xps document writer", "fax"].iter().any(|k| d.contains(k)) || port.eq_ignore_ascii_case("PORTPROMPT:") || port.eq_ignore_ascii_case("nul:")
}

/// Debug builds only: the lab sends virtual-PDF jobs to its own folder instead of a dialog.
pub fn lab_output_dir() -> Option<std::path::PathBuf> {
    if !crate::net::LAB_OVERRIDES { return None; }
    std::env::var("RUNLY_LR_PRINT_OUTPUT_DIR").ok().filter(|v| !v.is_empty()).map(std::path::PathBuf::from)
}

/// F04-B: TCP (LAN) and Bluetooth-COM jobs bypass the spooler. The bytes were built and hashed at claim time; the target
/// is re-validated by the transport at send time (pinned IP, allowed range and port). Returns -1: no spooler job exists.
pub fn net_dispatch(task: &PrintTask) -> Option<Result<i64, String>> {
    let bytes = task.bytes.as_ref();
    let check = || -> Result<&Vec<u8>, String> { let b = bytes.ok_or("RAW_PAYLOAD_MISSING")?; if b.is_empty() || b.len() > crate::escpos::MAX_BYTES { return Err("RAW_PAYLOAD_SIZE".into()); } Ok(b) };
    let r = match task.adapter.as_str() {
        "ESCPOS_TCP" => Some(check().and_then(|b| crate::transport::send_tcp(&crate::transport::Net { ip: &task.target, port: task.port, connect_ms: task.connect_ms, write_ms: task.write_ms }, b)).map(|_| -1)),
        "ESCPOS_COM" => Some(check().and_then(|b| crate::transport::send_com(&task.target, b, task.write_ms)).map(|_| -1)),
        _ => None,
    };
    // Lab only: the process dies after the bytes were handed to the transport and before the outcome was recorded.
    if matches!(r, Some(Ok(_))) && fault().as_deref() == Some("abort-after") { std::process::abort(); }
    r
}

#[cfg(not(windows))]
pub fn printers() -> Result<Value, String> { Ok(json!({ "ok": true, "supported": false, "printers": [], "default": null })) }
#[cfg(not(windows))]
pub fn print(task: &PrintTask, _output: Option<&Path>) -> Result<i64, String> { net_dispatch(task).or_else(|| lab_sink_dispatch(task)).unwrap_or_else(|| Err("PRINTING_UNSUPPORTED_PLATFORM".into())) }
#[cfg(not(windows))]
pub fn job_status(_printer: &str, _job: i64) -> Value { json!({ "known": false }) }

#[cfg(windows)]
pub use win::{job_status, print, printers};

#[cfg(windows)]
mod win {
    use super::{fault, is_virtual, json, Path, PrintTask, Value};
    use crate::receipt::Line;
    use windows_sys::Win32::Foundation::{GetLastError, SIZE};
    use windows_sys::Win32::Graphics::Gdi::*;
    use windows_sys::Win32::Graphics::Printing::*;
    use windows_sys::Win32::Storage::Xps::{AbortDoc, EndDoc, EndPage, StartDocW, StartPage, DOCINFOW};

    const ATTR_WORK_OFFLINE: u32 = 0x400;
    const ST_ERROR: u32 = 0x2;
    const ST_PAPER_OUT: u32 = 0x10;
    const ST_OFFLINE: u32 = 0x80;
    const JOB_ERROR: u32 = 0x2;
    const JOB_OFFLINE: u32 = 0x20;
    const JOB_PAPEROUT: u32 = 0x40;
    const JOB_PRINTED: u32 = 0x80;
    const JOB_BLOCKED: u32 = 0x200;
    const JOB_INTERVENTION: u32 = 0x400;

    fn w(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }
    unsafe fn from_w(p: *const u16) -> String {
        if p.is_null() { return String::new(); }
        let mut n = 0;
        while *p.add(n) != 0 { n += 1; }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }

    struct Info { name: String, port: String, driver: String, attributes: u32, status: u32 }

    fn enumerate() -> Result<Vec<Info>, String> {
        // SAFETY: two-call pattern of EnumPrintersW; the buffer outlives every PRINTER_INFO_2W pointer read from it.
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let (mut need, mut count) = (0u32, 0u32);
            EnumPrintersW(flags, std::ptr::null(), 2, std::ptr::null_mut(), 0, &mut need, &mut count);
            if need == 0 { return Ok(vec![]); }
            let mut buf = vec![0u64; (need as usize).div_ceil(8)];
            if EnumPrintersW(flags, std::ptr::null(), 2, buf.as_mut_ptr().cast(), need, &mut need, &mut count) == 0 { return Err(format!("ENUM_FAILED:{}", GetLastError())); }
            let items = std::slice::from_raw_parts(buf.as_ptr().cast::<PRINTER_INFO_2W>(), count as usize);
            Ok(items.iter().map(|p| Info { name: from_w(p.pPrinterName), port: from_w(p.pPortName), driver: from_w(p.pDriverName), attributes: p.Attributes, status: p.Status }).collect())
        }
    }
    fn default_name() -> Option<String> {
        // SAFETY: two-call pattern of GetDefaultPrinterW with a correctly sized UTF-16 buffer.
        unsafe {
            let mut n = 0u32;
            GetDefaultPrinterW(std::ptr::null_mut(), &mut n);
            if n == 0 { return None; }
            let mut buf = vec![0u16; n as usize];
            if GetDefaultPrinterW(buf.as_mut_ptr(), &mut n) == 0 { return None; }
            Some(from_w(buf.as_ptr()))
        }
    }
    fn needs_dialog(i: &Info) -> bool { i.port.eq_ignore_ascii_case("PORTPROMPT:") }
    fn problem(i: &Info) -> Option<&'static str> {
        if i.attributes & ATTR_WORK_OFFLINE != 0 || i.status & ST_OFFLINE != 0 { Some("PRINTER_OFFLINE") }
        else if i.status & ST_PAPER_OUT != 0 { Some("PRINTER_PAPER_OUT") }
        else if i.status & ST_ERROR != 0 { Some("PRINTER_ERROR") }
        else { None }
    }

    pub fn printers() -> Result<Value, String> {
        let default = default_name();
        let list: Vec<Value> = enumerate()?.iter().map(|i| json!({ "name": i.name, "port": i.port, "driver": i.driver, "default": default.as_deref() == Some(i.name.as_str()),
            "needsDialog": needs_dialog(i), "virtualPdf": i.driver.to_ascii_lowercase().contains("print to pdf"), "virtual": is_virtual(&i.driver, &i.port), "problem": problem(i) })).collect();
        Ok(json!({ "ok": true, "supported": true, "printers": list, "default": default }))
    }

    /// Spooler view of a submitted job. `printedBySpooler` means "sent to the device", NOT paper confirmed.
    pub fn job_status(printer: &str, job: i64) -> Value {
        // SAFETY: OpenPrinterW/GetJobW two-call pattern; the handle is closed on every path.
        unsafe {
            let mut h: windows_sys::Win32::Foundation::HANDLE = std::mem::zeroed();
            if OpenPrinterW(w(printer).as_ptr(), &mut h, std::ptr::null()) == 0 { return json!({ "known": false, "reason": "OPEN_FAILED" }); }
            let mut need = 0u32;
            GetJobW(h, job as u32, 1, std::ptr::null_mut(), 0, &mut need);
            let out = if need == 0 { json!({ "known": false, "reason": "LEFT_QUEUE" }) } else {
                let mut buf = vec![0u64; (need as usize).div_ceil(8)];
                if GetJobW(h, job as u32, 1, buf.as_mut_ptr().cast(), need, &mut need) == 0 { json!({ "known": false, "reason": "LEFT_QUEUE" }) } else {
                    let j = &*buf.as_ptr().cast::<JOB_INFO_1W>();
                    let s = j.Status;
                    json!({ "known": true, "status": s, "error": s & JOB_ERROR != 0, "offline": s & JOB_OFFLINE != 0, "paperOut": s & JOB_PAPEROUT != 0, "blocked": s & JOB_BLOCKED != 0,
                        "intervention": s & JOB_INTERVENTION != 0, "printedBySpooler": s & JOB_PRINTED != 0, "text": from_w(j.pStatus) })
                }
            };
            ClosePrinter(h);
            out
        }
    }

    /// F04-A: the generated ESC/POS bytes go to the spooler with datatype RAW (no driver rendering). Windows reports the
    /// job as accepted, nothing more: SUBMITTED is not "printed". A driver that refuses RAW (virtual PDF printers do)
    /// fails here with a stable code instead of producing a wrong document.
    fn raw(task: &PrintTask, info: &Info) -> Result<i64, String> {
        let bytes = task.bytes.as_ref().ok_or("RAW_PAYLOAD_MISSING")?;
        if bytes.is_empty() || bytes.len() > crate::escpos::MAX_BYTES { return Err("RAW_PAYLOAD_SIZE".into()); }
        if needs_dialog(info) { return Err("PRINTER_NEEDS_DIALOG".into()); }
        if let Some(dir) = super::lab_raw_sink() {
            std::fs::write(dir.join(format!("{}.bin", task.job_id)), bytes).map_err(|_| "RAW_SINK_WRITE")?;
            if fault().as_deref() == Some("abort-after") { std::process::abort(); }
            return Ok(-1);
        }
        // SAFETY: OpenPrinterW/StartDocPrinterW/WritePrinter with buffers that outlive each call; the handle is closed on every path.
        unsafe {
            let mut h: windows_sys::Win32::Foundation::HANDLE = std::mem::zeroed();
            if OpenPrinterW(w(&task.printer).as_ptr(), &mut h, std::ptr::null()) == 0 { return Err(format!("PRINTER_OPEN_FAILED:{}", GetLastError())); }
            let mut name = w(&task.title.chars().filter(|c| !c.is_control()).take(120).collect::<String>());
            let mut datatype = w("RAW");
            let doc = DOC_INFO_1W { pDocName: name.as_mut_ptr(), pOutputFile: std::ptr::null_mut(), pDatatype: datatype.as_mut_ptr() };
            let job = StartDocPrinterW(h, 1, (&doc as *const DOC_INFO_1W).cast());
            if job == 0 { let e = GetLastError(); ClosePrinter(h); return Err(format!("SPOOLER_REFUSED:{e}")); }
            let mut written = 0u32;
            let ok = StartPagePrinter(h) != 0 && WritePrinter(h, bytes.as_ptr().cast(), bytes.len() as u32, &mut written) != 0 && written as usize == bytes.len();
            let e = GetLastError();
            if !ok { AbortPrinter(h); ClosePrinter(h); return Err(format!("RAW_WRITE_FAILED:{e}")); }
            EndPagePrinter(h);
            let end = EndDocPrinter(h);
            ClosePrinter(h);
            if end == 0 { return Err("SPOOLER_REFUSED:END".into()); }
            if fault().as_deref() == Some("abort-after") { std::process::abort(); }
            Ok(i64::from(job))
        }
    }

    #[repr(C)]
    struct MonoInfo { header: BITMAPINFOHEADER, colors: [RGBQUAD; 2] }

    struct Dc(HDC);
    impl Drop for Dc { fn drop(&mut self) { unsafe { DeleteDC(self.0); } } }
    struct Font(HFONT);
    impl Drop for Font { fn drop(&mut self) { unsafe { DeleteObject(self.0 as HGDIOBJ); } } }

    unsafe fn font(height: i32, bold: bool) -> Font {
        Font(CreateFontW(-height, 0, 0, 0, if bold { 700 } else { 400 }, 0, 0, 0, DEFAULT_CHARSET as _, OUT_DEFAULT_PRECIS as _, CLIP_DEFAULT_PRECIS as _, ANTIALIASED_QUALITY as _, (FIXED_PITCH | FF_MODERN) as _, w("Consolas").as_ptr()))
    }

    /// Prints the task. Returns the spooler job id. `output`: file for printers whose port asks for one.
    pub fn print(task: &PrintTask, output: Option<&Path>) -> Result<i64, String> {
        match fault().as_deref() {
            Some("fail") => return Err("PRINT_FAULT_INJECTED".into()),
            Some("offline") => return Err("PRINTER_OFFLINE".into()),
            Some("slow") => std::thread::sleep(std::time::Duration::from_secs(3)),
            Some("abort-before") => std::process::abort(),
            _ => {}
        }
        if let Some(r) = super::net_dispatch(task) { return r; }
        if let Some(r) = super::lab_sink_dispatch(task) { return r; }
        let info = enumerate()?.into_iter().find(|i| i.name == task.printer).ok_or("PRINTER_NOT_FOUND")?;
        if let Some(p) = problem(&info) { return Err(p.into()); }
        if task.adapter == "ESCPOS_RAW" { return raw(task, &info); }
        if needs_dialog(&info) && output.is_none() { return Err("PRINTER_NEEDS_DIALOG".into()); }
        let out_w = output.map(|p| w(&p.to_string_lossy()));
        // SAFETY: GDI calls on a DC we own (dropped by Dc); every pointer passed lives until the call returns.
        unsafe {
            let dc = CreateDCW(w("WINSPOOL").as_ptr(), w(&task.printer).as_ptr(), std::ptr::null(), std::ptr::null());
            if dc.is_null() { return Err(format!("PRINTER_OPEN_FAILED:{}", GetLastError())); }
            let dc = Dc(dc);
            let (dpi, horz, vert) = (GetDeviceCaps(dc.0, LOGPIXELSX as i32), GetDeviceCaps(dc.0, HORZRES as i32), GetDeviceCaps(dc.0, VERTRES as i32));
            if dpi <= 0 || horz <= 0 || vert <= 0 { return Err("PRINTER_CAPS".into()); }
            let margin = task.margin_mm as i32 * dpi * 10 / 254;
            let printable_mm = if task.paper_mm == 58 { 48 } else { 72 };
            let target = (printable_mm * dpi * 10 / 254).min(horz - margin).max(dpi);
            // Monospace font sized so exactly `columns` characters fill the printable width.
            let probe = font(100, false);
            let old = SelectObject(dc.0, probe.0 as HGDIOBJ);
            let sample: Vec<u16> = "0".repeat(task.columns).encode_utf16().collect();
            let mut sz = SIZE { cx: 0, cy: 0 };
            GetTextExtentPoint32W(dc.0, sample.as_ptr(), sample.len() as i32, &mut sz);
            SelectObject(dc.0, old);
            let height = if sz.cx > 0 { (100 * target / sz.cx).max(6) } else { 24 };
            let (normal, bold) = (font(height, false), font(height, true));
            SelectObject(dc.0, normal.0 as HGDIOBJ);
            let mut tm: TEXTMETRICW = std::mem::zeroed();
            GetTextMetricsW(dc.0, &mut tm);
            let lh = (tm.tmHeight + tm.tmExternalLeading).max(1);
            let title = w(&task.title.chars().filter(|c| !c.is_control()).take(120).collect::<String>());
            let doc = DOCINFOW { cbSize: std::mem::size_of::<DOCINFOW>() as i32, lpszDocName: title.as_ptr(), lpszOutput: out_w.as_ref().map_or(std::ptr::null(), |o| o.as_ptr()), lpszDatatype: std::ptr::null(), fwType: 0 };
            let job = StartDocW(dc.0, &doc);
            if job <= 0 { return Err(format!("SPOOLER_REFUSED:{}", GetLastError())); }
            let fail = |code: String| -> Result<i64, String> { AbortDoc(dc.0); Err(code) };
            if StartPage(dc.0) <= 0 { return fail("PAGE_FAILED".into()); }
            let mut y = 0;
            for line in &task.lines {
                match line {
                    Line::Logo { .. } => {
                        let Some(png) = &task.logo_png else { continue };
                        let Ok((lw, lh_px, px)) = crate::store::docs::mono_logo(png) else { continue }; // text-only fallback
                        let dest_w = (target * (lw.min(384) as i32) / 384).max(1);
                        let dest_h = (lh_px as i32 * dest_w / lw as i32).max(1);
                        let stride = (lw as usize).div_ceil(32) * 4;
                        let mut bits = vec![0u8; stride * lh_px as usize];
                        for (i, black) in px.iter().enumerate() {
                            if *black { let (x, row) = (i % lw as usize, i / lw as usize); bits[row * stride + x / 8] |= 0x80 >> (x % 8); }
                        }
                        let bmi = MonoInfo { header: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: lw as i32, biHeight: -(lh_px as i32), biPlanes: 1, biBitCount: 1,
                            biCompression: 0, biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 2, biClrImportant: 2 },
                            colors: [RGBQUAD { rgbBlue: 255, rgbGreen: 255, rgbRed: 255, rgbReserved: 0 }, RGBQUAD { rgbBlue: 0, rgbGreen: 0, rgbRed: 0, rgbReserved: 0 }] };
                        StretchDIBits(dc.0, margin + (target - dest_w) / 2, y, dest_w, dest_h, 0, 0, lw as i32, lh_px as i32, bits.as_ptr().cast(), (&bmi as *const MonoInfo).cast(), DIB_RGB_COLORS, SRCCOPY);
                        y += dest_h + lh / 2;
                    }
                    // F05-B: the Windows driver path prints a code's text form; double height prints at normal size.
                    Line::Text { t, b } | Line::Code { t, b, .. } => {
                        if y + lh > vert {
                            if EndPage(dc.0) <= 0 || StartPage(dc.0) <= 0 { return fail("PAGE_FAILED".into()); }
                            y = 0;
                        }
                        SelectObject(dc.0, if *b & 1 == 1 { bold.0 } else { normal.0 } as HGDIOBJ);
                        let text: Vec<u16> = t.encode_utf16().collect();
                        if !text.is_empty() && TextOutW(dc.0, margin, y, text.as_ptr(), text.len() as i32) == 0 { return fail(format!("DRAW_FAILED:{}", GetLastError())); }
                        y += lh;
                    }
                }
            }
            if EndPage(dc.0) <= 0 { return fail("PAGE_FAILED".into()); }
            if EndDoc(dc.0) <= 0 { return Err(format!("SPOOLER_REFUSED:{}", GetLastError())); }
            SelectObject(dc.0, old);
            if fault().as_deref() == Some("abort-after") { std::process::abort(); } // submitted, but the result is never recorded
            Ok(i64::from(job))
        }
    }
}
