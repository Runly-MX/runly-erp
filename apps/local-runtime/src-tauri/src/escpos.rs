//! F04-A: structured ESC/POS generator of the Device Hub. Bytes are produced here, in Rust, from typed elements that
//! come from an issued document: no caller ever supplies raw bytes. Text is data, never commands: every byte below 0x20
//! (and DEL) is dropped and everything else is mapped through a fixed code page, so a product name cannot become an
//! ESC/GS/DLE sequence. A capability the profile does not declare is not emitted (cut becomes paper feed, QR and
//! barcodes are skipped and reported). Profiles are DECLARATIVE ("compatible by profile"): no model is certified
//! until it printed on real hardware (docs/RUNLY_DEVICE_HUB_F04A_CORE_WINDOWS_PRINTING.md, compatibility matrix).
use crate::receipt::Line;

pub const MAX_BYTES: usize = 256 * 1024;
pub const MAX_ELEMS: usize = 2000;
pub const MAX_QR_BYTES: usize = 300;
pub const MAX_LINE_CHARS: usize = 128;
const BAND_ROWS: u32 = 128;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Profile {
    pub id: &'static str,
    pub label: &'static str,
    pub paper_mm: i64,
    /// Characters per line in font A (the layout engine wraps at this width or less).
    pub columns: usize,
    /// Printable dots across (raster width limit).
    pub dots: u32,
    pub cut: bool,
    /// Declares the standard ESC p drawer-kick command. The physical drawer port and its electrical fit are NOT verified.
    pub drawer: bool,
    pub qr: bool,
    pub barcode: bool,
    pub raster: bool,
    /// ESC t n: 19 = PC858 (Euro) on Epson-compatible firmware. Unverified on any other brand.
    pub codepage: u8,
}

pub const PROFILES: &[Profile] = &[
    Profile { id: "generic-58", label: "Generica 58 mm (sin cortador)", paper_mm: 58, columns: 32, dots: 384, cut: false, drawer: true, qr: true, barcode: true, raster: true, codepage: 19 },
    Profile { id: "generic-58-cutter", label: "Generica 58 mm (con cortador)", paper_mm: 58, columns: 32, dots: 384, cut: true, drawer: true, qr: true, barcode: true, raster: true, codepage: 19 },
    Profile { id: "generic-80", label: "Generica 80 mm (con cortador)", paper_mm: 80, columns: 48, dots: 576, cut: true, drawer: true, qr: true, barcode: true, raster: true, codepage: 19 },
    Profile { id: "generic-80-nocut", label: "Generica 80 mm (sin cortador)", paper_mm: 80, columns: 48, dots: 576, cut: false, drawer: true, qr: true, barcode: true, raster: true, codepage: 19 },
    // Text-only firmware: no graphics, QR or barcode commands are ever sent.
    Profile { id: "text-80", label: "Solo texto 80 mm", paper_mm: 80, columns: 48, dots: 576, cut: false, drawer: false, qr: false, barcode: false, raster: false, codepage: 19 },
];

pub fn profile(id: &str) -> Option<&'static Profile> { PROFILES.iter().find(|p| p.id == id) }
pub fn default_profile(paper: i64) -> &'static Profile { if paper == 58 { &PROFILES[0] } else { &PROFILES[2] } }

#[derive(Debug, Clone, PartialEq)]
pub enum BarKind { Code128, Ean13, Code39 }

#[derive(Debug, Clone, PartialEq)]
pub enum Elem {
    Text { t: String, bold: bool, double: bool },
    Feed(u8),
    Logo { w: u32, h: u32, px: Vec<bool> },
    Qr(String),
    Barcode { kind: BarKind, data: String },
    Cut,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rendered { pub bytes: Vec<u8>, pub skipped: Vec<&'static str> }

/// PC858 (CP850 with the euro sign at 0xD5), 0x80..=0xFF. SHY (0xF0) is mapped to '-' so no byte is left undefined.
const CP858_HIGH: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈ€ÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´-±‗¾¶§÷¸°¨·¹³²■\u{00a0}";

/// One character to its code-page byte; `None` when the code page has no such glyph (printed as '?').
pub fn cp858(c: char) -> Option<u8> {
    let u = c as u32;
    if (0x20..0x7f).contains(&u) { return Some(u as u8); }
    if u < 0x20 || u == 0x7f { return None; }
    CP858_HIGH.chars().position(|x| x == c).map(|i| 0x80 + i as u8)
}

/// Text to printable bytes. Control characters vanish; unmappable characters become '?'.
pub fn encode_text(t: &str) -> Vec<u8> {
    t.chars().take(MAX_LINE_CHARS).filter(|c| !c.is_control()).map(|c| cp858(c).unwrap_or(b'?')).collect()
}

/// Nearest-neighbour fit of a 1-bit image to `max_w` dots wide (never upscales).
pub fn fit_logo(w: u32, h: u32, px: &[bool], max_w: u32) -> (u32, u32, Vec<bool>) {
    if w <= max_w { return (w, h, px.to_vec()); }
    let nh = ((h as u64 * max_w as u64) / w as u64).max(1) as u32;
    let mut out = Vec::with_capacity((max_w * nh) as usize);
    for y in 0..nh {
        let sy = ((y as u64 * h as u64) / nh as u64) as usize;
        for x in 0..max_w {
            let sx = ((x as u64 * w as u64) / max_w as u64) as usize;
            out.push(px[sy * w as usize + sx]);
        }
    }
    (max_w, nh, out)
}

fn valid_barcode(kind: &BarKind, d: &str) -> bool {
    match kind {
        BarKind::Ean13 => (d.len() == 12 || d.len() == 13) && d.bytes().all(|b| b.is_ascii_digit()),
        BarKind::Code39 => !d.is_empty() && d.len() <= 40 && d.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase() || b" -.$/+%".contains(&b)),
        BarKind::Code128 => !d.is_empty() && d.len() <= 40 && d.bytes().all(|b| (0x20..0x7f).contains(&b)),
    }
}

/// Elements to bytes for a profile. Fails (never truncates silently) on over-limit input or invalid barcode data.
pub fn render(p: &Profile, elems: &[Elem]) -> Result<Rendered, String> {
    if elems.len() > MAX_ELEMS { return Err("ESCPOS_TOO_MANY_ELEMENTS".into()); }
    let mut o: Vec<u8> = vec![0x1b, 0x40, 0x1b, 0x74, p.codepage]; // ESC @ ; ESC t n
    let mut skipped: Vec<&'static str> = vec![];
    let skip = |s: &'static str, v: &mut Vec<&'static str>| if !v.contains(&s) { v.push(s); };
    for e in elems {
        match e {
            Elem::Text { t, bold, double } => {
                if *double { o.extend([0x1d, 0x21, 0x01]); } // double height only: the column count stays true
                if *bold { o.extend([0x1b, 0x45, 1]); }
                o.extend(encode_text(t));
                o.push(0x0a);
                if *bold { o.extend([0x1b, 0x45, 0]); }
                if *double { o.extend([0x1d, 0x21, 0x00]); }
            }
            Elem::Feed(n) => o.extend(std::iter::repeat_n(0x0a, (*n).min(10) as usize)),
            Elem::Logo { w, h, px } => {
                if !p.raster { skip("logo", &mut skipped); continue; }
                if *w == 0 || *h == 0 || px.len() != (*w as usize) * (*h as usize) { return Err("ESCPOS_LOGO".into()); }
                let (w, h, px) = fit_logo(*w, *h, px, p.dots);
                let bytes_w = w.div_ceil(8) as usize;
                o.extend([0x1b, 0x61, 1]); // centre
                let mut row = 0;
                while row < h {
                    let rows = BAND_ROWS.min(h - row);
                    o.extend([0x1d, 0x76, 0x30, 0, (bytes_w & 0xff) as u8, (bytes_w >> 8) as u8, (rows & 0xff) as u8, (rows >> 8) as u8]);
                    for y in row..row + rows {
                        for bx in 0..bytes_w {
                            let mut b = 0u8;
                            for bit in 0..8 { let x = bx * 8 + bit; if x < w as usize && px[y as usize * w as usize + x] { b |= 0x80 >> bit; } }
                            o.push(b);
                        }
                    }
                    row += rows;
                }
                o.extend([0x1b, 0x61, 0]);
            }
            Elem::Qr(data) => {
                if !p.qr { skip("qr", &mut skipped); continue; }
                if data.is_empty() || data.len() > MAX_QR_BYTES { return Err("ESCPOS_QR_SIZE".into()); }
                let n = data.len() + 3;
                o.extend([0x1b, 0x61, 1]);
                o.extend([0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0]); // model 2
                o.extend([0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x43, 6]); // module size
                o.extend([0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31]); // error correction M
                o.extend([0x1d, 0x28, 0x6b, (n & 0xff) as u8, (n >> 8) as u8, 0x31, 0x50, 0x30]);
                o.extend(data.bytes());
                o.extend([0x1d, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30]); // print
                o.extend([0x1b, 0x61, 0, 0x0a]);
            }
            Elem::Barcode { kind, data } => {
                if !p.barcode { skip("barcode", &mut skipped); continue; }
                if !valid_barcode(kind, data) { return Err("ESCPOS_BARCODE_DATA".into()); }
                o.extend([0x1b, 0x61, 1, 0x1d, 0x48, 2, 0x1d, 0x68, 80, 0x1d, 0x77, 2]); // centre, text below, height 80, width 2
                match kind {
                    BarKind::Code128 => { o.extend([0x1d, 0x6b, 73, (data.len() + 2) as u8, 0x7b, 0x42]); o.extend(data.bytes()); }
                    BarKind::Ean13 => { o.extend([0x1d, 0x6b, 67, data.len() as u8]); o.extend(data.bytes()); }
                    BarKind::Code39 => { o.extend([0x1d, 0x6b, 69, data.len() as u8]); o.extend(data.bytes()); }
                }
                o.extend([0x1b, 0x61, 0, 0x0a]);
            }
            Elem::Cut => {
                if p.cut { o.extend([0x1d, 0x56, 66, 3]); } // feed to the cutting position, partial cut
                else { skip("cut", &mut skipped); o.extend([0x0a; 4]); } // tear-off margin instead
            }
        }
        if o.len() > MAX_BYTES { return Err("ESCPOS_TOO_LARGE".into()); }
    }
    Ok(Rendered { bytes: o, skipped })
}

/// An issued document (layout lines + optional logo) to elements, ending with a feed and a cut.
pub fn from_lines(lines: &[Line], logo: Option<(u32, u32, Vec<bool>)>) -> Vec<Elem> {
    let mut out = Vec::with_capacity(lines.len() + 2);
    for l in lines {
        match l {
            Line::Logo { .. } => if let Some((w, h, px)) = &logo { out.push(Elem::Logo { w: *w, h: *h, px: px.clone() }); out.push(Elem::Feed(1)); },
            Line::Text { t, b } => out.push(Elem::Text { t: t.clone(), bold: b & 1 == 1, double: b & 2 == 2 }),
            // F05-B: the code (skipped and reported when the profile lacks it), then its text form, always printed.
            Line::Code { code, kind, t, b } => {
                out.push(if kind == "QR" { Elem::Qr(code.clone()) } else { Elem::Barcode { kind: BarKind::Code128, data: code.clone() } });
                out.push(Elem::Text { t: t.clone(), bold: b & 1 == 1, double: false });
            }
        }
    }
    out.push(Elem::Feed(2));
    out.push(Elem::Cut);
    out
}

/// Extra elements of the printer test page: they exercise QR and barcode when the profile declares them.
pub fn test_extras() -> Vec<Elem> {
    vec![Elem::Feed(1), Elem::Qr("RUNLY-DEVICE-TEST".into()), Elem::Barcode { kind: BarKind::Code128, data: "RUNLY0001".into() }, Elem::Barcode { kind: BarKind::Ean13, data: "400638133393".into() }]
}

/// Test page: layout lines (ruler and accents) + QR + barcodes, then the cut.
pub fn test_page(lines: &[Line]) -> Vec<Elem> {
    let mut e = from_lines(lines, None);
    let at = e.len() - 2; // before the closing feed and cut
    for (i, x) in test_extras().into_iter().enumerate() { e.insert(at + i, x); }
    e
}

pub fn capabilities(p: &Profile) -> serde_json::Value {
    serde_json::json!({ "text": true, "bold": true, "accents": true, "raster": p.raster, "qr": p.qr, "barcode": p.barcode, "cut": p.cut, "drawer": p.drawer, "status": false })
}

pub fn describe(p: &Profile) -> serde_json::Value {
    serde_json::json!({ "id": p.id, "label": p.label, "paperMm": p.paper_mm, "columns": p.columns, "dots": p.dots, "codepage": "PC858", "capabilities": capabilities(p) })
}

/// Bounded drawer-kick pulse (ESC p m t1 t2). Pin and timings come from the device configuration after validation, never from
/// a caller: pin 2 or 5, on 20-240 ms, off 20-500 ms. A profile that does not declare the command refuses.
pub fn drawer_pulse(p: &Profile, pin: i64, on_ms: i64, off_ms: i64) -> Result<Vec<u8>, String> {
    if !p.drawer { return Err("DRAWER_UNSUPPORTED_BY_PROFILE".into()); }
    let m = match pin { 2 => 0u8, 5 => 1u8, _ => return Err("DRAWER_PIN".into()) };
    if !(20..=240).contains(&on_ms) || !(20..=500).contains(&off_ms) { return Err("DRAWER_PULSE".into()); }
    Ok(vec![0x1b, 0x70, m, (on_ms / 2) as u8, (off_ms / 2) as u8])
}
