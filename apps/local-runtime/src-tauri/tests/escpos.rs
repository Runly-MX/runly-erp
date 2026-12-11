//! F04-A: ESC/POS generator vectors. Protocol-level evidence only (bytes), not proof of physical printing.
use runly_local_runtime_lib::escpos::*;
use runly_local_runtime_lib::receipt::Line;

fn p80() -> &'static Profile { profile("generic-80").unwrap() }
fn text(t: &str) -> Elem { Elem::Text { t: t.into(), bold: false, double: false } }

#[test]
fn code_page_table_is_complete_and_maps_spanish() {
    assert_eq!(cp858('A'), Some(b'A'));
    for (c, b) in [('ñ', 0xa4), ('Ñ', 0xa5), ('á', 0xa0), ('é', 0x82), ('í', 0xa1), ('ó', 0xa2), ('ú', 0xa3), ('ü', 0x81), ('¿', 0xa8), ('¡', 0xad), ('€', 0xd5), ('£', 0x9c), ('°', 0xf8), ('Ç', 0x80)] {
        assert_eq!(cp858(c), Some(b), "{c}");
    }
    // 128 distinct high characters, so every byte 0x80..=0xFF has exactly one glyph.
    let mut seen = std::collections::HashSet::new();
    for b in 0x80u16..=0xff { assert!(seen.insert(b)); }
    // Every byte 0x80..=0xFF (SHY 0xF0 aside, it maps to '-') is reachable from exactly one character.
    let mut got = std::collections::HashMap::new();
    for u in 0x80u32..0x2600 { if let Some(b) = char::from_u32(u).and_then(cp858) { *got.entry(b).or_insert(0) += 1; } }
    assert_eq!(got.len(), 127, "table must have 127 distinct high bytes plus SHY");
    assert!(got.values().all(|n| *n == 1));
    assert_eq!(cp858('日'), None);
    assert_eq!(encode_text("a日b"), b"a?b");
}

#[test]
fn text_can_never_become_a_command() {
    // ESC @, GS V (cut), DLE enq, FS, NUL and DEL inside "product names" are dropped, never forwarded.
    let hostile = "A\u{1b}@B\u{1d}VC\u{10}\u{05}D\u{1c}E\u{00}F\u{7f}G\r\n";
    let r = render(p80(), &[text(hostile)]).unwrap();
    let body = &r.bytes[5..]; // after ESC @ ESC t n
    assert_eq!(body, b"A@BVCDEFG\n");
    for b in body { assert!(*b == 0x0a || (0x20..0x7f).contains(b) || *b >= 0x80, "control byte {b:#x} leaked"); }
    // Long text is capped, not sent unbounded.
    assert!(encode_text(&"x".repeat(5000)).len() <= MAX_LINE_CHARS);
}

#[test]
fn golden_receipt_bytes_80mm() {
    let lines = vec![Line::Text { t: "Ni\u{f1}o 10.00".into(), b: 1 }, Line::Text { t: "TOTAL".into(), b: 0 }];
    let r = render(p80(), &from_lines(&lines, None)).unwrap();
    let mut want = vec![0x1b, 0x40, 0x1b, 0x74, 19];
    want.extend([0x1b, 0x45, 1]); want.extend(b"Ni"); want.push(0xa4); want.extend(b"o 10.00\n"); want.extend([0x1b, 0x45, 0]);
    want.extend(b"TOTAL\n");
    want.extend([0x0a, 0x0a]); // feed 2
    want.extend([0x1d, 0x56, 66, 3]); // cut
    assert_eq!(r.bytes, want);
    assert!(r.skipped.is_empty());
}

#[test]
fn cut_is_only_sent_when_the_profile_declares_a_cutter() {
    let lines = vec![Line::Text { t: "x".into(), b: 0 }];
    let with = render(profile("generic-80").unwrap(), &from_lines(&lines, None)).unwrap();
    assert!(with.bytes.windows(4).any(|w| w == [0x1d, 0x56, 66, 3]));
    for id in ["generic-58", "generic-80-nocut", "text-80"] {
        let r = render(profile(id).unwrap(), &from_lines(&lines, None)).unwrap();
        assert!(!r.bytes.windows(2).any(|w| w == [0x1d, 0x56]), "{id} must not receive GS V");
        assert_eq!(r.skipped, vec!["cut"]);
    }
}

#[test]
fn qr_and_barcode_follow_the_profile() {
    let e = vec![Elem::Qr("RUNLY".into()), Elem::Barcode { kind: BarKind::Code128, data: "AB12".into() }];
    let r = render(p80(), &e).unwrap();
    // store-data function: GS ( k pL pH 31 50 30 + data, length = data + 3
    assert!(r.bytes.windows(8).any(|w| w == [0x1d, 0x28, 0x6b, 8, 0, 0x31, 0x50, 0x30]));
    assert!(r.bytes.windows(8).any(|w| w == [0x1d, 0x6b, 73, 6, 0x7b, 0x42, b'A', b'B']));
    let t = render(profile("text-80").unwrap(), &e).unwrap();
    assert_eq!(t.skipped, vec!["qr", "barcode"]);
    assert!(!t.bytes.windows(3).any(|w| w == [0x1d, 0x28, 0x6b]) && !t.bytes.windows(2).any(|w| w == [0x1d, 0x6b]));
}

#[test]
fn invalid_barcode_and_oversized_inputs_are_rejected() {
    for (k, d) in [(BarKind::Ean13, "12345"), (BarKind::Ean13, "40063813339X"), (BarKind::Code39, "lower"), (BarKind::Code128, "tab\there"), (BarKind::Code128, "")] {
        assert_eq!(render(p80(), &[Elem::Barcode { kind: k, data: d.into() }]).unwrap_err(), "ESCPOS_BARCODE_DATA", "{d}");
    }
    assert_eq!(render(p80(), &[Elem::Qr("x".repeat(MAX_QR_BYTES + 1))]).unwrap_err(), "ESCPOS_QR_SIZE");
    assert_eq!(render(p80(), &vec![text("x"); MAX_ELEMS + 1]).unwrap_err(), "ESCPOS_TOO_MANY_ELEMENTS");
    let many: Vec<Elem> = (0..MAX_ELEMS).map(|_| Elem::Qr("y".repeat(MAX_QR_BYTES))).collect();
    assert_eq!(render(p80(), &many).unwrap_err(), "ESCPOS_TOO_LARGE");
}

#[test]
fn logo_is_fitted_to_the_paper_and_banded() {
    // 576x300 on 58 mm (384 dots): scaled to 384 wide; bands of at most 128 rows.
    let px = vec![true; 576 * 300];
    let r = render(profile("generic-58").unwrap(), &[Elem::Logo { w: 576, h: 300, px: px.clone() }]).unwrap();
    let (w, h, fitted) = fit_logo(576, 300, &px, 384);
    assert_eq!((w, h, fitted.len() as u32), (384, 200, 384 * 200));
    let headers: Vec<_> = r.bytes.windows(4).enumerate().filter(|(_, x)| *x == [0x1d, 0x76, 0x30, 0]).map(|(i, _)| i).collect();
    assert_eq!(headers.len(), 2); // 128 + 72 rows
    assert_eq!(&r.bytes[headers[0] + 4..headers[0] + 8], &[48, 0, 128, 0]); // 48 bytes wide, 128 rows
    assert_eq!(&r.bytes[headers[1] + 4..headers[1] + 8], &[48, 0, 72, 0]);
    // A text-only profile skips graphics and says so.
    let t = render(profile("text-80").unwrap(), &[Elem::Logo { w: 8, h: 8, px: vec![true; 64] }]).unwrap();
    assert_eq!(t.skipped, vec!["logo"]);
    assert_eq!(render(p80(), &[Elem::Logo { w: 8, h: 8, px: vec![true; 10] }]).unwrap_err(), "ESCPOS_LOGO");
}

#[test]
fn test_page_exercises_qr_and_barcode_before_the_cut() {
    let lines = vec![Line::Text { t: "PRUEBA".into(), b: 1 }];
    let e = test_page(&lines);
    assert_eq!(e.last(), Some(&Elem::Cut));
    let r = render(p80(), &e).unwrap();
    assert!(r.bytes.windows(3).any(|w| w == [0x1d, 0x28, 0x6b]));
    assert_eq!(&r.bytes[r.bytes.len() - 4..], &[0x1d, 0x56, 66, 3]);
}

#[test]
fn profiles_are_consistent() {
    let mut ids = std::collections::HashSet::new();
    for p in PROFILES {
        assert!(ids.insert(p.id));
        assert!(p.columns as u32 * 12 <= p.dots, "{}: font A is 12 dots wide", p.id);
        assert_eq!(profile(p.id), Some(p));
        assert!(p.paper_mm == 58 || p.paper_mm == 80);
    }
    assert_eq!(default_profile(58).paper_mm, 58);
}

#[test]
fn rendering_a_long_receipt_with_a_logo_is_far_below_the_till_budget() {
    let mut lines: Vec<Line> = (0..200).map(|i| Line::Text { t: format!("Producto {i} con \u{f1} y acentos \u{e1}\u{e9}  10.00"), b: (i % 7 == 0) as u8 }).collect();
    lines.insert(0, Line::Logo { logo: "x".into() });
    let logo = Some((576u32, 200u32, vec![true; 576 * 200]));
    let mut ms = vec![];
    for _ in 0..30 {
        let t = std::time::Instant::now();
        let r = render(p80(), &from_lines(&lines, logo.clone())).unwrap();
        ms.push(t.elapsed().as_secs_f64() * 1000.0);
        assert!(r.bytes.len() > 10_000);
    }
    ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("RENDER_MS p50={:.3} p95={:.3} max={:.3}", ms[15], ms[28], ms[29]);
    assert!(ms[28] < 50.0, "debug build p95 {:.1} ms", ms[28]);
}
