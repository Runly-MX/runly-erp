//! F04-D CP3: professional labels. Separate concepts: a closed DOCUMENT (template id + typed fields), a TEMPLATE (layout in
//! millimetres, code-defined), a PROFILE (size, dpi, gap, margins, orientation, language, declared capabilities), the
//! GENERATOR (ZPL or TSPL bytes), the TRANSPORT and the JOB (F04-B persistent queue). Data never becomes a command:
//!  - control characters and line breaks are refused, every field has a length limit and a charset;
//!  - ZPL: field data always goes through ^FH hex escapes under ^CI28 (UTF-8), so ^ ~ _ and anything non-trivial is inert;
//!  - TSPL: strings are code page 1252 inside double quotes; a double quote becomes an apostrophe, unmappable characters
//!    become '?', and both are reported to the person in the preview.
//! No command that changes permanent printer settings is ever generated (no ^JU, ~JS, SET, darkness or speed); TSPL SIZE
//! and GAP describe the current label and some printers keep them as their current values (documented risk).
//! Sources: Zebra ZPL II Programming Guide (^XA ^XZ ^CI28 ^PW ^LL ^LH ^PO ^FO ^A0 ^FH ^FD ^FS ^BY ^BC ^BE ^BQ ^GB ^PQ);
//! TSC TSPL/TSPL2 Programming Manual (SIZE GAP DIRECTION REFERENCE CODEPAGE CLS TEXT BARCODE QRCODE BAR BOX PRINT).
use serde_json::{json, Value};

pub const LANGS: [&str; 2] = ["ZPL", "TSPL"];
pub const MAX_QTY: i64 = 500;
/// More labels than this in one request need a supervisor.
pub const SUPERVISOR_QTY: i64 = 50;
const MAX_BYTES: usize = 64 * 1024;

// ---- profile --------------------------------------------------------------------------------------------------------
pub fn check_profile(o: &Value) -> Result<Value, String> {
    let lang = o["language"].as_str().filter(|l| LANGS.contains(l)).ok_or("INVALID_ARG:language")?;
    let dpi = o["dpi"].as_i64().unwrap_or(203);
    if ![203, 300].contains(&dpi) { return Err("INVALID_ARG:dpi".into()); }
    let num = |k: &str, d: i64, lo: i64, hi: i64| -> Result<i64, String> { let v = o[k].as_i64().unwrap_or(d); if (lo..=hi).contains(&v) { Ok(v) } else { Err(format!("INVALID_ARG:{k}")) } };
    let (w, h, gap, margin) = (num("widthMm", 50, 20, 110)?, num("heightMm", 30, 10, 200)?, num("gapMm", 2, 0, 10)?, num("marginMm", 1, 0, 5)?);
    let orientation = o["orientation"].as_str().unwrap_or("NORMAL");
    if !["NORMAL", "INVERTED"].contains(&orientation) { return Err("INVALID_ARG:orientation".into()); }
    // Declared by the person configuring it (the printer's datasheet); never "verified" until someone saw a test label.
    let caps = ["code128", "ean13", "qr"].iter().filter(|c| o["declared"][**c].as_bool().unwrap_or(true)).map(|c| json!(c)).collect::<Vec<_>>();
    Ok(json!({ "language": lang, "dpi": dpi, "widthMm": w, "heightMm": h, "gapMm": gap, "marginMm": margin, "orientation": orientation, "declared": caps, "verified": [] }))
}

// ---- document fields ------------------------------------------------------------------------------------------------
fn clean_text(v: &Value, k: &str, max: usize, required: bool) -> Result<Option<String>, String> {
    let Some(s) = v[k].as_str().map(str::trim).filter(|s| !s.is_empty()) else { return if required { Err(format!("LABEL_FIELD_REQUIRED:{k}")) } else { Ok(None) } };
    if s.chars().any(char::is_control) { return Err(format!("LABEL_FIELD_CONTROL_CHAR:{k}")); }
    if s.chars().count() > max { return Err(format!("LABEL_FIELD_TOO_LONG:{k}")); }
    Ok(Some(s.to_string()))
}
fn ean13(s: &str) -> Result<String, String> {
    if !(s.len() == 12 || s.len() == 13) || !s.bytes().all(|b| b.is_ascii_digit()) { return Err("LABEL_BARCODE_INVALID:EAN13".into()); }
    let d: Vec<u32> = s.bytes().map(|b| u32::from(b - b'0')).collect();
    let sum: u32 = d[..12].iter().enumerate().map(|(i, x)| if i % 2 == 0 { *x } else { x * 3 }).sum();
    let check = (10 - sum % 10) % 10;
    if s.len() == 13 && d[12] != check { return Err("LABEL_BARCODE_CHECK_DIGIT".into()); }
    Ok(format!("{}{check}", &s[..12]))
}
fn code128(s: &str) -> Result<String, String> {
    if s.is_empty() || s.len() > 40 || !s.bytes().all(|b| (0x20..0x7f).contains(&b) && b != b'"') { return Err("LABEL_BARCODE_INVALID:CODE128".into()); }
    Ok(s.to_string())
}

/// The six reference templates and the fields each one needs. `product` templates read their data from the local catalog.
pub const TEMPLATES: [(&str, &str, bool); 6] = [
    ("PRODUCT_PRICE", "Producto con precio", true), ("PRODUCT_BARCODE", "Producto con codigo de barras", true), ("INVENTORY_SKU", "Inventario con SKU", true),
    ("ASSET_ID", "Activo con numero de activo", false), ("EQUIPMENT_SERIAL", "Equipo con numero de serie", false), ("LOGISTICS_SIMPLE", "Logistica simple", false),
];
pub fn templates() -> Value { json!(TEMPLATES.iter().map(|(id, name, product)| json!({ "id": id, "name": name, "usesCatalog": product })).collect::<Vec<_>>()) }

/// Validates the closed document. `item` is the catalog row for product templates (its values win over anything sent).
pub fn document(template: &str, f: &Value, item: Option<&Value>) -> Result<Value, String> {
    let (_, _, product) = TEMPLATES.iter().find(|t| t.0 == template).ok_or("LABEL_TEMPLATE_UNKNOWN")?;
    let src = if *product { item.ok_or("LABEL_ITEM_REQUIRED")? } else { f };
    let mut d = json!({ "template": template });
    match template {
        "PRODUCT_PRICE" | "PRODUCT_BARCODE" | "INVENTORY_SKU" => {
            let name = clean_text(src, "name", 120, true)?.unwrap_or_default();
            let variant = clean_text(src, "variantLabel", 60, false)?;
            d["name"] = json!(match variant { Some(v) => format!("{name} {v}"), None => name });
            d["sku"] = json!(clean_text(src, "sku", 40, true)?);
            if template == "PRODUCT_PRICE" || template == "PRODUCT_BARCODE" {
                let price = src["price"].as_str().filter(|p| crate::money::cents(p).is_ok()).ok_or("LABEL_PRICE_MISSING")?;
                d["price"] = json!(price);
                d["currency"] = json!(src["currency"].as_str().filter(|c| c.len() == 3 && c.bytes().all(|b| b.is_ascii_uppercase())).unwrap_or("MXN"));
            }
            if template == "PRODUCT_BARCODE" {
                let b = src["barcode"].as_str().filter(|b| !b.is_empty()).ok_or("LABEL_BARCODE_MISSING")?;
                let ean = b.len() == 13 && b.bytes().all(|x| x.is_ascii_digit());
                d["barcode"] = json!(if ean { ean13(b)? } else { code128(b)? });
                d["symbology"] = json!(if ean { "EAN13" } else { "CODE128" });
            }
            if template == "INVENTORY_SKU" { d["barcode"] = json!(code128(d["sku"].as_str().unwrap_or(""))?); d["symbology"] = json!("CODE128"); }
        }
        "ASSET_ID" => {
            d["name"] = json!(clean_text(f, "name", 60, false)?);
            let id = clean_text(f, "assetId", 40, true)?.unwrap_or_default();
            d["qr"] = json!(code128(&id)?); d["assetId"] = json!(id);
        }
        "EQUIPMENT_SERIAL" => {
            d["name"] = json!(clean_text(f, "name", 60, true)?);
            let s = clean_text(f, "serial", 40, true)?.unwrap_or_default();
            d["barcode"] = json!(code128(&s)?); d["symbology"] = json!("CODE128"); d["serial"] = json!(s);
        }
        "LOGISTICS_SIMPLE" => {
            d["text1"] = json!(clean_text(f, "text1", 60, true)?); d["text2"] = json!(clean_text(f, "text2", 60, false)?);
            d["barcode"] = json!(code128(&clean_text(f, "barcode", 40, true)?.unwrap_or_default())?); d["symbology"] = json!("CODE128");
        }
        _ => return Err("LABEL_TEMPLATE_UNKNOWN".into()),
    }
    Ok(d)
}

// ---- layout ---------------------------------------------------------------------------------------------------------
#[derive(Debug, Clone, PartialEq)]
pub enum El { Text { x: f64, y: f64, h: f64, text: String }, Barcode { x: f64, y: f64, h: f64, sym: &'static str, data: String }, Qr { x: f64, y: f64, size: f64, data: String }, Line { x: f64, y: f64, w: f64, t: f64 } }

/// Wraps `s` into at most `lines` lines of `max` characters (word boundaries when possible); overflow ends with "...".
fn wrap(s: &str, max: usize, lines: usize) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let mut cur = String::new();
    for w in s.split_whitespace() {
        let candidate = if cur.is_empty() { w.to_string() } else { format!("{cur} {w}") };
        if candidate.chars().count() <= max { cur = candidate; continue; }
        if !cur.is_empty() { out.push(std::mem::take(&mut cur)); }
        let mut rest: Vec<char> = w.chars().collect();
        while rest.len() > max { out.push(rest.drain(..max).collect()); }
        cur = rest.into_iter().collect();
    }
    if !cur.is_empty() { out.push(cur); }
    if out.len() > lines {
        out.truncate(lines);
        let last = out.last_mut().unwrap();
        let keep: String = last.chars().take(max.saturating_sub(3)).collect();
        *last = format!("{keep}...");
    }
    out
}

/// Template layout in millimetres inside the printable area (label minus margins). Text height h in mm; ~0.6 h per char.
pub fn layout(d: &Value, p: &Value) -> Result<Vec<El>, String> {
    let m = p["marginMm"].as_f64().unwrap_or(1.0);
    let (w, h) = (p["widthMm"].as_f64().unwrap_or(50.0) - 2.0 * m, p["heightMm"].as_f64().unwrap_or(30.0) - 2.0 * m);
    let chars = |th: f64| ((w / (th * 0.6)).floor() as usize).max(4);
    let s = |k: &str| d[k].as_str().unwrap_or("").to_string();
    let mut out = vec![];
    let mut y = 0.0;
    let text = |out: &mut Vec<El>, y: &mut f64, t: &str, th: f64, lines: usize| { for l in wrap(t, chars(th), lines) { out.push(El::Text { x: 0.0, y: *y, h: th, text: l }); *y += th * 1.25; } };
    let th = (h / 8.0).clamp(2.0, 6.0);
    let sym = |d: &Value| if d["symbology"] == "EAN13" { "EAN13" } else { "CODE128" };
    match d["template"].as_str().unwrap_or("") {
        "PRODUCT_PRICE" => {
            text(&mut out, &mut y, &s("name"), th, 2);
            let big = (th * 2.0).min(h - y - th).max(2.0);
            text(&mut out, &mut y, &format!("${} {}", s("price"), s("currency")), big, 1);
            text(&mut out, &mut y, &s("sku"), th * 0.7, 1);
        }
        "PRODUCT_BARCODE" | "INVENTORY_SKU" | "EQUIPMENT_SERIAL" | "LOGISTICS_SIMPLE" => {
            match d["template"].as_str().unwrap_or("") {
                "PRODUCT_BARCODE" => { text(&mut out, &mut y, &s("name"), th, 1); text(&mut out, &mut y, &format!("${} {}", s("price"), s("currency")), th, 1); }
                "INVENTORY_SKU" => { text(&mut out, &mut y, &s("name"), th, 1); text(&mut out, &mut y, &format!("SKU {}", s("sku")), th, 1); }
                "EQUIPMENT_SERIAL" => { text(&mut out, &mut y, &s("name"), th, 1); text(&mut out, &mut y, &format!("Serie {}", s("serial")), th, 1); }
                _ => { out.push(El::Line { x: 0.0, y: 0.0, w, t: 0.3 }); y = 0.8; text(&mut out, &mut y, &s("text1"), th, 1); if !s("text2").is_empty() { text(&mut out, &mut y, &s("text2"), th * 0.8, 1); } }
            }
            let bh = (h - y - th).max(0.0);
            if bh < 5.0 { return Err("LABEL_TOO_SMALL".into()); }
            out.push(El::Barcode { x: 0.0, y, h: bh, sym: sym(d), data: s("barcode") });
        }
        "ASSET_ID" => {
            let size = h.min(w * 0.45);
            out.push(El::Qr { x: 0.0, y: 0.0, size, data: s("qr") });
            let x = size + 1.5;
            let tw = w - x;
            if tw < 10.0 { return Err("LABEL_TOO_SMALL".into()); }
            let n = ((tw / (th * 0.6)).floor() as usize).max(4);
            let mut yy = 0.0;
            for (t, k) in [("Numero de activo".to_string(), 0.7), (s("assetId"), 1.0), (s("name"), 0.8)] {
                for l in wrap(&t, n, 2) { out.push(El::Text { x, y: yy, h: th * k, text: l }); yy += th * k * 1.25; }
            }
        }
        _ => return Err("LABEL_TEMPLATE_UNKNOWN".into()),
    }
    Ok(out)
}

// ---- generators -----------------------------------------------------------------------------------------------------
fn dots(mm: f64, dpi: i64) -> i64 { (mm * dpi as f64 / 25.4).round() as i64 }
/// ZPL ^FH escape: only [A-Za-z0-9 .,-/:#()+] stays literal; every other UTF-8 byte becomes _XX.
fn zpl_fd(s: &str) -> String {
    let mut o = String::new();
    for b in s.as_bytes() { if b.is_ascii_alphanumeric() || b" .,-/:#()+$".contains(b) { o.push(*b as char) } else { o.push_str(&format!("_{b:02X}")) } }
    o
}
/// TSPL string content in code page 1252: '"' -> '\'', unmappable -> '?'. Returns the bytes and how many were replaced.
fn tspl_str(s: &str) -> (Vec<u8>, usize) {
    let mut replaced = 0;
    let b = s.chars().map(|c| match c { '"' => { replaced += 1; b'\'' } ' '..='~' => c as u8, '\u{a0}'..='\u{ff}' => c as u32 as u8, _ => { replaced += 1; b'?' } }).collect();
    (b, replaced)
}
fn module(dpi: i64) -> i64 { if dpi >= 300 { 3 } else { 2 } }
fn code128_width(data: &str, dpi: i64) -> i64 { (11 * data.len() as i64 + 35) * module(dpi) }

pub struct Rendered { pub bytes: Vec<u8>, pub replaced: usize }

/// Generates the job bytes for `qty` labels. Positions are clipped to the printable area and checked to fit.
pub fn render(d: &Value, p: &Value, qty: i64) -> Result<Rendered, String> {
    if !(1..=MAX_QTY).contains(&qty) { return Err("LABEL_QTY_OUT_OF_RANGE".into()); }
    let els = layout(d, p)?;
    let dpi = p["dpi"].as_i64().unwrap_or(203);
    let (m, wmm, hmm) = (p["marginMm"].as_f64().unwrap_or(1.0), p["widthMm"].as_f64().unwrap_or(50.0), p["heightMm"].as_f64().unwrap_or(30.0));
    let printable = dots(wmm - 2.0 * m, dpi);
    for e in &els { if let El::Barcode { sym: "CODE128", data, .. } = e { if code128_width(data, dpi) > printable { return Err("LABEL_BARCODE_TOO_WIDE".into()); } } }
    let inverted = p["orientation"] == "INVERTED";
    let mut replaced = 0;
    let bytes = match p["language"].as_str() {
        Some("ZPL") => {
            let mut z = format!("^XA\r\n^CI28\r\n^PW{}\r\n^LL{}\r\n^LH{},{}\r\n^PO{}\r\n", dots(wmm, dpi), dots(hmm, dpi), dots(m, dpi), dots(m, dpi), if inverted { "I" } else { "N" });
            for e in &els {
                z += &match e {
                    El::Text { x, y, h, text } => format!("^FO{},{}^A0N,{},{}^FH^FD{}^FS\r\n", dots(*x, dpi), dots(*y, dpi), dots(*h, dpi), dots(*h, dpi), zpl_fd(text)),
                    El::Barcode { x, y, h, sym: "EAN13", data } => format!("^FO{},{}^BY{}^BEN,{},Y,N^FD{}^FS\r\n", dots(*x, dpi), dots(*y, dpi), module(dpi), dots(*h * 0.75, dpi), &data[..12]),
                    El::Barcode { x, y, h, data, .. } => format!("^FO{},{}^BY{}^BCN,{},Y,N,N^FH^FD{}^FS\r\n", dots(*x, dpi), dots(*y, dpi), module(dpi), dots(*h * 0.75, dpi), zpl_fd(data)),
                    El::Qr { x, y, size, data } => format!("^FO{},{}^BQN,2,{}^FH^FDQA,{}^FS\r\n", dots(*x, dpi), dots(*y, dpi), (dots(*size, dpi) / 33).clamp(1, 10), zpl_fd(data)),
                    El::Line { x, y, w, t } => format!("^FO{},{}^GB{},{},{}^FS\r\n", dots(*x, dpi), dots(*y, dpi), dots(*w, dpi), dots(*t, dpi).max(1), dots(*t, dpi).max(1)),
                };
            }
            z += &format!("^PQ{qty}\r\n^XZ\r\n");
            z.into_bytes()
        }
        Some("TSPL") => {
            let (ox, oy) = (dots(m, dpi), dots(m, dpi));
            let mut t: Vec<u8> = format!("SIZE {wmm} mm,{hmm} mm\r\nGAP {} mm,0 mm\r\nDIRECTION {}\r\nREFERENCE 0,0\r\nCODEPAGE 1252\r\nCLS\r\n", p["gapMm"].as_i64().unwrap_or(2), if inverted { 1 } else { 0 }).into_bytes();
            let mut q = |s: &str, t: &mut Vec<u8>| { let (b, r) = tspl_str(s); replaced += r; t.push(b'"'); t.extend(b); t.push(b'"'); };
            for e in &els {
                match e {
                    El::Text { x, y, h, text } => {
                        // Scalable font "0": height in dots via multipliers is printer-specific; use font "3" (24 dots) scaled.
                        let mul = (dots(*h, dpi) / 24).clamp(1, 10);
                        t.extend(format!("TEXT {},{},\"3\",0,{mul},{mul},", ox + dots(*x, dpi), oy + dots(*y, dpi)).bytes()); q(text, &mut t);
                    }
                    El::Barcode { x, y, h, sym, data } => {
                        let (kind, d) = if *sym == "EAN13" { ("EAN13", &data[..12]) } else { ("128", data.as_str()) };
                        t.extend(format!("BARCODE {},{},\"{kind}\",{},1,0,{},{},", ox + dots(*x, dpi), oy + dots(*y, dpi), dots(*h * 0.75, dpi), module(dpi), module(dpi) * 2).bytes()); q(d, &mut t);
                    }
                    El::Qr { x, y, size, data } => { t.extend(format!("QRCODE {},{},M,{},A,0,", ox + dots(*x, dpi), oy + dots(*y, dpi), (dots(*size, dpi) / 33).clamp(1, 10)).bytes()); q(data, &mut t); }
                    El::Line { x, y, w, t: th } => t.extend(format!("BAR {},{},{},{}", ox + dots(*x, dpi), oy + dots(*y, dpi), dots(*w, dpi), dots(*th, dpi).max(1)).bytes()),
                }
                t.extend(b"\r\n");
            }
            t.extend(format!("PRINT {qty}\r\n").bytes());
            t
        }
        _ => return Err("INVALID_ARG:language".into()),
    };
    if bytes.len() > MAX_BYTES { return Err("LABEL_TOO_LARGE".into()); }
    Ok(Rendered { bytes, replaced })
}

/// Preview: the element list in millimetres (what the page draws, approximately) plus the generated commands as text.
pub fn preview(d: &Value, p: &Value, qty: i64) -> Result<Value, String> {
    let els = layout(d, p)?;
    let r = render(d, p, qty)?;
    let el = |e: &El| match e {
        El::Text { x, y, h, text } => json!({ "type": "TEXT", "x": x, "y": y, "h": h, "text": text }),
        El::Barcode { x, y, h, sym, data } => json!({ "type": "BARCODE", "x": x, "y": y, "h": h, "symbology": sym, "data": data }),
        El::Qr { x, y, size, data } => json!({ "type": "QR", "x": x, "y": y, "size": size, "data": data }),
        El::Line { x, y, w, t } => json!({ "type": "LINE", "x": x, "y": y, "w": w, "t": t }),
    };
    Ok(json!({ "elements": els.iter().map(el).collect::<Vec<_>>(), "widthMm": p["widthMm"], "heightMm": p["heightMm"], "marginMm": p["marginMm"], "language": p["language"], "dpi": p["dpi"],
        "commands": String::from_utf8_lossy(&r.bytes), "bytes": r.bytes.len(), "replacedChars": r.replaced, "quantity": qty }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn prof(lang: &str, dpi: i64) -> Value { check_profile(&json!({ "language": lang, "dpi": dpi, "widthMm": 50, "heightMm": 30 })).unwrap() }
    fn item() -> Value { json!({ "name": "Cafe de olla 500 g", "sku": "CAF-500", "barcode": "7501234567893", "price": "89.50", "currency": "MXN" }) }

    #[test]
    fn six_templates_render_in_both_languages_and_both_densities() {
        let f = json!({ "name": "Laptop", "assetId": "ACT-0042", "serial": "SN12345", "text1": "Destino: Bodega 3", "text2": "Ref 991", "barcode": "PKG-2026-0001" });
        for (t, _, product) in TEMPLATES {
            let d = document(t, &f, product.then(item).as_ref()).unwrap_or_else(|e| panic!("{t}: {e}"));
            for (lang, dpi) in [("ZPL", 203), ("ZPL", 300), ("TSPL", 203), ("TSPL", 300)] {
                let r = render(&d, &prof(lang, dpi), 3).unwrap_or_else(|e| panic!("{t} {lang} {dpi}: {e}"));
                let s = String::from_utf8_lossy(&r.bytes);
                if lang == "ZPL" { assert!(s.starts_with("^XA") && s.ends_with("^PQ3\r\n^XZ\r\n") && s.matches("^XA").count() == 1, "{t}: {s}"); }
                else { assert!(s.starts_with("SIZE 50 mm,30 mm") && s.ends_with("PRINT 3\r\n") && s.matches("PRINT").count() == 1, "{t}: {s}"); }
            }
        }
        let d = document("PRODUCT_BARCODE", &json!({}), Some(&item())).unwrap();
        let z = String::from_utf8(render(&d, &prof("ZPL", 203), 1).unwrap().bytes).unwrap();
        assert!(z.contains("^BEN,") && z.contains("^FD750123456789^FS"), "EAN-13 sends 12 digits, the printer adds the check digit: {z}");
    }

    #[test]
    fn data_never_becomes_a_command() {
        let evil = json!({ "name": "^PQ9~JA \"PRINT 9\" _5E", "serial": "SN1^XZ", "text1": "x", "barcode": "B1", "assetId": "A1" });
        let d = document("EQUIPMENT_SERIAL", &evil, None).unwrap();
        let z = String::from_utf8(render(&d, &prof("ZPL", 203), 1).unwrap().bytes).unwrap();
        assert_eq!((z.matches("^XA").count(), z.matches("^XZ").count(), z.matches("^PQ").count(), z.matches('~').count()), (1, 1, 1, 0), "{z}");
        assert!(z.contains("_5EPQ9_7EJA _22PRINT 9_22 _5F5E") && z.contains("^FDSN1_5EXZ^FS"), "{z}");
        let t = render(&d, &prof("TSPL", 203), 1).unwrap();
        let s = String::from_utf8_lossy(&t.bytes);
        assert_eq!(s.matches("PRINT ").count(), 2, "only the real PRINT line plus the inert text inside quotes: {s}");
        assert_eq!(s.lines().filter(|l| l.starts_with("PRINT")).count(), 1);
        assert!(t.replaced >= 2, "the two quotes were replaced and reported");
        for bad in ["a\nPRINT 9", "a\rb", "a\tb", "a\u{1b}b", "a\u{85}b"] { assert!(document("EQUIPMENT_SERIAL", &json!({ "name": bad, "serial": "S" }), None).unwrap_err().starts_with("LABEL_FIELD_CONTROL_CHAR"), "{bad:?}"); }
        assert!(document("EQUIPMENT_SERIAL", &json!({ "name": "x".repeat(61), "serial": "S" }), None).unwrap_err().starts_with("LABEL_FIELD_TOO_LONG"));
        assert!(document("EQUIPMENT_SERIAL", &json!({ "name": "x", "serial": "S\"1" }), None).is_err(), "a quote in barcode data is refused");
        assert!(document("PRODUCT_BARCODE", &json!({}), Some(&json!({ "name": "x", "sku": "s", "price": "1.00", "barcode": "7501234567890" }))).unwrap_err() == "LABEL_BARCODE_CHECK_DIGIT");
    }

    #[test]
    fn unicode_limits_and_profiles() {
        let d = document("EQUIPMENT_SERIAL", &json!({ "name": "Ñandú café 漢字 😀", "serial": "S1" }), None).unwrap();
        let z = String::from_utf8(render(&d, &prof("ZPL", 203), 1).unwrap().bytes).unwrap();
        assert!(z.contains("_C3_91and_C3_BA") && z.is_ascii(), "UTF-8 bytes hex-escaped under ^CI28: {z}");
        let t = render(&d, &prof("TSPL", 203), 1).unwrap();
        assert!(t.bytes.windows(4).any(|w| w == [0xD1, b'a', b'n', b'd']) && t.replaced == 3, "Latin-1 kept in cp1252, CJK and emoji replaced ({})", t.replaced);
        assert!(render(&d, &prof("ZPL", 203), 0).is_err() && render(&d, &prof("ZPL", 203), 501).is_err());
        let long = document("LOGISTICS_SIMPLE", &json!({ "text1": "x", "barcode": "A".repeat(40) }), None).unwrap();
        assert_eq!(render(&long, &prof("ZPL", 203), 1).err().as_deref(), Some("LABEL_BARCODE_TOO_WIDE"));
        for bad in [json!({ "language": "EPL" }), json!({ "language": "ZPL", "dpi": 600 }), json!({ "language": "ZPL", "widthMm": 500 }), json!({ "language": "ZPL", "orientation": "SIDEWAYS" })] { assert!(check_profile(&bad).is_err(), "{bad}"); }
        assert_eq!(check_profile(&json!({ "language": "ZPL", "declared": { "qr": false } })).unwrap()["declared"], json!(["code128", "ean13"]));
        assert_eq!(wrap("uno dos tres cuatro cinco seis", 9, 2), vec!["uno dos", "tres..."]);
    }
}
